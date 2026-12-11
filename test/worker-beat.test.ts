import { readFile } from "node:fs/promises";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { DailyInsight } from "@/ads";
import { checkMissedRun, findLiveAlert, runMetaAdsRound, shouldRunNow } from "@/agent";
import { getLastAgentRun } from "@/data";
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
import { stubClient } from "./agent-helpers";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures } from "./fixtures";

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
    vi.stubEnv("META_ACCESS_TOKEN", "token-ficticio-para-testes");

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
        error: "Nenhuma conta pôde ser lida.",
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

describe("beat", () => {
  it("records the heartbeat without waiting for the collection", async () => {
    await newAccount("310000000000003");
    vi.stubEnv("META_ACCESS_TOKEN", "token-ficticio-para-testes");
    let release!: (rows: DailyInsight[]) => void;
    const gate = new Promise<DailyInsight[]>((resolve) => {
      release = resolve;
    });
    const hung = {
      platform: "meta" as const,
      fetchDailyInsights: async () => gate,
      fetchCurrency: async () => "BRL",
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
