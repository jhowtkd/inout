import {
  AdsApiError,
  countToInt,
  spendToCents,
  type AccountBalance,
  type AdsPlatformClient,
  type DailyInsight,
} from "./client";

const GRAPH_HOST = "https://graph.facebook.com";
// Meta answers insights oldest-first with at most `limit` rows per page; 100 covers a quarter in one page.
const INSIGHTS_PAGE_LIMIT = 100;
const MAX_RATE_LIMIT_RETRIES = 3;
// An informed wait (Retry-After or the business header) past this long fails fast with a retryable
// limit error instead of stalling the round; the next round tries again with a fresh quota.
const MAX_INFORMED_WAIT_MS = 120_000;
// Usage header (x-ad-account-usage) at or above this share of the quota pauses pagination briefly.
const USAGE_SOFT_LIMIT_PCT = 75;
const USAGE_HARD_LIMIT_PCT = 90;

type FetchImpl = typeof fetch;

interface InsightsRow {
  date_start?: unknown;
  spend?: unknown;
  impressions?: unknown;
  clicks?: unknown;
  actions?: unknown;
}

interface PagedResponse {
  data?: unknown;
  paging?: { next?: unknown };
  error?: { code?: unknown; message?: unknown };
}

/**
 * Reads a Meta ad account through the Graph API.
 *
 * - Daily account insights (`spend`, `impressions`, `clicks`, plus leads from the `lead` action):
 *   `GET /{version}/act_{id}/insights` with `time_increment=1`, following `paging.next`.
 * - Balance: unknown. Meta documents `balance` as the invoice amount due, not prepaid funds, and
 *   exposes no numeric prepaid-funds field under `ads_read` (`funding_source_details` carries
 *   display text and needs `business_management`), so `fetchBalance` reports null and the round
 *   warns that the balance could not be checked instead of inventing a number.
 *
 * Spend arrives as a decimal string in the account currency and is stored as integer cents; the
 * round checks `fetchCurrency` first and never compares a non-BRL account against a BRL budget. The token travels as the
 * `access_token` query parameter because the Graph API takes no Authorization header; it never
 * leaves this module — errors carry only static text and numeric codes, and no URL is ever logged.
 */
export class MetaAdsClient implements AdsPlatformClient {
  readonly platform = "meta" as const;
  private readonly accessToken: string;
  private readonly apiVersion: string;
  private readonly fetchImpl: FetchImpl;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;

  constructor(options: {
    accessToken: string;
    apiVersion: string;
    fetchImpl?: FetchImpl;
    sleep?: (ms: number) => Promise<void>;
    /** Per-call deadline; a call past it fails retryable instead of hanging the round. */
    timeoutMs?: number;
  }) {
    if (!options.accessToken) throw new AdsApiError("Token da Meta ausente.");
    if (!options.apiVersion) throw new AdsApiError("Versão da API da Meta ausente.");
    this.accessToken = options.accessToken;
    this.apiVersion = options.apiVersion;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  async fetchDailyInsights(externalAccountId: string, from: string, to: string): Promise<DailyInsight[]> {
    const account = this.checkedAccountId(externalAccountId);
    const timeRange = JSON.stringify({ since: from, until: to });
    let url =
      `${GRAPH_HOST}/${this.apiVersion}/act_${account}/insights` +
      `?fields=spend,impressions,clicks,actions&time_increment=1` +
      `&time_range=${encodeURIComponent(timeRange)}&limit=${INSIGHTS_PAGE_LIMIT}` +
      `&access_token=${encodeURIComponent(this.accessToken)}`;
    const rows: DailyInsight[] = [];
    for (;;) {
      const { body, headers } = await this.get(url);
      const page = this.asPage(body);
      for (const row of this.asRows(page)) rows.push(this.toInsight(row));
      await this.respectUsage(headers);
      const next = typeof page.paging?.next === "string" ? page.paging.next : null;
      if (!next) return rows;
      url = next;
    }
  }

  async fetchCurrency(externalAccountId: string): Promise<string> {
    const account = this.checkedAccountId(externalAccountId);
    const url =
      `${GRAPH_HOST}/${this.apiVersion}/act_${account}?fields=currency` +
      `&access_token=${encodeURIComponent(this.accessToken)}`;
    const { body } = await this.get(url);
    const currency = (body as { currency?: unknown } | null)?.currency;
    if (typeof currency !== "string" || currency.trim() === "") {
      throw new AdsApiError("Resposta da plataforma inválida (moeda).");
    }
    return currency.trim().toUpperCase();
  }

  async fetchBalance(externalAccountId: string): Promise<AccountBalance | null> {
    this.checkedAccountId(externalAccountId);
    // No call: there is no prepaid-funds field to read (see the class comment). Null means
    // "unknown", never zero — the round raises balance_unknown for prepaid accounts.
    return null;
  }

  private checkedAccountId(externalAccountId: string): string {
    if (!/^\d{1,32}$/.test(externalAccountId)) throw new AdsApiError("Conta de anúncio inválida.");
    return externalAccountId;
  }

  private toInsight(row: InsightsRow): DailyInsight {
    const day = typeof row.date_start === "string" ? row.date_start.slice(0, 10) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new AdsApiError("Resposta da plataforma inválida (data).");
    if (typeof row.spend !== "string") throw new AdsApiError("Resposta da plataforma inválida (spend).");
    if (typeof row.impressions !== "string") throw new AdsApiError("Resposta da plataforma inválida (impressions).");
    if (typeof row.clicks !== "string") throw new AdsApiError("Resposta da plataforma inválida (clicks).");
    return {
      day,
      spendCents: spendToCents(row.spend),
      impressions: countToInt(row.impressions, "impressions"),
      clicks: countToInt(row.clicks, "clicks"),
      leads: this.leadsFrom(row.actions),
    };
  }

  /** Leads from the `lead` action only; anything else (or no actions) means "not reported". */
  private leadsFrom(actions: unknown): number | null {
    if (!Array.isArray(actions)) return null;
    for (const action of actions) {
      if (typeof action !== "object" || action === null) continue;
      const { action_type: type, value } = action as { action_type?: unknown; value?: unknown };
      if (type === "lead" && typeof value === "string") return countToInt(value, "leads");
    }
    return null;
  }

  private asPage(body: unknown): PagedResponse {
    if (typeof body !== "object" || body === null) throw new AdsApiError("Resposta da plataforma inválida.");
    return body as PagedResponse;
  }

  private asRows(page: PagedResponse): InsightsRow[] {
    if (!Array.isArray(page.data)) throw new AdsApiError("Resposta da plataforma inválida.");
    return page.data as InsightsRow[];
  }

  private async get(url: string): Promise<{ body: unknown; headers: Headers }> {
    let attempt = 0;
    for (;;) {
      let response: Response;
      try {
        response = await this.fetchImpl(url, { signal: AbortSignal.timeout(this.timeoutMs) });
      } catch {
        throw new AdsApiError("Não foi possível falar com a Meta.", { retryable: true });
      }
      if (response.ok) return { body: await this.readBody(response), headers: response.headers };
      const code = await this.errorCode(response);
      if (this.isRateLimit(response.status, code)) {
        const informedMs = this.informedWaitMs(response.headers);
        if (informedMs !== null && informedMs > MAX_INFORMED_WAIT_MS) {
          throw new AdsApiError("Limite da Meta atingido, tente mais tarde.", { retryable: true });
        }
        if (attempt < MAX_RATE_LIMIT_RETRIES) {
          attempt += 1;
          await this.sleep(informedMs ?? 2000 * attempt);
          continue;
        }
        throw new AdsApiError("Limite da Meta atingido, tente mais tarde.", { retryable: true });
      }
      if (code !== null) throw new AdsApiError(`Meta recusou a leitura (código ${code}).`);
      throw new AdsApiError(`Meta respondeu com erro (HTTP ${response.status}).`);
    }
  }

  private async readBody(response: Response): Promise<unknown> {
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new AdsApiError("Resposta da plataforma inválida.");
    }
  }

  /** Numeric Meta error code of a failed call, or null when the body carries none. */
  private async errorCode(response: Response): Promise<number | null> {
    try {
      const body = (await response.json()) as { error?: { code?: unknown } };
      return typeof body?.error?.code === "number" ? body.error.code : null;
    } catch {
      return null;
    }
  }

  /**
   * HTTP 429 or a Meta rate-limit code (17, 613, 80000 for Insights, 80004...): the call deserves
   * a retry, not a failure.
   */
  private isRateLimit(status: number, code: number | null): boolean {
    return status === 429 || code === 17 || code === 613 || code === 80000 || code === 80004;
  }

  /**
   * Longest positive wait the two headers inform (Retry-After in seconds, the business header in
   * minutes), or null when neither indicates a positive wait — then the default backoff applies.
   */
  private informedWaitMs(headers: Headers): number | null {
    const waits = [this.retryAfterMs(headers), this.businessWaitMs(headers)].filter(
      (ms): ms is number => ms !== null && ms > 0,
    );
    return waits.length === 0 ? null : Math.max(...waits);
  }

  private retryAfterMs(headers: Headers): number | null {
    const raw = headers.get("retry-after");
    if (raw === null) return null;
    const seconds = Number(raw);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
  }

  /**
   * Longest `estimated_time_to_regain_access` (minutes) across the `x-business-use-case-usage`
   * entries, in milliseconds. The header is an object keyed by business id whose values are lists
   * of per-use-case usage; anything else means "no informed wait".
   */
  private businessWaitMs(headers: Headers): number | null {
    const raw = headers.get("x-business-use-case-usage");
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null) return null;
      let minutes: number | null = null;
      for (const entry of Object.values(parsed)) {
        const items = Array.isArray(entry) ? entry : [entry];
        for (const item of items) {
          const wait =
            typeof item === "object" && item !== null
              ? (item as { estimated_time_to_regain_access?: unknown }).estimated_time_to_regain_access
              : undefined;
          if (typeof wait === "number" && Number.isFinite(wait) && wait >= 0) {
            minutes = minutes === null ? wait : Math.max(minutes, wait);
          }
        }
      }
      return minutes === null ? null : minutes * 60_000;
    } catch {
      return null;
    }
  }

  /**
   * Backs off from the quota before the next page: the `x-ad-account-usage` header carries the share
   * already spent (`{"acc_id_util_pct": 81.2, ...}`), and waiting early avoids the hard limit mid-collection.
   */
  private async respectUsage(headers: Headers): Promise<void> {
    const pct = this.usagePct(headers.get("x-ad-account-usage"));
    if (pct === null) return;
    if (pct >= USAGE_HARD_LIMIT_PCT) await this.sleep(30_000);
    else if (pct >= USAGE_SOFT_LIMIT_PCT) await this.sleep(5_000);
  }

  private usagePct(header: string | null): number | null {
    if (!header) return null;
    try {
      const parsed = JSON.parse(header) as { acc_id_util_pct?: unknown };
      return typeof parsed.acc_id_util_pct === "number" ? parsed.acc_id_util_pct : null;
    } catch {
      return null;
    }
  }
}
