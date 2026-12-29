import { expect } from "vitest";
import { AdsApiError } from "@/ads";
import { NektAdsClient } from "@/ads/nekt";

// Everything here is made up: no real key, account, source or dataset, and no network. `fetch` is a stub.
export const KEY = "chave-ficticia-para-testes";
export const SLUG = "facebook-ads-AbC1";
export const ACCOUNT = "1000000000001";
export const OTHER_ACCOUNT = "1000000000002";
export const DATASET = "agencia_cliente_exemplo";
export const SOURCE_URL = `https://api.nekt.ai/api/v1/sources/${SLUG}/?expand[]=output_layer&expand[]=last_run`;
export const TABLES_URL = "https://api.nekt.ai/api/v1/tables/?folder=42&page_size=100";
export const QUERY_URL = "https://api.nekt.ai/api/v1/sql-query/";
export const RESULT_BASE = "https://storage.googleapis.com/bucket-exemplo/resultados";
export const CONNECTOR_SECRET = "segredo-do-conector-que-nunca-sai";

export interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: string | null;
  init: RequestInit;
}

export type Handler = (call: Call) => Response | Promise<Response>;

export function json(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json", ...init.headers },
  });
}

/** A source as the Platform API answers (with the connector record the agent must never read). */
export function sourceBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    slug: SLUG,
    table_prefix: "facebook_ads_abc1_",
    status: "idle",
    active: true,
    output_folder: 42,
    output_layer: { database_name: DATASET, id: 7 },
    last_run: {
      status: "success",
      started_at: "2026-12-11T06:00:02.100000-03:00",
      ended_at: "2026-12-11T06:05:28.384000-03:00",
      trigger: { cron_expression: "0 6 * * *", cron_timezone: "America/Sao_Paulo" },
    },
    connector_config: { access_token: CONNECTOR_SECRET, app_secret: CONNECTOR_SECRET },
    ...overrides,
  };
}

export const INSIGHTS_HEADER = "account_id,day,spend,impressions,clicks,leads";

export function insightsCsv(...rows: string[]): string {
  return [INSIGHTS_HEADER, ...rows].join("\n") + "\n";
}

export interface Fake {
  fetchImpl: typeof fetch;
  calls: Call[];
  sqls: string[];
}

/**
 * A Nekt that answers the four routes: the source, its tables, the query (which hands back a link per result) and the
 * result files. Each query gets its own CSV result.
 */
export function fakeNekt(
  options: {
    source?: Record<string, unknown> | ((slug: string) => Response);
    tables?: string[] | ((folder: string, page: number) => Response);
    insights?: string | Uint8Array | (string | Uint8Array)[];
    currency?: string;
    activeAdsFor?: (accountId: string) => string;
    /**
     * The CSV of each account's insights query (read off the account filter in the SQL), for rounds with several
     * accounts. The SQL comes as the second argument, so a test can answer by the table (that is, by the source).
     */
    insightsFor?: (accountId: string, sql: string) => string | Uint8Array | (string | Uint8Array)[];
    /** The CSV of each account's currency query. */
    currencyFor?: (accountId: string, sql: string) => string;
    state?: string;
    scanned?: unknown;
    queryExtra?: Record<string, unknown>;
    handler?: Handler;
  } = {},
): Fake {
  const calls: Call[] = [];
  const sqls: string[] = [];
  const files = new Map<string, string | Uint8Array>();
  let counter = 0;
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : null,
      init: init ?? {},
    };
    calls.push(call);
    if (options.handler) {
      const custom = await options.handler(call);
      if (custom) return custom;
    }
    if (call.method === "GET" && call.url.startsWith("https://api.nekt.ai/api/v1/sources/")) {
      // https: / (empty) / api.nekt.ai / api / v1 / sources / <slug> / ?expand...
      const slug = call.url.split("/")[6]!;
      if (typeof options.source === "function") return options.source(slug);
      return json(options.source ?? sourceBody());
    }
    if (call.method === "GET" && call.url.startsWith("https://api.nekt.ai/api/v1/tables/?")) {
      const params = new URL(call.url).searchParams;
      if (typeof options.tables === "function") return options.tables(params.get("folder")!, Number(params.get("page") ?? 1));
      const names = options.tables ?? ["facebook_ads_abc1_adsinsights", "facebook_ads_abc1_adaccounts"];
      return json({ results: names.map((name) => ({ name })), next: null });
    }
    if (call.method === "POST" && call.url === QUERY_URL) {
      const { sql, mode } = JSON.parse(call.body ?? "{}") as { sql: string; mode: string };
      expect(mode).toBe("csv");
      sqls.push(sql);
      const accountId = /a\.account_id = '(\d+)'/.exec(sql)?.[1] ?? "";
      const wanted = sql.includes("adaccounts a")
        ? [options.currencyFor ? options.currencyFor(accountId, sql) : (options.currency ?? "account_id,currency\n")]
        : sql.includes(" AS active_ads")
        ? [options.activeAdsFor?.(accountId) ?? "account_id,active_ads\n"]
        : [options.insightsFor ? options.insightsFor(accountId, sql) : (options.insights ?? insightsCsv())].flat();
      const urls = wanted.map((content) => {
        counter += 1;
        const url = `${RESULT_BASE}/consulta-${counter}.csv?X-Goog-Signature=assinatura-ficticia`;
        files.set(url, content);
        return url;
      });
      return json({
        state: options.state ?? "SUCCEEDED",
        presigned_urls: urls,
        // `scanned: undefined` means "the platform said nothing": the key is left out of the answer.
        data_scanned_in_bytes: "scanned" in options ? options.scanned : 4096,
        execution_time_in_millis: 812,
        state_change_reason: "",
        ...options.queryExtra,
      });
    }
    if (call.method === "GET" && files.has(call.url)) {
      return new Response(files.get(call.url)! as BodyInit, { status: 200, headers: { "content-type": "text/csv" } });
    }
    return new Response("rota não prevista no teste", { status: 599 });
  }) as typeof fetch;
  return { fetchImpl, calls, sqls };
}

export function client(fake: Fake, extra: { maxScanBytes?: number; timeoutMs?: number; log?: string[] } = {}): NektAdsClient {
  return new NektAdsClient({
    apiKey: KEY,
    fetchImpl: fake.fetchImpl,
    maxScanBytes: extra.maxScanBytes,
    timeoutMs: extra.timeoutMs,
    log: (line) => extra.log?.push(line),
  });
}

export async function failureOf(promise: Promise<unknown>): Promise<AdsApiError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AdsApiError);
  return error as AdsApiError;
}

