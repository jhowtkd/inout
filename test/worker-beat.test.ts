import { readFile } from "node:fs/promises";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NektAdsClient, type DailyInsight } from "@/ads";
import { checkMissedRun, findLiveAlert, runMetaAdsRound, shouldRunNow } from "@/agent";
import { getLastAgentRun, listAgentAlerts } from "@/data";
import { createAdAccount, createClient } from "@/data";
import { getDb } from "@/db/client";
import {
  adAccountBalance,
  adAccountCollectedDays,
  adAccountDaily,
  adAccounts,
  agentAlerts,
  agentRuns,
} from "@/db/schema";
import { agentBeat, beat } from "@/worker/beat";
import type { NektConfig } from "@/worker/nektConfig";
import { runConfiguredRound } from "@/worker/round";
import { stubClient } from "./agent-helpers";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures } from "./fixtures";
import { fakeNekt, insightsCsv, KEY, sourceBody } from "./nekt-fake";

const fx = createFixtures();

// Own disposable database ("beat" tag): this file runs beats in parallel with the round suite.
beforeAll(() => setupAgentTestDb("beat"), 60_000);

async function cleanup() {
  const { db } = getDb();
  await db.delete(agentAlerts);
  await db.delete(adAccountDaily);
  await db.delete(adAccountCollectedDays);
  await db.delete(adAccountBalance);
  await db.delete(adAccounts);
  await db.delete(agentRuns);
  await fx.cleanup();
  vi.unstubAllEnvs();
}

afterEach(cleanup);
afterAll(teardownAgentTestDb);

async function newAccount(externalId: string) {
  const client = await createClient({ name: fx.name(), slug: fx.slug() });
  const account = await createAdAccount({
    clientId: client.id,
    platform: "meta",
    externalAccountId: externalId,
    name: `Conta ${externalId}`,
    nektSourceSlug: "facebook-ads-AbC1",
    monthlyBudgetCents: 310000,
  });
  return { client, account };
}

describe("agentBeat", () => {
  it("alerts the missed round before recording the late recovery", async () => {
    // Tue Dec 9 8:30 ran; the worker returns Wed Dec 10 at 14:00 with an account to read.
    await getDb()
      .db.insert(agentRuns)
      .values({
        agent: "meta_ads",
        status: "ok",
        startedAt: new Date("2026-12-09T11:30:00.000Z"),
        finishedAt: new Date("2026-12-09T11:31:00.000Z"),
        trigger: "scheduled",
        accountsRead: 1,
      });
    await newAccount("310000000000001");
    vi.stubEnv("NEKT_API_KEY", KEY);

    await agentBeat(new Date("2026-12-10T14:00:00-03:00"), { buildClient: () => stubClient({}) });

    expect((await findLiveAlert("run_missed"))?.state).toBe("open");
    expect(await getDb().db.select().from(agentRuns)).toHaveLength(2);
  });

  it("lets a manual round run without satisfying the schedule", async () => {
    await newAccount("310000000000002");
    const manual = await runMetaAdsRound(stubClient({}), new Date("2026-12-10T10:00:00-03:00"), {
      trigger: "manual",
    });
    expect(manual.status).toBe("ran");

    // The 8:30 scheduled round is still missing: the watchdog opens the miss...
    expect((await checkMissedRun(new Date("2026-12-10T11:00:00-03:00")))?.state).toBe("open");
    // ...and the schedule still wants its round.
    const last = await getLastAgentRun("meta_ads", "scheduled");
    expect(shouldRunNow(last?.startedAt ?? null, new Date("2026-12-10T11:00:00-03:00"))).toBe(true);
  });

  it("gives the first beat after the slot a grace period", async () => {
    expect(await checkMissedRun(new Date("2026-12-10T08:31:00-03:00"))).toBeNull();
    expect(await findLiveAlert("run_missed")).toBeNull();
  });

  it("opens run_missed when the recovery round failed", async () => {
    await getDb()
      .db.insert(agentRuns)
      .values({
        agent: "meta_ads",
        status: "failed",
        startedAt: new Date("2026-12-10T17:00:00.000Z"),
        finishedAt: new Date("2026-12-10T17:01:00.000Z"),
        trigger: "scheduled",
        error: "O gasto de nenhuma conta pôde ser lido.",
      });
    const missed = await checkMissedRun(new Date("2026-12-10T15:00:00-03:00"));
    expect(missed?.state).toBe("open");
  });

  it("opens an alert when the watchdog fails a stuck round", async () => {
    await getDb().db.insert(agentRuns).values({
      agent: "meta_ads",
      status: "running",
      startedAt: new Date("2026-12-10T11:31:00.000Z"),
      trigger: "scheduled",
    });
    const missed = await checkMissedRun(new Date("2026-12-10T09:06:00-03:00"));
    expect(missed?.state).toBe("open");
  });
});

describe("the Nekt configuration of the worker", () => {
  it("builds the client from NEKT_API_KEY and NEKT_MAX_SCAN_BYTES, and runs the scheduled round through it", async () => {
    const { account } = await newAccount("310000000000010");
    vi.stubEnv("NEKT_API_KEY", `  ${KEY}  `);
    vi.stubEnv("NEKT_MAX_SCAN_BYTES", "123456");
    const fake = fakeNekt({
      source: sourceBody({ last_run: { status: "success", ended_at: "2026-12-10T06:05:28.384000-03:00" } }),
      currency: "account_id,currency\n310000000000010,BRL\n",
      insights: insightsCsv("310000000000010,2026-12-09,10.00,100,5,"),
    });
    let built: NektConfig | null = null;
    await agentBeat(new Date("2026-12-10T14:00:00-03:00"), {
      buildClient: (config) => {
        built = config;
        return new NektAdsClient({ ...config, fetchImpl: fake.fetchImpl, log: () => undefined });
      },
    });
    // The key is trimmed and the ceiling is the one configured.
    expect(built).toEqual({ apiKey: KEY, maxScanBytes: 123456 });
    const [run] = await getDb().db.select().from(agentRuns);
    expect(run).toMatchObject({ status: "ok", trigger: "scheduled", accountsRead: 1 });
    // Every request that left went to the platform's own routes, carrying the key only there.
    expect(fake.calls.length).toBeGreaterThan(0);
    for (const call of fake.calls) {
      expect(call.headers.get("x-api-key") !== null).toBe(new URL(call.url).hostname === "api.nekt.ai");
    }
    expect(account.id).toBeDefined();
  });

  it("calls nothing and opens one global collection_failed when there is no key", async () => {
    await newAccount("310000000000011");
    vi.stubEnv("NEKT_API_KEY", "");
    let built = 0;
    const deps = {
      buildClient: () => {
        built += 1;
        return stubClient({});
      },
    };
    const at = new Date("2026-12-10T14:00:00-03:00");
    await agentBeat(at, deps);
    // The same slot again, and a manual round on top: still one alert, and no client was ever built.
    await agentBeat(new Date("2026-12-10T14:00:30-03:00"), deps);
    const manual = await runConfiguredRound({ trigger: "manual" }, { now: new Date("2026-12-10T15:00:00-03:00"), env: { NEKT_API_KEY: "   " }, ...deps });
    expect(manual.configured).toBe(false);
    expect(built).toBe(0);

    // (The watchdog may also open run_missed for the slot that had no round: that is another alert.)
    const alerts = (await listAgentAlerts({ state: ["open", "acknowledged"] })).filter((alert) => alert.kind === "collection_failed");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      kind: "collection_failed",
      severity: "warning",
      clientId: null,
      title: "Coleta do Meta Ads sem chave da Nekt",
      dedupeKey: "config:collection_failed",
    });
    expect(alerts[0]!.detail).toContain("sem a chave da Nekt");
    const runs = await getDb().db.select().from(agentRuns);
    expect(runs.map((run) => [run.trigger, run.status, run.error])).toEqual(
      expect.arrayContaining([["scheduled", "failed", "Chave da Nekt não configurada."]]),
    );
    // No account was touched: nothing was read.
    expect(runs.every((run) => run.accountsRead === 0)).toBe(true);
  });

  it("starts the manual round on the same path as the schedule", async () => {
    await newAccount("310000000000012");
    const fake = fakeNekt({
      source: sourceBody({ last_run: { status: "success", ended_at: "2026-12-10T06:05:28-03:00" } }),
      currency: "account_id,currency\n310000000000012,BRL\n",
      insights: insightsCsv(),
    });
    let built: NektConfig | null = null;
    const outcome = await runConfiguredRound(
      { trigger: "manual" },
      {
        now: new Date("2026-12-10T10:00:00-03:00"),
        env: { NEKT_API_KEY: KEY },
        buildClient: (config) => {
          built = config;
          return new NektAdsClient({ ...config, fetchImpl: fake.fetchImpl, log: () => undefined });
        },
      },
    );
    expect(outcome.configured).toBe(true);
    expect(outcome.result.status).toBe("ran");
    expect(built).toEqual({ apiKey: KEY, maxScanBytes: 50 * 1024 * 1024 });
    const [run] = await getDb().db.select().from(agentRuns);
    expect(run).toMatchObject({ trigger: "manual", status: "ok" });
  });

  it("never reaches the real network: a Nekt client built with the default fetch fails short and closed", async () => {
    await newAccount("310000000000013");
    vi.stubEnv("NEKT_API_KEY", KEY);
    // No buildClient: the real Nekt client is built on the guarded global fetch of the test run.
    await agentBeat(new Date("2026-12-10T14:00:00-03:00"));
    const [run] = await getDb().db.select().from(agentRuns);
    expect(run).toMatchObject({ status: "failed", error: "O gasto de nenhuma conta pôde ser lido." });
    const [alert] = (await getDb().db.select().from(agentAlerts)).filter((item) => item.kind === "collection_failed");
    expect(alert).toBeDefined();
    expect(alert!.detail).toContain("(Não foi possível falar com a Nekt.)");
    expect(alert!.detail).not.toContain(KEY);
    expect(alert!.detail).not.toContain("bloqueada");
  });
});

describe("beat", () => {
  it("records the heartbeat without waiting for the collection", async () => {
    await newAccount("310000000000003");
    vi.stubEnv("NEKT_API_KEY", KEY);
    let release!: (rows: DailyInsight[]) => void;
    const gate = new Promise<DailyInsight[]>((resolve) => {
      release = resolve;
    });
    const hung = {
      platform: "meta" as const,
      fetchDailyInsights: async () => gate,
      fetchCurrency: async () => ({ code: "BRL", assumed: false }),
      fetchBalance: async () => null,
    };

    await beat(new Date("2026-12-10T14:00:00-03:00"), { buildClient: () => hung });

    const alive = Number(await readFile("/tmp/inout-worker-alive", "utf8"));
    expect(Date.now() - alive).toBeLessThan(60_000);

    release([]);
    // The run row already exists while the round is still running: wait for its final status, so
    // the cleanup cannot start while the round may still publish an alert for the test client.
    await vi.waitFor(
      async () => {
        const runs = await getDb().db.select({ status: agentRuns.status }).from(agentRuns);
        expect(runs).toHaveLength(1);
        expect(runs[0].status).not.toBe("running");
      },
      { timeout: 5_000 },
    );
  });
});
