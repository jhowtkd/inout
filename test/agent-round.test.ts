import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, like } from "drizzle-orm";
import { AdsApiError, FakeAdsClient, type DailyInsight } from "@/ads";
import { quietState } from "@/app/_components/workspace/quietState";
import { applyDraft } from "@/agent/notify";
import { checkMissedRun, findLiveAlert, markStuckRuns, recordMisconfiguredRun, runMetaAdsRound } from "@/agent";
import { getDb } from "@/db/client";
import { adAccountBalance, adAccountCollectedDays, adAccountDaily, adAccounts, agentAlerts, agentRuns, clients } from "@/db/schema";
import {
  acknowledgeAlert,
  createAdAccount,
  createClient,
  createCorrectiveTask,
  DataError,
  getLastAgentRun,
  listAgentAlerts,
  setAccountBudgetForMonth,
  storeDailyInsights,
  updateAdAccount,
  updateClient,
} from "@/data";
import { row, stubClient } from "./agent-helpers";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures } from "./fixtures";

const fx = createFixtures();

// This file owns a disposable database (see agent-test-db.ts): the round reads and writes every
// active account, so nothing here may touch development. Cleanup wipes the agent tables outright —
// every row in them belongs to this file — and the run-prefixed records everywhere else.
beforeAll(() => setupAgentTestDb(), 60_000);

async function cleanup() {
  const { db } = getDb();
  await db.delete(agentAlerts);
  await db.delete(adAccountDaily);
  await db.delete(adAccountCollectedDays);
  await db.delete(adAccountBalance);
  await db.delete(adAccounts);
  await db.delete(agentRuns);
  await fx.cleanup();
}

afterEach(cleanup);
afterAll(teardownAgentTestDb);

async function newAccount(externalId: string, input: Record<string, unknown> = {}) {
  const client = await createClient({ name: fx.name(), slug: fx.slug() });
  const account = await createAdAccount({
    clientId: client.id,
    platform: "meta",
    externalAccountId: externalId,
    name: `Conta ${externalId}`,
    nektSourceSlug: "facebook-ads-AbC1",
    monthlyBudgetCents: 310000,
    ...input,
  });
  // The simulated rounds run in December 2026: give that month the budget explicitly, whatever
  // month the suite happens to run in (creation alone budgets the creation month).
  const budget = input.monthlyBudgetCents === undefined ? 310000 : input.monthlyBudgetCents;
  if (typeof budget === "number") await setAccountBudgetForMonth(account.id, "2026-12", budget);
  return { client, account };
}

async function testRuns(): Promise<{ status: string }[]> {
  return getDb().db.select({ status: agentRuns.status }).from(agentRuns);
}

describe("test isolation", () => {
  it("runs in a disposable database, away from development and seed data", async () => {
    expect(process.env.PGDATABASE).toMatch(/^agent_test_[a-z0-9_]+$/);
    expect(process.env.PGDATABASE!.length).toBeLessThan(63);
    const seed = await getDb().db.select({ id: clients.id }).from(clients).where(like(clients.slug, "demo-%"));
    expect(seed).toEqual([]);
  });
});

describe("runMetaAdsRound", () => {
  it("collects the last days, stores them and opens the month alerts", async () => {
    const { client, account } = await newAccount("300000000000001", { monthlyBudgetCents: 100000 });
    const now = new Date("2026-12-10T12:00:00-03:00");
    const platform = stubClient({
      rows: { "300000000000001": [row("2026-12-07", 20000), row("2026-12-08", 20000), row("2026-12-09", 20000)] },
    });

    const result = await runMetaAdsRound(platform, now);
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    // The disposable database holds only this test's account, so the counts are exact.
    expect(result.run.status).toBe("ok");
    expect(result.run.error).toBeNull();
    expect(result.run.accountsRead).toBe(1);
    expect(result.run.alertsOpened).toBe(1);
    expect(result.run.finishedAt).toEqual(now);

    const stored = await getDb()
      .db.select()
      .from(adAccountDaily)
      .where(eq(adAccountDaily.adAccountId, account.id));
    expect(stored.map((day) => day.day).sort()).toEqual(["2026-12-07", "2026-12-08", "2026-12-09"]);

    const alerts = (await listAgentAlerts({ state: "open" })).filter((alert) => alert.clientId === client.id);
    expect(alerts).toHaveLength(1);
    // 3 × R$ 200 with 9 days elapsed: expected R$ 290,32, total R$ 600 → above pace.
    expect(alerts[0]).toMatchObject({ kind: "pace_above", severity: "warning" });
    expect(alerts[0].clientName).toContain(fx.run);
  });

  it("runs end to end against the fake client", async () => {
    const { client } = await newAccount("300000000000002", { monthlyBudgetCents: 100 });
    const result = await runMetaAdsRound(new FakeAdsClient(), new Date("2026-12-10T12:00:00-03:00"));
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    expect(result.run.status).toBe("ok");
    const alerts = (await listAgentAlerts({ state: "open" })).filter((alert) => alert.clientId === client.id);
    expect(alerts.map((alert) => alert.kind)).toContain("overspend_month");
  });

  it("freezes an account on collection failure and raises collection_failed", async () => {
    const { account } = await newAccount("300000000000003", { monthlyBudgetCents: 100 });
    // A healthy first round opens the overspend alert...
    await runMetaAdsRound(
      stubClient({ rows: { "300000000000003": [row("2026-12-09", 50000)] } }),
      new Date("2026-12-10T12:00:00-03:00"),
    );
    expect((await findLiveAlert(`${account.id}:overspend_month:2026-12`))?.state).toBe("open");

    // ...then the platform fails: the month alert is untouched, the failure is raised instead.
    const result = await runMetaAdsRound(
      stubClient({ failures: new Set(["300000000000003"]) }),
      new Date("2026-12-10T13:00:00-03:00"),
    );
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    expect((await findLiveAlert(`${account.id}:overspend_month:2026-12`))?.state).toBe("open");
    const failure = await findLiveAlert(`${account.id}:collection_failed:2026-12`);
    expect(failure).toMatchObject({ kind: "collection_failed", severity: "warning", state: "open" });
    expect(failure?.detail).toContain("Falha simulada.");

    // A good collection resolves the failure.
    await runMetaAdsRound(
      stubClient({ rows: { "300000000000003": [row("2026-12-09", 50000)] } }),
      new Date("2026-12-10T14:00:00-03:00"),
    );
    expect(await findLiveAlert(`${account.id}:collection_failed:2026-12`)).toBeNull();
  });

  it("fails the round when no account can be read", async () => {
    await newAccount("300000000000012", { monthlyBudgetCents: 100 });
    const result = await runMetaAdsRound(stubClient({ failAll: true }), new Date("2026-12-10T12:00:00-03:00"));
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    expect(result.run).toMatchObject({ status: "failed", accountsRead: 0, error: "O gasto de nenhuma conta pôde ser lido." });
  });

  it("keeps the watchdog verdict when a late collection finishes", async () => {
    await newAccount("300000000000030");
    const now = new Date("2026-12-10T12:00:00-03:00");
    let release!: (rows: DailyInsight[]) => void;
    const gate = new Promise<DailyInsight[]>((resolve) => {
      release = resolve;
    });
    const slow = {
      platform: "meta" as const,
      fetchDailyInsights: async () => gate,
      fetchCurrency: async () => ({ code: "BRL", assumed: false }),
      fetchBalance: async () => null,
    };
    const pending = runMetaAdsRound(slow, now);
    await vi.waitFor(async () => {
      expect(await testRuns()).toEqual([{ status: "running" }]);
    });
    await markStuckRuns(new Date(now.getTime() + 31 * 60_000));
    release([]);
    const result = await pending;
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    expect(result.run.status).toBe("failed");
    expect(result.run.error).toContain("30 minutos");
  });

  it("lets a second round in only after the first releases the lock", async () => {
    await newAccount("300000000000004");
    const { pool } = getDb();
    const holder = await pool.connect();
    try {
      await holder.query("select pg_advisory_lock(hashtext($1))", ["inout:agent:meta_ads:run"]);
      const blocked = await runMetaAdsRound(stubClient({}), new Date("2026-12-10T12:00:00-03:00"));
      expect(blocked).toEqual({ status: "locked" });
      expect(await testRuns()).toEqual([]);
    } finally {
      await holder.query("select pg_advisory_unlock(hashtext($1))", ["inout:agent:meta_ads:run"]);
      holder.release();
    }
    const result = await runMetaAdsRound(stubClient({}), new Date("2026-12-10T12:00:00-03:00"));
    expect(result.status).toBe("ran");
  });
});

describe("collection ranges", () => {
  it("backfills from the first of the month on first collection", async () => {
    const { account } = await newAccount("300000000000020", { monthlyBudgetCents: 100000 });
    const requested: { from: string; to: string }[] = [];
    // R$ 1.500 on the 3rd, registered on the 10th with a R$ 1.000 budget: already over.
    const platform = stubClient({
      requested,
      rows: { "300000000000020": [row("2026-12-03", 150000)] },
    });
    await runMetaAdsRound(platform, new Date("2026-12-10T12:00:00-03:00"));
    expect(requested).toEqual([{ from: "2026-12-01", to: "2026-12-09" }]);
    expect((await findLiveAlert(`${account.id}:overspend_month:2026-12`))?.state).toBe("open");
  });

  // With nothing collected yet the range starts where the window the round judges starts: the first of the month in
  // which the last 3 days of data begin, which is the month before on the 2nd and the 3rd (and the very same window a
  // change of source forgets). On the 1st the data is the month before's last day, and on the 4th the window is the month's.
  it.each([
    ["2026-12-01T12:00:00-03:00", { from: "2026-11-01", to: "2026-11-30" }],
    ["2026-12-02T12:00:00-03:00", { from: "2026-11-01", to: "2026-12-01" }],
    ["2026-12-03T12:00:00-03:00", { from: "2026-11-01", to: "2026-12-02" }],
    ["2026-12-04T12:00:00-03:00", { from: "2026-12-01", to: "2026-12-03" }],
    ["2027-01-02T12:00:00-03:00", { from: "2026-12-01", to: "2027-01-01" }],
  ])("starts a collection with nothing collected yet at the start of the window: round of %s", async (at, expected) => {
    await newAccount("300000000000025", { monthlyBudgetCents: 100000 });
    const requested: { from: string; to: string }[] = [];
    await runMetaAdsRound(stubClient({ requested }), new Date(at));
    expect(requested).toEqual([expected]);
  });

  it("fills gaps left by an outage longer than the refresh window", async () => {
    await newAccount("300000000000021", { monthlyBudgetCents: 100 });
    const requested: { from: string; to: string }[] = [];
    const platform = stubClient({ requested });
    await runMetaAdsRound(platform, new Date("2026-12-10T12:00:00-03:00"));
    requested.length = 0;
    await runMetaAdsRound(platform, new Date("2026-12-16T12:00:00-03:00"));
    // Dec 10-15 were never collected (empty answers are recorded too): all fetched, not just 3 days.
    expect(requested).toEqual([{ from: "2026-12-10", to: "2026-12-15" }]);
  });
});

describe("month closing", () => {
  it("judges the previous month when its last days arrive in the new month", async () => {
    const { account } = await newAccount("300000000000022", { monthlyBudgetCents: 100000 });
    const platform = stubClient({ rows: { "300000000000022": [row("2026-12-31", 150000)] } });
    await runMetaAdsRound(platform, new Date("2027-01-01T12:00:00-03:00"));
    const closing = await findLiveAlert(`${account.id}:overspend_month:2026-12`);
    expect(closing).toMatchObject({ kind: "overspend_month", severity: "critical", state: "open" });

    // Later January rounds without new December days keep the closing alert: the condition did not
    // disappear just because the month key turned.
    await runMetaAdsRound(stubClient({}), new Date("2027-01-05T12:00:00-03:00"));
    expect((await findLiveAlert(`${account.id}:overspend_month:2026-12`))?.state).toBe("open");
  });
});

describe("spend without balance", () => {
  it("judges spend without consulting balance on postpaid accounts", async () => {
    const { account } = await newAccount("300000000000023", { monthlyBudgetCents: 100000 });
    const balanceRequested: string[] = [];
    const platform = stubClient({
      balanceRequested,
      rows: { "300000000000023": [row("2026-12-09", 150000)] },
      balanceFailures: new Set(["300000000000023"]),
    });
    const result = await runMetaAdsRound(platform, new Date("2026-12-10T12:00:00-03:00"));
    expect(result.status).toBe("ran");
    expect(balanceRequested).toEqual([]);
    expect((await findLiveAlert(`${account.id}:overspend_month:2026-12`))?.state).toBe("open");
    expect(await findLiveAlert(`${account.id}:collection_failed:2026-12`)).toBeNull();
  });

  it("judges prepaid spend when the balance check fails and warns about the balance alone", async () => {
    const { account } = await newAccount("300000000000024", { monthlyBudgetCents: 100000, isPrepaid: true });
    const platform = stubClient({
      rows: { "300000000000024": [row("2026-12-09", 150000)] },
      balanceFailures: new Set(["300000000000024"]),
    });
    await runMetaAdsRound(platform, new Date("2026-12-10T12:00:00-03:00"));
    expect((await findLiveAlert(`${account.id}:overspend_month:2026-12`))?.state).toBe("open");
    const unknown = await findLiveAlert(`${account.id}:balance_unknown`);
    expect(unknown).toMatchObject({ kind: "balance_unknown", severity: "warning", state: "open" });
    expect(unknown?.title).toContain("Saldo não conferido");
    expect(await findLiveAlert(`${account.id}:collection_failed:2026-12`)).toBeNull();
  });

  it("never judges prepaid balance from a stale reading", async () => {
    const { account } = await newAccount("300000000000025", { monthlyBudgetCents: 310000, isPrepaid: true });
    const id = "300000000000025";
    await runMetaAdsRound(
      stubClient({ rows: { [id]: [row("2026-12-09", 10000)] }, balances: { [id]: 100000 } }),
      new Date("2026-12-10T12:00:00-03:00"),
    );
    expect((await findLiveAlert(`${account.id}:low_balance:2026-12`))?.state).toBe("open");

    // The next round cannot check the balance: the low-balance alert resolves (nothing fresh backs
    // it) and only the unknown-balance warning stays.
    await runMetaAdsRound(stubClient({ rows: { [id]: [row("2026-12-09", 10000)] } }), new Date("2026-12-10T13:00:00-03:00"));
    expect(await findLiveAlert(`${account.id}:low_balance:2026-12`)).toBeNull();
    expect((await findLiveAlert(`${account.id}:balance_unknown`))?.state).toBe("open");
  });
});

describe("mid-round changes", () => {
  it("skips publishing for accounts deactivated mid-round", async () => {
    const { account } = await newAccount("300000000000031", { monthlyBudgetCents: 100000 });
    const deactivating = {
      platform: "meta" as const,
      fetchDailyInsights: async (_externalId: string, from: string, to: string) => {
        await updateAdAccount(account.id, { active: false });
        return [{ day: "2026-12-09", spendCents: 150000, impressions: 100, clicks: 10, leads: null }].filter(
          (row) => row.day >= from && row.day <= to,
        );
      },
      fetchCurrency: async () => ({ code: "BRL", assumed: false }),
      fetchBalance: async () => null,
    };
    await runMetaAdsRound(deactivating, new Date("2026-12-10T12:00:00-03:00"));
    expect(await findLiveAlert(`${account.id}:overspend_month:2026-12`)).toBeNull();
  });

  it("leaves no collection failure for an account deactivated during a failing collection", async () => {
    const { account } = await newAccount("300000000000032", { monthlyBudgetCents: 100000 });
    const failing = {
      platform: "meta" as const,
      fetchDailyInsights: async () => {
        await updateAdAccount(account.id, { active: false });
        throw new AdsApiError("Falha simulada.");
      },
      fetchCurrency: async () => ({ code: "BRL", assumed: false }),
      fetchBalance: async () => null,
    };
    await runMetaAdsRound(failing, new Date("2026-12-10T12:00:00-03:00"));
    expect(await findLiveAlert(`${account.id}:collection_failed:2026-12`)).toBeNull();
  });

  it("leaves no collection failure when the client is archived during a failing collection", async () => {
    const { client, account } = await newAccount("300000000000036", { monthlyBudgetCents: 100000 });
    const failing = {
      platform: "meta" as const,
      fetchDailyInsights: async () => {
        await updateClient(client.id, { archived: true });
        throw new AdsApiError("Falha simulada.");
      },
      fetchCurrency: async () => ({ code: "BRL", assumed: false }),
      fetchBalance: async () => null,
    };
    await runMetaAdsRound(failing, new Date("2026-12-10T12:00:00-03:00"));
    expect(await findLiveAlert(`${account.id}:collection_failed:2026-12`)).toBeNull();
  });
});

describe("anti-noise", () => {
  it("notifies once and leaves the row untouched while nothing changes", async () => {
    const { client: owner, account } = await newAccount("300000000000005", { monthlyBudgetCents: 100 });
    const client = stubClient({ rows: { "300000000000005": [row("2026-12-09", 50000)] } });
    await runMetaAdsRound(client, new Date("2026-12-10T12:00:00-03:00"));
    await runMetaAdsRound(client, new Date("2026-12-10T13:00:00-03:00"));

    const alerts = (await listAgentAlerts({ state: "open" })).filter((alert) => alert.clientId === owner.id);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].lastNotifiedAt).toEqual(new Date("2026-12-10T12:00:00-03:00"));
    expect(alerts[0].metrics).toMatchObject({ monthTotalCents: 50000 });
    expect(alerts[0].dedupeKey).toBe(`${account.id}:overspend_month:2026-12`);
  });

  it("notifies again when the reading worsens", async () => {
    const { client, account } = await newAccount("300000000000006", { monthlyBudgetCents: 100 });
    await runMetaAdsRound(
      stubClient({ rows: { "300000000000006": [row("2026-12-09", 50000)] } }),
      new Date("2026-12-10T12:00:00-03:00"),
    );
    await runMetaAdsRound(
      stubClient({ rows: { "300000000000006": [row("2026-12-08", 50000), row("2026-12-09", 90000)] } }),
      new Date("2026-12-10T13:00:00-03:00"),
    );

    const alerts = (await listAgentAlerts({ state: "open" })).filter((alert) => alert.clientId === client.id);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].lastNotifiedAt).toEqual(new Date("2026-12-10T13:00:00-03:00"));
    expect(alerts[0].metrics).toMatchObject({ monthTotalCents: 140000 });
    expect(alerts[0].dedupeKey).toBe(`${account.id}:overspend_month:2026-12`);
  });

  it("notifies again after 3 business days without change, skipping the weekend", async () => {
    const { account } = await newAccount("300000000000007", { monthlyBudgetCents: 100 });
    // Friday Dec 4: the round backfills Dec 1-3 and keeps the two earlier days.
    await storeDailyInsights(
      account.id,
      [row("2026-12-02", 20000), row("2026-12-03", 20000)],
      new Date("2026-12-04T12:00:00-03:00"),
      { from: "2026-12-02", to: "2026-12-03" },
    );
    const friday = stubClient({
      rows: { "300000000000007": [row("2026-12-02", 20000), row("2026-12-03", 20000)] },
    });
    await runMetaAdsRound(friday, new Date("2026-12-04T12:00:00-03:00"));
    expect((await findLiveAlert(`${account.id}:overspend_month:2026-12`))?.lastNotifiedAt).toEqual(
      new Date("2026-12-04T12:00:00-03:00"),
    );

    // Monday Dec 7: 1 business day later, same total — silent.
    await runMetaAdsRound(stubClient({}), new Date("2026-12-07T12:00:00-03:00"));
    expect((await findLiveAlert(`${account.id}:overspend_month:2026-12`))?.lastNotifiedAt).toEqual(
      new Date("2026-12-04T12:00:00-03:00"),
    );
    // Wednesday Dec 9: 3 business days later (Mon, Tue, Wed) — re-notified.
    await runMetaAdsRound(stubClient({}), new Date("2026-12-09T12:00:00-03:00"));

    // (A no_spend_active opens along the way as the recent days go quiet; the overspend row below
    // is the one this test follows.)
    const overspend = await findLiveAlert(`${account.id}:overspend_month:2026-12`);
    expect(overspend?.state).toBe("open");
    expect(overspend?.lastNotifiedAt).toEqual(new Date("2026-12-09T12:00:00-03:00"));
  });

  it("resolves the open alert when the condition disappears", async () => {
    const { account } = await newAccount("300000000000008", { monthlyBudgetCents: 310000 });
    // Way above pace first: expected 90000 on Dec 10, total 200000.
    await runMetaAdsRound(
      stubClient({
        rows: { "300000000000008": [row("2026-12-07", 150000), row("2026-12-08", 10000), row("2026-12-09", 40000)] },
      }),
      new Date("2026-12-10T12:00:00-03:00"),
    );
    expect((await findLiveAlert(`${account.id}:pace_above:2026-12`))?.state).toBe("open");

    // Meta adjusts the days down to the plan: total 90000 = expected, the alert resolves.
    await runMetaAdsRound(
      stubClient({
        rows: { "300000000000008": [row("2026-12-07", 40000), row("2026-12-08", 10000), row("2026-12-09", 40000)] },
      }),
      new Date("2026-12-10T13:00:00-03:00"),
    );
    expect(await findLiveAlert(`${account.id}:pace_above:2026-12`)).toBeNull();
    const resolved = await listAgentAlerts({ state: "resolved" });
    expect(resolved.map((alert) => alert.dedupeKey)).toContain(`${account.id}:pace_above:2026-12`);
  });

  it("brings an acknowledged alert back open when it worsens", async () => {
    const { account } = await newAccount("300000000000009", { monthlyBudgetCents: 100 });
    await runMetaAdsRound(
      stubClient({ rows: { "300000000000009": [row("2026-12-09", 50000)] } }),
      new Date("2026-12-10T12:00:00-03:00"),
    );
    const opened = await findLiveAlert(`${account.id}:overspend_month:2026-12`);
    const viewer = await fx.createUser();
    await acknowledgeAlert(opened!.id, viewer.id);
    expect((await findLiveAlert(`${account.id}:overspend_month:2026-12`))?.state).toBe("acknowledged");

    await runMetaAdsRound(
      stubClient({ rows: { "300000000000009": [row("2026-12-09", 90000)] } }),
      new Date("2026-12-10T13:00:00-03:00"),
    );
    const reopened = await findLiveAlert(`${account.id}:overspend_month:2026-12`);
    expect(reopened?.state).toBe("open");
    expect(reopened?.metrics).toMatchObject({ monthTotalCents: 90000 });
  });
});

describe("missing token", () => {
  it("records one configuration failure and resolves it once a collection succeeds", async () => {
    await recordMisconfiguredRun(new Date("2026-12-10T12:00:00-03:00"));
    await recordMisconfiguredRun(new Date("2026-12-10T13:00:00-03:00"));

    const failures = await testRuns();
    expect(failures).toEqual([{ status: "failed" }, { status: "failed" }]);
    const alerts = (await listAgentAlerts({ state: "open" })).filter((alert) => alert.clientId === null);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      kind: "collection_failed",
      severity: "warning",
      clientId: null,
      adAccountId: null,
      dedupeKey: "config:collection_failed",
    });

    await newAccount("300000000000010");
    await runMetaAdsRound(
      stubClient({ rows: { "300000000000010": [row("2026-12-09", 10000)] } }),
      new Date("2026-12-10T14:00:00-03:00"),
    );
    expect(await findLiveAlert("config:collection_failed")).toBeNull();
  });

  it("serializes misconfigured rounds through the same lock", async () => {
    const now = new Date("2026-12-10T12:00:00-03:00");
    const [first, second] = await Promise.all([recordMisconfiguredRun(now), recordMisconfiguredRun(now)]);
    expect([first.status, second.status].sort()).toEqual(["locked", "ran"]);
    expect(await testRuns()).toEqual([{ status: "failed" }]);
    const alerts = (await listAgentAlerts({ state: "open" })).filter(
      (alert) => alert.dedupeKey === "config:collection_failed",
    );
    expect(alerts).toHaveLength(1);
  });

  it("skips a second scheduled misconfigured round for the same slot", async () => {
    const now = new Date("2026-12-10T12:00:00-03:00");
    const first = await recordMisconfiguredRun(now, { trigger: "scheduled", skipUnlessDue: true });
    expect(first.status).toBe("ran");
    const second = await recordMisconfiguredRun(now, { trigger: "scheduled", skipUnlessDue: true });
    expect(second.status).toBe("skipped");
    expect(await testRuns()).toEqual([{ status: "failed" }]);
  });

  it("refuses a corrective task for alerts without a client", async () => {
    await applyDraft(
      {
        kind: "run_missed",
        severity: "warning",
        title: "A rotina do agente não rodou",
        detail: "Detalhe.",
        metrics: {},
        dataAsOf: null,
        dedupeKey: "run_missed",
      },
      { agent: "meta_ads", clientId: null, adAccountId: null },
      new Date("2026-12-10T12:00:00-03:00"),
    );
    const missed = await findLiveAlert("run_missed");
    const owner = await fx.createUser();
    const failure = await createCorrectiveTask(missed!.id, owner.id).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(DataError);
    expect((failure as DataError).message).toContain("não pertence a um cliente");
  });
});

describe("watchdog", () => {
  it("opens run_missed when the business-day round never happened, once", async () => {
    const missed = await checkMissedRun(new Date("2026-12-09T09:00:00-03:00"));
    expect(missed).toMatchObject({ kind: "run_missed", severity: "warning", state: "open" });
    expect(missed?.detail).toContain("9 de dez.");

    const again = await checkMissedRun(new Date("2026-12-09T10:00:00-03:00"));
    expect(again?.id).toBe(missed?.id);

    // A late round recovers the data but leaves the miss: the morning stayed stale.
    await newAccount("300000000000011");
    await runMetaAdsRound(stubClient({}), new Date("2026-12-09T11:00:00-03:00"));
    expect((await findLiveAlert("run_missed"))?.state).toBe("open");

    // The next on-time round resolves it.
    await runMetaAdsRound(stubClient({}), new Date("2026-12-10T08:33:00-03:00"));
    expect(await findLiveAlert("run_missed")).toBeNull();
  });

  it("does not open run_missed after an on-time round with a partial failure", async () => {
    await newAccount("300000000000042", { monthlyBudgetCents: 310000 });
    const { account: broken } = await newAccount("300000000000043", { monthlyBudgetCents: 310000 });
    const platform = stubClient({
      rows: { "300000000000042": [row("2026-12-08", 10000)] },
      failures: new Set(["300000000000043"]),
    });
    const result = await runMetaAdsRound(platform, new Date("2026-12-09T08:31:00-03:00"));
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    // The partial failure stays visible: the round failed and the per-account alert is open.
    expect(result.run.status).toBe("failed");
    expect(result.run.accountsRead).toBe(1);
    expect((await findLiveAlert(`${broken.id}:collection_failed:2026-12`))?.state).toBe("open");

    // The routine did run on time: the watchdog opens no missed-run alert on top of it.
    expect(await checkMissedRun(new Date("2026-12-09T08:36:00-03:00"))).toBeNull();
    expect(await findLiveAlert("run_missed")).toBeNull();
  });

  it("does not open run_missed after an on-time round whose only account bills in another currency", async () => {
    const { account } = await newAccount("300000000000047", { monthlyBudgetCents: 100000 });
    const platform = stubClient({
      currencies: { "300000000000047": "USD" },
      rows: { "300000000000047": [row("2026-12-08", 10000)] },
    });
    const result = await runMetaAdsRound(platform, new Date("2026-12-09T08:31:00-03:00"));
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    // The account was consulted and answered (its currency), but its spend was never read: the
    // round stays a failure with incomplete coverage, and only the currency warning is open.
    expect(result.run.status).toBe("failed");
    expect(result.run.error).toBe("O gasto de nenhuma conta pôde ser lido.");
    expect((await findLiveAlert(`${account.id}:unsupported_currency`))?.state).toBe("open");

    // The routine did run on time, so the watchdog adds no missed-run alert on top of it.
    expect(await checkMissedRun(new Date("2026-12-09T08:36:00-03:00"))).toBeNull();
    expect(await findLiveAlert("run_missed")).toBeNull();
    // The consultation is recorded on the run row, so the watchdog can tell this round apart
    // from one where no account answered at all.
    expect(result.run.accountsRead).toBe(1);
  });

  it("still opens run_missed when the partial failure ran late", async () => {
    await newAccount("300000000000044", { monthlyBudgetCents: 310000 });
    await newAccount("300000000000045", { monthlyBudgetCents: 310000 });
    const platform = stubClient({
      rows: { "300000000000044": [row("2026-12-08", 10000)] },
      failures: new Set(["300000000000045"]),
    });
    await runMetaAdsRound(platform, new Date("2026-12-09T09:31:00-03:00"));
    const missed = await checkMissedRun(new Date("2026-12-09T09:36:00-03:00"));
    expect(missed?.state).toBe("open");
  });

  it("stays quiet while a fresh round runs, and fails a stuck one", async () => {
    const now = new Date("2026-12-09T09:00:00-03:00");
    await getDb().db.insert(agentRuns).values({ agent: "meta_ads", status: "running", startedAt: new Date(now.getTime() - 60_000) });
    expect(await checkMissedRun(now)).toBeNull();

    const stuck = await getDb().db
      .insert(agentRuns)
      .values({ agent: "meta_ads", status: "running", startedAt: new Date(now.getTime() - 31 * 60_000) })
      .returning();
    expect(await markStuckRuns(now)).toBeGreaterThanOrEqual(1);
    const [marked] = await getDb().db.select().from(agentRuns).where(eq(agentRuns.id, stuck[0].id));
    expect(marked).toMatchObject({ status: "failed" });
    expect(marked.error).toContain("30 minutos");
  });

  it("keeps run_missed when the watchdog already failed the on-time round", async () => {
    await newAccount("300000000000033");
    const start = new Date("2026-12-09T08:31:00-03:00");
    let release!: (rows: DailyInsight[]) => void;
    const gate = new Promise<DailyInsight[]>((resolve) => {
      release = resolve;
    });
    const slow = {
      platform: "meta" as const,
      fetchDailyInsights: async () => gate,
      fetchCurrency: async () => ({ code: "BRL", assumed: false }),
      fetchBalance: async () => null,
    };
    const pending = runMetaAdsRound(slow, start);
    await vi.waitFor(async () => {
      expect(await testRuns()).toEqual([{ status: "running" }]);
    });
    // Past 30 minutes the watchdog fails the stuck round and opens the missed-run alert.
    const missed = await checkMissedRun(new Date("2026-12-09T09:05:00-03:00"));
    expect(missed?.state).toBe("open");

    release([]);
    const result = await pending;
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    expect(result.run.status).toBe("failed");
    // The late finish did not win the running → ok write, so the miss stays open.
    expect((await findLiveAlert("run_missed"))?.state).toBe("open");
  });
});

describe("budgets by month", () => {
  it("closes December against the December budget after the January budget is registered", async () => {
    // Created in December with a R$ 1.000 budget (the current-month budget of the creation).
    const { account } = await newAccount("300000000000040", { monthlyBudgetCents: 100000 });
    const id = "300000000000040";
    await runMetaAdsRound(
      stubClient({ rows: { [id]: [row("2026-12-30", 80000)] } }),
      new Date("2026-12-31T12:00:00-03:00"),
    );
    // The January budget (R$ 500) lands before the last December day is collected.
    await setAccountBudgetForMonth(account.id, "2027-01", 50000);
    await runMetaAdsRound(
      stubClient({ rows: { [id]: [row("2026-12-30", 80000), row("2026-12-31", 10000)] } }),
      new Date("2027-01-01T12:00:00-03:00"),
    );
    // December total R$ 900 fits its own R$ 1.000 budget: no closing overspend, even though the
    // same total would burst the January budget.
    expect(await findLiveAlert(`${account.id}:overspend_month:2026-12`)).toBeNull();

    // January itself is judged against the January budget.
    await runMetaAdsRound(
      stubClient({ rows: { [id]: [row("2027-01-09", 60000)] } }),
      new Date("2027-01-10T12:00:00-03:00"),
    );
    const january = await findLiveAlert(`${account.id}:overspend_month:2027-01`);
    expect(january?.state).toBe("open");
    expect(january?.metrics).toMatchObject({ monthTotalCents: 60000, monthlyBudgetCents: 50000, overCents: 10000 });
  });

  it("does not judge a closing month without a budget of its own", async () => {
    const { account } = await newAccount("300000000000041", { monthlyBudgetCents: null });
    await setAccountBudgetForMonth(account.id, "2027-01", 50000);
    await runMetaAdsRound(
      stubClient({ rows: { "300000000000041": [row("2026-12-31", 90000)] } }),
      new Date("2027-01-01T12:00:00-03:00"),
    );
    // No December budget: the January one is never borrowed as a substitute.
    expect(await findLiveAlert(`${account.id}:overspend_month:2026-12`)).toBeNull();
  });
});

describe("account currency", () => {
  it("does not compare budget or pace for a non-BRL account and warns instead", async () => {
    const { account } = await newAccount("300000000000038", { monthlyBudgetCents: 100000 });
    const platform = stubClient({
      currencies: { "300000000000038": "USD" },
      rows: { "300000000000038": [row("2026-12-09", 150000)] },
    });
    const result = await runMetaAdsRound(platform, new Date("2026-12-10T12:00:00-03:00"));
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    // The spend was never read, so the round reads as incomplete coverage, not success.
    expect(result.run.status).toBe("failed");

    const warning = await findLiveAlert(`${account.id}:unsupported_currency`);
    expect(warning).toMatchObject({ kind: "unsupported_currency", severity: "warning", state: "open" });
    expect(warning?.detail).toContain("USD");
    expect(await findLiveAlert(`${account.id}:overspend_month:2026-12`)).toBeNull();
    expect(await findLiveAlert(`${account.id}:pace_above:2026-12`)).toBeNull();
    // Foreign-currency cents never enter the BRL spend store.
    const stored = await getDb().db.select().from(adAccountDaily).where(eq(adAccountDaily.adAccountId, account.id));
    expect(stored).toEqual([]);
  });

  it("counts a non-BRL account as incomplete coverage even after the warning is seen", async () => {
    const { account } = await newAccount("300000000000046", { monthlyBudgetCents: 100000 });
    const now = new Date("2026-12-10T12:00:00-03:00");
    const result = await runMetaAdsRound(
      stubClient({ currencies: { "300000000000046": "USD" }, rows: { "300000000000046": [row("2026-12-09", 150000)] } }),
      now,
    );
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    // The spend was never read: the round cannot read as "everything checked"...
    expect(result.run.status).toBe("failed");
    // ...and the account carries only the currency warning, no second collection failure.
    const warning = await findLiveAlert(`${account.id}:unsupported_currency`);
    expect(warning?.state).toBe("open");
    expect(await findLiveAlert(`${account.id}:collection_failed:2026-12`)).toBeNull();

    const viewer = await fx.createUser();
    await acknowledgeAlert(warning!.id, viewer.id);
    expect(await listAgentAlerts({ state: "open" })).toEqual([]);
    const last = await getLastAgentRun("meta_ads");
    expect(quietState(last, now)).toBe("failed");
  });
});

describe("partial failure", () => {
  it("fails the round when one active account cannot be read, even if another can", async () => {
    await newAccount("300000000000034", { monthlyBudgetCents: 310000 });
    const { account: broken } = await newAccount("300000000000035", { monthlyBudgetCents: 310000 });
    const now = new Date("2026-12-10T12:00:00-03:00");
    const platform = stubClient({
      // Exactly on pace on Dec 10: R$ 900 of a R$ 3.100 budget after 9 elapsed days.
      rows: { "300000000000034": [row("2026-12-07", 30000), row("2026-12-08", 30000), row("2026-12-09", 30000)] },
      failures: new Set(["300000000000035"]),
    });
    const result = await runMetaAdsRound(platform, now);
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    expect(result.run.status).toBe("failed");
    expect(result.run.accountsRead).toBe(1);
    expect(result.run.error).toBe("O gasto de parte das contas não pôde ser lido.");

    // Seeing the failure away leaves no open alert, but the quiet screens still report the failure
    // instead of "Tudo dentro do planejado": one account was never checked.
    const failure = await findLiveAlert(`${broken.id}:collection_failed:2026-12`);
    const viewer = await fx.createUser();
    await acknowledgeAlert(failure!.id, viewer.id);
    expect(await listAgentAlerts({ state: "open" })).toEqual([]);
    const last = await getLastAgentRun("meta_ads");
    expect(quietState(last, now)).toBe("failed");
  });

  it("keeps the round ok when only the balance is unavailable", async () => {
    const { account } = await newAccount("300000000000037", { monthlyBudgetCents: 310000, isPrepaid: true });
    const platform = stubClient({
      rows: { "300000000000037": [row("2026-12-07", 30000), row("2026-12-08", 30000), row("2026-12-09", 30000)] },
      balanceFailures: new Set(["300000000000037"]),
    });
    const result = await runMetaAdsRound(platform, new Date("2026-12-10T12:00:00-03:00"));
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    expect(result.run.status).toBe("ok");
    expect((await findLiveAlert(`${account.id}:balance_unknown`))?.state).toBe("open");
  });
});
