import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray, isNull, like, notInArray } from "drizzle-orm";
import { AdsApiError, FakeAdsClient, type AdsPlatformClient, type DailyInsight } from "@/ads";
import { applyDraft } from "@/agent/notify";
import { checkMissedRun, findLiveAlert, markStuckRuns, recordMisconfiguredRun, runMetaAdsRound } from "@/agent";
import { closeSharedDb, getDb } from "@/db/client";
import { adAccountBalance, adAccountDaily, adAccounts, agentAlerts, agentRuns, clients } from "@/db/schema";
import {
  acknowledgeAlert,
  createAdAccount,
  createClient,
  createCorrectiveTask,
  DataError,
  listAgentAlerts,
  storeDailyInsights,
} from "@/data";
import { createFixtures } from "./fixtures";

const fx = createFixtures();
// Runs carry no client, so this file — the only one opening runs — snapshots the table before each
// test and cleans and asserts only on rows it opened. Seed and other suites stay out of the way.
let knownRunIds: string[] = [];

beforeEach(async () => {
  knownRunIds = (await getDb().db.select({ id: agentRuns.id }).from(agentRuns)).map((row) => row.id);
});

async function cleanup() {
  const { db } = getDb();
  const ownClients = db.select({ id: clients.id }).from(clients).where(like(clients.slug, `${fx.run}-%`));
  const ownAccounts = db.select({ id: adAccounts.id }).from(adAccounts).where(inArray(adAccounts.clientId, ownClients));
  await db.delete(agentAlerts).where(inArray(agentAlerts.clientId, ownClients));
  await db.delete(agentAlerts).where(isNull(agentAlerts.clientId));
  // The fail-everything round raises collection failures on seed accounts too; only this file fails
  // collections, so every such row is test fallout and goes.
  await db
    .delete(agentAlerts)
    .where(and(eq(agentAlerts.kind, "collection_failed"), notInArray(agentAlerts.clientId, ownClients)));
  await db.delete(adAccountDaily).where(inArray(adAccountDaily.adAccountId, ownAccounts));
  await db.delete(adAccountBalance).where(inArray(adAccountBalance.adAccountId, ownAccounts));
  await db.delete(adAccounts).where(inArray(adAccounts.id, ownAccounts));
  await db
    .delete(agentRuns)
    .where(knownRunIds.length > 0 ? notInArray(agentRuns.id, knownRunIds) : undefined);
  await fx.cleanup();
}

afterEach(cleanup);
afterAll(() => closeSharedDb());

/** A platform client with scripted rows per account id, failing where told to (or everywhere). */
function stubClient(options: {
  rows?: Record<string, DailyInsight[]>;
  balances?: Record<string, number | null>;
  failures?: Set<string>;
  failAll?: boolean;
}): AdsPlatformClient {
  return {
    platform: "meta",
    fetchDailyInsights: async (accountId, from, to) => {
      if (options.failAll || options.failures?.has(accountId)) throw new AdsApiError("Falha simulada.");
      return (options.rows?.[accountId] ?? []).filter((row) => row.day >= from && row.day <= to);
    },
    fetchBalance: async (accountId) => {
      if (options.failAll || options.failures?.has(accountId)) throw new AdsApiError("Falha simulada.");
      const balance = options.balances?.[accountId];
      return balance === undefined || balance === null ? null : { balanceCents: balance };
    },
  };
}

function row(day: string, spendCents: number): DailyInsight {
  return { day, spendCents, impressions: 100, clicks: 10, leads: null };
}

async function newAccount(externalId: string, input: Record<string, unknown> = {}) {
  const client = await createClient({ name: fx.name(), slug: fx.slug() });
  const account = await createAdAccount({
    clientId: client.id,
    platform: "meta",
    externalAccountId: externalId,
    name: `Conta ${externalId}`,
    monthlyBudgetCents: 310000,
    ...input,
  });
  return { client, account };
}

async function testRuns(): Promise<{ status: string }[]> {
  return getDb()
    .db.select({ status: agentRuns.status })
    .from(agentRuns)
    .where(knownRunIds.length > 0 ? notInArray(agentRuns.id, knownRunIds) : undefined);
}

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
    // The round reads every active account (seed and parallel suites included), so only lower bounds hold.
    expect(result.run.status).toBe("ok");
    expect(result.run.error).toBeNull();
    expect(result.run.accountsRead).toBeGreaterThanOrEqual(1);
    expect(result.run.alertsOpened).toBeGreaterThanOrEqual(1);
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
    expect(result.run).toMatchObject({ status: "failed", accountsRead: 0, error: "Nenhuma conta pôde ser lida." });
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
    // Friday Dec 4: pre-store the two earlier days (the round only collects the last 3).
    await storeDailyInsights(account.id, [row("2026-12-02", 20000), row("2026-12-03", 20000)], new Date("2026-12-04T12:00:00-03:00"));
    const friday = stubClient({ rows: { "300000000000007": [row("2026-12-03", 20000)] } });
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
    await storeDailyInsights(
      account.id,
      [row("2026-12-01", 150000), row("2026-12-02", 10000)],
      new Date("2026-12-10T12:00:00-03:00"),
    );
    await runMetaAdsRound(
      stubClient({ rows: { "300000000000008": [row("2026-12-09", 40000)] } }),
      new Date("2026-12-10T12:00:00-03:00"),
    );
    expect((await findLiveAlert(`${account.id}:pace_above:2026-12`))?.state).toBe("open");

    // Meta adjusts the days down to the plan: total 90000 = expected, the alert resolves.
    await storeDailyInsights(
      account.id,
      [row("2026-12-01", 40000), row("2026-12-02", 10000)],
      new Date("2026-12-10T13:00:00-03:00"),
    );
    await runMetaAdsRound(
      stubClient({ rows: { "300000000000008": [row("2026-12-09", 40000)] } }),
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

    // A round happening resolves the miss.
    await newAccount("300000000000011");
    await runMetaAdsRound(stubClient({}), new Date("2026-12-09T11:00:00-03:00"));
    expect(await findLiveAlert("run_missed")).toBeNull();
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
});
