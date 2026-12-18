import { inspect } from "node:util";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { AdsApiError, type AdsPlatformClient } from "@/ads";
import {
  allowedRequestUrl,
  assertAccountId,
  assertIdentifier,
  assertIsoDate,
  assertReadOnlySql,
  assertSourceSlug,
  buildCurrencySql,
  buildInsightsSql,
  CURRENCY_COLUMNS,
  INSIGHTS_COLUMNS,
  NektAdsClient,
  parseInstant,
  parseNektSource,
  resultLinkUrl,
} from "@/ads/nekt";
import {
  ACCOUNT,
  client,
  CONNECTOR_SECRET,
  DATASET,
  failureOf,
  fakeNekt,
  insightsCsv,
  json,
  KEY,
  OTHER_ACCOUNT,
  QUERY_URL,
  RESULT_BASE,
  SLUG,
  SOURCE_URL,
  TABLES_URL,
  sourceBody,
  type Fake,
} from "./nekt-fake";

describe("the closed list of requests", () => {
  it("allows the source and table reads, the query post and a result link on the storage host", () => {
    expect(allowedRequestUrl("GET", TABLES_URL).href).toBe(TABLES_URL);
    expect(allowedRequestUrl("GET", `${TABLES_URL}&page=2`).href).toBe(`${TABLES_URL}&page=2`);
    expect(allowedRequestUrl("GET", SOURCE_URL).href).toBe(SOURCE_URL);
    expect(allowedRequestUrl("POST", QUERY_URL).href).toBe(QUERY_URL);
    expect(allowedRequestUrl("GET", `${RESULT_BASE}/a.csv?X-Goog-Signature=abc&X-Goog-Expires=3600`).hostname).toBe(
      "storage.googleapis.com",
    );
    // An explicit default port and the capitals of a host name are the same address.
    expect(allowedRequestUrl("POST", "https://API.nekt.ai:443/api/v1/sql-query/").href).toBe(QUERY_URL);
  });

  it("refuses every other host, scheme, port, user, route and method", () => {
    const refused: [string, string][] = [
      // another host
      ["POST", "https://evil.example.test/api/v1/sql-query/"],
      ["POST", "https://api.nekt.ai.evil.example.test/api/v1/sql-query/"],
      ["POST", "https://api.nekt.ai@evil.example.test/api/v1/sql-query/"],
      ["POST", "https://evil.example.test\\@api.nekt.ai/api/v1/sql-query/"],
      ["POST", "https://app.nekt.ai/api/v1/sql-query/"],
      ["GET", "https://storage.googleapis.com.evil.example.test/x.csv"],
      ["GET", "https://evil.example.test/storage.googleapis.com/x.csv"],
      ["GET", "https://storage.googleapis.com@evil.example.test/x.csv"],
      ["GET", "https://sub.storage.googleapis.com/x.csv"],
      ["GET", "https://googleapis.com/x.csv"],
      ["GET", "https://storage.googleapis.com./x.csv"],
      // not https, or not plain
      ["POST", "http://api.nekt.ai/api/v1/sql-query/"],
      ["GET", "http://storage.googleapis.com/x.csv"],
      ["GET", "ftp://storage.googleapis.com/x.csv"],
      ["GET", "file:///etc/passwd"],
      ["GET", "javascript:alert(1)"],
      ["POST", "https://api.nekt.ai:8443/api/v1/sql-query/"],
      ["GET", "https://storage.googleapis.com:444/x.csv"],
      ["POST", "https://usuario:senha@api.nekt.ai/api/v1/sql-query/"],
      ["GET", "https://storage.googleapis.com/x.csv#fragmento"],
      // other routes of the platform, among them the writing ones
      ["GET", "https://api.nekt.ai/api/v1/sources/"],
      ["GET", `https://api.nekt.ai/api/v1/sources/${SLUG}/`],
      ["GET", `https://api.nekt.ai/api/v1/sources/${SLUG}/?expand[]=connector_config`],
      ["GET", `${SOURCE_URL}&limit=1`],
      ["GET", `https://api.nekt.ai/api/v1/sources/${SLUG}/run/?expand[]=output_layer&expand[]=last_run`],
      ["POST", `https://api.nekt.ai/api/v1/sources/${SLUG}/run/`],
      ["POST", `https://api.nekt.ai/api/v1/sources/${SLUG}/`],
      ["GET", "https://api.nekt.ai/api/v1/sources/a%2Fb/?expand[]=output_layer&expand[]=last_run"],
      ["GET", "https://api.nekt.ai/api/v1/sources/a b/?expand[]=output_layer&expand[]=last_run"],
      ["GET", "https://api.nekt.ai/api/v1/sources/a.b/?expand[]=output_layer&expand[]=last_run"],
      ["GET", "https://api.nekt.ai/api/v1/destinations/"],
      ["POST", "https://api.nekt.ai/api/v1/destinations/"],
      ["POST", "https://api.nekt.ai/api/v1/sql-query"],
      ["POST", "https://api.nekt.ai/api/v1/sql-query/?x=1"],
      ["POST", "https://api.nekt.ai/api/v1/sql-query/extra/"],
      ["GET", QUERY_URL],
      ["POST", TABLES_URL],
      ["DELETE", TABLES_URL],
      ["HEAD", TABLES_URL],
      ["GET", "https://api.nekt.ai/api/v1/tables/"],
      ["GET", TABLES_URL.replace("folder=42&", "")],
      ["GET", TABLES_URL.replace("42", "")],
      ["GET", TABLES_URL.replace("42", "42%26extra")],
      ["GET", TABLES_URL.replace("&page_size=100", "")],
      ["GET", TABLES_URL.replace("100", "1000")],
      ["GET", TABLES_URL.replace("tables/", "tables/42/")],
      ["GET", `${TABLES_URL}&folder=43`],
      ["GET", `${TABLES_URL}&expand[]=folder`],
      ["GET", `${TABLES_URL}&page=0`],
      ["GET", `${TABLES_URL}&page=2&page=3`],
      // methods that write or delete, on the routes that exist
      ["PUT", QUERY_URL],
      ["PATCH", SOURCE_URL],
      ["DELETE", SOURCE_URL],
      ["DELETE", QUERY_URL],
      ["HEAD", SOURCE_URL],
      ["POST", `${RESULT_BASE}/a.csv`],
      ["PUT", `${RESULT_BASE}/a.csv`],
      ["DELETE", `${RESULT_BASE}/a.csv`],
      // not even an address
      ["GET", "não é uma url"],
      ["GET", ""],
    ];
    for (const [method, url] of refused) {
      expect(() => allowedRequestUrl(method, url), `${method} ${url}`).toThrow("Requisição à Nekt fora da lista permitida.");
    }
  });

  it("takes a result link only from the storage host, not from the platform's own", () => {
    expect(resultLinkUrl(`${RESULT_BASE}/a.csv?X-Goog-Signature=abc`).hostname).toBe("storage.googleapis.com");
    // The list lets a source read through; a result link is never one.
    expect(() => resultLinkUrl(SOURCE_URL)).toThrow("fora da lista permitida");
    expect(() => resultLinkUrl("https://evil.example.test/a.csv")).toThrow("fora da lista permitida");
  });

  it("sends only listed requests, with redirects off and the key only to the platform", async () => {
    const fake = fakeNekt({ insights: insightsCsv(`${ACCOUNT},2026-12-09,10.50,100,5,2`) });
    await client(fake).fetchDailyInsights(ACCOUNT, "2026-12-09", "2026-12-09", SLUG);
    expect(fake.calls.map((call) => `${call.method} ${new URL(call.url).hostname}`)).toEqual([
      "GET api.nekt.ai",
      "GET api.nekt.ai",
      "POST api.nekt.ai",
      "GET storage.googleapis.com",
    ]);
    for (const call of fake.calls) {
      expect(call.init.redirect).toBe("error");
      expect(call.init.signal).toBeInstanceOf(AbortSignal);
      // Each request is one the list lets through, byte for byte.
      expect(() => allowedRequestUrl(call.method, call.url)).not.toThrow();
    }
    const [source, tables, query, result] = fake.calls;
    expect(source!.headers.get("x-api-key")).toBe(KEY);
    expect(source!.url).toBe(SOURCE_URL);
    expect(tables!.url).toBe(TABLES_URL);
    expect(tables!.headers.get("x-api-key")).toBe(KEY);
    expect(query!.headers.get("x-api-key")).toBe(KEY);
    expect(query!.headers.get("content-type")).toBe("application/json");
    // The result link is signed on its own: the key never goes to the storage host.
    expect(result!.headers.get("x-api-key")).toBeNull();
    expect([...result!.headers.keys()]).toEqual([]);
  });

  it("refuses a result link that points elsewhere, without ever requesting it", async () => {
    const hostile = [
      "https://evil.example.test/resultado.csv",
      "http://storage.googleapis.com/bucket/resultado.csv",
      "https://storage.googleapis.com.evil.example.test/bucket/resultado.csv",
      "https://storage.googleapis.com@evil.example.test/resultado.csv",
      SOURCE_URL,
      TABLES_URL,
      "https://api.nekt.ai/api/v1/sources/outra-fonte/run/",
      "file:///etc/passwd",
      "isso não é um link",
    ];
    for (const link of hostile) {
      const fake = fakeNekt({
        handler: (call) =>
          call.method === "POST"
            ? json({ state: "SUCCEEDED", presigned_urls: [link], data_scanned_in_bytes: 10 })
            : (undefined as unknown as Response),
      });
      const failure = await failureOf(client(fake).fetchDailyInsights(ACCOUNT, "2026-12-09", "2026-12-09", SLUG));
      expect(failure.message, link).toBe("Requisição à Nekt fora da lista permitida.");
      expect(failure.retryable).toBe(false);
      // The hostile link never left.
      expect(fake.calls.map((call) => call.method)).toEqual(["GET", "GET", "POST"]);
      expect(fake.calls.map((call) => call.url)).toEqual([SOURCE_URL, TABLES_URL, QUERY_URL]);
    }
  });
});

describe("validators and the SQL they protect", () => {
  const input = { dataset: DATASET, table: "facebook_ads_abc1_adsinsights", accountId: ACCOUNT, from: "2026-12-01", to: "2026-12-10" };

  it("builds a one-statement read that starts with SELECT and always filters by the account and the dates", () => {
    const sql = buildInsightsSql(input);
    expect(sql.startsWith("SELECT ")).toBe(true);
    expect(sql).not.toContain(";");
    expect(sql).toContain(`FROM \`${DATASET}\`.facebook_ads_abc1_adsinsights a`);
    expect(sql).toContain(`WHERE a.account_id = '${ACCOUNT}'`);
    expect(sql).toContain("a.date_start BETWEEN '2026-12-01' AND '2026-12-10'");
    expect(sql).toContain("GROUP BY a.account_id, a.date_start");
    // Spend is text in the table; the leads are summed inside the query, from the `lead` action only.
    expect(sql).toContain("SUM(SAFE_CAST(a.spend AS NUMERIC))");
    expect(sql).toContain("SUM((SELECT SUM(SAFE_CAST(x.value AS NUMERIC)) FROM UNNEST(a.actions) x WHERE x.action_type = 'lead'))");
    // The account filter is where the shared table is told whose rows to return.
    expect(buildCurrencySql({ dataset: DATASET, table: "facebook_ads_abc1_adaccounts", accountId: ACCOUNT })).toContain(
      `WHERE a.account_id = '${ACCOUNT}'`,
    );
  });

  it("aliases every column of a result as the reader expects it, so the column check and the query cannot drift apart", () => {
    const insights = buildInsightsSql(input);
    for (const column of INSIGHTS_COLUMNS) expect(insights, column).toMatch(new RegExp(`\\bAS ${column}\\b`));
    const currency = buildCurrencySql({ dataset: DATASET, table: "facebook_ads_abc1_adaccounts", accountId: ACCOUNT });
    for (const column of CURRENCY_COLUMNS) expect(currency, column).toMatch(new RegExp(`\\bAS ${column}\\b`));
  });

  it("refuses an identifier that is not lower-case letters, digits and underscore", () => {
    const hostile = [
      "",
      "x; DROP TABLE y",
      "x`; DROP TABLE y; --",
      "x` OR `1`=`1",
      "x' OR '1'='1",
      "x y",
      "x\ny",
      "x.y",
      "x-y",
      "X",
      "dataset_ÁÉ",
      "x/**/y",
      "x\u0000",
      "../x",
      "x$",
    ];
    for (const value of hostile) {
      expect(() => assertIdentifier(value), JSON.stringify(value)).toThrow("Nome de dataset ou de tabela inválido");
      expect(() => buildInsightsSql({ ...input, dataset: value })).toThrow(AdsApiError);
      expect(() => buildInsightsSql({ ...input, table: value })).toThrow(AdsApiError);
    }
    expect(assertIdentifier("facebook_ads_abc1_adsinsights")).toBe("facebook_ads_abc1_adsinsights");
    expect(() => assertIdentifier(42)).toThrow(AdsApiError);
    expect(() => assertIdentifier(null)).toThrow(AdsApiError);
  });

  it("refuses an account id that is not only digits", () => {
    for (const value of ["", "act_1000000000001", "1 OR 1=1", "1'; DROP TABLE x; --", "100 0", "-1", "1e3", "１２３", "1\n2", "0x10"]) {
      expect(() => assertAccountId(value), JSON.stringify(value)).toThrow("Conta de anúncio inválida.");
      expect(() => buildInsightsSql({ ...input, accountId: value })).toThrow(AdsApiError);
    }
    expect(assertAccountId("0001")).toBe("0001");
  });

  it("refuses a date that is not a real YYYY-MM-DD", () => {
    for (const value of [
      "",
      "2026-12-01'; DROP TABLE x; --",
      "2026-12-01' OR '1'='1",
      "20261201",
      "2026-12-1",
      "2026-13-01",
      "2026-00-10",
      "2026-02-30",
      "2026-12-32",
      "2026-12-01T00:00:00Z",
      " 2026-12-01",
      "2026/12/01",
    ]) {
      expect(() => assertIsoDate(value), JSON.stringify(value)).toThrow("Data inválida para a consulta.");
      expect(() => buildInsightsSql({ ...input, from: value })).toThrow(AdsApiError);
      expect(() => buildInsightsSql({ ...input, to: value })).toThrow(AdsApiError);
    }
    expect(assertIsoDate("2028-02-29")).toBe("2028-02-29");
    expect(() => assertIsoDate("2026-02-29")).toThrow(AdsApiError);
  });

  it("refuses a source slug that could change the request path", () => {
    for (const value of ["", "../sources", "a/b", "a b", "a?b", "a#b", "a%2Fb", "a.b", "a;b", "fônte", "a".repeat(101)]) {
      expect(() => assertSourceSlug(value), JSON.stringify(value)).toThrow("Fonte da Nekt inválida.");
    }
    expect(assertSourceSlug(SLUG)).toBe(SLUG);
  });

  it("lets only a SELECT or WITH of one statement out", () => {
    for (const sql of [
      "DELETE FROM t",
      "DROP TABLE t",
      "INSERT INTO t VALUES (1)",
      "UPDATE t SET a = 1",
      "MERGE t USING s ON TRUE WHEN MATCHED THEN DELETE",
      "CREATE TABLE t AS SELECT 1",
      "SELECT 1; DROP TABLE t",
      "SELECT 1;",
      "WITH a AS (SELECT 1) SELECT * FROM a; DELETE FROM t",
      " SELECT 1",
      "\nSELECT 1",
      "SELECTED 1",
      "-- SELECT\nDROP TABLE t",
      "",
    ]) {
      expect(() => assertReadOnlySql(sql), JSON.stringify(sql)).toThrow("Consulta recusada: só leitura é permitida.");
    }
    expect(assertReadOnlySql("SELECT 1")).toBe("SELECT 1");
    expect(assertReadOnlySql("select 1")).toBe("select 1");
    expect(assertReadOnlySql("WITH a AS (SELECT 1) SELECT * FROM a")).toBe("WITH a AS (SELECT 1) SELECT * FROM a");
  });

  it("never repeats a hostile value in its error", () => {
    const hostile = "x'; DROP TABLE segredo-xyz; --";
    for (const attempt of [
      () => assertIdentifier(hostile),
      () => assertAccountId(hostile),
      () => assertIsoDate(hostile),
      () => assertSourceSlug(hostile),
      () => buildInsightsSql({ ...input, dataset: hostile }),
    ]) {
      try {
        attempt();
        expect.unreachable();
      } catch (error) {
        expect((error as Error).message).not.toContain("segredo-xyz");
        expect((error as Error).message).not.toContain("DROP");
      }
    }
  });

  it("does not ask the network anything when an input is hostile", async () => {
    const fake = fakeNekt();
    const nekt = client(fake);
    await expect(nekt.fetchDailyInsights("1; DROP TABLE x", "2026-12-01", "2026-12-09", SLUG)).rejects.toThrow("Conta de anúncio inválida.");
    await expect(nekt.fetchDailyInsights(ACCOUNT, "2026-12-01'; --", "2026-12-09", SLUG)).rejects.toThrow("Data inválida");
    await expect(nekt.fetchCurrency("act_1", SLUG)).rejects.toThrow("Conta de anúncio inválida.");
    await expect(nekt.fetchDailyInsights(ACCOUNT, "2026-12-01", "2026-12-09", "../sources")).rejects.toThrow("Fonte da Nekt inválida.");
    await expect(nekt.fetchSource("a/b")).rejects.toThrow("Fonte da Nekt inválida.");
    await expect(nekt.fetchBalance("act_1")).rejects.toThrow("Conta de anúncio inválida.");
    expect(fake.calls).toEqual([]);
  });

  it("stops at a hostile dataset or table prefix that the platform itself returned", async () => {
    for (const body of [
      sourceBody({ output_layer: { database_name: "x`; DROP TABLE y; --" } }),
      sourceBody({ output_layer: { database_name: "Dataset-Com-Maiúsculas" } }),
      sourceBody({ table_prefix: "facebook_ads_abc1`; DROP TABLE y; --" }),
      sourceBody({ table_prefix: "Facebook_Ads_" }),
      sourceBody({ table_prefix: "a b" }),
    ]) {
      const fake = fakeNekt({ source: body });
      const failure = await failureOf(client(fake).fetchDailyInsights(ACCOUNT, "2026-12-01", "2026-12-09", SLUG));
      expect(failure.message).toBe("Nome de dataset ou de tabela inválido na fonte da Nekt.");
      // Only the source was read; no query left.
      expect(fake.calls.map((call) => call.method)).toEqual(["GET"]);
      expect(fake.sqls).toEqual([]);
    }
  });
});

describe("the source", () => {
  it("reads where the tables live and how the last sync went, and nothing from the connector", async () => {
    const lines: string[] = [];
    const originalLog = console.log;
    console.log = (...args: unknown[]) => lines.push(args.map(String).join(" "));
    try {
      const fake = fakeNekt();
      const source = await client(fake).fetchSource(SLUG);
      expect(source).toEqual({
        slug: SLUG,
        tablePrefix: "facebook_ads_abc1_",
        outputFolder: "42",
        datasetName: DATASET,
        status: "idle",
        active: true,
        lastRun: {
          status: "success",
          startedAt: new Date("2026-12-11T06:00:02.100-03:00"),
          endedAt: new Date("2026-12-11T06:05:28.384-03:00"),
        },
      });
      // The connector record came in the answer and went nowhere.
      expect(JSON.stringify(source)).not.toContain(CONNECTOR_SECRET);
      expect(JSON.stringify(source)).not.toContain("connector");
      expect(inspect(source, { depth: 10 })).not.toContain(CONNECTOR_SECRET);
      expect(lines.join("\n")).not.toContain(CONNECTOR_SECRET);
    } finally {
      console.log = originalLog;
    }
  });

  it("asks once per slug and keeps the answer for the round", async () => {
    const fake = fakeNekt({ currency: `account_id,currency\n${ACCOUNT},BRL\n` });
    const nekt = client(fake);
    await nekt.fetchSource(SLUG);
    await nekt.fetchSource(SLUG);
    await nekt.fetchCurrency(ACCOUNT, SLUG);
    await nekt.fetchDailyInsights(ACCOUNT, "2026-12-09", "2026-12-09", SLUG);
    expect(fake.calls.filter((call) => call.url.includes("/sources/"))).toHaveLength(1);
    // The source finished its sync today: asking for a refresh is no new question (only a sync that was still
    // running or queued is asked again — see the tests of the second look below).
    await nekt.fetchSource(SLUG, { refresh: true });
    expect(fake.calls.filter((call) => call.url.includes("/sources/"))).toHaveLength(1);
    await nekt.fetchSource("facebook-ads-XyZ9");
    expect(fake.calls.filter((call) => call.url.includes("/sources/"))).toHaveLength(2);
    expect(fake.calls.at(-1)!.url).toContain("/sources/facebook-ads-XyZ9/");
  });

  it("answers concurrent reads of one slug with one request", async () => {
    const fake = fakeNekt();
    const nekt = client(fake);
    const [a, b] = await Promise.all([nekt.fetchSource(SLUG), nekt.fetchSource(SLUG)]);
    expect(a).toBe(b);
    expect(fake.calls).toHaveLength(1);
  });

  it("keeps the failure of a source for the round: every account that shares it gets it without another request", async () => {
    const answers: [string, () => Response][] = [
      ["429", () => json({}, { status: 429 })],
      ["503", () => json({}, { status: 503 })],
      ["401", () => json({}, { status: 401 })],
      ["404", () => json({}, { status: 404 })],
      ["corpo que não é JSON", () => new Response("não é json", { status: 200 })],
      ["resposta sem o prefixo das tabelas", () => json({ output_layer: { database_name: DATASET } })],
    ];
    for (const [name, answer] of answers) {
      const fake = fakeNekt({ source: answer });
      const nekt = client(fake);
      const failures: AdsApiError[] = [];
      for (const account of [ACCOUNT, OTHER_ACCOUNT, "1000000000003"]) {
        failures.push(await failureOf(nekt.fetchCurrency(account, SLUG)));
        failures.push(await failureOf(nekt.fetchDailyInsights(account, "2026-12-08", "2026-12-09", SLUG)));
      }
      // One request in all, and the same failure for everyone (no query ran either: the source never resolved).
      expect(fake.calls, name).toHaveLength(1);
      expect(new Set(failures.map((failure) => failure.message)).size, name).toBe(1);
      expect(fake.sqls, name).toEqual([]);
    }
  });

  it("keeps the failure of a network that broke, too, instead of waiting for the timeout once per account", async () => {
    let requests = 0;
    const fake = fakeNekt({
      handler: () => {
        requests += 1;
        throw new Error(`sem rede ${KEY}`);
      },
    });
    const nekt = client(fake);
    const failures = [];
    for (const account of [ACCOUNT, OTHER_ACCOUNT, "1000000000003"]) failures.push(await failureOf(nekt.fetchCurrency(account, SLUG)));
    expect(requests).toBe(1);
    expect(failures.map((failure) => [failure.message, failure.retryable])).toEqual(
      Array(3).fill(["Não foi possível falar com a Nekt.", true]),
    );
  });

  it("answers concurrent reads of a failing slug with one request and one failure", async () => {
    const fake = fakeNekt({ source: () => json({}, { status: 429 }) });
    const nekt = client(fake);
    const results = await Promise.allSettled([nekt.fetchSource(SLUG), nekt.fetchSource(SLUG), nekt.fetchSource(SLUG)]);
    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected", "rejected"]);
    expect(fake.calls).toHaveLength(1);
  });

  it("does not ask again for a source that failed, not even when told to refresh: the failure holds until the round ends", async () => {
    const fake = fakeNekt({ source: () => json({}, { status: 429 }) });
    const nekt = client(fake);
    const first = await failureOf(nekt.fetchSource(SLUG));
    const refreshed = await failureOf(nekt.fetchSource(SLUG, { refresh: true }));
    expect(refreshed).toBe(first);
    expect(fake.calls).toHaveLength(1);
    // A source it has never asked about is a first read, whatever the flag says; the failure of one is not the other's.
    const other = await failureOf(nekt.fetchSource("facebook-ads-XyZ9", { refresh: true }));
    expect(other.message).toBe(first.message);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1]!.url).toContain("/sources/facebook-ads-XyZ9/");
  });

  it("rereads only a source whose sync was still running or queued, when told to refresh — and keeps that answer after", async () => {
    const syncing: [string, Record<string, unknown>][] = [
      ["última execução rodando", { last_run: { status: "running", started_at: "2026-12-11T06:00:02-03:00", ended_at: null } }],
      ["última execução na fila", { last_run: { status: "queued", started_at: null, ended_at: null } }],
      ["fonte rodando", { status: "running" }],
      ["fonte na fila", { status: "queued" }],
    ];
    for (const [name, overrides] of syncing) {
      let answers = 0;
      const fake = fakeNekt({ source: () => json(answers++ === 0 ? sourceBody(overrides) : sourceBody()) });
      const nekt = client(fake);
      await nekt.fetchSource(SLUG);
      // Without the flag the kept answer is the answer, however many accounts ask.
      await nekt.fetchSource(SLUG);
      expect(fake.calls, name).toHaveLength(1);
      // The explicit second look is the one reread that is allowed.
      const second = await nekt.fetchSource(SLUG, { refresh: true });
      expect(fake.calls, name).toHaveLength(2);
      expect(second.lastRun?.status, name).toBe("success");
      // And what it found is final for the round: a source that finished is not asked about again.
      await nekt.fetchSource(SLUG, { refresh: true });
      await nekt.fetchSource(SLUG);
      expect(fake.calls, name).toHaveLength(2);
    }
  });

  it("keeps a failure of the second look too, so the accounts after the first one do not ask again either", async () => {
    let answers = 0;
    const fake = fakeNekt({
      source: () => json(answers++ === 0 ? sourceBody({ last_run: { status: "running", started_at: "2026-12-11T06:00:02-03:00", ended_at: null } }) : {}, answers === 1 ? {} : { status: 429 }),
    });
    const nekt = client(fake);
    expect((await nekt.fetchSource(SLUG)).lastRun?.status).toBe("running");
    const second = await failureOf(nekt.fetchSource(SLUG, { refresh: true }));
    expect(second.retryable).toBe(true);
    expect(fake.calls).toHaveLength(2);
    // The next account asks without the flag, and a refresh is no longer a source that was syncing: no third request.
    expect(await failureOf(nekt.fetchSource(SLUG))).toBe(second);
    expect(await failureOf(nekt.fetchSource(SLUG, { refresh: true }))).toBe(second);
    expect(fake.calls).toHaveLength(2);
  });

  it("does not reread a source that already finished its sync, whatever its answer says, when told to refresh", async () => {
    const finished: [string, Record<string, unknown>][] = [
      ["sincronizou hoje", {}],
      ["sincronizou ontem", { last_run: { status: "success", ended_at: "2026-12-10T06:05:00-03:00" } }],
      ["última execução falhou", { last_run: { status: "failed", ended_at: "2026-12-11T06:05:00-03:00" } }],
      ["nunca rodou", { last_run: null }],
      ["inativa, mesmo com execução rodando", { active: false, last_run: { status: "running", started_at: "2026-12-11T06:00:02-03:00" } }],
      ["inativa pelo status", { status: "inactive" }],
    ];
    for (const [name, overrides] of finished) {
      const fake = fakeNekt({ source: sourceBody(overrides) });
      const nekt = client(fake);
      const kept = await nekt.fetchSource(SLUG);
      expect(await nekt.fetchSource(SLUG, { refresh: true }), name).toBe(kept);
      expect(fake.calls, name).toHaveLength(1);
    }
  });

  it("parses the instants with microseconds and any offset, and refuses a time with no offset", () => {
    expect(parseInstant("2026-12-11T06:05:28.384000-03:00")).toEqual(new Date("2026-12-11T09:05:28.384Z"));
    expect(parseInstant("2026-12-11T09:05:28Z")).toEqual(new Date("2026-12-11T09:05:28.000Z"));
    expect(parseInstant("2026-12-11T09:05:28.5+00:00")).toEqual(new Date("2026-12-11T09:05:28.500Z"));
    expect(parseInstant("2026-12-11T06:05:28-0300")).toEqual(new Date("2026-12-11T09:05:28.000Z"));
    expect(parseInstant("2026-12-11T06:05:28")).toBeNull();
    expect(parseInstant("2026-12-11")).toBeNull();
    expect(parseInstant("ontem")).toBeNull();
    expect(parseInstant("2026-13-45T25:61:61Z")).toBeNull();
    expect(parseInstant(null)).toBeNull();
    expect(parseInstant(1796000000)).toBeNull();
  });

  it("reads a source that never ran, is switched off, or has a status in capitals", () => {
    expect(parseNektSource(SLUG, sourceBody({ last_run: null })).lastRun).toBeNull();
    expect(parseNektSource(SLUG, sourceBody({ last_run: undefined })).lastRun).toBeNull();
    expect(parseNektSource(SLUG, sourceBody({ active: false })).active).toBe(false);
    expect(parseNektSource(SLUG, sourceBody({ active: undefined })).active).toBe(true);
    expect(parseNektSource(SLUG, sourceBody({ status: "INACTIVE" })).status).toBe("inactive");
    expect(parseNektSource(SLUG, sourceBody({ last_run: { status: "Partial_Success", ended_at: null } })).lastRun).toEqual({
      status: "partial_success",
      startedAt: null,
      endedAt: null,
    });
  });

  it("refuses an answer that lacks what the queries need", () => {
    for (const body of [
      null,
      "texto",
      [],
      {},
      sourceBody({ table_prefix: undefined }),
      sourceBody({ table_prefix: "" }),
      sourceBody({ output_folder: undefined }),
      sourceBody({ output_folder: "42&extra=1" }),
      sourceBody({ output_layer: undefined }),
      sourceBody({ output_layer: 7 }),
      sourceBody({ output_layer: { database_name: "" } }),
      sourceBody({ last_run: "um-id-solto" }),
      sourceBody({ last_run: { started_at: null } }),
    ]) {
      expect(() => parseNektSource(SLUG, body), JSON.stringify(body)).toThrow(AdsApiError);
    }
  });
});

describe("fetchCurrency", () => {
  it("reports assumed BRL without a query only when the accounts table is absent", async () => {
    const fake = fakeNekt({ tables: ["facebook_ads_abc1_adsinsights", "escola_x_adaccounts"] });
    const log: string[] = [];
    expect(await client(fake, { log }).fetchCurrency(ACCOUNT, SLUG)).toEqual({ code: "BRL", assumed: true });
    expect(fake.sqls).toEqual([]);
    expect(log).toEqual(["nekt adaccounts ausente: moeda presumida BRL"]);
  });

  it("reads the currency of the account from the accounts table of its source, filtered by the account", async () => {
    const fake = fakeNekt({ currency: `account_id,currency\n${ACCOUNT},BRL\n` });
    expect(await client(fake).fetchCurrency(ACCOUNT, SLUG)).toEqual({ code: "BRL", assumed: false });
    expect(fake.sqls).toHaveLength(1);
    expect(fake.sqls[0]).toContain(`\`${DATASET}\`.facebook_ads_abc1_adaccounts`);
    expect(fake.sqls[0]).toContain(`a.account_id = '${ACCOUNT}'`);
    expect(fake.sqls[0]).not.toMatch(/balance|amount_spent|spend_cap/);
  });

  it("ignores the other accounts the Meta login sees", async () => {
    const fake = fakeNekt({ currency: `account_id,currency\n${OTHER_ACCOUNT},USD\n${ACCOUNT},brl\n1000000000003,EUR\n` });
    expect(await client(fake).fetchCurrency(ACCOUNT, SLUG)).toEqual({ code: "BRL", assumed: false });
    // A table with only other accounts' rows says nothing about this one.
    const strangers = fakeNekt({ currency: `account_id,currency\n${OTHER_ACCOUNT},USD\n` });
    expect((await failureOf(client(strangers).fetchCurrency(ACCOUNT, SLUG))).message).toBe("Conta não encontrada na fonte da Nekt.");
    const empty = fakeNekt({ currency: "account_id,currency\n" });
    expect((await failureOf(client(empty).fetchCurrency(ACCOUNT, SLUG))).message).toBe("Conta não encontrada na fonte da Nekt.");
  });

  it("refuses an account that reports two currencies, or none", async () => {
    const two = fakeNekt({ currency: `account_id,currency\n${ACCOUNT},BRL\n${ACCOUNT},USD\n` });
    expect((await failureOf(client(two).fetchCurrency(ACCOUNT, SLUG))).message).toBe("Moeda da conta ambígua na fonte da Nekt.");
    const blank = fakeNekt({ currency: `account_id,currency\n${ACCOUNT},\n` });
    expect((await failureOf(client(blank).fetchCurrency(ACCOUNT, SLUG))).message).toBe("Resposta da Nekt inválida (moeda).");
  });
});

describe("the tables of a source", () => {
  it.each(["facebook_ads_abc1", "facebook_ads_abc1_"])("prefers literal names for prefix %s", async (prefix) => {
    const fake = fakeNekt({
      source: sourceBody({ table_prefix: prefix }),
      tables: [`${prefix}_adaccounts`, `${prefix}_adsinsights`, `${prefix}adaccounts`, `${prefix}adsinsights`],
      currency: `account_id,currency\n${ACCOUNT},BRL\n`,
    });
    const nekt = client(fake);
    await nekt.fetchCurrency(ACCOUNT, SLUG);
    await nekt.fetchDailyInsights(ACCOUNT, "2026-12-09", "2026-12-09", SLUG);
    expect(fake.sqls[0]).toContain(`\`${DATASET}\`.${prefix}adaccounts a`);
    expect(fake.sqls[1]).toContain(`\`${DATASET}\`.${prefix}adsinsights a`);
  });

  it("uses an extra underscore only when the literal table is absent", async () => {
    const fake = fakeNekt({
      source: sourceBody({ table_prefix: "facebook_ads_abc1", output_folder: { id: 53 } }),
      currency: `account_id,currency\n${ACCOUNT},BRL\n`,
    });
    const nekt = client(fake);
    await nekt.fetchCurrency(ACCOUNT, SLUG);
    await nekt.fetchDailyInsights(ACCOUNT, "2026-12-09", "2026-12-09", SLUG);
    expect(fake.calls[1]!.url).toBe(TABLES_URL.replace("42", "53"));
    expect(fake.sqls[0]).toContain(".facebook_ads_abc1_adaccounts a");
    expect(fake.sqls[1]).toContain(".facebook_ads_abc1_adsinsights a");
  });

  it("caches separately by source and starts a new listing next round", async () => {
    const fake = fakeNekt({
      source: (slug) => json(sourceBody({ output_folder: slug === SLUG ? 42 : 53 })),
      tables: (folder) => json({ results: [{ name: folder === "42" ? "facebook_ads_abc1_adsinsights" : "facebook_ads_abc1__adsinsights" }], next: null }),
    });
    const first = client(fake);
    await first.fetchDailyInsights(ACCOUNT, "2026-12-09", "2026-12-09", SLUG);
    await first.fetchDailyInsights(OTHER_ACCOUNT, "2026-12-09", "2026-12-09", "escola_x");
    await client(fake).fetchDailyInsights(ACCOUNT, "2026-12-09", "2026-12-09", SLUG);
    expect(fake.calls.filter((call) => call.url.includes("/tables/")).map((call) => call.url)).toEqual([
      TABLES_URL, TABLES_URL.replace("42", "53"), TABLES_URL,
    ]);
    expect(fake.sqls[1]).toContain(".facebook_ads_abc1__adsinsights a");
  });

  it("keeps a failed listing and never interprets an incomplete page as an absent stream", async () => {
    for (const fail of [
      () => json({}, { status: 429 }),
      () => json({ results: [{ name: "facebook_ads_abc1_adsinsights" }] }),
      () => json({ results: [{ name: "facebook_ads_abc1_adsinsights" }, {}], next: null }),
    ]) {
      const fake = fakeNekt({ tables: fail });
      const nekt = client(fake);
      const error = await failureOf(nekt.fetchCurrency(ACCOUNT, SLUG));
      expect(await failureOf(nekt.fetchCurrency(OTHER_ACCOUNT, SLUG))).toBe(error);
      expect(fake.calls.map((call) => call.url)).toEqual([SOURCE_URL, TABLES_URL]);
    }
  });
});

describe("fetchDailyInsights", () => {
  it("returns the day rows, with spend in cents and leads when the table has them", async () => {
    const fake = fakeNekt({
      insights: insightsCsv(`${ACCOUNT},2026-12-08,123.45,1000,42,7`, `${ACCOUNT},2026-12-09,0.1,0,0,0`, `${ACCOUNT},2026-12-10,1234567.89,9000,300,`),
    });
    const rows = await client(fake).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-10", SLUG);
    expect(rows).toEqual([
      { day: "2026-12-08", spendCents: 12345, impressions: 1000, clicks: 42, leads: 7 },
      { day: "2026-12-09", spendCents: 10, impressions: 0, clicks: 0, leads: 0 },
      { day: "2026-12-10", spendCents: 123456789, impressions: 9000, clicks: 300, leads: null },
    ]);
    expect(fake.sqls[0]).toContain("a.date_start BETWEEN '2026-12-08' AND '2026-12-10'");
    expect(fake.sqls[0]).toContain(`\`${DATASET}\`.facebook_ads_abc1_adsinsights a`);
  });

  it("tells a day without a lead action (null) from a day with zero leads", async () => {
    const fake = fakeNekt({ insights: insightsCsv(`${ACCOUNT},2026-12-08,10,1,1,`, `${ACCOUNT},2026-12-09,10,1,1,0`) });
    const [noAction, zero] = await client(fake).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-09", SLUG);
    expect(noAction!.leads).toBeNull();
    expect(zero!.leads).toBe(0);
    expect(zero!.leads).not.toBeNull();
  });

  it("does not let a stranger's rows into the total, whatever the shared table returned", async () => {
    const fake = fakeNekt({
      insights: insightsCsv(
        `${OTHER_ACCOUNT},2026-12-08,999.99,9999,999,99`,
        `${ACCOUNT},2026-12-08,10.00,100,10,1`,
        `${OTHER_ACCOUNT},2026-12-09,888.88,8888,888,88`,
        `${ACCOUNT},2026-12-09,20.00,200,20,2`,
        // a stranger's row with a value that would make a careless reader fail
        `1000000000003,2026-12-09,não-é-número,x,y,z`,
        `,2026-12-09,5,5,5,5`,
      ),
    });
    const rows = await client(fake).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-09", SLUG);
    expect(rows).toEqual([
      { day: "2026-12-08", spendCents: 1000, impressions: 100, clicks: 10, leads: 1 },
      { day: "2026-12-09", spendCents: 2000, impressions: 200, clicks: 20, leads: 2 },
    ]);
    expect(rows.reduce((sum, row) => sum + row.spendCents, 0)).toBe(3000);
    // And the query itself was asked for this account only.
    expect(fake.sqls[0]).toContain(`WHERE a.account_id = '${ACCOUNT}'`);
    expect(fake.sqls[0]).not.toContain(OTHER_ACCOUNT);
  });

  it("filters every query by the account it was asked for", async () => {
    const fake = fakeNekt();
    const nekt = client(fake);
    for (const account of [ACCOUNT, OTHER_ACCOUNT, "1000000000003"]) {
      await nekt.fetchDailyInsights(account, "2026-12-01", "2026-12-10", SLUG);
      await nekt.fetchCurrency(account, SLUG).catch(() => undefined);
    }
    expect(fake.sqls).toHaveLength(6);
    for (const [index, account] of [ACCOUNT, OTHER_ACCOUNT, "1000000000003"].entries()) {
      for (const sql of fake.sqls.slice(index * 2, index * 2 + 2)) {
        expect(sql).toContain(`WHERE a.account_id = '${account}'`);
        expect(sql.match(/account_id = '/g)).toHaveLength(1);
      }
    }
  });

  it("reads CSV with quotes around every cell, commas, doubled quotes and blank lines", async () => {
    const quoted = [
      '"account_id","day","spend","impressions","clicks","leads"',
      "",
      `"${ACCOUNT}","2026-12-08","1,000.50","10","1",""`.replace('"1,000.50"', '"100.50"'),
      "",
      `"${ACCOUNT}","2026-12-09","20.00","20","2","3"`,
      "",
    ].join("\r\n");
    const fake = fakeNekt({ insights: quoted });
    const rows = await client(fake).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-09", SLUG);
    expect(rows).toEqual([
      { day: "2026-12-08", spendCents: 10050, impressions: 10, clicks: 1, leads: null },
      { day: "2026-12-09", spendCents: 2000, impressions: 20, clicks: 2, leads: 3 },
    ]);
  });

  it("accepts a gzipped result file", async () => {
    const compressed = gzipSync(new TextEncoder().encode(insightsCsv(`${ACCOUNT},2026-12-08,10.00,100,10,1`)));
    const fake = fakeNekt({ insights: compressed });
    expect(await client(fake).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-08", SLUG)).toEqual([
      { day: "2026-12-08", spendCents: 1000, impressions: 100, clicks: 10, leads: 1 },
    ]);
  });

  it("joins a result split in several files, and refuses files whose columns differ", async () => {
    const parts = [
      insightsCsv(`${ACCOUNT},2026-12-08,10.00,100,10,1`),
      insightsCsv(`${ACCOUNT},2026-12-09,20.00,200,20,2`),
    ];
    const fake = fakeNekt({ insights: parts });
    expect((await client(fake).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-09", SLUG)).map((row) => row.day)).toEqual([
      "2026-12-08",
      "2026-12-09",
    ]);
    const different = fakeNekt({ insights: [parts[0]!, "account_id,day,spend\nx,2026-12-09,1\n"] });
    expect((await failureOf(client(different).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-09", SLUG))).message).toBe(
      "Resposta da Nekt inválida (CSV).",
    );
  });

  it("returns nothing for a result with no rows, with no files, or for a range that is backwards", async () => {
    expect(await client(fakeNekt({ insights: insightsCsv() })).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-09", SLUG)).toEqual([]);
    const noFiles = fakeNekt({ queryExtra: { presigned_urls: [] } });
    expect(await client(noFiles).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-09", SLUG)).toEqual([]);
    const backwards = fakeNekt();
    expect(await client(backwards).fetchDailyInsights(ACCOUNT, "2026-12-09", "2026-12-08", SLUG)).toEqual([]);
    expect(backwards.calls).toEqual([]);
  });

  describe("the columns of a result file", () => {
    const row = `${ACCOUNT},2026-12-08,10.00,100,10,1`;
    const read = (fake: Fake) => client(fake).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-09", SLUG);

    it("refuses a file whose header lacks a column the query selects, instead of reading every row as a stranger's", async () => {
      // A renamed or missing column would make every row look like another account's and the result "empty":
      // the caller would then clear the stored days of the range. It is a failure, and the message is static.
      const wrongHeaders: [string, string, string][] = [
        ["account no lugar de account_id", "account,day,spend,impressions,clicks,leads", row],
        ["date no lugar de day", "account_id,date,spend,impressions,clicks,leads", row],
        ["sem spend", "account_id,day,impressions,clicks,leads", `${ACCOUNT},2026-12-08,100,10,1`],
        ["sem leads", "account_id,day,spend,impressions,clicks", `${ACCOUNT},2026-12-08,10.00,100,10`],
        ["maiúsculas", "Account_ID,Day,Spend,Impressions,Clicks,Leads", row],
        ["a primeira linha de dados no lugar do cabeçalho", row, row],
      ];
      for (const [name, header, line] of wrongHeaders) {
        const fake = fakeNekt({ insights: `${header}\n${line}\n` });
        const failure = await failureOf(read(fake));
        expect(failure.message, name).toMatch(/^Resposta da Nekt inválida \(coluna (account_id|day|spend|impressions|clicks|leads) ausente\)\.$/);
        expect(failure.retryable, name).toBe(false);
      }
    });

    it("refuses a wrong header even when the file has no rows, and names the first column that is missing", async () => {
      const failure = await failureOf(read(fakeNekt({ insights: "account,day,spend,impressions,clicks,leads\n" })));
      expect(failure.message).toBe("Resposta da Nekt inválida (coluna account_id ausente).");
      // The wrong name the platform sent is not repeated: the text comes from the columns this client asks for.
      expect(failure.message).not.toContain("account,");
    });

    it("refuses the result when any one file of it has the wrong header, even after a good one", async () => {
      const good = insightsCsv(row);
      const bad = "account,day,spend,impressions,clicks,leads\n" + `${ACCOUNT},2026-12-09,20.00,200,20,2\n`;
      const failure = await failureOf(read(fakeNekt({ insights: [good, bad] })));
      expect(failure.message).toBe("Resposta da Nekt inválida (CSV).");
      const onlyBad = await failureOf(read(fakeNekt({ insights: [bad, good] })));
      expect(onlyBad.message).toBe("Resposta da Nekt inválida (coluna account_id ausente).");
    });

    it("accepts extra columns and any column order, because the rows are read by name", async () => {
      const csv = `leads,clicks,extra,impressions,spend,day,account_id\n1,10,x,100,10.00,2026-12-08,${ACCOUNT}\n`;
      expect(await read(fakeNekt({ insights: csv }))).toEqual([{ day: "2026-12-08", spendCents: 1000, impressions: 100, clicks: 10, leads: 1 }]);
    });

    it("checks the columns of the currency read too", async () => {
      const fake = fakeNekt({ currency: `account,currency\n${ACCOUNT},BRL\n` });
      expect((await failureOf(client(fake).fetchCurrency(ACCOUNT, SLUG))).message).toBe("Resposta da Nekt inválida (coluna account_id ausente).");
      const noCurrency = fakeNekt({ currency: `account_id,moeda\n${ACCOUNT},BRL\n` });
      expect((await failureOf(client(noCurrency).fetchCurrency(ACCOUNT, SLUG))).message).toBe("Resposta da Nekt inválida (coluna currency ausente).");
    });

    // The explicit decision about an empty file. The query always names its columns, and the platform says each
    // result file is a CSV with its header: a file with no header at all (no bytes, or only blank lines) is not a
    // valid export of this query, so it can never be read as "no rows" — that reading would clear the stored days.
    // What does mean "no rows" is a result with no files at all, or with a header and no data lines.
    it("does not read a file with no header at all as a result with no rows", async () => {
      for (const [name, content] of [
        ["arquivo de zero bytes", ""],
        ["só linhas em branco", "\n\r\n\n"],
        ["zero bytes compactado", gzipSync(new Uint8Array(0))],
      ] as const) {
        const failure = await failureOf(read(fakeNekt({ insights: content })));
        expect(failure.message, name).toBe("Resposta da Nekt inválida (arquivo sem cabeçalho).");
        expect(failure.retryable, name).toBe(false);
      }
      const noCurrency = await failureOf(client(fakeNekt({ currency: "" })).fetchCurrency(ACCOUNT, SLUG));
      expect(noCurrency.message).toBe("Resposta da Nekt inválida (arquivo sem cabeçalho).");
    });

    it("reads a result with a header and no data lines, or with no files at all, as no rows", async () => {
      // What the platform really answers for a range with no spend: a file with the header and nothing else.
      expect(await read(fakeNekt({ insights: insightsCsv() }))).toEqual([]);
      expect(await read(fakeNekt({ queryExtra: { presigned_urls: [] } }))).toEqual([]);
      // However the header-only file is dressed (CRLF, quotes around the names, gzip), and however many parts there are.
      const quoted = '"account_id","day","spend","impressions","clicks","leads"\r\n';
      expect(await read(fakeNekt({ insights: quoted }))).toEqual([]);
      expect(await read(fakeNekt({ insights: gzipSync(new TextEncoder().encode(insightsCsv())) }))).toEqual([]);
      expect(await read(fakeNekt({ insights: [insightsCsv(), insightsCsv(), quoted] }))).toEqual([]);
      // A part with a header and no rows next to a part with rows is an ordinary split: it adds nothing, and fails nothing.
      expect(await read(fakeNekt({ insights: [insightsCsv(), insightsCsv(row)] }))).toEqual([
        { day: "2026-12-08", spendCents: 1000, impressions: 100, clicks: 10, leads: 1 },
      ]);
    });

    // Every part of a result is a CSV with its own header. A part with none is not an export of this query, and
    // it does not matter what the other parts hold: set beside a part that has only the header, the result would
    // read as "no rows" and the caller would clear the stored days of the range.
    const HEADERLESS_PARTS: [string, string | Uint8Array][] = [
      ["zero bytes", ""],
      ["só linhas em branco", "\n\r\n\n"],
      ["zero bytes compactado", gzipSync(new Uint8Array(0))],
    ];

    it("refuses a part with no header even when another part has one, wherever it sits", async () => {
      const good = insightsCsv(row);
      const headerOnly = insightsCsv();
      for (const [name, empty] of HEADERLESS_PARTS) {
        const arrangements: [string, (string | Uint8Array)[]][] = [
          ["antes de uma parte boa", [empty, good]],
          ["depois de uma parte boa", [good, empty]],
          ["entre duas partes boas", [good, empty, insightsCsv(`${ACCOUNT},2026-12-09,20.00,200,20,2`)]],
          ["depois de uma parte só com o cabeçalho", [headerOnly, empty]],
          ["antes de uma parte só com o cabeçalho", [empty, headerOnly]],
        ];
        for (const [where, parts] of arrangements) {
          const failure = await failureOf(read(fakeNekt({ insights: parts })));
          expect(failure.message, `${name}, ${where}`).toBe("Resposta da Nekt inválida (arquivo sem cabeçalho).");
          expect(failure.retryable, `${name}, ${where}`).toBe(false);
        }
      }
    });

    it("refuses the parts of a result whose headers are not the same, compared column by column", async () => {
      const good = insightsCsv(row);
      const reordered = "account_id,spend,day,impressions,clicks,leads\n" + `${ACCOUNT},20.00,2026-12-09,200,20,2\n`;
      const withExtra = "account_id,day,spend,impressions,clicks,leads,extra\n" + `${ACCOUNT},2026-12-09,20.00,200,20,2,x\n`;
      for (const parts of [[good, reordered], [reordered, good], [good, withExtra], [withExtra, good], [good, good, reordered]]) {
        const failure = await failureOf(read(fakeNekt({ insights: parts })));
        expect(failure.message).toBe("Resposta da Nekt inválida (CSV).");
        expect(failure.retryable).toBe(false);
      }
    });

    describe("the names of the columns", () => {
      const REQUIRED = INSIGHTS_COLUMNS.join(",");
      const dataRow = `${ACCOUNT},2026-12-08,10.00,100,10,1`;
      const fail = (insights: string | (string | Uint8Array)[]) => failureOf(read(fakeNekt({ insights })));

      it("refuses a quoted column name with a line break, wherever it hides", async () => {
        // The break at an end of a required name is not trimmed away into a name that passes.
        for (const [name, header] of [
          ["quebra no fim do nome de uma coluna obrigatória", 'account_id,"day\n",spend,impressions,clicks,leads'],
          ["quebra no começo do nome de uma coluna obrigatória", 'account_id,"\nday",spend,impressions,clicks,leads'],
          ["CRLF no fim do nome de uma coluna obrigatória", 'account_id,"day\r\n",spend,impressions,clicks,leads'],
          ["quebra no meio do nome de uma coluna obrigatória", 'account_id,"da\ny",spend,impressions,clicks,leads'],
        ] as const) {
          const failure = await fail(`${header}\n${dataRow}\n`);
          expect(failure.message, name).toMatch(/^Resposta da Nekt inválida \(coluna (account_id|day) ausente\)\.$/);
          expect(failure.retryable, name).toBe(false);
        }
        // An extra column is not exempt: every name of the header is checked, the ones the query did not ask for too.
        const extra = await fail(`${REQUIRED},"extra\ncoluna"\n${dataRow},x\n`);
        expect(extra.message).toBe("Resposta da Nekt inválida (nome de coluna).");
        expect(extra.retryable).toBe(false);
      });

      it("refuses a part whose header reads like the first one only when the line breaks of its names are joined", async () => {
        // "account_id\nday" is ONE column of this part (it has five, the first has six). Joined with line breaks the
        // header reads as the first part's, so the part used to be accepted without its columns being looked at: no
        // row of it had an `account_id`, all were dropped as another account's, and a result whose other part held
        // only the header read as "no rows" — the stored days of the range cleared.
        const disguised = '"account_id\nday",spend,impressions,clicks,leads\n' + `${ACCOUNT},20.00,200,20,2\n`;
        for (const parts of [[insightsCsv(), disguised], [insightsCsv(row), disguised], [insightsCsv(), insightsCsv(), disguised]]) {
          const failure = await fail(parts);
          expect(failure.message).toBe("Resposta da Nekt inválida (CSV).");
          expect(failure.retryable).toBe(false);
        }
        // The same ambiguity from the other side: a column named "x\ny" in one part, two columns x and y in the other.
        const merged = `${REQUIRED},"x\ny"\n${dataRow},z\n`;
        const split = `${REQUIRED},x,y\n${ACCOUNT},2026-12-09,20.00,200,20,2,z,w\n`;
        expect((await fail([merged, split])).message).toBe("Resposta da Nekt inválida (nome de coluna).");
        expect((await fail([split, merged])).message).toBe("Resposta da Nekt inválida (CSV).");
      });

      it("refuses a column name that is not a plain identifier: lower-case letters, digits and underscore, not starting with a digit", async () => {
        for (const name of ["Extra", "extra-col", "1extra", "extra col", "extra.col", "extração", " extra", "extra ", "ex\ttra"]) {
          const failure = await fail(`${REQUIRED},"${name}"\n${dataRow},x\n`);
          expect(failure.message, JSON.stringify(name)).toBe("Resposta da Nekt inválida (nome de coluna).");
          expect(failure.retryable, JSON.stringify(name)).toBe(false);
        }
        // A required column written with a space around it is not that column either.
        const padded = await fail(`account_id, day,spend,impressions,clicks,leads\n${dataRow}\n`);
        expect(padded.message).toBe("Resposta da Nekt inválida (coluna day ausente).");
      });

      it("never repeats a name the platform sent", async () => {
        const failure = await fail(`${REQUIRED},"segredo-xyz\nno-nome"\n${dataRow},x\n`);
        expect(failure.message).toBe("Resposta da Nekt inválida (nome de coluna).");
        expect(failure.message).not.toContain("segredo");
        expect(failure.message).not.toContain("no-nome");
      });

      it("accepts any plain identifier as an extra column, in any order, and the same header in every part", async () => {
        const header = "_interno,leads,clicks,extra_2,impressions,spend,day,account_id";
        const first = `${header}\nz,1,10,x,100,10.00,2026-12-08,${ACCOUNT}\n`;
        const second = `${header}\nz,2,20,x,200,20.00,2026-12-09,${ACCOUNT}\n`;
        expect(await read(fakeNekt({ insights: first }))).toEqual([{ day: "2026-12-08", spendCents: 1000, impressions: 100, clicks: 10, leads: 1 }]);
        const rows = await read(fakeNekt({ insights: [first, second] }));
        expect(rows.map((day) => day.day)).toEqual(["2026-12-08", "2026-12-09"]);
      });
    });
  });

  it("refuses a result it cannot trust instead of reading zeros", async () => {
    const bad: [string, string][] = [
      ["spend vazio", `${ACCOUNT},2026-12-08,,100,10,1`],
      ["spend com letras", `${ACCOUNT},2026-12-08,abc,100,10,1`],
      ["spend negativo", `${ACCOUNT},2026-12-08,-5,100,10,1`],
      ["spend em notação científica", `${ACCOUNT},2026-12-08,1e3,100,10,1`],
      ["impressions com letras", `${ACCOUNT},2026-12-08,5,x,10,1`],
      ["clicks vazio", `${ACCOUNT},2026-12-08,5,100,,1`],
      ["leads com decimal", `${ACCOUNT},2026-12-08,5,100,10,1.5`],
      ["dia mal formado", `${ACCOUNT},08/12/2026,5,100,10,1`],
      ["dia vazio", `${ACCOUNT},,5,100,10,1`],
      ["dia impossível", `${ACCOUNT},2026-02-30,5,100,10,1`],
      ["dia repetido", `${ACCOUNT},2026-12-08,5,100,10,1\n${ACCOUNT},2026-12-08,6,100,10,1`],
      ["linha curta", `${ACCOUNT},2026-12-08,5`],
    ];
    for (const [name, rows] of bad) {
      const fake = fakeNekt({ insights: insightsCsv(rows) });
      const failure = await failureOf(client(fake).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-09", SLUG));
      expect(failure.message, name).toMatch(/^Resposta (da Nekt|da plataforma) inválida/);
      expect(failure.message).not.toContain(ACCOUNT);
    }
  });

  it("refuses a source for an account that was never given one", async () => {
    const fake = fakeNekt();
    const nekt = client(fake);
    for (const missing of [undefined, null, ""]) {
      expect((await failureOf(nekt.fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-09", missing))).message).toBe(
        "Conta sem fonte da Nekt cadastrada.",
      );
      expect((await failureOf(nekt.fetchCurrency(ACCOUNT, missing))).message).toBe("Conta sem fonte da Nekt cadastrada.");
    }
    expect(fake.calls).toEqual([]);
  });
});

describe("fetchBalance", () => {
  it("is always null and asks nothing: the prepaid balance is not in Nekt (issue #15)", async () => {
    const fake = fakeNekt({ currency: `account_id,currency\n${ACCOUNT},BRL\n` });
    const nekt = client(fake);
    expect(await nekt.fetchBalance(ACCOUNT)).toBeNull();
    // The round calls through the interface, which also hands over the source slug.
    expect(await (nekt as AdsPlatformClient).fetchBalance(ACCOUNT, SLUG)).toBeNull();
    expect(fake.calls).toEqual([]);
    // Nor do the other queries ever select the columns that look like a balance.
    await nekt.fetchCurrency(ACCOUNT, SLUG);
    await nekt.fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-09", SLUG);
    for (const sql of fake.sqls) expect(sql).not.toMatch(/\bbalance\b|amount_spent|spend_cap/);
  });
});

describe("what the query and the platform answer", () => {
  const read = (fake: Fake, extra = {}) => client(fake, extra).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-09", SLUG);

  it("treats RUNNING as a retryable failure: there is no way to follow the query", async () => {
    const failure = await failureOf(read(fakeNekt({ state: "RUNNING", queryExtra: { presigned_urls: [] } })));
    expect(failure.message).toBe("A consulta à Nekt ainda estava em andamento.");
    expect(failure.retryable).toBe(true);
  });

  it("turns FAILED and CANCELLED into short errors that do not pass the reason along", async () => {
    const reason = `Not found: Table ${DATASET}.facebook_ads_abc1_adsinsights; query: SELECT ... ${KEY}`;
    const failed = await failureOf(read(fakeNekt({ state: "FAILED", queryExtra: { state_change_reason: reason, presigned_urls: [] } })));
    expect(failed.message).toBe("A consulta à Nekt falhou.");
    expect(failed.retryable).toBe(false);
    const cancelled = await failureOf(read(fakeNekt({ state: "CANCELLED", queryExtra: { state_change_reason: reason, presigned_urls: [] } })));
    expect(cancelled.message).toBe("A consulta à Nekt foi cancelada.");
    for (const error of [failed, cancelled]) {
      expect(error.message).not.toContain(DATASET);
      expect(error.message).not.toContain("SELECT");
      expect(error.message).not.toContain(KEY);
    }
  });

  it("refuses a state it does not know and an answer that is not an object", async () => {
    expect((await failureOf(read(fakeNekt({ state: "QUEUED" })))).message).toBe("Resposta da Nekt inválida (state).");
    expect((await failureOf(read(fakeNekt({ handler: (call) => (call.method === "POST" ? json([1, 2]) : (undefined as never)) })))).message).toBe(
      "Resposta da Nekt inválida.",
    );
    expect(
      (await failureOf(read(fakeNekt({ handler: (call) => (call.method === "POST" ? new Response("<html>") : (undefined as never)) })))).message,
    ).toBe("Resposta da Nekt inválida.");
    expect(
      (await failureOf(read(fakeNekt({ queryExtra: { presigned_urls: "https://storage.googleapis.com/x.csv" } })))).message,
    ).toBe("Resposta da Nekt inválida (presigned_urls).");
    expect((await failureOf(read(fakeNekt({ queryExtra: { presigned_urls: [42] } })))).message).toBe(
      "Resposta da Nekt inválida (presigned_urls).",
    );
  });

  it("maps the HTTP status of the platform to a short, static error", async () => {
    const cases: [number, string, boolean][] = [
      [401, "Chave da Nekt inválida ou sem acesso.", false],
      [403, "Chave da Nekt inválida ou sem acesso.", false],
      [404, "Fonte da Nekt não encontrada.", false],
      [429, "Limite de requisições da Nekt atingido, tente mais tarde.", true],
      [500, "A Nekt está indisponível (HTTP 500).", true],
      [503, "A Nekt está indisponível (HTTP 503).", true],
      [400, "A Nekt recusou a requisição (HTTP 400).", false],
    ];
    for (const [status, message, retryable] of cases) {
      const onSource = fakeNekt({ source: () => json({ detail: `vazamento ${KEY}`, sql: "SELECT 1" }, { status }) });
      const failure = await failureOf(read(onSource));
      expect(failure.message, String(status)).toBe(message);
      expect(failure.retryable, String(status)).toBe(retryable);
      expect(failure.message).not.toContain(KEY);

      // The same answers on the query route (a 404 there is the route, not a source).
      const onQuery = fakeNekt({ handler: (call) => (call.method === "POST" ? json({ detail: `vazamento ${KEY}` }, { status }) : (undefined as never)) });
      const queryFailure = await failureOf(read(onQuery));
      expect(queryFailure.retryable).toBe(retryable);
      expect(queryFailure.message).not.toContain(KEY);
      if (status !== 404) expect(queryFailure.message).toBe(message);
    }
  });

  it("treats a refused or expired result link as retryable, without the platform's words", async () => {
    for (const status of [400, 403, 404]) {
      const fake = fakeNekt({
        handler: (call) => (call.url.startsWith(RESULT_BASE) ? new Response("<Error>SignatureDoesNotMatch</Error>", { status }) : (undefined as never)),
      });
      const failure = await failureOf(read(fake));
      expect(failure.message).toBe("Resultado da consulta da Nekt indisponível.");
      expect(failure.retryable).toBe(true);
    }
    const down = fakeNekt({ handler: (call) => (call.url.startsWith(RESULT_BASE) ? new Response("", { status: 503 }) : (undefined as never)) });
    expect((await failureOf(read(down))).message).toBe("A Nekt está indisponível (HTTP 503).");
  });

  it("fails retryable when the network breaks, even with a message that carries the key", async () => {
    const down = fakeNekt({
      handler: () => {
        throw new Error(`fetch falhou com ${KEY} em https://api.nekt.ai/api/v1/sql-query/`);
      },
    });
    const failure = await failureOf(read(down));
    expect(failure.message).toBe("Não foi possível falar com a Nekt.");
    expect(failure.retryable).toBe(true);
    expect(String(failure.stack)).not.toContain(KEY);
  });

  it("gives up on a request that never answers", async () => {
    const hung = fakeNekt({
      handler: (call) =>
        new Promise<Response>((_resolve, reject) => {
          // Like fetch: a signal that already fired rejects at once, and one that has not rejects when it does.
          const signal = call.init.signal as AbortSignal;
          const abort = () => reject(new DOMException("aborted", "AbortError"));
          if (signal.aborted) abort();
          else signal.addEventListener("abort", abort, { once: true });
        }),
    });
    const failure = await failureOf(read(hung, { timeoutMs: 20 }));
    expect(failure.message).toBe("Não foi possível falar com a Nekt.");
    expect(failure.retryable).toBe(true);
  });

  it("gives up on a body that stalls half way", async () => {
    const stalled = fakeNekt({
      handler: (call) => {
        if (call.method !== "GET" || !call.url.includes("/sources/")) return undefined as never;
        const signal = call.init.signal as AbortSignal;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"table_prefix": '));
            const abort = () => controller.error(new DOMException("aborted", "AbortError"));
            if (signal.aborted) abort();
            else signal.addEventListener("abort", abort, { once: true });
          },
        });
        return new Response(body, { status: 200 });
      },
    });
    const failure = await failureOf(read(stalled, { timeoutMs: 20 }));
    expect(failure.message).toBe("Não foi possível falar com a Nekt.");
    expect(failure.retryable).toBe(true);
  });

  it("refuses an answer, or a result file, bigger than it will buffer", async () => {
    const huge = fakeNekt({ handler: (call) => (call.url.includes("/sources/") ? json(sourceBody(), { headers: { "content-length": String(50 * 1024 * 1024) } }) : (undefined as never)) });
    expect((await failureOf(read(huge))).message).toBe("Resposta da Nekt grande demais.");
    const endless = fakeNekt({
      handler: (call) => (call.url.startsWith(RESULT_BASE) ? new Response("x".repeat(6 * 1024 * 1024), { status: 200 }) : (undefined as never)),
    });
    expect((await failureOf(read(endless))).message).toBe("Resposta da Nekt grande demais.");
  });

  it("never leaks the key, the query, a link or a payload in any error", async () => {
    const attempts: Fake[] = [
      fakeNekt({ source: () => json({ error: KEY }, { status: 401 }) }),
      fakeNekt({ state: "FAILED", queryExtra: { state_change_reason: `SELECT ${KEY} FROM ${DATASET}` } }),
      fakeNekt({ insights: insightsCsv(`${ACCOUNT},2026-12-08,${KEY},1,1,1`) }),
      fakeNekt({ insights: `${KEY}\n"aberta` }),
      fakeNekt({ handler: (call) => (call.method === "POST" ? json({ state: "SUCCEEDED", presigned_urls: [`https://evil.example.test/${KEY}`] }) : (undefined as never)) }),
      fakeNekt({ source: sourceBody({ output_layer: { database_name: `${KEY}-${CONNECTOR_SECRET}` } }) }),
    ];
    for (const fake of attempts) {
      const failure = await failureOf(read(fake));
      const text = `${failure.message} ${failure.stack ?? ""} ${inspect(failure)}`;
      for (const secret of [KEY, CONNECTOR_SECRET, "SELECT", "storage.googleapis.com", "evil.example", "X-Goog-Signature", "assinatura-ficticia", ACCOUNT]) {
        expect(text, `${failure.message} / ${secret}`).not.toContain(secret);
      }
      expect(failure.message.length).toBeLessThan(160);
    }
  });

  it("keeps the key out of the client object itself", () => {
    const nekt = client(fakeNekt());
    expect(JSON.stringify(nekt)).not.toContain(KEY);
    expect(inspect(nekt, { depth: 5, showHidden: true })).not.toContain(KEY);
    expect(String(nekt)).not.toContain(KEY);
    expect(Object.values(nekt).join(" ")).not.toContain(KEY);
  });

  it("requires a key and a sane scan limit", () => {
    expect(() => new NektAdsClient({ apiKey: "" })).toThrow("Chave da Nekt ausente.");
    expect(() => new NektAdsClient({ apiKey: "   " })).toThrow("Chave da Nekt ausente.");
    for (const maxScanBytes of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new NektAdsClient({ apiKey: KEY, maxScanBytes })).toThrow("Limite de leitura da Nekt inválido.");
    }
    expect(new NektAdsClient({ apiKey: KEY }).platform).toBe("meta");
  });
});

describe("the scan ceiling", () => {
  it("logs the scanned bytes of each query, as a number and nothing else", async () => {
    const lines: string[] = [];
    const fake = fakeNekt({ scanned: 4096, insights: insightsCsv(`${ACCOUNT},2026-12-08,10,1,1,1`), currency: `account_id,currency\n${ACCOUNT},BRL\n` });
    const nekt = client(fake, { log: lines });
    await nekt.fetchCurrency(ACCOUNT, SLUG);
    await nekt.fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-08", SLUG);
    expect(lines).toEqual(["nekt sql-query data_scanned_in_bytes=4096", "nekt sql-query data_scanned_in_bytes=4096"]);
    for (const line of lines) {
      for (const secret of [KEY, ACCOUNT, SLUG, DATASET, "SELECT"]) expect(line).not.toContain(secret);
    }
  });

  it("logs a placeholder, still no payload, when the platform reports no usable volume", async () => {
    for (const scanned of [undefined, null, "abc", -5, 1.5, {}]) {
      const lines: string[] = [];
      const fake = fakeNekt({ scanned, insights: insightsCsv() });
      await client(fake, { log: lines }).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-08", SLUG);
      expect(lines).toEqual(["nekt sql-query data_scanned_in_bytes=n/d"]);
    }
    // A number that arrives as text is still a number.
    const lines: string[] = [];
    await client(fakeNekt({ scanned: "2048", insights: insightsCsv() }), { log: lines }).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-08", SLUG);
    expect(lines).toEqual(["nekt sql-query data_scanned_in_bytes=2048"]);
  });

  it("lets a query at the ceiling through and fails the one past it with a clear message", async () => {
    const atLimit = fakeNekt({ scanned: 1000, insights: insightsCsv(`${ACCOUNT},2026-12-08,10,1,1,1`) });
    expect(await client(atLimit, { maxScanBytes: 1000 }).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-08", SLUG)).toHaveLength(1);

    const past = fakeNekt({ scanned: 1001, insights: insightsCsv(`${ACCOUNT},2026-12-08,10,1,1,1`) });
    const failure = await failureOf(client(past, { maxScanBytes: 1000 }).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-08", SLUG));
    expect(failure.message).toBe(
      "A consulta à Nekt leu mais dados que o limite de 1000 bytes; as consultas seguintes desta rodada foram suspensas.",
    );
    expect(failure.retryable).toBe(false);
    // The result of the query that went over is not used, not even downloaded.
    expect(past.calls.some((call) => call.url.startsWith(RESULT_BASE))).toBe(false);
  });

  it("stops every later query of the round once one went past it, with no request", async () => {
    const fake = fakeNekt({ scanned: 60 * 1024 * 1024, insights: insightsCsv(`${ACCOUNT},2026-12-08,10,1,1,1`) });
    const nekt = client(fake);
    const first = await failureOf(nekt.fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-08", SLUG));
    expect(first.message).toContain("limite de 50 MB");
    const requestsAfterFirst = fake.calls.length;
    // Another account, another kind of query: none runs.
    const second = await failureOf(nekt.fetchDailyInsights(OTHER_ACCOUNT, "2026-12-08", "2026-12-08", SLUG));
    const third = await failureOf(nekt.fetchCurrency(ACCOUNT, SLUG));
    expect(second.message).toBe(first.message);
    expect(third.message).toBe(first.message);
    expect(fake.calls).toHaveLength(requestsAfterFirst);
    // Reading the source is not a query: it still works.
    await expect(nekt.fetchSource(SLUG, { refresh: true })).resolves.toMatchObject({ slug: SLUG });
    // A new client is a new round: nothing carried over.
    const fresh = client(fakeNekt({ scanned: 10, insights: insightsCsv() }));
    expect(await fresh.fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-08", SLUG)).toEqual([]);
  });

  it("applies the ceiling as soon as the volume is read, whatever state the query ended in", async () => {
    // A query that FAILED (or was cancelled, or was still running) after reading past the ceiling cost what it cost:
    // the next queries of the round must not run, exactly as if it had succeeded.
    for (const state of ["FAILED", "CANCELLED", "RUNNING", "SUCCEEDED"]) {
      const fake = fakeNekt({ state, scanned: 60 * 1024 * 1024, queryExtra: state === "SUCCEEDED" ? {} : { presigned_urls: [] } });
      const nekt = client(fake);
      const first = await failureOf(nekt.fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-08", SLUG));
      expect(first.message, state).toBe(
        "A consulta à Nekt leu mais dados que o limite de 50 MB; as consultas seguintes desta rodada foram suspensas.",
      );
      expect(first.retryable, state).toBe(false);
      // Another account, another kind of query: none is made.
      const second = await failureOf(nekt.fetchDailyInsights(OTHER_ACCOUNT, "2026-12-08", "2026-12-08", SLUG));
      const third = await failureOf(nekt.fetchCurrency(ACCOUNT, SLUG));
      expect(second.message, state).toBe(first.message);
      expect(third.message, state).toBe(first.message);
      expect(fake.sqls, state).toHaveLength(1);
      expect(fake.calls.filter((call) => call.method === "POST"), state).toHaveLength(1);
    }
  });

  it("still tells a query that failed under the ceiling from one that went over, and does not suspend the round for it", async () => {
    const reason = `Not found: Table ${DATASET}.facebook_ads_abc1_adsinsights`;
    for (const scanned of [1000, 0, undefined, "abc"]) {
      const fake = fakeNekt({ state: "FAILED", scanned, queryExtra: { presigned_urls: [], state_change_reason: reason }, currency: `account_id,currency\n${ACCOUNT},BRL\n` });
      const nekt = client(fake, { maxScanBytes: 1000 });
      const failure = await failureOf(nekt.fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-08", SLUG));
      expect(failure.message, String(scanned)).toBe("A consulta à Nekt falhou.");
      expect(failure.message).not.toContain(DATASET);
      // The next query goes out (and fails the same way here, as the fake fails every query): one failed query
      // under the ceiling suspends nothing.
      const next = await failureOf(nekt.fetchCurrency(ACCOUNT, SLUG));
      expect(next.message, String(scanned)).toBe("A consulta à Nekt falhou.");
      expect(fake.sqls, String(scanned)).toHaveLength(2);
    }
  });

  it("logs the volume of a query that failed, before saying it failed", async () => {
    const lines: string[] = [];
    const fake = fakeNekt({ state: "FAILED", scanned: 7777, queryExtra: { presigned_urls: [] } });
    await failureOf(client(fake, { log: lines }).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-08", SLUG));
    expect(lines).toEqual(["nekt sql-query data_scanned_in_bytes=7777"]);
  });

  it("uses 50 MB when no ceiling is set", async () => {
    const under = fakeNekt({ scanned: 50 * 1024 * 1024, insights: insightsCsv() });
    expect(await client(under).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-08", SLUG)).toEqual([]);
    const over = fakeNekt({ scanned: 50 * 1024 * 1024 + 1, insights: insightsCsv() });
    expect((await failureOf(client(over).fetchDailyInsights(ACCOUNT, "2026-12-08", "2026-12-08", SLUG))).message).toContain("50 MB");
  });
});
