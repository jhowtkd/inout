import {
  AdsApiError,
  countToInt,
  isSyncInProgress,
  spendToCents,
  type AccountBalance,
  type AccountCurrency,
  type AdsPlatformClient,
  type DailyInsight,
  type SourceRun,
  type SourceSnapshot,
} from "./client";
import { CsvFormatError, decodeCsvBytes, MAX_CSV_BYTES, readCsv, type CsvTable } from "./csv";

export const NEKT_API_HOST = "api.nekt.ai";
export const NEKT_STORAGE_HOST = "storage.googleapis.com";
/** Default ceiling for the bytes one query may scan: 50 MB (52.428.800 bytes). */
export const DEFAULT_MAX_SCAN_BYTES = 50 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;
// The source answer carries the whole connector record next to the few fields read here; this bounds it.
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_RESULT_PARTS = 20;

const SOURCE_PATH = /^\/api\/v1\/sources\/[-a-zA-Z0-9_]+\/$/;
const SOURCE_QUERY = "?expand[]=output_layer&expand[]=last_run";
const TABLES_PATH = "/api/v1/tables/";
const TABLES_QUERY = /^\?folder=[-a-zA-Z0-9_]+&page_size=100(?:&page=[1-9]\d*)?$/;
const MAX_TABLE_PAGES = 100;
const QUERY_PATH = "/api/v1/sql-query/";

const IDENTIFIER_PATTERN = /^[a-z0-9_]+$/;
const ACCOUNT_ID_PATTERN = /^[0-9]+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SOURCE_SLUG_PATTERN = /^[-a-zA-Z0-9_]+$/;
const SOURCE_SLUG_MAX = 100;
const DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;
const COUNT_PATTERN = /^\d+$/;

type FetchImpl = typeof fetch;

// ---------------------------------------------------------------------------------------------------------
// Closed list of requests
// ---------------------------------------------------------------------------------------------------------

function refused(): AdsApiError {
  return new AdsApiError("Requisição à Nekt fora da lista permitida.");
}

/**
 * The only requests this client may make, checked on the parsed URL (never on the text, so userinfo, a
 * trailing dot, a look-alike host or an encoded slash cannot slip by):
 *
 * - `GET https://api.nekt.ai/api/v1/sources/{slug}/?expand[]=output_layer&expand[]=last_run`
 * - `GET https://api.nekt.ai/api/v1/tables/?folder={id}&page_size=100` (plus `&page=N` after the first page)
 * - `POST https://api.nekt.ai/api/v1/sql-query/`
 * - `GET` of a result link, whose host is exactly `storage.googleapis.com`
 *
 * Anything else — another route, another method, another host, plain http, a port, userinfo — is refused
 * with a static error before it reaches the network, so no write route of the platform can be called.
 * Returns the parsed URL: the caller fetches that exact URL, not the text it started from.
 */
export function allowedRequestUrl(method: string, rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw refused();
  }
  const plain = url.protocol === "https:" && url.username === "" && url.password === "" && url.port === "" && url.hash === "";
  if (!plain) throw refused();
  if (url.hostname === NEKT_API_HOST) {
    if (method === "GET" && SOURCE_PATH.test(url.pathname) && url.search === SOURCE_QUERY) return url;
    if (method === "GET" && url.pathname === TABLES_PATH && TABLES_QUERY.test(url.search)) return url;
    if (method === "POST" && url.pathname === QUERY_PATH && url.search === "") return url;
  }
  if (url.hostname === NEKT_STORAGE_HOST && method === "GET") return url;
  throw refused();
}

/**
 * A result link from a query answer: `https` on exactly `storage.googleapis.com`. The answer is data from
 * the network, so its links get no more trust than any other text: a link to the platform's own host, or to
 * any other, is refused even though the list would let a request to the platform through.
 */
export function resultLinkUrl(rawUrl: string): URL {
  const url = allowedRequestUrl("GET", rawUrl);
  if (url.hostname !== NEKT_STORAGE_HOST) throw refused();
  return url;
}

// ---------------------------------------------------------------------------------------------------------
// Validators: nothing reaches the SQL text unless it matches its pattern. A value outside it is an error,
// never escaped, and the error never repeats the value.
// ---------------------------------------------------------------------------------------------------------

/** A dataset or table name: lower-case letters, digits and underscore. */
export function assertIdentifier(value: unknown): string {
  if (typeof value !== "string" || !IDENTIFIER_PATTERN.test(value)) {
    throw new AdsApiError("Nome de dataset ou de tabela inválido na fonte da Nekt.");
  }
  return value;
}

/** A Meta account id as the lakehouse stores it: digits only, no `act_` prefix. */
export function assertAccountId(value: unknown): string {
  if (typeof value !== "string" || !ACCOUNT_ID_PATTERN.test(value)) throw new AdsApiError("Conta de anúncio inválida.");
  return value;
}

/** A calendar day, YYYY-MM-DD, that exists (2026-02-30 does not). */
export function assertIsoDate(value: unknown): string {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) throw new AdsApiError("Data inválida para a consulta.");
  const probe = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== value) {
    throw new AdsApiError("Data inválida para a consulta.");
  }
  return value;
}

/** The slug of a Nekt source, as registered on the account; it goes into a request path. */
export function assertSourceSlug(value: unknown): string {
  if (typeof value !== "string" || value.length > SOURCE_SLUG_MAX || !SOURCE_SLUG_PATTERN.test(value)) {
    throw new AdsApiError("Fonte da Nekt inválida.");
  }
  return value;
}

/** The last gate before the text leaves: it reads, and it is one statement. */
export function assertReadOnlySql(sql: string): string {
  if (!/^(?:SELECT|WITH)\b/i.test(sql) || sql.includes(";")) {
    throw new AdsApiError("Consulta recusada: só leitura é permitida.");
  }
  return sql;
}

// ---------------------------------------------------------------------------------------------------------
// Read-only queries
// ---------------------------------------------------------------------------------------------------------

/**
 * The columns each query selects, by the alias it gives them. A result file is trusted only when it carries
 * every one of them: a file that lacks one (a renamed `account_id`, say) would make every row look like another
 * account's, the result read as "no rows", and the caller clear the stored days of the range.
 */
export const INSIGHTS_COLUMNS = ["account_id", "day", "spend", "impressions", "clicks", "leads"] as const;
export const CURRENCY_COLUMNS = ["account_id", "currency"] as const;

/**
 * Daily spend of one account. The table holds one row per ad per day and, being shared, rows of every
 * account the Meta login sees: the account filter is always there, and the account id also comes back in
 * the result so the reader can drop a stranger's row should one ever arrive. The `lead` count is summed
 * inside the query (the CSV cannot carry an ARRAY or a STRUCT) and stays NULL when no row of the day has a
 * `lead` action, which is how "not reported" differs from zero.
 */
export function buildInsightsSql(input: {
  dataset: string;
  table: string;
  accountId: string;
  from: string;
  to: string;
}): string {
  const dataset = assertIdentifier(input.dataset);
  const table = assertIdentifier(input.table);
  const accountId = assertAccountId(input.accountId);
  const from = assertIsoDate(input.from);
  const to = assertIsoDate(input.to);
  return assertReadOnlySql(
    [
      "SELECT a.account_id AS account_id, a.date_start AS day,",
      "SUM(SAFE_CAST(a.spend AS NUMERIC)) AS spend,",
      "COALESCE(CAST(ROUND(SUM(SAFE_CAST(a.impressions AS NUMERIC))) AS INT64), 0) AS impressions,",
      "COALESCE(CAST(ROUND(SUM(SAFE_CAST(a.clicks AS NUMERIC))) AS INT64), 0) AS clicks,",
      "CAST(ROUND(SUM((SELECT SUM(SAFE_CAST(x.value AS NUMERIC)) FROM UNNEST(a.actions) x WHERE x.action_type = 'lead'))) AS INT64) AS leads",
      `FROM \`${dataset}\`.${table} a`,
      `WHERE a.account_id = '${accountId}' AND a.date_start BETWEEN '${from}' AND '${to}'`,
      "GROUP BY a.account_id, a.date_start",
      "ORDER BY a.date_start",
    ].join(" "),
  );
}

/** The currency of one account, from the table that lists every account the Meta login sees. */
export function buildCurrencySql(input: { dataset: string; table: string; accountId: string }): string {
  const dataset = assertIdentifier(input.dataset);
  const table = assertIdentifier(input.table);
  const accountId = assertAccountId(input.accountId);
  return assertReadOnlySql(
    [
      "SELECT DISTINCT a.account_id AS account_id, a.currency AS currency",
      `FROM \`${dataset}\`.${table} a`,
      `WHERE a.account_id = '${accountId}'`,
      "LIMIT 10",
    ].join(" "),
  );
}

// ---------------------------------------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------------------------------------

/** A Nekt source as the agent reads it: where its tables are, and how its last sync went. */
export interface NektSource extends SourceSnapshot {
  slug: string;
  /** The `table_prefix` field, as the platform wrote it (the trailing underscore may be missing). */
  tablePrefix: string;
  outputFolder: string;
  /** The BigQuery dataset the source writes to (`output_layer.database_name`). */
  datasetName: string;
}

function invalid(field?: string): AdsApiError {
  return new AdsApiError(field ? `Resposta da Nekt inválida (${field}).` : "Resposta da Nekt inválida.");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * What a column name of a result file looks like: a plain identifier, the kind of alias the queries give their
 * columns. A name with a line break, a space, a capital or any other character is not one.
 */
const COLUMN_NAME_PATTERN = /^[a-z_][a-z0-9_]*$/;

/**
 * The header of a result file must name every column the query selects (extra ones and any order are fine), and
 * every name in it, the extra ones too, must be a plain identifier. The texts never repeat what the platform sent:
 * they name the column this client asked for, or the kind of problem.
 */
function assertColumns(header: readonly string[], columns: readonly string[]): void {
  for (const column of columns) {
    if (!header.includes(column)) throw invalid(`coluna ${column} ausente`);
  }
  if (!header.every((name) => COLUMN_NAME_PATTERN.test(name))) throw invalid("nome de coluna");
}

/** Whether two headers are the same list of names, in the same order: compared position by position. */
function sameHeader(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((name, position) => name === second[position]);
}

/**
 * An ISO instant with an explicit offset ("2026-12-11T06:05:28.384000-03:00"), or null. A time without an
 * offset is refused rather than read in the server's zone, and the fraction is cut to milliseconds because
 * the platform writes microseconds.
 */
export function parseInstant(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})$/.exec(value.trim());
  if (!match) return null;
  const [, base, fraction = "", rawOffset = ""] = match;
  const offset = rawOffset === "Z" || rawOffset.includes(":") ? rawOffset : `${rawOffset.slice(0, 3)}:${rawOffset.slice(3)}`;
  const parsed = new Date(`${base}.${(fraction + "000").slice(0, 3)}${offset}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseRun(raw: unknown): SourceRun | null {
  if (raw === null || raw === undefined) return null;
  if (!isRecord(raw) || typeof raw.status !== "string") throw invalid("last_run");
  return { status: raw.status.trim().toLowerCase(), startedAt: parseInstant(raw.started_at), endedAt: parseInstant(raw.ended_at) };
}

/**
 * Reads the few fields of a source the agent uses and nothing else. The platform's answer also carries the
 * connector configuration, which can hold credentials: it is never read, kept, returned or logged here.
 */
export function parseNektSource(slug: string, body: unknown): NektSource {
  if (!isRecord(body)) throw invalid();
  const tablePrefix = body.table_prefix;
  if (typeof tablePrefix !== "string" || tablePrefix === "") throw invalid("table_prefix");
  const folder = isRecord(body.output_folder) ? body.output_folder.id : body.output_folder;
  const outputFolder = typeof folder === "number" && Number.isSafeInteger(folder) && folder > 0 ? String(folder) : folder;
  if (typeof outputFolder !== "string" || !SOURCE_SLUG_PATTERN.test(outputFolder)) throw invalid("output_folder");
  const outputLayer = body.output_layer;
  const datasetName = isRecord(outputLayer) ? outputLayer.database_name : undefined;
  if (typeof datasetName !== "string" || datasetName === "") throw invalid("output_layer");
  return {
    slug,
    tablePrefix,
    outputFolder,
    datasetName,
    status: typeof body.status === "string" ? body.status.trim().toLowerCase() : "",
    // Only an explicit false switches the source off; a missing flag is not evidence.
    active: body.active !== false,
    lastRun: parseRun(body.last_run),
  };
}

/** Prefer the literal name, even when the version with an extra underscore also exists. */
function streamTable(names: ReadonlySet<string>, prefix: string, stream: "adsinsights" | "adaccounts" | "ads"): string | null {
  const literal = prefix + stream;
  if (names.has(literal)) return literal;
  const fallback = `${prefix}_${stream}`;
  return names.has(fallback) ? fallback : null;
}

// ---------------------------------------------------------------------------------------------------------
// The client
// ---------------------------------------------------------------------------------------------------------

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${bytes} bytes`;
  const megabytes = bytes / (1024 * 1024);
  return `${Number.isInteger(megabytes) ? megabytes : megabytes.toFixed(1).replace(".", ",")} MB`;
}

function scanLimitError(limit: number): AdsApiError {
  return new AdsApiError(
    `A consulta à Nekt leu mais dados que o limite de ${formatBytes(limit)}; as consultas seguintes desta rodada foram suspensas.`,
  );
}

/**
 * Reads Meta Ads accounts through the Nekt data platform: the agent never calls Meta. The platform syncs
 * the accounts into a BigQuery lakehouse once a day, and this client asks two things of Nekt.
 *
 * - The Platform API says where a source keeps its tables and how its last sync went
 *   (`GET /api/v1/sources/{slug}/`) and lists its folder (`GET /api/v1/tables/`, paginated).
 * - The Data API runs a read-only query and answers with links to CSV files (`POST /api/v1/sql-query/`,
 *   then a `GET` of each link, which needs no key and gets none).
 *
 * Only those routes can be called (see `allowedRequestUrl`); redirects are never followed, so the key cannot
 * travel to another host. The API key sits in a private field, goes into the `x-api-key` header and nowhere
 * else: errors carry static text and numeric codes only — never the key, a URL, a query or a payload.
 *
 * Spend arrives as text in the account currency and is stored as integer cents; the round checks
 * `fetchCurrency` first and never compares a non-BRL account against a BRL budget. The scan ceiling
 * (`maxScanBytes`) is checked once a query answers, because the Data API reports the volume only after
 * running: the query that passes it fails its account and suspends every later query of this client.
 */
export class NektAdsClient implements AdsPlatformClient {
  readonly platform = "meta" as const;
  readonly #apiKey: string;
  readonly #maxScanBytes: number;
  readonly #fetch: FetchImpl;
  readonly #timeoutMs: number;
  readonly #log: (line: string) => void;
  readonly #sources = new Map<string, Promise<NektSource>>();
  readonly #tables = new Map<string, Promise<ReadonlySet<string>>>();
  #scanLimitHit = false;

  constructor(options: {
    apiKey: string;
    /** Bytes one query may scan; defaults to 50 MB. */
    maxScanBytes?: number;
    fetchImpl?: FetchImpl;
    /** Per-request deadline (the body included); a request past it fails retryable instead of hanging the round. */
    timeoutMs?: number;
    /** Where scan volume and currency assumptions go; defaults to the console. */
    log?: (line: string) => void;
  }) {
    if (typeof options.apiKey !== "string" || options.apiKey.trim() === "") throw new AdsApiError("Chave da Nekt ausente.");
    const maxScanBytes = options.maxScanBytes ?? DEFAULT_MAX_SCAN_BYTES;
    if (!Number.isSafeInteger(maxScanBytes) || maxScanBytes <= 0) throw new AdsApiError("Limite de leitura da Nekt inválido.");
    this.#apiKey = options.apiKey.trim();
    this.#maxScanBytes = maxScanBytes;
    this.#fetch = options.fetchImpl ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.#log = options.log ?? ((line) => console.log(line));
  }

  /**
   * The source, resolved once per slug and kept for the rest of the round — the failure of a resolution too, so a
   * source that answers 429 (or is down) is asked about once for every account that shares it, not once per
   * account. This client lives for one round, so "kept" means until the round ends.
   *
   * `refresh` is the one way to ask again, and it is only for a source whose kept answer was a sync still running
   * or queued (the second look after the wait). For anything else — a failure, a sync that finished, a source that
   * is off — it returns what is kept. What the second look finds, failure included, is kept in turn.
   */
  async fetchSource(sourceSlug: string, options: { refresh?: boolean } = {}): Promise<NektSource> {
    const slug = assertSourceSlug(sourceSlug);
    const known = this.#sources.get(slug);
    if (known) {
      if (!options.refresh) return known;
      const kept = await known.catch(() => null);
      if (kept === null || !isSyncInProgress(kept)) return known;
    }
    const loading = this.#loadSource(slug);
    this.#sources.set(slug, loading);
    return loading;
  }

  async fetchCurrency(externalAccountId: string, sourceSlug?: string | null): Promise<AccountCurrency> {
    const accountId = assertAccountId(externalAccountId);
    const { dataset, accounts } = await this.#spendTablesOf(sourceSlug);
    if (!accounts) {
      this.#log("nekt adaccounts ausente: moeda presumida BRL");
      return { code: "BRL", assumed: true };
    }
    const table = await this.#query(
      buildCurrencySql({ dataset, table: accounts, accountId }),
      CURRENCY_COLUMNS,
    );
    // The table lists accounts of other clients too: only this account's rows count.
    const currencies = new Set<string>();
    for (const record of table.records) {
      if (record.account_id !== accountId) continue;
      const currency = (record.currency ?? "").trim().toUpperCase();
      if (currency === "") throw invalid("moeda");
      currencies.add(currency);
    }
    if (currencies.size === 0) throw new AdsApiError("Conta não encontrada na fonte da Nekt.", { reason: "account_not_found" });
    if (currencies.size > 1) throw new AdsApiError("Moeda da conta ambígua na fonte da Nekt.", { reason: "ambiguous_currency" });
    return { code: [...currencies][0]!, assumed: false };
  }

  async fetchDailyInsights(
    externalAccountId: string,
    from: string,
    to: string,
    sourceSlug?: string | null,
  ): Promise<DailyInsight[]> {
    const accountId = assertAccountId(externalAccountId);
    assertIsoDate(from);
    assertIsoDate(to);
    if (from > to) return [];
    const { dataset, insights } = await this.#spendTablesOf(sourceSlug);
    const table = await this.#query(
      buildInsightsSql({ dataset, table: insights, accountId, from, to }),
      INSIGHTS_COLUMNS,
    );
    const days = new Set<string>();
    const rows: DailyInsight[] = [];
    for (const record of table.records) {
      // The same table feeds every account the login sees: a row that is not this account's never counts,
      // whatever the query was asked.
      if (record.account_id !== accountId) continue;
      const insight = this.#toInsight(record);
      if (days.has(insight.day)) throw invalid("dia repetido");
      days.add(insight.day);
      rows.push(insight);
    }
    return rows;
  }

  async fetchActiveAdCount(externalAccountId: string, sourceSlug: string): Promise<number | null> {
    const accountId = assertAccountId(externalAccountId);
    const { dataset, names, prefix } = await this.#tablesOf(sourceSlug);
    const ads = streamTable(names, prefix, "ads");
    if (!ads) return null;
    // No account rows, duplicate IDs or unknown statuses cannot establish a count, even zero.
    const sql = [
      "SELECT a.account_id AS account_id, COUNTIF(a.effective_status = 'ACTIVE') AS active_ads",
      `FROM \`${dataset}\`.${assertIdentifier(ads)} a`,
      `WHERE a.account_id = '${accountId}' GROUP BY a.account_id`,
      "HAVING COUNT(DISTINCT NULLIF(TRIM(CAST(a.id AS STRING)), '')) = COUNT(*)",
      "AND COUNTIF(a.effective_status IN ('ACTIVE', 'ADSET_PAUSED', 'ARCHIVED', 'CAMPAIGN_PAUSED', 'DELETED',",
      "'DISAPPROVED', 'IN_PROCESS', 'PAUSED', 'PENDING_BILLING_INFO', 'PENDING_REVIEW', 'PREAPPROVED', 'WITH_ISSUES')) = COUNT(*)",
    ].join(" ");
    const { records } = await this.#query(sql, ["account_id", "active_ads"]);
    if (records.length !== 1 || records[0].account_id !== accountId) return null;
    const value = records[0].active_ads;
    return COUNT_PATTERN.test(value) && Number(value) <= 2_147_483_647 ? Number(value) : null;
  }

  /**
   * Always null: the prepaid balance is not available through Nekt, so the round raises `balance_unknown`
   * for prepaid accounts ("saldo não conferido") instead of inventing a number. This is the debt of
   * issue #15. In `adaccounts`, `balance` is the invoice amount due and not the funds available, and
   * `amount_spent` and `spend_cap` are lifetime figures: none of them is ever read as a balance.
   */
  async fetchBalance(externalAccountId: string): Promise<AccountBalance | null> {
    assertAccountId(externalAccountId);
    return null;
  }

  // -------------------------------------------------------------------------------------------------------

  async #tablesOf(sourceSlug: string | null | undefined) {
    if (sourceSlug === null || sourceSlug === undefined || sourceSlug === "") {
      throw new AdsApiError("Conta sem fonte da Nekt cadastrada.");
    }
    const source = await this.fetchSource(sourceSlug);
    const dataset = assertIdentifier(source.datasetName);
    const prefix = assertIdentifier(source.tablePrefix);
    // Keep even a failed listing for the round, just like the source itself.
    let listing = this.#tables.get(source.slug);
    if (!listing) {
      listing = this.#loadTables(source.outputFolder);
      this.#tables.set(source.slug, listing);
    }
    return { dataset, prefix, names: await listing };
  }

  async #spendTablesOf(sourceSlug: string | null | undefined) {
    const { dataset, prefix, names } = await this.#tablesOf(sourceSlug);
    const insights = streamTable(names, prefix, "adsinsights");
    if (!insights) {
      throw new AdsApiError("A fonte da Nekt não tem a tabela de gasto (adsinsights).", { reason: "adsinsights_missing" });
    }
    return { dataset, insights, accounts: streamTable(names, prefix, "adaccounts") };
  }

  async #loadTables(folder: string): Promise<ReadonlySet<string>> {
    const base = `https://${NEKT_API_HOST}${TABLES_PATH}?folder=${folder}&page_size=100`;
    const names = new Set<string>();
    for (let page = 1; page <= MAX_TABLE_PAGES; page++) {
      // Treat next only as a signal. Never send the key to a URL supplied by the response.
      const url = page === 1 ? base : `${base}&page=${page}`;
      const response = await this.#send("GET", url, { auth: true });
      if (!response.ok) {
        await discard(response);
        throw this.#httpFailure(response.status, "tables");
      }
      const body = await this.#readJson(response);
      if (!isRecord(body) || !Array.isArray(body.results)) throw invalid("tables");
      for (const item of body.results) {
        if (!isRecord(item) || typeof item.name !== "string" || !item.name.trim()) throw invalid("tables");
        names.add(item.name);
      }
      if (body.next === null) return names;
      if (typeof body.next !== "string" || !body.next.trim() || !body.results.length) throw invalid("tables");
    }
    throw invalid("paginação de tabelas");
  }

  async #loadSource(slug: string): Promise<NektSource> {
    const response = await this.#send("GET", `https://${NEKT_API_HOST}/api/v1/sources/${slug}/${SOURCE_QUERY}`, { auth: true });
    if (!response.ok) {
      await discard(response);
      throw this.#httpFailure(response.status, "source");
    }
    return parseNektSource(slug, await this.#readJson(response));
  }

  /**
   * Runs one read-only query and returns its CSV result (every part of it). `columns` are the ones the query
   * selects: the header of every part must carry all of them, so a result that does not look like this query's
   * is a failure here and never an empty list for the caller to act on.
   */
  async #query(sql: string, columns: readonly string[]): Promise<CsvTable> {
    assertReadOnlySql(sql);
    // A query already went past the ceiling in this round: nothing else runs until the next one.
    if (this.#scanLimitHit) throw scanLimitError(this.#maxScanBytes);

    const response = await this.#send("POST", `https://${NEKT_API_HOST}${QUERY_PATH}`, {
      auth: true,
      body: JSON.stringify({ sql, mode: "csv" }),
    });
    if (!response.ok) {
      await discard(response);
      throw this.#httpFailure(response.status, "query");
    }
    const body = await this.#readJson(response);
    if (!isRecord(body)) throw invalid();

    const scanned = scannedBytes(body.data_scanned_in_bytes);
    // Only a number is ever logged: the query text carries the account id and the dataset.
    this.#log(`nekt sql-query data_scanned_in_bytes=${scanned ?? "n/d"}`);

    // The ceiling counts as soon as the volume is known, before the state is looked at: a query that FAILED,
    // was cancelled or was still running after reading past it cost what it cost, and the next ones must not run.
    if (scanned !== null && scanned > this.#maxScanBytes) {
      this.#scanLimitHit = true;
      throw scanLimitError(this.#maxScanBytes);
    }

    const state = typeof body.state === "string" ? body.state.toUpperCase() : "";
    // The platform has no endpoint to follow a query that is still running, so it counts as a failure of
    // this round that the next one may not have. `state_change_reason` can quote the query: never passed on.
    if (state === "RUNNING") throw new AdsApiError("A consulta à Nekt ainda estava em andamento.", { retryable: true, reason: "query_running" });
    if (state === "FAILED") throw new AdsApiError("A consulta à Nekt falhou.", { reason: "query_failed" });
    if (state === "CANCELLED") throw new AdsApiError("A consulta à Nekt foi cancelada.", { reason: "query_cancelled" });
    if (state !== "SUCCEEDED") throw invalid("state");

    const links = body.presigned_urls;
    if (!Array.isArray(links) || links.length > MAX_RESULT_PARTS || !links.every((link) => typeof link === "string")) {
      throw invalid("presigned_urls");
    }
    let header: string[] | null = null;
    const records: CsvTable["records"] = [];
    for (const link of links as string[]) {
      const part = await this.#download(link);
      // Every part is a CSV with its own header, whatever the other parts hold: the query always names its columns
      // and the platform writes the header into each file. A part with none (no bytes, only blank lines, an empty
      // gzip) is not an export of this query and never means "no rows": set beside a part that has only the header,
      // it would make the whole result read as empty, and the caller would clear the stored days of the range.
      if (part.header.length === 0) throw invalid("arquivo sem cabeçalho");
      // The parts of one result share their columns, in the same order: compared name by name, by position (a name
      // with a line break must not make two different headers read as one).
      if (header !== null && !sameHeader(header, part.header)) throw invalid("CSV");
      // The columns and the names are checked in every part, before any row of it is read.
      assertColumns(part.header, columns);
      header ??= part.header;
      for (const record of part.records) records.push(record);
    }
    // What does mean "no rows" is a result with no files at all, or whose files carry the header and no data lines
    // (which is what the platform answers for a range without spend).
    return { header: header ?? [], records };
  }

  /** Downloads one result link. It is checked against the list before any request, and sent without the key. */
  async #download(link: string): Promise<CsvTable> {
    const target = resultLinkUrl(link);
    const response = await this.#send("GET", target.href, { auth: false });
    if (!response.ok) {
      await discard(response);
      throw this.#httpFailure(response.status, "result");
    }
    const bytes = await this.#readBytes(response, MAX_CSV_BYTES);
    try {
      return readCsv(decodeCsvBytes(bytes));
    } catch (error) {
      if (error instanceof CsvFormatError) throw invalid("CSV");
      throw error;
    }
  }

  async #send(method: "GET" | "POST", rawUrl: string, options: { auth: boolean; body?: string }): Promise<Response> {
    const url = allowedRequestUrl(method, rawUrl);
    const headers: Record<string, string> = {};
    if (options.auth) {
      headers["x-api-key"] = this.#apiKey;
      headers.accept = "application/json";
    }
    if (options.body !== undefined) headers["content-type"] = "application/json";
    try {
      return await this.#fetch(url.href, {
        method,
        headers,
        body: options.body,
        // Never follow a redirect: it would leave the list, and a custom header does not stop at a host change.
        redirect: "error",
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch {
      throw new AdsApiError("Não foi possível falar com a Nekt.", { retryable: true, reason: "network_error" });
    }
  }

  #httpFailure(status: number, route: "source" | "tables" | "query" | "result"): AdsApiError {
    if (route === "result") {
      // The link carries its own signature and is valid for an hour: a refusal means it expired or was
      // revoked, and the next round asks for a fresh one.
      if (status === 429 || status >= 500) return new AdsApiError(`A Nekt está indisponível (HTTP ${status}).`, { retryable: true });
      return new AdsApiError("Resultado da consulta da Nekt indisponível.", { retryable: true });
    }
    if (status === 401 || status === 403) return new AdsApiError("Chave da Nekt inválida ou sem acesso.", { reason: "access_denied" });
    if (status === 404) {
      if (route === "tables") return new AdsApiError("Pasta de tabelas da Nekt não encontrada.", { reason: "folder_not_found" });
      return new AdsApiError(route === "source" ? "Fonte da Nekt não encontrada." : "Rota de consulta da Nekt não encontrada.");
    }
    if (status === 429) return new AdsApiError("Limite de requisições da Nekt atingido, tente mais tarde.", { retryable: true, reason: "rate_limited" });
    if (status >= 500) return new AdsApiError(`A Nekt está indisponível (HTTP ${status}).`, { retryable: true });
    return new AdsApiError(`A Nekt recusou a requisição (HTTP ${status}).`);
  }

  async #readJson(response: Response): Promise<unknown> {
    const bytes = await this.#readBytes(response, MAX_JSON_BYTES);
    try {
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
    } catch {
      throw invalid();
    }
  }

  /** The whole body, refusing to buffer more than `limit` bytes, and failing retryable if the wire breaks. */
  async #readBytes(response: Response, limit: number): Promise<Uint8Array> {
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > limit) {
      await discard(response);
      throw new AdsApiError("Resposta da Nekt grande demais.");
    }
    if (!response.body) return new Uint8Array(0);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit) {
          await reader.cancel().catch(() => undefined);
          throw new AdsApiError("Resposta da Nekt grande demais.");
        }
        chunks.push(value);
      }
    } catch (error) {
      if (error instanceof AdsApiError) throw error;
      throw new AdsApiError("Não foi possível falar com a Nekt.", { retryable: true, reason: "network_error" });
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  }

  #toInsight(record: Record<string, string>): DailyInsight {
    const day = (record.day ?? "").trim();
    try {
      assertIsoDate(day);
    } catch {
      throw invalid("data");
    }
    const spend = (record.spend ?? "").trim();
    // An empty cell is a NULL (no row of the day had a readable spend), never zero: a zero would read as "no spend".
    if (!DECIMAL_PATTERN.test(spend)) throw invalid("spend");
    const impressions = (record.impressions ?? "").trim();
    if (!COUNT_PATTERN.test(impressions)) throw invalid("impressions");
    const clicks = (record.clicks ?? "").trim();
    if (!COUNT_PATTERN.test(clicks)) throw invalid("clicks");
    const leads = (record.leads ?? "").trim();
    // Empty is NULL: no row of the day had a `lead` action. A zero is a real count of zero.
    if (leads !== "" && !COUNT_PATTERN.test(leads)) throw invalid("leads");
    return {
      day,
      spendCents: spendToCents(spend),
      impressions: countToInt(impressions, "impressions"),
      clicks: countToInt(clicks, "clicks"),
      leads: leads === "" ? null : countToInt(leads, "leads"),
    };
  }
}

/** The scanned volume the platform reports: a non-negative integer, or null when it says nothing usable. */
function scannedBytes(value: unknown): number | null {
  const parsed = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof parsed === "number" && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

async function discard(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The body is not needed and the connection is closed either way.
  }
}
