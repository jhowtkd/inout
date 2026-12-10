import { describe, expect, it } from "vitest";
import { AdsApiError, FakeAdsClient, MetaAdsClient } from "@/ads";

const TOKEN = "token-ficticio-para-testes";

function mockFetch(handler: (url: string) => Response | Promise<Response>): typeof fetch {
  return (async (input: unknown) => handler(String(input))) as typeof fetch;
}

function json(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json", ...init.headers },
  });
}

function client(handler: (url: string) => Response | Promise<Response>, slept: number[] = []) {
  return new MetaAdsClient({ accessToken: TOKEN, apiVersion: "v99.0", fetchImpl: mockFetch(handler), sleep: async (ms) => {
    slept.push(ms);
  } });
}

describe("FakeAdsClient", () => {
  it("returns the same rows for the same account and days", async () => {
    const fake = new FakeAdsClient();
    const first = await fake.fetchDailyInsights("100000000000001", "2026-12-01", "2026-12-10");
    const second = await fake.fetchDailyInsights("100000000000001", "2026-12-01", "2026-12-10");
    expect(first).toEqual(second);
    expect(first.map((row) => row.day)).toEqual([
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
    ]);
    for (const row of first) {
      expect(row.spendCents).toBeGreaterThan(0);
      expect(row.impressions).toBeGreaterThan(0);
      expect(row.clicks).toBeGreaterThan(0);
    }
  });

  it("returns no rows when the range is empty or backwards", async () => {
    const fake = new FakeAdsClient();
    expect(await fake.fetchDailyInsights("100000000000001", "2026-12-10", "2026-12-01")).toEqual([]);
    expect(await fake.fetchDailyInsights("100000000000001", "lixo", "2026-12-01")).toEqual([]);
  });

  it("returns a stable balance per account", async () => {
    const fake = new FakeAdsClient();
    const first = await fake.fetchBalance("100000000000001");
    expect(first).toEqual(await fake.fetchBalance("100000000000001"));
    expect(first!.balanceCents).toBeGreaterThan(0);
  });
});

describe("MetaAdsClient currency", () => {
  it("reads the account currency from the account fields", async () => {
    const seen: string[] = [];
    const meta = client((url) => {
      seen.push(url);
      return json({ currency: "USD", id: "act_100000000000001" });
    });
    expect(await meta.fetchCurrency("100000000000001")).toBe("USD");
    expect(seen[0]).toContain("/v99.0/act_100000000000001?fields=currency");
  });

  it("reports BRL accounts in the fake client", async () => {
    expect(await new FakeAdsClient().fetchCurrency("100000000000001")).toBe("BRL");
  });

  it("rejects a response without a currency", async () => {
    const meta = client(() => json({ id: "act_100000000000001" }));
    await expect(meta.fetchCurrency("100000000000001")).rejects.toThrow(AdsApiError);
  });
});

describe("MetaAdsClient insights", () => {
  it("parses spend, delivery and leads from the actions", async () => {
    const seen: string[] = [];
    const meta = client((url) => {
      seen.push(url);
      return json({
        data: [
          {
            date_start: "2026-12-09T03:00:00-0300",
            spend: "123.45",
            impressions: "1000",
            clicks: "42",
            actions: [
              { action_type: "link_click", value: "40" },
              { action_type: "lead", value: "7" },
            ],
          },
          { date_start: "2026-12-08", spend: "0", impressions: "0", clicks: "0" },
        ],
      });
    });
    const rows = await meta.fetchDailyInsights("100000000000001", "2026-12-08", "2026-12-09");
    expect(rows).toEqual([
      { day: "2026-12-09", spendCents: 12345, impressions: 1000, clicks: 42, leads: 7 },
      { day: "2026-12-08", spendCents: 0, impressions: 0, clicks: 0, leads: null },
    ]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("/v99.0/act_100000000000001/insights");
    expect(seen[0]).toContain("time_increment=1");
  });

  it("follows paging.next until the pages run out", async () => {
    const pages = [
      json(
        { data: [{ date_start: "2026-12-08", spend: "10", impressions: "10", clicks: "1" }], paging: { next: "https://graph.example.test/pagina-2" } },
      ),
      json({ data: [{ date_start: "2026-12-09", spend: "20", impressions: "20", clicks: "2" }] }),
    ];
    let calls = 0;
    const meta = client(() => pages[calls++]!);
    const rows = await meta.fetchDailyInsights("100000000000001", "2026-12-08", "2026-12-09");
    expect(calls).toBe(2);
    expect(rows.map((row) => row.day)).toEqual(["2026-12-08", "2026-12-09"]);
  });

  it("rejects an invalid account id without calling the network", async () => {
    let calls = 0;
    const meta = client(() => {
      calls += 1;
      return json({ data: [] });
    });
    await expect(meta.fetchDailyInsights("act_1'; DROP", "2026-12-08", "2026-12-09")).rejects.toThrow(AdsApiError);
    expect(calls).toBe(0);
  });
});

describe("MetaAdsClient balance", () => {
  it("never reads the invoice balance as available funds: prepaid funds are unknown", async () => {
    const seen: string[] = [];
    const meta = client((url) => {
      seen.push(url);
      return json({ balance: "0" });
    });
    // A prepaid account with R$ 1.000 to spend and no invoice due answers balance "0": that zero
    // is the bill, not the funds, so it must never become a balance of zero cents.
    expect(await meta.fetchBalance("1")).toBeNull();
    expect(seen.join(" ")).not.toContain("fields=balance");
  });

  it("rejects an invalid account id without calling the network", async () => {
    let calls = 0;
    const meta = client(() => {
      calls += 1;
      return json({});
    });
    await expect(meta.fetchBalance("act_1'; DROP")).rejects.toThrow("Conta de anúncio inválida.");
    expect(calls).toBe(0);
  });
});

describe("MetaAdsClient rate limits", () => {
  it("backs off when the usage header nears the quota", async () => {
    const slept: number[] = [];
    const meta = client(
      () => json({ data: [] }, { headers: { "x-ad-account-usage": JSON.stringify({ acc_id_util_pct: 81 }) } }),
      slept,
    );
    await meta.fetchDailyInsights("100000000000001", "2026-12-09", "2026-12-09");
    expect(slept).toEqual([5000]);
  });

  it("retries a 429 once the Retry-After elapses, then succeeds", async () => {
    const slept: number[] = [];
    let calls = 0;
    const meta = client(() => {
      calls += 1;
      if (calls === 1) return json({ error: { code: 80004 } }, { status: 429, headers: { "retry-after": "1" } });
      return json({ data: [] });
    }, slept);
    expect(await meta.fetchDailyInsights("100000000000001", "2026-12-09", "2026-12-09")).toEqual([]);
    expect(calls).toBe(2);
    expect(slept).toEqual([1000]);
  });

  it("gives up with a short retryable error after repeated rate limits", async () => {
    const meta = client(() => json({ error: { code: 17 } }, { status: 400 }));
    const failure = await meta.fetchDailyInsights("100000000000001", "2026-12-09", "2026-12-09").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AdsApiError);
    expect((failure as AdsApiError).retryable).toBe(true);
    expect((failure as Error).message).toBe("Limite da Meta atingido, tente mais tarde.");
  });

  it("uses the default backoff when a rate limit carries no Retry-After", async () => {
    const slept: number[] = [];
    let calls = 0;
    const meta = client(() => {
      calls += 1;
      return json({ error: { code: 17 } }, { status: 400 });
    }, slept);
    const failure = await meta.fetchDailyInsights("100000000000001", "2026-12-09", "2026-12-09").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AdsApiError);
    expect((failure as AdsApiError).retryable).toBe(true);
    expect(calls).toBe(4);
    expect(slept).toEqual([2000, 4000, 6000]);
  });

  it("waits the business header delay on code 80000 when it fits the round budget", async () => {
    const slept: number[] = [];
    let calls = 0;
    const meta = client(() => {
      calls += 1;
      if (calls === 1) {
        return json(
          { error: { code: 80000 } },
          {
            status: 400,
            headers: {
              "x-business-use-case-usage": JSON.stringify({
                "100000000000001": [{ type: "ads_api", call_count: 100, estimated_time_to_regain_access: 1 }],
              }),
            },
          },
        );
      }
      return json({ data: [] });
    }, slept);
    expect(await meta.fetchDailyInsights("100000000000001", "2026-12-09", "2026-12-09")).toEqual([]);
    expect(calls).toBe(2);
    expect(slept).toEqual([60_000]);
  });

  it("waits the longest informed delay when both headers arrive", async () => {
    const slept: number[] = [];
    let calls = 0;
    const meta = client(() => {
      calls += 1;
      if (calls === 1) {
        return json(
          { error: { code: 80000 } },
          {
            status: 400,
            headers: {
              "retry-after": "0",
              "x-business-use-case-usage": JSON.stringify({
                "100000000000001": [{ type: "ads_api", call_count: 100, estimated_time_to_regain_access: 1 }],
              }),
            },
          },
        );
      }
      return json({ data: [] });
    }, slept);
    expect(await meta.fetchDailyInsights("100000000000001", "2026-12-09", "2026-12-09")).toEqual([]);
    expect(calls).toBe(2);
    expect(slept).toEqual([60_000]);
  });

  it("uses the default backoff when no header indicates a positive wait", async () => {
    const slept: number[] = [];
    let calls = 0;
    const meta = client(() => {
      calls += 1;
      if (calls === 1) return json({ error: { code: 17 } }, { status: 400, headers: { "retry-after": "0" } });
      return json({ data: [] });
    }, slept);
    expect(await meta.fetchDailyInsights("100000000000001", "2026-12-09", "2026-12-09")).toEqual([]);
    expect(calls).toBe(2);
    expect(slept).toEqual([2000]);
  });

  it("fails fast on code 80000 when the informed wait exceeds the round budget", async () => {
    const slept: number[] = [];
    let calls = 0;
    const meta = client(() => {
      calls += 1;
      return json(
        { error: { code: 80000 } },
        {
          status: 400,
          headers: {
            "x-business-use-case-usage": JSON.stringify({
              "100000000000001": [{ type: "ads_api", call_count: 100, estimated_time_to_regain_access: 7 }],
            }),
          },
        },
      );
    }, slept);
    const failure = await meta.fetchDailyInsights("100000000000001", "2026-12-09", "2026-12-09").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AdsApiError);
    expect((failure as AdsApiError).retryable).toBe(true);
    expect((failure as Error).message).toBe("Limite da Meta atingido, tente mais tarde.");
    expect(calls).toBe(1);
    expect(slept).toEqual([]);
  });
});

describe("MetaAdsClient errors", () => {
  it("turns a Meta refusal into a short message with only the numeric code", async () => {
    const meta = client(() => json({ error: { code: 190, message: "segredo que não pode vazar" } }, { status: 400 }));
    await expect(meta.fetchDailyInsights("100000000000001", "2026-12-09", "2026-12-09")).rejects.toThrow(
      "Meta recusou a leitura (código 190).",
    );
  });

  it("gives up on a call that never answers", async () => {
    const meta = new MetaAdsClient({
      accessToken: TOKEN,
      apiVersion: "v99.0",
      timeoutMs: 20,
      fetchImpl: ((_url: unknown, init?: { signal?: AbortSignal }) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        })) as typeof fetch,
    });
    const failure = await meta
      .fetchDailyInsights("100000000000001", "2026-12-09", "2026-12-09")
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AdsApiError);
    expect((failure as AdsApiError).retryable).toBe(true);
    expect((failure as Error).message).toBe("Não foi possível falar com a Meta.");
  });

  it("never leaks the token, the URL or the payload in any error", async () => {
    const bodies: unknown[] = [
      { error: { code: 190, message: `vazamento ${TOKEN}` } },
      { data: [{ date_start: "2026-12-09", spend: TOKEN, impressions: "1", clicks: "1" }] },
    ];
    for (const body of bodies) {
      const meta = client(() => json(body, { status: 400 }));
      const failure = await meta.fetchDailyInsights("100000000000001", "2026-12-09", "2026-12-09").catch((error: unknown) => error);
      expect(String((failure as Error).message)).not.toContain(TOKEN);
      expect(String((failure as Error).message).length).toBeLessThan(120);
    }
    const networkDown = client(() => {
      throw new Error(`fetch falhou com ${TOKEN}`);
    });
    const failure = await networkDown.fetchDailyInsights("100000000000001", "2026-12-09", "2026-12-09").catch((error: unknown) => error);
    expect((failure as Error).message).toBe("Não foi possível falar com a Meta.");
  });

  it("requires a token and an API version", () => {
    expect(() => new MetaAdsClient({ accessToken: "", apiVersion: "v99.0" })).toThrow("Token da Meta ausente.");
    expect(() => new MetaAdsClient({ accessToken: TOKEN, apiVersion: "" })).toThrow("Versão da API da Meta ausente.");
  });
});
