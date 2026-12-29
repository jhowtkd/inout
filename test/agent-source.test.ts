import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { AdsApiError, NektAdsClient, type AdsPlatformClient } from "@/ads";
import { runMetaAdsRound, SOURCE_RETRY_DELAY_MS } from "@/agent";
import { generate } from "@/assistant/loop";
import type { Respond } from "@/assistant/openai";
import { toolOutput } from "@/assistant/tools";
import { addDaysKey } from "@/agent/calendar";
import * as notify from "@/agent/notify";
import { applyDraft } from "@/agent/notify";
import { getDb } from "@/db/client";
import { adAccountBalance, adAccountCollectedDays, adAccountDaily, adAccounts, agentAlerts, agentRuns } from "@/db/schema";
import {
  createAdAccount,
  createClient,
  createCorrectiveTask,
  listAgentAlerts,
  setAccountBudgetForMonth,
  updateAdAccount,
  updateClient,
  type AgentAlert,
} from "@/data";
import { row, source, stubClient, type SlugSeen } from "./agent-helpers";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures } from "./fixtures";
import { ACCOUNT, client as nektClient, fakeNekt, INSIGHTS_HEADER, insightsCsv, json, KEY, OTHER_ACCOUNT, SLUG, sourceBody, TABLES_URL } from "./nekt-fake";

const fx = createFixtures();

// Own disposable database ("source" tag): the round reads and writes every active account.
beforeAll(() => setupAgentTestDb("source"), 60_000);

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

// Friday 11 Dec 2026, 08:30 in São Paulo: "today" is the 11th and the data covers up to the 10th.
const NOW = new Date("2026-12-11T08:30:00-03:00");
const SYNCED_TODAY = "2026-12-11T06:05:28-03:00";
const SYNCED_YESTERDAY = "2026-12-10T06:04:51-03:00";
const THREE_DAYS = [row("2026-12-08", 20000), row("2026-12-09", 20000), row("2026-12-10", 20000)];

/** The wait of the round, instant: the waits are recorded, never slept. */
function instantSleep(waits: number[] = []) {
  return async (ms: number) => {
    waits.push(ms);
  };
}

async function newAccount(externalId: string, input: Record<string, unknown> = {}) {
  const client = await createClient({ name: fx.name(), slug: fx.slug() });
  const account = await createAdAccount({
    clientId: client.id,
    platform: "meta",
    externalAccountId: externalId,
    name: `Conta ${externalId}`,
    nektSourceSlug: SLUG,
    monthlyBudgetCents: 50000,
    ...input,
  });
  const budget = input.monthlyBudgetCents === undefined ? 50000 : input.monthlyBudgetCents;
  if (typeof budget === "number") await setAccountBudgetForMonth(account.id, "2026-12", budget);
  return { client, account };
}

async function alertsOf(accountId: string): Promise<AgentAlert[]> {
  return getDb().db.select().from(agentAlerts).where(eq(agentAlerts.adAccountId, accountId));
}

async function liveSourceAlerts(accountId: string): Promise<AgentAlert[]> {
  return (await alertsOf(accountId)).filter(
    (alert) => ["source_stale", "source_failed"].includes(alert.kind) && alert.state !== "resolved",
  );
}

async function storedDays(accountId: string): Promise<number> {
  const { db } = getDb();
  const daily = await db.select().from(adAccountDaily).where(eq(adAccountDaily.adAccountId, accountId));
  const collected = await db.select().from(adAccountCollectedDays).where(eq(adAccountCollectedDays.adAccountId, accountId));
  return daily.length + collected.length;
}

describe("a source that synced today", () => {
  it("collects, evaluates and names the sync in the source line of the alert", async () => {
    const { client, account } = await newAccount("400000000000001");
    const slugs: SlugSeen[] = [];
    const platform = stubClient({
      rows: { "400000000000001": THREE_DAYS },
      sources: { [SLUG]: source(SYNCED_TODAY) },
      slugsSeen: slugs,
    });

    const result = await runMetaAdsRound(platform, NOW, { sleep: instantSleep() });
    expect(result.status).toBe("ran");
    if (result.status !== "ran") return;
    expect(result.run).toMatchObject({ status: "ok", error: null, accountsRead: 1, alertsOpened: 1 });

    const [alert] = (await listAgentAlerts({ state: "open" })).filter((item) => item.clientId === client.id);
    expect(alert).toMatchObject({ kind: "overspend_month", severity: "critical" });
    // "Nekt, sincronizado em 11/12 às 06:05" is the source and date line the alert has always carried.
    expect(alert!.detail).toContain("Fonte: Nekt, sincronizado em 11/12 às 06:05; dados do Meta Ads até 10 de dez. (1 dia de atraso).");
    expect(alert!.detail).not.toContain("Observação");
    expect(alert!.metrics.syncedAt).toBe(new Date(SYNCED_TODAY).toISOString());
    expect(alert!.dataAsOf).toBe("2026-12-10");
    expect(await liveSourceAlerts(account.id)).toEqual([]);
    // The client was handed the source slug of the account with every call.
    expect(slugs.length).toBeGreaterThan(0);
    expect(slugs.every((call) => call.slug === SLUG && call.accountId === "400000000000001")).toBe(true);
  });

  it("treats a partial success as a success and says so in the alert", async () => {
    const { client } = await newAccount("400000000000002");
    const platform = stubClient({
      rows: { "400000000000002": THREE_DAYS },
      sources: { [SLUG]: source(SYNCED_TODAY, { runStatus: "partial_success" }) },
    });
    const result = await runMetaAdsRound(platform, NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(result.run.status).toBe("ok");
    const [alert] = (await listAgentAlerts({ state: "open" })).filter((item) => item.clientId === client.id);
    expect(alert!.kind).toBe("overspend_month");
    expect(alert!.detail).toContain("sincronizado em 11/12 às 06:05");
    expect(alert!.detail).toContain("Observação: a última sincronização da Nekt foi parcial, então os números podem estar incompletos.");
  });

  it("keeps the old source line for a client without a data pipeline", async () => {
    const { client } = await newAccount("400000000000003");
    const platform = stubClient({ rows: { "400000000000003": THREE_DAYS } });
    expect(platform.fetchSource).toBeUndefined();
    const result = await runMetaAdsRound(platform, NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(result.run.status).toBe("ok");
    const [alert] = (await listAgentAlerts({ state: "open" })).filter((item) => item.clientId === client.id);
    expect(alert!.detail).toContain("Fonte: Meta Ads, dados até 10 de dez. (1 dia de atraso).");
    expect(alert!.metrics.syncedAt).toBeUndefined();
  });
});

describe("a source whose data is late (source_stale)", () => {
  it("opens an attention alert with the hour of the last sync and does not evaluate the account", async () => {
    const { client, account } = await newAccount("400000000000011");
    const calls: SlugSeen[] = [];
    const platform = stubClient({
      rows: { "400000000000011": THREE_DAYS },
      sources: { [SLUG]: source(SYNCED_YESTERDAY) },
      slugsSeen: calls,
    });

    const result = await runMetaAdsRound(platform, NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");

    const alerts = await alertsOf(account.id);
    expect(alerts.map((alert) => alert.kind)).toEqual(["source_stale"]);
    const [alert] = alerts;
    expect(alert).toMatchObject({
      kind: "source_stale",
      severity: "warning",
      state: "open",
      clientId: client.id,
      title: "Dados atrasados — Conta 400000000000011",
      dataAsOf: null,
      dedupeKey: `${account.id}:source_stale:2026-12-11`,
    });
    // The text says when the last sync was, that the account was left out and that the rest stays as it was.
    expect(alert!.detail).toContain("a última sincronização foi em 10/12 às 06:04, antes de hoje");
    expect(alert!.detail).toContain("não foi avaliada na rodada de 11 de dez.");
    expect(alert!.detail).toContain("os avisos de verba e ritmo ficam como estavam");
    expect(alert!.detail).toContain("Fonte: Nekt, sincronizado em 10/12 às 06:04.");
    expect(alert!.metrics.syncedAt).toBe(new Date(SYNCED_YESTERDAY).toISOString());

    // Nothing was collected or evaluated with old data: no call for spend, no stored day, no month alert.
    expect(calls).toEqual([]);
    expect(await storedDays(account.id)).toBe(0);

    // The round did not read the account, but the platform answered about it.
    expect(result.run).toMatchObject({ status: "failed", error: "O gasto de nenhuma conta pôde ser lido.", accountsRead: 1, alertsOpened: 1 });
  });

  it("leaves the spend and pace alerts exactly as they were", async () => {
    const { client, account } = await newAccount("400000000000012");
    // Thursday: a good sync, the overspend alert opens.
    const thursday = new Date("2026-12-10T08:30:00-03:00");
    await runMetaAdsRound(
      stubClient({
        rows: { "400000000000012": [row("2026-12-08", 30000), row("2026-12-09", 30000)] },
        sources: { [SLUG]: source("2026-12-10T06:05:00-03:00") },
      }),
      thursday,
      { sleep: instantSleep() },
    );
    const before = (await alertsOf(account.id)).find((alert) => alert.kind === "overspend_month")!;
    expect(before.state).toBe("open");

    // Friday: the sync did not run. The month alert is neither resolved nor touched; the source alert is added.
    await runMetaAdsRound(stubClient({ rows: {}, sources: { [SLUG]: source("2026-12-10T06:05:00-03:00") } }), NOW, {
      sleep: instantSleep(),
    });
    const after = (await alertsOf(account.id)).find((alert) => alert.kind === "overspend_month")!;
    expect(after).toMatchObject({ id: before.id, state: "open", detail: before.detail, title: before.title });
    expect(after.metrics).toEqual(before.metrics);
    expect(after.lastNotifiedAt).toEqual(before.lastNotifiedAt);
    expect((await liveSourceAlerts(account.id)).map((alert) => alert.kind)).toEqual(["source_stale"]);
    expect((await listAgentAlerts({ state: "open" })).filter((alert) => alert.clientId === client.id)).toHaveLength(2);
  });

  it("says so when the source never synced, was canceled, or is still running after the second look", async () => {
    const cases: [string, ReturnType<typeof source>, string][] = [
      ["400000000000013", { status: "idle", active: true, lastRun: null }, "ainda não tem nenhuma sincronização registrada"],
      ["400000000000014", source("2026-12-11T06:03:00-03:00", { runStatus: "canceled" }), "não foi concluída (11/12 às 06:03)"],
      [
        "400000000000015",
        source(null, { runStatus: "running", startedAt: "2026-12-11T06:00:02-03:00" }),
        "ainda não tinha terminado (começou em 11/12 às 06:00), mesmo depois de uma segunda olhada",
      ],
    ];
    for (const [id, snapshot, text] of cases) {
      const { account } = await newAccount(id, { nektSourceSlug: `fonte-${id}` });
      await runMetaAdsRound(stubClient({ rows: {}, sources: { [`fonte-${id}`]: snapshot } }), NOW, { sleep: instantSleep() });
      const [alert] = await liveSourceAlerts(account.id);
      expect(alert, id).toMatchObject({ kind: "source_stale", severity: "warning" });
      expect(alert!.detail, id).toContain(text);
    }
  });

  it("stays silent on a second round of the same day, whoever starts it", async () => {
    const { account } = await newAccount("400000000000016");
    const platform = () => stubClient({ rows: {}, sources: { [SLUG]: source(SYNCED_YESTERDAY) } });
    const first = await runMetaAdsRound(platform(), NOW, { sleep: instantSleep() });
    const second = await runMetaAdsRound(platform(), new Date("2026-12-11T12:00:00-03:00"), { trigger: "manual", sleep: instantSleep() });
    if (first.status !== "ran" || second.status !== "ran") throw new Error("round did not run");
    expect(first.run.alertsOpened).toBe(1);
    expect(second.run.alertsOpened).toBe(0);
    const alerts = await alertsOf(account.id);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.state).toBe("open");
  });

  it("keeps one live source alert per account across the days of an outage", async () => {
    const { account } = await newAccount("400000000000017");
    const stale = () => stubClient({ rows: {}, sources: { [SLUG]: source("2026-12-09T06:00:00-03:00") } });
    await runMetaAdsRound(stale(), new Date("2026-12-10T08:30:00-03:00"), { sleep: instantSleep() });
    await runMetaAdsRound(stale(), NOW, { sleep: instantSleep() });
    const alerts = await alertsOf(account.id);
    expect(alerts.map((alert) => [alert.dedupeKey.slice(-10), alert.state]).sort()).toEqual([
      ["2026-12-10", "resolved"],
      ["2026-12-11", "open"],
    ]);
    expect(await liveSourceAlerts(account.id)).toHaveLength(1);
  });

  it("is resolved by itself, and the account is evaluated again, once the source is back on time", async () => {
    const { client, account } = await newAccount("400000000000018");
    await runMetaAdsRound(stubClient({ rows: { "400000000000018": THREE_DAYS }, sources: { [SLUG]: source(SYNCED_YESTERDAY) } }), NOW, {
      sleep: instantSleep(),
    });
    expect((await liveSourceAlerts(account.id)).map((alert) => alert.kind)).toEqual(["source_stale"]);

    const later = new Date("2026-12-11T11:00:00-03:00");
    const result = await runMetaAdsRound(
      stubClient({ rows: { "400000000000018": THREE_DAYS }, sources: { [SLUG]: source("2026-12-11T09:30:00-03:00") } }),
      later,
      { trigger: "manual", sleep: instantSleep() },
    );
    if (result.status !== "ran") throw new Error("round did not run");
    expect(result.run).toMatchObject({ status: "ok", accountsRead: 1, alertsOpened: 1 });
    expect(await liveSourceAlerts(account.id)).toEqual([]);
    const history = (await alertsOf(account.id)).find((alert) => alert.kind === "source_stale");
    expect(history?.state).toBe("resolved");
    expect((await listAgentAlerts({ state: "open" })).filter((alert) => alert.clientId === client.id).map((alert) => alert.kind)).toEqual([
      "overspend_month",
    ]);
  });
});

describe("a source that failed or is off (source_failed)", () => {
  it("opens a critical alert when the last run failed, and does not evaluate the account", async () => {
    const { client, account } = await newAccount("400000000000021");
    const calls: SlugSeen[] = [];
    const result = await runMetaAdsRound(
      stubClient({
        rows: { "400000000000021": THREE_DAYS },
        sources: { [SLUG]: source("2026-12-11T06:03:10-03:00", { runStatus: "failed" }) },
        slugsSeen: calls,
      }),
      NOW,
      { sleep: instantSleep() },
    );
    if (result.status !== "ran") throw new Error("round did not run");
    const [alert] = await alertsOf(account.id);
    expect(alert).toMatchObject({
      kind: "source_failed",
      severity: "critical",
      state: "open",
      clientId: client.id,
      title: "Fonte com falha — Conta 400000000000021",
      dataAsOf: null,
      dedupeKey: `${account.id}:source_failed:2026-12-11`,
    });
    expect(alert!.detail).toContain("A última execução da fonte da conta Conta 400000000000021 na Nekt falhou (11/12 às 06:03)");
    expect(alert!.detail).toContain("não foi avaliada na rodada de 11 de dez.");
    expect(alert!.detail).toContain("Fonte: Nekt, última execução em 11/12 às 06:03.");
    expect(calls).toEqual([]);
    expect(await storedDays(account.id)).toBe(0);
    expect(result.run.status).toBe("failed");
  });

  it("opens it when the source is inactive or switched off, however recent its last good run", async () => {
    for (const [id, snapshot] of [
      ["400000000000022", source(SYNCED_TODAY, { status: "inactive" })],
      ["400000000000023", source(SYNCED_TODAY, { active: false })],
    ] as const) {
      const { account } = await newAccount(id, { nektSourceSlug: `fonte-${id}` });
      await runMetaAdsRound(stubClient({ rows: {}, sources: { [`fonte-${id}`]: snapshot } }), NOW, { sleep: instantSleep() });
      const [alert] = await liveSourceAlerts(account.id);
      expect(alert, id).toMatchObject({ kind: "source_failed", severity: "critical" });
      expect(alert!.detail).toContain("na Nekt está desativada");
    }
  });

  it("replaces a late-data alert when the source turns into a failed one, and back", async () => {
    const { account } = await newAccount("400000000000024");
    const run = (snapshot: ReturnType<typeof source>, at: string) =>
      runMetaAdsRound(stubClient({ rows: {}, sources: { [SLUG]: snapshot } }), new Date(at), { sleep: instantSleep() });
    await run(source("2026-12-09T06:00:00-03:00"), "2026-12-10T08:30:00-03:00");
    expect((await liveSourceAlerts(account.id)).map((alert) => alert.kind)).toEqual(["source_stale"]);
    await run(source("2026-12-11T06:03:00-03:00", { runStatus: "failed" }), "2026-12-11T08:30:00-03:00");
    expect((await liveSourceAlerts(account.id)).map((alert) => alert.kind)).toEqual(["source_failed"]);
    await run(source("2026-12-14T06:03:00-03:00"), "2026-12-14T08:30:00-03:00");
    expect(await liveSourceAlerts(account.id)).toEqual([]);
  });

  it("acknowledging it does not stop tomorrow's alert, and the acknowledged one is retired", async () => {
    const { account } = await newAccount("400000000000025");
    const failing = () => stubClient({ rows: {}, sources: { [SLUG]: source("2026-12-09T06:00:00-03:00", { runStatus: "failed" }) } });
    await runMetaAdsRound(failing(), new Date("2026-12-10T08:30:00-03:00"), { sleep: instantSleep() });
    const [first] = await alertsOf(account.id);
    await getDb().db.update(agentAlerts).set({ state: "acknowledged" }).where(eq(agentAlerts.id, first!.id));
    await runMetaAdsRound(failing(), NOW, { sleep: instantSleep() });
    const live = await liveSourceAlerts(account.id);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ state: "open", dedupeKey: `${account.id}:source_failed:2026-12-11` });
  });
});

describe("a round that crosses midnight while it waits for a source", () => {
  // Friday 11 Dec 2026, 23:58 in São Paulo: the round judges the 11th (data up to the 10th).
  const LATE = new Date("2026-12-11T23:58:00-03:00");
  const NEXT_MORNING = new Date("2026-12-12T08:30:00-03:00");

  it("leaves the account whose sync ended after midnight for the next round, with no 'late data' alert", async () => {
    const early = await newAccount("400000000000081", { nektSourceSlug: "fonte-a" });
    const waiting = await newAccount("400000000000082", { nektSourceSlug: "fonte-b" });
    const slugs: SlugSeen[] = [];
    const platform = (syncedA = SYNCED_TODAY) =>
      stubClient({
        rows: { "400000000000081": THREE_DAYS, "400000000000082": THREE_DAYS },
        sources: {
          "fonte-a": source(syncedA),
          // Still syncing at 23:58; by the second look the sync has ended, at 00:03 on the 12th.
          "fonte-b": (asked) => (asked === 1 ? source(null, { runStatus: "running" }) : source("2026-12-12T00:03:00-03:00")),
        },
        slugsSeen: slugs,
      });

    const waits: number[] = [];
    const result = await runMetaAdsRound(platform(), LATE, { sleep: instantSleep(waits) });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(waits).toEqual([SOURCE_RETRY_DELAY_MS]);

    // The account whose source synced that morning was read and judged as usual.
    expect(await storedDays(early.account.id)).toBeGreaterThan(0);
    // The other one was not read at all with that sync: no day stored, nothing judged, and no source alert,
    // because the data is not late — it is from after the day this round is judging.
    expect(await storedDays(waiting.account.id)).toBe(0);
    expect(slugs.filter((call) => call.accountId === "400000000000082")).toEqual([]);
    expect(await liveSourceAlerts(waiting.account.id)).toEqual([]);
    const [alert] = await alertsOf(waiting.account.id);
    expect(alert).toMatchObject({ kind: "collection_failed", state: "open" });
    expect(alert!.detail).toContain("(A rodada atravessou a meia-noite enquanto esperava a fonte da Nekt; a conta fica para a próxima rodada, com a nova data de referência.)");
    expect(alert!.title).not.toContain("Dados atrasados");
    // The round says it did not cover everything.
    expect(result.run).toMatchObject({ status: "failed", error: "O gasto de parte das contas não pôde ser lido.", accountsRead: 1 });

    // The next round has the new reference day: the same sync is that day's, and the account is read.
    // (The first account's source has had its nightly sync of the 12th by then.)
    const next = await runMetaAdsRound(platform("2026-12-12T06:05:28-03:00"), NEXT_MORNING, { trigger: "manual", sleep: instantSleep() });
    if (next.status !== "ran") throw new Error("round did not run");
    expect(next.run.status).toBe("ok");
    expect(await storedDays(waiting.account.id)).toBeGreaterThan(0);
    expect((await alertsOf(waiting.account.id)).filter((item) => item.kind === "collection_failed").map((item) => item.state)).toEqual(["resolved"]);
  });
});

describe("a source still syncing", () => {
  it("waits once, looks again for a fresh answer and goes on when the sync finished", async () => {
    const { account } = await newAccount("400000000000031");
    const looks: { slug: string; refresh: boolean }[] = [];
    const waits: number[] = [];
    const platform = stubClient({
      rows: { "400000000000031": THREE_DAYS },
      sources: {
        [SLUG]: (asked) =>
          asked === 1 ? source(null, { runStatus: "running", startedAt: "2026-12-11T06:00:02-03:00" }) : source("2026-12-11T08:33:00-03:00"),
      },
      sourceRequested: looks,
    });
    const result = await runMetaAdsRound(platform, NOW, { sleep: instantSleep(waits) });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(waits).toEqual([SOURCE_RETRY_DELAY_MS]);
    expect(SOURCE_RETRY_DELAY_MS).toBe(5 * 60_000);
    // The second look bypasses what the first one resolved.
    expect(looks).toEqual([
      { slug: SLUG, refresh: false },
      { slug: SLUG, refresh: true },
    ]);
    expect(result.run).toMatchObject({ status: "ok", accountsRead: 1, alertsOpened: 1 });
    expect(await liveSourceAlerts(account.id)).toEqual([]);
    expect((await alertsOf(account.id)).map((alert) => alert.kind)).toEqual(["overspend_month"]);
  });

  it("opens source_stale when it is still running after the second look", async () => {
    const { account } = await newAccount("400000000000032");
    const waits: number[] = [];
    const platform = stubClient({
      rows: { "400000000000032": THREE_DAYS },
      sources: { [SLUG]: source(null, { runStatus: "queued", startedAt: null }) },
    });
    const result = await runMetaAdsRound(platform, NOW, { sleep: instantSleep(waits) });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(waits).toEqual([SOURCE_RETRY_DELAY_MS]);
    const [alert] = await liveSourceAlerts(account.id);
    expect(alert).toMatchObject({ kind: "source_stale", severity: "warning" });
    expect(alert!.detail).toContain("ainda não tinha terminado");
    expect(result.run.status).toBe("failed");
  });

  it("waits one time for the whole round, not once per account, and does not hold back the others", async () => {
    const waiting = await newAccount("400000000000033", { nektSourceSlug: "fonte-a" });
    const second = await newAccount("400000000000034", { nektSourceSlug: "fonte-b" });
    const ready = await newAccount("400000000000035", { nektSourceSlug: "fonte-c", monthlyBudgetCents: 100 });
    const order: string[] = [];
    const platform = stubClient({
      rows: { "400000000000033": THREE_DAYS, "400000000000034": THREE_DAYS, "400000000000035": THREE_DAYS },
      sources: {
        "fonte-a": source(null, { runStatus: "running" }),
        "fonte-b": (asked) => (asked === 1 ? source(null, { runStatus: "running" }) : source("2026-12-11T08:34:00-03:00")),
        "fonte-c": source(SYNCED_TODAY),
      },
      slugsSeen: [],
    });
    const result = await runMetaAdsRound(platform, NOW, {
      sleep: async (ms) => {
        // By the time the round waits, the ready account has already been read.
        const stored = await getDb().db.select().from(adAccountDaily).where(eq(adAccountDaily.adAccountId, ready.account.id));
        order.push(`wait ${ms} after ${stored.length} stored days of the ready account`);
      },
    });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(order).toEqual([`wait ${SOURCE_RETRY_DELAY_MS} after 3 stored days of the ready account`]);
    expect((await liveSourceAlerts(waiting.account.id)).map((alert) => alert.kind)).toEqual(["source_stale"]);
    expect(await liveSourceAlerts(second.account.id)).toEqual([]);
    expect(await liveSourceAlerts(ready.account.id)).toEqual([]);
    expect(await storedDays(second.account.id)).toBeGreaterThan(0);
    // Two accounts were read, one was left out: a partial collection.
    expect(result.run).toMatchObject({ status: "failed", error: "O gasto de parte das contas não pôde ser lido.", accountsRead: 3 });
  });

  it("asks for a fresh answer once per source on the second look, however many accounts share it", async () => {
    await newAccount("400000000000039", { nektSourceSlug: "fonte-a" });
    await newAccount("400000000000040", { nektSourceSlug: "fonte-a" });
    await newAccount("400000000000049", { nektSourceSlug: "fonte-a" });
    const looks: { slug: string; refresh: boolean }[] = [];
    const platform = stubClient({
      rows: {},
      sources: { "fonte-a": (asked) => (asked === 1 ? source(null, { runStatus: "running" }) : source("2026-12-11T08:34:00-03:00")) },
      sourceRequested: looks,
    });
    await runMetaAdsRound(platform, NOW, { sleep: instantSleep() });
    // First pass: the three accounts share one answer. Second look: the first one refreshes it, the others reuse it.
    expect(looks.map((look) => look.refresh)).toEqual([false, false, false, true, false, false]);
    expect(new Set(looks.map((look) => look.slug))).toEqual(new Set(["fonte-a"]));
  });

  it("does not wait at all when no source is syncing", async () => {
    await newAccount("400000000000036");
    const waits: number[] = [];
    await runMetaAdsRound(stubClient({ rows: {}, sources: { [SLUG]: source(SYNCED_TODAY) } }), NOW, { sleep: instantSleep(waits) });
    expect(waits).toEqual([]);
  });

  it("reads the account again after the wait: an edit or a deactivation in between counts", async () => {
    const edited = await newAccount("400000000000037", { nektSourceSlug: "fonte-a", monthlyBudgetCents: 100000 });
    const switchedOff = await newAccount("400000000000038", { nektSourceSlug: "fonte-a" });
    const platform = stubClient({
      rows: { "400000000000037": THREE_DAYS, "400000000000038": THREE_DAYS },
      sources: { "fonte-a": (asked) => (asked === 1 ? source(null, { runStatus: "running" }) : source("2026-12-11T08:34:00-03:00")) },
    });
    const result = await runMetaAdsRound(platform, NOW, {
      sleep: async () => {
        // During the wait: the budget of one account drops below its spend, the other is deactivated.
        await setAccountBudgetForMonth(edited.account.id, "2026-12", 100);
        await updateAdAccount(switchedOff.account.id, { active: false });
      },
    });
    if (result.status !== "ran") throw new Error("round did not run");
    const editedAlerts = await alertsOf(edited.account.id);
    expect(editedAlerts.map((alert) => alert.kind)).toEqual(["overspend_month"]);
    expect(editedAlerts[0]!.metrics.monthlyBudgetCents).toBe(100);
    expect(await alertsOf(switchedOff.account.id)).toEqual([]);
    expect(await storedDays(switchedOff.account.id)).toBe(0);
    expect(result.run).toMatchObject({ status: "ok", accountsRead: 1 });
  });
});

describe("an active account without a Nekt source", () => {
  it("is not collected, and the warning says what is missing", async () => {
    const { client, account } = await newAccount("400000000000041", { nektSourceSlug: null });
    const calls: SlugSeen[] = [];
    const looks: { slug: string; refresh: boolean }[] = [];
    const result = await runMetaAdsRound(
      stubClient({ rows: { "400000000000041": THREE_DAYS }, sources: { [SLUG]: source(SYNCED_TODAY) }, slugsSeen: calls, sourceRequested: looks }),
      NOW,
      { sleep: instantSleep() },
    );
    if (result.status !== "ran") throw new Error("round did not run");
    expect(calls).toEqual([]);
    expect(looks).toEqual([]);
    expect(await storedDays(account.id)).toBe(0);

    const [alert] = await alertsOf(account.id);
    expect(alert).toMatchObject({
      kind: "collection_failed",
      severity: "warning",
      state: "open",
      clientId: client.id,
      title: "Conta sem fonte na Nekt — Conta 400000000000041",
    });
    expect(alert!.detail).toContain("está ativa, mas não tem a fonte da Nekt cadastrada");
    expect(alert!.detail).toContain('Cadastre a "Fonte na Nekt" em Contas de anúncio do cliente');
    // The round did not read the account, and says so like it does for any other account it could not read.
    expect(result.run).toMatchObject({ status: "failed", error: "O gasto de nenhuma conta pôde ser lido.", accountsRead: 0 });
  });

  it("is collected, and the warning resolved, once the source is registered", async () => {
    const { account } = await newAccount("400000000000042", { nektSourceSlug: null });
    const platform = () => stubClient({ rows: { "400000000000042": THREE_DAYS }, sources: { [SLUG]: source(SYNCED_TODAY) } });
    await runMetaAdsRound(platform(), NOW, { sleep: instantSleep() });
    expect((await alertsOf(account.id)).map((alert) => [alert.kind, alert.state])).toEqual([["collection_failed", "open"]]);

    await updateAdAccount(account.id, { nektSourceSlug: SLUG });
    const result = await runMetaAdsRound(platform(), new Date("2026-12-11T10:00:00-03:00"), { trigger: "manual", sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(result.run.status).toBe("ok");
    const byKind = Object.fromEntries((await alertsOf(account.id)).map((alert) => [alert.kind, alert.state]));
    expect(byKind).toEqual({ collection_failed: "resolved", overspend_month: "open" });
  });

  describe("once a source is registered, whatever that source answers", () => {
    const LATER = new Date("2026-12-11T10:00:00-03:00");
    const titleOf = (alert: AgentAlert) => alert.title.split(" — ")[0]!;
    const MISSING = "Conta sem fonte na Nekt";

    /** An account that was warned about for lacking a source, and then given one. */
    async function warnedThenRegistered(externalId: string) {
      const { account } = await newAccount(externalId, { nektSourceSlug: null });
      await runMetaAdsRound(stubClient({ rows: {} }), NOW, { sleep: instantSleep() });
      expect((await alertsOf(account.id)).map((alert) => [titleOf(alert), alert.state])).toEqual([[MISSING, "open"]]);
      await updateAdAccount(account.id, { nektSourceSlug: SLUG });
      return account;
    }

    it("closes the missing-source warning even when the new source fails, and opens the failure that is true", async () => {
      const cases: [string, ReturnType<typeof stubClient>, string, string][] = [
        [
          "a source that does not exist",
          stubClient({ rows: {}, sources: { [SLUG]: () => new AdsApiError("Fonte da Nekt não encontrada.") } }),
          "Falha na coleta",
          "collection_failed",
        ],
        [
          "a source whose last run failed",
          stubClient({ rows: {}, sources: { [SLUG]: source(SYNCED_TODAY, { runStatus: "failed" }) } }),
          "Fonte com falha",
          "source_failed",
        ],
        [
          "a source with yesterday's data",
          stubClient({ rows: {}, sources: { [SLUG]: source(SYNCED_YESTERDAY) } }),
          "Dados atrasados",
          "source_stale",
        ],
      ];
      for (const [index, [name, platform, title, kind]] of cases.entries()) {
        const account = await warnedThenRegistered(`40000000000010${index}`);
        await runMetaAdsRound(platform, LATER, { trigger: "manual", sleep: instantSleep() });
        const alerts = await alertsOf(account.id);
        const live = alerts.filter((alert) => alert.state !== "resolved");
        // "Conta sem fonte" is over: a source is registered. What is open is what the source actually did.
        expect(alerts.find((alert) => titleOf(alert) === MISSING)?.state, name).toBe("resolved");
        expect(live.map((alert) => [alert.kind, titleOf(alert)]), name).toEqual([[kind, title]]);
      }
    });

    it("closes it before the Nekt is asked about the source", async () => {
      const account = await warnedThenRegistered("400000000000111");
      const inner = stubClient({ rows: {}, sources: { [SLUG]: () => new AdsApiError("Fonte da Nekt não encontrada.") } });
      const seenWhenAsked: string[] = [];
      const platform: AdsPlatformClient = {
        ...inner,
        fetchSource: async (...args) => {
          const missing = (await alertsOf(account.id)).find((alert) => titleOf(alert) === MISSING);
          seenWhenAsked.push(missing?.state ?? "sem aviso");
          return inner.fetchSource!(...args);
        },
      };
      await runMetaAdsRound(platform, LATER, { trigger: "manual", sleep: instantSleep() });
      expect(seenWhenAsked).toEqual(["resolved"]);
    });

    it("leaves every other open warning of the account alone: only the one about the missing source goes", async () => {
      const { client, account } = await newAccount("400000000000112", { nektSourceSlug: SLUG });
      const failing = () => stubClient({ rows: {}, sources: { [SLUG]: () => new AdsApiError("Fonte da Nekt não encontrada.") } });
      // A collection failure of the month, and warnings of other kinds that a round did not get to re-check.
      await runMetaAdsRound(failing(), NOW, { sleep: instantSleep() });
      const context = { agent: "meta_ads" as const, clientId: client.id, adAccountId: account.id };
      for (const [kind, key] of [
        ["unsupported_currency", `${account.id}:unsupported_currency`],
        ["balance_unknown", `${account.id}:balance_unknown`],
      ] as const) {
        await applyDraft({ kind, severity: "warning", title: `Aviso ${kind}`, detail: "x", metrics: {}, dataAsOf: null, dedupeKey: key }, context, NOW);
      }
      // The source is cleared and registered again: the warning about the missing source opens and closes.
      await updateAdAccount(account.id, { nektSourceSlug: null });
      await runMetaAdsRound(failing(), NOW, { trigger: "manual", sleep: instantSleep() });
      expect((await alertsOf(account.id)).filter((alert) => titleOf(alert) === MISSING).map((alert) => alert.state)).toEqual(["open"]);
      await updateAdAccount(account.id, { nektSourceSlug: SLUG });
      await runMetaAdsRound(failing(), LATER, { trigger: "manual", sleep: instantSleep() });

      const states = (await alertsOf(account.id)).map((alert) => [alert.dedupeKey.replace(`${account.id}:`, ""), alert.state]);
      expect(Object.fromEntries(states)).toEqual({
        "collection_failed:source_missing": "resolved",
        "collection_failed:2026-12": "open",
        unsupported_currency: "open",
        balance_unknown: "open",
      });
    });

    it("does not touch the missing-source warning of another account, nor one that is still true", async () => {
      const registered = await warnedThenRegistered("400000000000113");
      const stillMissing = await newAccount("400000000000114", { nektSourceSlug: null });
      const platform = stubClient({ rows: {}, sources: { [SLUG]: () => new AdsApiError("Fonte da Nekt não encontrada.") } });
      await runMetaAdsRound(platform, LATER, { trigger: "manual", sleep: instantSleep() });
      expect((await alertsOf(registered.id)).find((alert) => titleOf(alert) === MISSING)?.state).toBe("resolved");
      expect((await alertsOf(stillMissing.account.id)).map((alert) => [titleOf(alert), alert.state])).toEqual([[MISSING, "open"]]);
    });
  });

  it("is not warned about when it is deactivated: it is not watched", async () => {
    const { account } = await newAccount("400000000000043", { nektSourceSlug: null });
    await updateAdAccount(account.id, { active: false });
    const result = await runMetaAdsRound(stubClient({ rows: {} }), NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(await alertsOf(account.id)).toEqual([]);
  });
});

describe("a source that cannot be read", () => {
  it("raises a collection failure with a short text and keeps what was known", async () => {
    const { account } = await newAccount("400000000000051");
    const platform = stubClient({ rows: {}, sources: { [SLUG]: () => new AdsApiError("Fonte da Nekt não encontrada.") } });
    const result = await runMetaAdsRound(platform, NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    const [alert] = await alertsOf(account.id);
    expect(alert).toMatchObject({ kind: "collection_failed", title: "Falha na coleta — Conta 400000000000051" });
    expect(alert!.detail).toContain("pela Nekt");
    expect(alert!.detail).toContain("(Fonte da Nekt não encontrada.)");
    expect(result.run.status).toBe("failed");
  });
});

describe("silent corrections to live Nekt alerts", () => {
  const later = new Date("2026-12-11T10:00:00-03:00");
  const insights = insightsCsv(`${ACCOUNT},2026-12-10,600.00,100,10,`);
  const currency = `account_id,currency\n${ACCOUNT},BRL\n`;
  const spendOnly = ["facebook_ads_abc1_adsinsights"];

  async function silentRound(fake: ReturnType<typeof fakeNekt>, now: Date, count: number) {
    const apply = vi.spyOn(notify, "applyDraft");
    try {
      const result = await runMetaAdsRound(nektClient(fake), now, { trigger: "manual", sleep: instantSleep() });
      expect(result).toMatchObject({ status: "ran", run: { alertsOpened: 0 } });
      expect(apply).toHaveBeenCalledTimes(count);
      for (const outcome of apply.mock.results) await expect(outcome.value).resolves.toBe("silent");
    } finally {
      apply.mockRestore();
    }
  }

  it("adds and removes the BRL note on both spend and balance without losing acknowledgement", async () => {
    const { account } = await newAccount(ACCOUNT, { isPrepaid: true });
    const owner = await fx.createUser();
    await runMetaAdsRound(nektClient(fakeNekt({ currency, insights })), NOW);
    const initial = await alertsOf(account.id);
    expect(initial.map((alert) => alert.kind).sort()).toEqual(["balance_unknown", "overspend_month"]);
    const preserved = [];
    for (const alert of initial) {
      expect(alert.metrics.currencyAssumed).toBe(false);
      expect(alert.detail).not.toContain("Moeda presumida");
      const { task } = await createCorrectiveTask(alert.id, owner.id);
      preserved.push({ id: alert.id, state: "acknowledged", acknowledgedBy: owner.id, createdTaskId: task.id, lastNotifiedAt: NOW });
    }

    await updateAdAccount(account.id, { nektSourceSlug: "sem-contas" });
    await silentRound(fakeNekt({ tables: spendOnly, insights }), later, 2);
    const assumed = await alertsOf(account.id);
    expect(assumed).toHaveLength(2);
    for (const alert of assumed) {
      expect(alert).toMatchObject(preserved.find((row) => row.id === alert.id)!);
      expect(alert.metrics.currencyAssumed).toBe(true);
      expect(alert.detail).toContain("Moeda presumida: BRL");
    }

    // A newer sync alone does not even touch updatedAt.
    const resynced = sourceBody({ last_run: { status: "success", ended_at: "2026-12-11T10:30:00-03:00" } });
    await silentRound(fakeNekt({ source: resynced, tables: spendOnly, insights }), new Date("2026-12-11T11:00:00-03:00"), 2);
    expect(await alertsOf(account.id)).toEqual(expect.arrayContaining(assumed));

    await updateAdAccount(account.id, { nektSourceSlug: SLUG });
    const tomorrow = new Date("2026-12-12T08:30:00-03:00");
    const endedAt = "2026-12-12T06:05:28-03:00";
    const source = sourceBody({ last_run: { status: "success", ended_at: endedAt } });
    await silentRound(fakeNekt({ source, currency, insights }), tomorrow, 2);
    const confirmed = await alertsOf(account.id);
    expect(confirmed).toHaveLength(2);
    for (const alert of confirmed) {
      expect(alert).toMatchObject(preserved.find((row) => row.id === alert.id)!);
      expect(alert.metrics.currencyAssumed).toBe(false);
      expect(alert.detail).not.toContain("Moeda presumida");
      if (alert.kind === "overspend_month") {
        expect(alert.dataAsOf).toBe("2026-12-11");
        expect(alert.metrics).toMatchObject({ monthTotalCents: 60000, syncedAt: new Date(endedAt).toISOString() });
      }
    }
  });

  it("still compares against the last notified excess after a silent improvement", async () => {
    const { account } = await newAccount(ACCOUNT);
    await runMetaAdsRound(nektClient(fakeNekt({ currency, insights })), NOW);
    const assumed = (spend: number) => fakeNekt({
      tables: spendOnly,
      insights: insightsCsv(`${ACCOUNT},2026-12-10,${spend}.00,100,10,`),
    });

    await silentRound(assumed(550), later, 1);
    expect(await alertsOf(account.id)).toMatchObject([{
      state: "open", lastNotifiedAt: NOW, metrics: { overCents: 5000, currencyAssumed: true },
    }]);
    // Above 550, but still below the 600 notified at 08:30.
    await silentRound(assumed(580), new Date("2026-12-11T11:00:00-03:00"), 1);
    const noon = new Date("2026-12-11T12:00:00-03:00");
    await runMetaAdsRound(nektClient(assumed(610)), noon, { trigger: "manual" });
    expect(await alertsOf(account.id)).toMatchObject([{ lastNotifiedAt: noon, metrics: { overCents: 11000 } }]);
  });

  it("replaces a failed query with missing insights, then a missing account, on the same linked alert", async () => {
    const { account } = await newAccount(ACCOUNT);
    await runMetaAdsRound(nektClient(fakeNekt({ state: "FAILED" })), NOW);
    const [first] = await alertsOf(account.id);
    expect(first).toMatchObject({ kind: "collection_failed", metrics: { failureReason: "query_failed" } });
    expect(first.detail).toContain("A consulta à Nekt falhou.");
    const owner = await fx.createUser();
    const { task } = await createCorrectiveTask(first.id, owner.id);
    const preserved = { id: first.id, state: "acknowledged", acknowledgedBy: owner.id, createdTaskId: task.id, lastNotifiedAt: NOW };

    const missing = fakeNekt({ tables: ["facebook_ads_abc1_adaccounts"] });
    await silentRound(missing, later, 1);
    expect(missing.sqls).toEqual([]);
    expect(await alertsOf(account.id)).toMatchObject([{
      ...preserved,
      metrics: { failureReason: "adsinsights_missing" },
      detail: expect.stringContaining("A fonte da Nekt não tem a tabela de gasto (adsinsights)."),
    }]);

    await silentRound(fakeNekt({ currency: `account_id,currency\n${OTHER_ACCOUNT},BRL\n` }), new Date("2026-12-11T11:00:00-03:00"), 1);
    expect(await alertsOf(account.id)).toMatchObject([{
      ...preserved,
      metrics: { failureReason: "account_not_found" },
      detail: expect.stringContaining("Conta não encontrada na fonte da Nekt."),
    }]);
  });
});

describe("active ads from Nekt to the assistant", () => {
  const tables = ["facebook_ads_abc1_ads", "facebook_ads_abc1_adsinsights"];
  const ask = async (client: string, today = "2026-12-11") =>
    JSON.parse(await toolOutput("active_ads", JSON.stringify({ client }), { userId: "", today }));
  const read = (count: number) => fakeNekt({
    tables,
    activeAdsFor: id => `account_id,active_ads\n${id},${count}\n`,
  });

  it("gives a member's chat the confirmed count and distinguishes a client without a Meta account", async () => {
    const { client } = await newAccount(ACCOUNT);
    const empty = await createClient({ name: fx.name(), slug: fx.slug() });
    const member = await fx.createUser();
    await runMetaAdsRound(nektClient(read(3)), NOW);
    const usage = { input_tokens: 1, output_tokens: 1 };
    const send = vi.fn<Respond>()
      .mockResolvedValueOnce({
        status: "completed", usage,
        output: [client, empty].map(c => ({
          type: "function_call" as const, call_id: c.id, name: "active_ads", arguments: JSON.stringify({ client: c.slug }),
        })),
      })
      .mockResolvedValueOnce({
        status: "completed", usage,
        output: [{ type: "message", content: [{ type: "output_text", text: "Resposta fictícia." }] }],
      });
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    try {
      const result = await generate({
        userId: member.id, question: "Quantos anúncios ativos há no Meta desses clientes?", history: [],
        model: "fake", effort: "low", screen: { client: null, front: null },
      }, send);
      expect(result.error).toBeNull();
      const request = send.mock.calls[1][0] as { instructions: string; input: { output?: string }[] };
      expect(request.instructions).toMatch(/active_ads.*Nekt.*data e hora.*sem dar um número/);
      expect(request.input.flatMap(item => item.output ? [JSON.parse(item.output)] : [])).toEqual([
        { source: "Nekt", activeAds: 3, syncedAt: ["2026-12-11 06:05"], timeZone: "America/Sao_Paulo" },
        { source: "Nekt", activeAds: null, error: expect.stringMatching(/sem conta/i) },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports only a complete, current total with its source and local sync time, including a confirmed zero", async () => {
    const { client, account } = await newAccount(ACCOUNT);
    const fake = read(3);
    await runMetaAdsRound(nektClient(fake), NOW);
    expect(fake.sqls.at(-1)).toContain(".facebook_ads_abc1_ads a");
    expect(fake.sqls.at(-1)).toContain(`a.account_id = '${ACCOUNT}'`);
    expect(fake.sqls.at(-1)).toContain("a.effective_status = 'ACTIVE'");
    expect(await ask(client.slug, "2026-12-12")).toMatchObject({ activeAds: null, error: expect.stringMatching(/desatualizada/) });
    await runMetaAdsRound(nektClient(read(0)), NOW);
    expect(await ask(client.slug)).toMatchObject({ activeAds: 0 });
    const other = await createAdAccount({ clientId: client.id, platform: "meta", name: "Segunda", externalAccountId: OTHER_ACCOUNT });
    expect(await ask(client.slug)).toMatchObject({ activeAds: null });
    await updateAdAccount(other.id, { nektSourceSlug: SLUG });
    await runMetaAdsRound(nektClient(read(2)), NOW);
    expect(await ask(client.slug)).toMatchObject({ activeAds: 4 });
    await updateAdAccount(account.id, { active: false });
    expect(await ask(client.slug)).toMatchObject({ activeAds: 2 });
  });

  it.each([
    { kind: "unsupported_currency", streams: [...tables, "facebook_ads_abc1_adaccounts"] },
    { kind: "collection_failed", streams: ["facebook_ads_abc1_ads"] },
  ])("still counts ads when spend raises $kind", async ({ kind, streams }) => {
    const { client, account } = await newAccount(ACCOUNT);
    const fake = fakeNekt({
      tables: streams,
      currency: `account_id,currency\n${ACCOUNT},USD\n`,
      activeAdsFor: id => `account_id,active_ads\n${id},7\n`,
    });
    expect(await runMetaAdsRound(nektClient(fake), NOW)).toMatchObject({ run: { status: "failed" } });
    expect(await alertsOf(account.id)).toMatchObject([{ kind }]);
    expect(await storedDays(account.id)).toBe(0);
    expect(await ask(client.slug)).toMatchObject({ activeAds: 7 });
  });

  it.each(["changed source", "deactivated account", "archived client"])("skips the deferred query after a registration change (%s)", async change => {
    const { client, account } = await newAccount(ACCOUNT);
    await newAccount(OTHER_ACCOUNT);
    const nekt = nektClient(read(2));
    const count = vi.spyOn(nekt, "fetchActiveAdCount");
    vi.spyOn(nekt, "fetchDailyInsights").mockImplementation(async id => {
      if (id === OTHER_ACCOUNT) {
        if (change === "changed source") await updateAdAccount(account.id, { nektSourceSlug: "other" });
        if (change === "deactivated account") await updateAdAccount(account.id, { active: false });
        if (change === "archived client") await updateClient(client.id, { archived: true });
      }
      return [];
    });
    await runMetaAdsRound(nekt, NOW);
    expect(count.mock.calls).toEqual([[OTHER_ACCOUNT, SLUG]]);
  });

  it("drops the reading if the source changes, disappears, fails or returns a partial sync", async () => {
    const { client, account } = await newAccount(ACCOUNT);
    await runMetaAdsRound(nektClient(read(5)), NOW);
    await updateAdAccount(account.id, { nektSourceSlug: "other" });
    expect(await ask(client.slug)).toMatchObject({ activeAds: null });
    await updateAdAccount(account.id, { nektSourceSlug: SLUG });

    for (const fake of [
      fakeNekt({ tables: tables.slice(1) }),
      fakeNekt({ tables, activeAdsFor: () => insightsCsv() }),
      fakeNekt({ tables, activeAdsFor: () => `account_id,active_ads\n${OTHER_ACCOUNT},4\n` }),
      fakeNekt({ tables, activeAdsFor: () => `account_id,active_ads\n${ACCOUNT},-1\n` }),
      fakeNekt({ tables, source: sourceBody({ last_run: { status: "partial_success", ended_at: SYNCED_TODAY } }) }),
      fakeNekt({ tables, source: sourceBody({ last_run: { status: "failed", ended_at: SYNCED_TODAY } }) }),
    ]) {
      await runMetaAdsRound(nektClient(read(5)), NOW);
      expect(await ask(client.slug)).toMatchObject({ activeAds: 5 });
      await runMetaAdsRound(nektClient(fake), NOW);
      expect(await ask(client.slug)).toMatchObject({ activeAds: null });
    }
  });
});

describe("the round through the real NektAdsClient (fetch simulated)", () => {
  it("stores spend and notes assumed BRL on the alerts when the source has no accounts stream", async () => {
    const { account } = await newAccount(ACCOUNT, { isPrepaid: true });
    const fake = fakeNekt({
      source: sourceBody({ table_prefix: "escola_x" }),
      tables: ["ads", "adsets", "adsinsights", "campaigns", "creatives"].map((stream) => `escola_x${stream}`),
      insights: insightsCsv(`${ACCOUNT},2026-12-09,200.00,100,10,`, `${ACCOUNT},2026-12-10,400.00,100,10,0`),
    });
    const log: string[] = [];
    const nekt = new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, log: (line) => log.push(line) });
    const result = await runMetaAdsRound(nekt, NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(result.run).toMatchObject({ status: "ok", accountsRead: 1, error: null });
    expect(fake.sqls).toHaveLength(2);
    expect(fake.sqls[1]).toContain(".escola_xads a");
    expect(fake.sqls[0]).toContain(".escola_xadsinsights a");
    expect(fake.sqls[0]).not.toMatch(/currency|adaccounts/);
    expect(log).toEqual([
      "nekt adaccounts ausente: moeda presumida BRL",
      "nekt sql-query data_scanned_in_bytes=4096",
      "nekt sql-query data_scanned_in_bytes=4096",
    ]);

    const days = await getDb().db.select().from(adAccountDaily).where(eq(adAccountDaily.adAccountId, account.id)).orderBy(adAccountDaily.day);
    expect(days.map((day) => [day.day, day.spendCents])).toEqual([["2026-12-09", 20000], ["2026-12-10", 40000]]);
    const alerts = await alertsOf(account.id);
    expect(alerts.map((alert) => alert.kind)).toEqual(expect.arrayContaining(["overspend_month", "balance_unknown"]));
    expect(alerts.some((alert) => alert.kind === "collection_failed")).toBe(false);
    for (const alert of alerts) {
      expect(alert.detail).toContain("Moeda presumida: BRL, porque a fonte não sincroniza a tabela de contas (adaccounts).");
    }
  });

  it.each([
    [OTHER_ACCOUNT, "BRL", "collection_failed", "Conta não encontrada na fonte da Nekt."],
    [ACCOUNT, "USD", "unsupported_currency", "USD"],
  ])("never assumes BRL for an existing accounts table returning %s in %s", async (id, currency, kind, message) => {
    const { account } = await newAccount(ACCOUNT);
    const fake = fakeNekt({ currency: `account_id,currency\n${id},${currency}\n` });
    const nekt = new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, log: () => undefined });
    const result = await runMetaAdsRound(nekt, NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(result.run.status).toBe("failed");
    expect(await storedDays(account.id)).toBe(0);
    expect(fake.sqls).toHaveLength(1);
    const [alert] = await alertsOf(account.id);
    expect(alert!.kind).toBe(kind);
    expect(alert!.detail).toContain(message);
    expect(alert!.detail).not.toContain("presumida");
  });

  it("fails the account before querying when the spend stream is missing", async () => {
    const { account } = await newAccount(ACCOUNT);
    const fake = fakeNekt({ tables: ["facebook_ads_abc1_adaccounts", "escola_x_adsinsights"] });
    const nekt = new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl });
    const result = await runMetaAdsRound(nekt, NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(result.run).toMatchObject({ status: "failed", accountsRead: 0 });
    expect(fake.sqls).toEqual([]);
    const [alert] = await alertsOf(account.id);
    expect(alert!.kind).toBe("collection_failed");
    expect(alert!.detail).toContain("A fonte da Nekt não tem a tabela de gasto (adsinsights).");
  });

  it("reads two accounts that share a source and one table, without mixing their rows", async () => {
    const first = await newAccount(ACCOUNT, { monthlyBudgetCents: 50000 });
    const second = await newAccount(OTHER_ACCOUNT, { monthlyBudgetCents: 1_000_000 });
    // The table is shared: the answer for either account also carries the other one's rows.
    const table = [
      `${ACCOUNT},2026-12-08,200.00,100,10,3`,
      `${ACCOUNT},2026-12-09,200.00,100,10,`,
      `${ACCOUNT},2026-12-10,200.00,100,10,0`,
      `${OTHER_ACCOUNT},2026-12-09,5.00,10,1,`,
    ];
    const fake = fakeNekt({
      source: sourceBody(),
      tables: (_, page) => page === 1
        ? json({ results: [{ name: "facebook_ads_abc1_adsinsights" }], next: "https://example.test/untrusted" })
        : json({ results: [{ name: "facebook_ads_abc1_adaccounts" }], next: null }),
      currencyFor: () => `account_id,currency\n${ACCOUNT},BRL\n${OTHER_ACCOUNT},BRL\n1000000000009,USD\n`,
      insightsFor: () => insightsCsv(...table),
    });
    const nekt = new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, log: () => undefined });
    const result = await runMetaAdsRound(nekt, NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(result.run).toMatchObject({ status: "ok", accountsRead: 2 });

    const stored = async (accountId: string) =>
      (await getDb().db.select().from(adAccountDaily).where(eq(adAccountDaily.adAccountId, accountId))).map((day) => [day.day, day.spendCents, day.leads]);
    // The first account got its three days; the second only its own single day, never the first's.
    expect(await stored(first.account.id)).toEqual(expect.arrayContaining([["2026-12-08", 20000, 3], ["2026-12-09", 20000, null], ["2026-12-10", 20000, 0]]));
    expect(await stored(first.account.id)).toHaveLength(3);
    expect(await stored(second.account.id)).toEqual([["2026-12-09", 500, null]]);

    // The source was read once for the two accounts, and every query carried the filter of its account.
    expect(fake.calls.filter((call) => call.url.includes("/sources/"))).toHaveLength(1);
    expect(fake.calls.filter((call) => call.url.includes("/tables/")).map((call) => call.url)).toEqual([TABLES_URL, `${TABLES_URL}&page=2`]);
    expect(fake.sqls).toHaveLength(4);
    for (const sql of fake.sqls) expect(sql).toMatch(/WHERE a\.account_id = '(1000000000001|1000000000002)'/);
    const [alert] = (await alertsOf(first.account.id)).filter((item) => item.kind === "overspend_month");
    expect(alert!.detail).toContain("Fonte: Nekt, sincronizado em 11/12 às 06:05");
    // Only the 3 days of the first account count: R$ 600, not R$ 605.
    expect(alert!.metrics.monthTotalCents).toBe(60000);
  });

  it("opens source_stale from the Platform API answer and never runs a query for the account", async () => {
    const { account } = await newAccount(ACCOUNT);
    const fake = fakeNekt({
      source: sourceBody({
        last_run: { status: "success", started_at: "2026-12-10T06:00:00.000000-03:00", ended_at: "2026-12-10T06:04:51.384000-03:00" },
      }),
    });
    const nekt = new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, log: () => undefined });
    await runMetaAdsRound(nekt, NOW, { sleep: instantSleep() });
    expect(fake.sqls).toEqual([]);
    expect(fake.calls.map((call) => call.method)).toEqual(["GET"]);
    const [alert] = await liveSourceAlerts(account.id);
    expect(alert!.detail).toContain("a última sincronização foi em 10/12 às 06:04");
  });

  it("never writes the connector record or the key into an alert, a run or the log", async () => {
    const { account } = await newAccount(ACCOUNT);
    const fake = fakeNekt({ source: sourceBody({ last_run: { status: "failed", ended_at: "2026-12-11T06:03:00-03:00" } }) });
    const lines: string[] = [];
    const nekt = new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, log: (line) => lines.push(line) });
    await runMetaAdsRound(nekt, NOW, { sleep: instantSleep() });
    const everything = JSON.stringify({
      alerts: await getDb().db.select().from(agentAlerts),
      runs: await getDb().db.select().from(agentRuns),
      account: await getDb().db.select().from(adAccounts).where(eq(adAccounts.id, account.id)),
      lines,
    });
    expect(everything).not.toContain("segredo-do-conector");
    expect(everything).not.toContain(KEY);
    expect(everything).toContain("source_failed");
  });

  it("turns a refused key into a short collection failure, once per account", async () => {
    const { account } = await newAccount(ACCOUNT);
    const fake = fakeNekt({ source: () => json({ detail: `sem acesso ${KEY}` }, { status: 401 }) });
    const nekt = new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, log: () => undefined });
    const result = await runMetaAdsRound(nekt, NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    const [alert] = await alertsOf(account.id);
    expect(alert!.kind).toBe("collection_failed");
    expect(alert!.detail).toContain("(Chave da Nekt inválida ou sem acesso.)");
    expect(alert!.detail).not.toContain(KEY);
    expect(result.run.error).toBe("O gasto de nenhuma conta pôde ser lido.");
  });

  it("stops the later accounts when one query went past the scan ceiling", async () => {
    const first = await newAccount(ACCOUNT);
    const second = await newAccount(OTHER_ACCOUNT);
    const fake = fakeNekt({
      source: sourceBody(),
      scanned: 60 * 1024 * 1024,
      currencyFor: () => `account_id,currency\n${ACCOUNT},BRL\n${OTHER_ACCOUNT},BRL\n`,
    });
    const nekt = new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, log: () => undefined });
    const result = await runMetaAdsRound(nekt, NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    // One query ran (the first currency read) and went past the ceiling; nothing else ran.
    expect(fake.sqls).toHaveLength(1);
    for (const { account } of [first, second]) {
      const [alert] = await alertsOf(account.id);
      expect(alert).toMatchObject({ kind: "collection_failed" });
      expect(alert!.detail).toContain("limite de 50 MB");
    }
    expect(result.run).toMatchObject({ status: "failed", error: "O gasto de nenhuma conta pôde ser lido." });
  });
});

describe("a result the client cannot trust, with spend already stored", () => {
  const GOOD = insightsCsv(
    `${ACCOUNT},2026-12-08,200.00,100,10,3`,
    `${ACCOUNT},2026-12-09,200.00,100,10,`,
    `${ACCOUNT},2026-12-10,200.00,100,10,0`,
  );
  const LATER = new Date("2026-12-11T10:00:00-03:00");

  async function dailyOf(accountId: string) {
    const rows = await getDb().db.select().from(adAccountDaily).where(eq(adAccountDaily.adAccountId, accountId));
    return rows.map((day) => ({ day: day.day, spendCents: day.spendCents, collectedAt: day.collectedAt.toISOString() })).sort((a, b) => a.day.localeCompare(b.day));
  }

  // "account_id\nday" is ONE column name here, yet joined with line breaks this header read as the two columns of the
  // other part: the part was accepted without a look at its columns, and its rows were all dropped as a stranger's.
  const DISGUISED = '"account_id\nday",spend,impressions,clicks,leads\n' + `${ACCOUNT},200.00,100,10,3\n`;
  const REORDERED = "account_id,spend,day,impressions,clicks,leads\n" + `${ACCOUNT},200.00,2026-12-09,100,10,\n`;
  const BROKEN: [string, string | string[]][] = [
    ["a header that renames account_id", "account,day,spend,impressions,clicks,leads\n" + `${ACCOUNT},2026-12-08,200.00,100,10,3\n`],
    ["a file with no header at all", ""],
    // The data-loss case: the part with the header has no rows, so the result read as "no spend" and cleared the days.
    ["an empty part beside a part with only the header", [insightsCsv(), ""]],
    ["an empty part before a part with only the header", ["", insightsCsv()]],
    ["a part of blank lines beside a good part", [GOOD, "\n\n"]],
    ["parts with the columns in a different order", [GOOD, REORDERED]],
    ["a quoted column name with a line break in the second part", [insightsCsv(), DISGUISED]],
    ["a quoted column name with a line break in an extra column", `${INSIGHTS_HEADER},"extra\ncoluna"\n${ACCOUNT},2026-12-08,200.00,100,10,3,x\n`],
  ];

  for (const [name, broken] of BROKEN) {
    it(`keeps the stored days and opens a collection failure when the answer is ${name}`, async () => {
      const { account } = await newAccount(ACCOUNT, { monthlyBudgetCents: 50000 });
      let insights: string | string[] = GOOD;
      const fake = fakeNekt({
        source: sourceBody(),
        currencyFor: () => `account_id,currency\n${ACCOUNT},BRL\n`,
        insightsFor: () => insights,
      });
      const newClient = () => new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, log: () => undefined });

      // The morning round stored the three days and raised the overspend of the month (R$ 600 over R$ 500).
      const first = await runMetaAdsRound(newClient(), NOW, { sleep: instantSleep() });
      if (first.status !== "ran") throw new Error("round did not run");
      expect(first.run.status).toBe("ok");
      const stored = await dailyOf(account.id);
      expect(stored.map((day) => [day.day, day.spendCents])).toEqual([
        ["2026-12-08", 20000],
        ["2026-12-09", 20000],
        ["2026-12-10", 20000],
      ]);
      const markedBefore = await getDb().db.select().from(adAccountCollectedDays).where(eq(adAccountCollectedDays.adAccountId, account.id));

      // Later the same day the platform answers with a result that cannot be trusted: the days of the range must
      // not be cleared as if the account had stopped spending.
      insights = broken;
      const second = await runMetaAdsRound(newClient(), LATER, { trigger: "manual", sleep: instantSleep() });
      if (second.status !== "ran") throw new Error("round did not run");
      expect(second.run).toMatchObject({ status: "failed", error: "O gasto de nenhuma conta pôde ser lido." });

      // Nothing was written: the same rows, with the collection time of the first round.
      expect(await dailyOf(account.id)).toEqual(stored);
      expect(await getDb().db.select().from(adAccountCollectedDays).where(eq(adAccountCollectedDays.adAccountId, account.id))).toEqual(markedBefore);

      // The failure is open and short; the month alert of the first round was neither resolved nor touched.
      const alerts = await alertsOf(account.id);
      const byKind = Object.fromEntries(alerts.map((alert) => [alert.kind, alert.state]));
      expect(byKind).toEqual({ overspend_month: "open", collection_failed: "open" });
      const failure = alerts.find((alert) => alert.kind === "collection_failed")!;
      expect(failure.detail).toMatch(/\(Resposta da Nekt inválida \((coluna account_id ausente|arquivo sem cabeçalho|CSV|nome de coluna)\)\.\)/);
      expect(failure.detail).not.toContain(KEY);
      expect(alerts.find((alert) => alert.kind === "overspend_month")!.metrics.monthTotalCents).toBe(60000);
    });
  }

  it("goes back to normal on the next good answer: the failure is resolved and the days are read again", async () => {
    const { account } = await newAccount(ACCOUNT, { monthlyBudgetCents: 50000 });
    let insights = "account,day,spend,impressions,clicks,leads\n";
    const fake = fakeNekt({
      source: sourceBody(),
      currencyFor: () => `account_id,currency\n${ACCOUNT},BRL\n`,
      insightsFor: () => insights,
    });
    const newClient = () => new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, log: () => undefined });
    await runMetaAdsRound(newClient(), NOW, { sleep: instantSleep() });
    expect(await dailyOf(account.id)).toEqual([]);
    expect((await alertsOf(account.id)).map((alert) => [alert.kind, alert.state])).toEqual([["collection_failed", "open"]]);

    insights = GOOD;
    const result = await runMetaAdsRound(newClient(), LATER, { trigger: "manual", sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(result.run.status).toBe("ok");
    expect((await dailyOf(account.id)).map((day) => day.spendCents)).toEqual([20000, 20000, 20000]);
    const byKind = Object.fromEntries((await alertsOf(account.id)).map((alert) => [alert.kind, alert.state]));
    expect(byKind).toEqual({ collection_failed: "resolved", overspend_month: "open" });
  });

  // The contrast: what the platform answers for a range without spend is a valid result, the header and no lines
  // (or no files at all), and it still reads as "no spend": the days of the range go and the round is ok.
  const NO_ROWS: [string, { insights?: string | string[]; links?: string[] }][] = [
    ["only the header", { insights: insightsCsv() }],
    ["only the header, in two parts", { insights: [insightsCsv(), insightsCsv()] }],
    ["no files at all", { links: [] }],
  ];

  for (const [name, answer] of NO_ROWS) {
    it(`still reads a result with ${name} as no spend: the round is ok and the days of the range are replaced by nothing`, async () => {
      const { account } = await newAccount(ACCOUNT, { monthlyBudgetCents: 50000 });
      // What the platform answers to the spend query: the files it is made of, or (with `links`) no files at all.
      const served: { insights: string | string[]; links?: string[] } = { insights: GOOD };
      const fake = fakeNekt({
        source: sourceBody(),
        currencyFor: () => `account_id,currency\n${ACCOUNT},BRL\n`,
        insightsFor: () => served.insights,
        handler: (call) => {
          const isInsights = call.method === "POST" && call.body !== null && (JSON.parse(call.body) as { sql: string }).sql.includes("_adsinsights");
          if (isInsights && served.links !== undefined) {
            return json({ state: "SUCCEEDED", presigned_urls: served.links, data_scanned_in_bytes: 1024 });
          }
          return undefined as never;
        },
      });
      const newClient = () => new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, log: () => undefined });
      await runMetaAdsRound(newClient(), NOW, { sleep: instantSleep() });
      expect(await dailyOf(account.id)).toHaveLength(3);

      Object.assign(served, answer);
      const second = await runMetaAdsRound(newClient(), LATER, { trigger: "manual", sleep: instantSleep() });
      if (second.status !== "ran") throw new Error("round did not run");
      expect(second.run).toMatchObject({ status: "ok", error: null });
      expect(await dailyOf(account.id)).toEqual([]);
      expect((await alertsOf(account.id)).filter((alert) => alert.kind === "collection_failed")).toEqual([]);
    });
  }
});

describe("changing the source of an account", () => {
  // Two sources of the same account that disagree: the old one reports R$ 100 a day, the new one R$ 50 and
  // nothing on the 3rd. Only the new one is right after the switch.
  const fromSource = (sql: string) => {
    const days = Array.from({ length: 10 }, (_, index) => `2026-12-${String(index + 1).padStart(2, "0")}`);
    if (sql.includes("facebook_ads_aaaa_")) return insightsCsv(...days.map((day) => `${ACCOUNT},${day},100.00,100,10,`));
    return insightsCsv(...days.filter((day) => day !== "2026-12-03").map((day) => `${ACCOUNT},${day},50.00,100,10,`));
  };
  const prefixOf = (slug: string) => (slug === "fonte-a" ? "facebook_ads_aaaa_" : "facebook_ads_bbbb_");
  const LATER = new Date("2026-12-11T10:00:00-03:00");

  const tables = ["fonte-a", "fonte-b"].flatMap((slug) => [`${prefixOf(slug)}adsinsights`, `${prefixOf(slug)}adaccounts`]);

  function twoSources() {
    return fakeNekt({
      tables,
      source: (slug) => json(sourceBody({ table_prefix: prefixOf(slug) })),
      currencyFor: () => `account_id,currency\n${ACCOUNT},BRL\n`,
      insightsFor: (_accountId, sql) => fromSource(sql),
    });
  }
  const nektOf = (fake: ReturnType<typeof fakeNekt>) => new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, log: () => undefined });

  async function monthDays(accountId: string) {
    const rows = await getDb().db.select().from(adAccountDaily).where(eq(adAccountDaily.adAccountId, accountId));
    return rows.map((day) => [day.day, day.spendCents] as const).sort((a, b) => a[0].localeCompare(b[0]));
  }

  it("rereads the whole month from the new source, so the total is the new source's alone", async () => {
    const { account } = await newAccount(ACCOUNT, { nektSourceSlug: "fonte-a", monthlyBudgetCents: 20000 });
    const fake = twoSources();
    const first = await runMetaAdsRound(nektOf(fake), NOW, { sleep: instantSleep() });
    if (first.status !== "ran") throw new Error("round did not run");
    expect((await monthDays(account.id)).reduce((sum, [, cents]) => sum + cents, 0)).toBe(100000);

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(NOW);
      await updateAdAccount(account.id, { nektSourceSlug: "fonte-b" });
    } finally {
      vi.useRealTimers();
    }
    const second = await runMetaAdsRound(nektOf(fake), LATER, { trigger: "manual", sleep: instantSleep() });
    if (second.status !== "ran") throw new Error("round did not run");
    expect(second.run.status).toBe("ok");

    // Nine days of R$ 50 from the new source: not seven days of R$ 100 left from the old one plus three of the new.
    const days = await monthDays(account.id);
    expect(days.reduce((sum, [, cents]) => sum + cents, 0)).toBe(45000);
    expect(days.every(([, cents]) => cents === 5000)).toBe(true);
    // The 3rd, which the new source does not report, left with the old source's number.
    expect(days.map(([day]) => day)).not.toContain("2026-12-03");
    expect(days).toHaveLength(9);
    // The second round asked the new source for the first of the month on, not just the last three days.
    const secondRoundSql = fake.sqls.filter((sql) => sql.includes("facebook_ads_bbbb_adsinsights"));
    expect(secondRoundSql).toHaveLength(1);
    expect(secondRoundSql[0]).toContain("a.date_start BETWEEN '2026-12-01' AND '2026-12-10'");
  });

  it("leaves the month as it was when the new source cannot be read, instead of judging it half old and half new", async () => {
    const { account } = await newAccount(ACCOUNT, { nektSourceSlug: "fonte-a", monthlyBudgetCents: 20000 });
    const fake = twoSources();
    await runMetaAdsRound(nektOf(fake), NOW, { sleep: instantSleep() });
    const overspend = (await alertsOf(account.id)).find((alert) => alert.kind === "overspend_month")!;
    expect(overspend.metrics.monthTotalCents).toBe(100000);

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(NOW);
      await updateAdAccount(account.id, { nektSourceSlug: "fonte-b" });
    } finally {
      vi.useRealTimers();
    }
    const broken = fakeNekt({ source: () => json({ detail: "indisponível" }, { status: 503 }) });
    const result = await runMetaAdsRound(nektOf(broken), LATER, { trigger: "manual", sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(result.run.status).toBe("failed");
    // Nothing was evaluated or erased: the old rows and the month alert stay, and the failure is open.
    expect((await monthDays(account.id)).reduce((sum, [, cents]) => sum + cents, 0)).toBe(100000);
    const byKind = Object.fromEntries((await alertsOf(account.id)).map((alert) => [alert.kind, alert.state]));
    expect(byKind).toEqual({ overspend_month: "open", collection_failed: "open" });
  });

  it("rereads the month before too when the switch is on the 2nd and the account has no collected days from before it", async () => {
    // The account was first collected in November, so its marks start on the 1st of November: when the source is
    // switched on 2 December, the window the next collection judges (3 and 2 December back to 1 November) is the whole
    // of them, and none is left. Nothing marked is no reason to read only the last three days: the stored days of
    // November still came from the old source, and the closing of the month would add them to the new source's.
    const { account } = await newAccount(ACCOUNT, { nektSourceSlug: "fonte-a", monthlyBudgetCents: 20000 });
    await setAccountBudgetForMonth(account.id, "2026-11", 10000);
    // The old source overstates (R$ 10 a day: R$ 300 in November, over the R$ 100 budget), the new one is right
    // (R$ 1 a day: R$ 30). Each answers for the days it is asked, and every round finds the sync of its own day.
    const sync = { endedAt: "2026-12-01T06:05:28-03:00" };
    const fake = fakeNekt({
      tables,
      source: (slug) =>
        json(sourceBody({ table_prefix: prefixOf(slug), last_run: { status: "success", started_at: sync.endedAt, ended_at: sync.endedAt } })),
      currencyFor: () => `account_id,currency\n${ACCOUNT},BRL\n`,
      insightsFor: (_accountId, sql) => {
        const [, from, to] = /BETWEEN '(\d{4}-\d{2}-\d{2})' AND '(\d{4}-\d{2}-\d{2})'/.exec(sql)!;
        const spend = sql.includes("facebook_ads_aaaa_") ? "10.00" : "1.00";
        const days: string[] = [];
        for (let day = from!; day <= to!; day = addDaysKey(day, 1)) days.push(day);
        return insightsCsv(...days.map((day) => `${ACCOUNT},${day},${spend},100,10,`));
      },
    });

    // 1 December: the first collection reads November whole from the old source and the closing says it overspent.
    const first = await runMetaAdsRound(nektOf(fake), new Date("2026-12-01T08:30:00-03:00"), { sleep: instantSleep() });
    if (first.status !== "ran") throw new Error("round did not run");
    expect(first.run.status).toBe("ok");
    const closing = () => alertsOf(account.id).then((alerts) => alerts.filter((alert) => alert.dedupeKey === `${account.id}:overspend_month:2026-11`));
    expect((await closing()).map((alert) => [alert.state, alert.metrics.monthTotalCents])).toEqual([["open", 30000]]);

    // 2 December: the source is switched, and the account is left with no collected day at all.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-02T09:00:00-03:00"));
      await updateAdAccount(account.id, { nektSourceSlug: "fonte-b" });
    } finally {
      vi.useRealTimers();
    }
    const { db } = getDb();
    expect(await db.select().from(adAccountCollectedDays).where(eq(adAccountCollectedDays.adAccountId, account.id))).toEqual([]);

    sync.endedAt = "2026-12-02T06:05:28-03:00";
    const second = await runMetaAdsRound(nektOf(fake), new Date("2026-12-02T10:00:00-03:00"), { trigger: "manual", sleep: instantSleep() });
    if (second.status !== "ran") throw new Error("round did not run");
    expect(second.run.status).toBe("ok");

    // The new source was asked for the whole window, November included, not for the last three days.
    const newSourceSql = fake.sqls.filter((sql) => sql.includes("facebook_ads_bbbb_adsinsights"));
    expect(newSourceSql).toHaveLength(1);
    expect(newSourceSql[0]).toContain("a.date_start BETWEEN '2026-11-01' AND '2026-12-01'");
    // So every stored day is the new source's (R$ 1): thirty days of November and the 1st of December.
    const days = await monthDays(account.id);
    expect(days).toHaveLength(31);
    expect(days.every(([, cents]) => cents === 100)).toBe(true);
    // And the closing of November was judged on R$ 30 alone: the overspend of the old source is over, not kept
    // alive by the days the old source had stored (R$ 280 of them plus two of the new would still be over R$ 100).
    expect((await closing()).map((alert) => alert.state)).toEqual(["resolved"]);
    const live = (await alertsOf(account.id)).filter((alert) => alert.kind === "overspend_month" && alert.state !== "resolved");
    expect(live).toEqual([]);
  });
});

describe("the scan ceiling in a round", () => {
  it("stops the later accounts when the query that read past it was one that FAILED", async () => {
    const first = await newAccount(ACCOUNT);
    const second = await newAccount(OTHER_ACCOUNT);
    const fake = fakeNekt({
      source: sourceBody(),
      state: "FAILED",
      scanned: 60 * 1024 * 1024,
      queryExtra: { presigned_urls: [], state_change_reason: "Resources exceeded during query execution" },
    });
    const nekt = new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, log: () => undefined });
    const result = await runMetaAdsRound(nekt, NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    // One query ran and failed past the ceiling; the second account never got to ask.
    expect(fake.sqls).toHaveLength(1);
    for (const { account } of [first, second]) {
      const [alert] = await alertsOf(account.id);
      expect(alert).toMatchObject({ kind: "collection_failed" });
      expect(alert!.detail).toContain("limite de 50 MB");
      expect(alert!.detail).not.toContain("Resources exceeded");
    }
    expect(result.run).toMatchObject({ status: "failed", error: "O gasto de nenhuma conta pôde ser lido." });
  });
});

describe("a source that fails, shared by several accounts", () => {
  const nektOf = (fake: ReturnType<typeof fakeNekt>) => new NektAdsClient({ apiKey: KEY, fetchImpl: fake.fetchImpl, log: () => undefined });

  it("is asked once for the whole round, and every account that shares it says why it could not be read", async () => {
    const accounts = [await newAccount(ACCOUNT), await newAccount(OTHER_ACCOUNT), await newAccount("1000000000003")];
    const fake = fakeNekt({ source: () => json({ detail: `muitas requisições ${KEY}` }, { status: 429 }) });
    const result = await runMetaAdsRound(nektOf(fake), NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");

    // One request for three accounts: a rate-limited source is not hammered once per account.
    expect(fake.calls).toHaveLength(1);
    expect(fake.sqls).toEqual([]);
    for (const { account } of accounts) {
      const [alert] = await alertsOf(account.id);
      expect(alert).toMatchObject({ kind: "collection_failed", state: "open" });
      expect(alert!.detail).toContain("(Limite de requisições da Nekt atingido, tente mais tarde.)");
      expect(alert!.detail).not.toContain(KEY);
    }
    expect(result.run).toMatchObject({ status: "failed", error: "O gasto de nenhuma conta pôde ser lido." });
  });

  it("is asked once more at the second look, and no more than that, when it was syncing and then failed", async () => {
    const accounts = [await newAccount(ACCOUNT), await newAccount(OTHER_ACCOUNT), await newAccount("1000000000003")];
    let answers = 0;
    const fake = fakeNekt({
      source: () =>
        answers++ === 0
          ? json(sourceBody({ last_run: { status: "running", started_at: "2026-12-11T08:00:00-03:00", ended_at: null } }))
          : json({}, { status: 429 }),
    });
    const waits: number[] = [];
    const result = await runMetaAdsRound(nektOf(fake), NOW, { sleep: instantSleep(waits) });
    if (result.status !== "ran") throw new Error("round did not run");

    // The first look (syncing), one wait for the round, one fresh look that failed — kept for the other accounts.
    expect(waits).toEqual([SOURCE_RETRY_DELAY_MS]);
    expect(fake.calls).toHaveLength(2);
    for (const { account } of accounts) {
      const [alert] = await alertsOf(account.id);
      expect(alert).toMatchObject({ kind: "collection_failed", state: "open" });
      expect(alert!.detail).toContain("(Limite de requisições da Nekt atingido, tente mais tarde.)");
    }
    expect(result.run.status).toBe("failed");
  });

  it("is read again by the next round, which starts with a client of its own", async () => {
    const { account } = await newAccount(ACCOUNT);
    let healthy = false;
    const fake = fakeNekt({
      source: () => (healthy ? json(sourceBody()) : json({}, { status: 503 })),
      currencyFor: () => `account_id,currency\n${ACCOUNT},BRL\n`,
      insightsFor: () => insightsCsv(`${ACCOUNT},2026-12-10,10.00,100,10,`),
    });
    await runMetaAdsRound(nektOf(fake), NOW, { sleep: instantSleep() });
    expect((await alertsOf(account.id)).map((alert) => [alert.kind, alert.state])).toEqual([["collection_failed", "open"]]);
    healthy = true;
    const next = await runMetaAdsRound(nektOf(fake), new Date("2026-12-11T10:00:00-03:00"), { trigger: "manual", sleep: instantSleep() });
    if (next.status !== "ran") throw new Error("round did not run");
    expect(next.run.status).toBe("ok");
    expect((await alertsOf(account.id)).map((alert) => [alert.kind, alert.state])).toEqual([["collection_failed", "resolved"]]);
  });
});

describe("a registration that changes while the platform is being read", () => {
  it("discards the answer of the old source, writes nothing and reads the account again next round with the new one", async () => {
    const { account } = await newAccount("400000000000071", { nektSourceSlug: "fonte-a", monthlyBudgetCents: 50000 });
    const slugs: SlugSeen[] = [];
    const inner = stubClient({
      rows: { "400000000000071": THREE_DAYS },
      sources: { "fonte-a": source(SYNCED_TODAY), "fonte-b": source(SYNCED_TODAY) },
      slugsSeen: slugs,
    });
    // The operator moves the account to another source while the old one is still answering.
    const platform: AdsPlatformClient = {
      ...inner,
      fetchDailyInsights: async (...args) => {
        const insights = await inner.fetchDailyInsights(...args);
        await updateAdAccount(account.id, { nektSourceSlug: "fonte-b" });
        return insights;
      },
    };

    const result = await runMetaAdsRound(platform, NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    // Nothing of the old source's answer was kept: no day, no mark, and so no evaluation of the month.
    expect(await storedDays(account.id)).toBe(0);
    expect(result.run).toMatchObject({ status: "failed", error: "O gasto de nenhuma conta pôde ser lido." });
    const alerts = await alertsOf(account.id);
    expect(alerts.map((alert) => [alert.kind, alert.state])).toEqual([["collection_failed", "open"]]);
    expect(alerts[0]!.detail).toContain("(O cadastro da conta mudou durante a leitura; a resposta foi descartada e a conta será lida de novo na próxima rodada.)");

    // The next round reads the account through the source it is registered with now, and the failure closes.
    slugs.length = 0;
    const next = await runMetaAdsRound(stubClient({
      rows: { "400000000000071": THREE_DAYS },
      sources: { "fonte-a": source(SYNCED_TODAY), "fonte-b": source(SYNCED_TODAY) },
      slugsSeen: slugs,
    }), new Date("2026-12-11T10:00:00-03:00"), { trigger: "manual", sleep: instantSleep() });
    if (next.status !== "ran") throw new Error("round did not run");
    expect(next.run.status).toBe("ok");
    expect(slugs.length).toBeGreaterThan(0);
    expect(slugs.every((call) => call.slug === "fonte-b")).toBe(true);
    expect(await storedDays(account.id)).toBeGreaterThan(0);
    const byKind = Object.fromEntries((await alertsOf(account.id)).map((alert) => [alert.kind, alert.state]));
    expect(byKind).toEqual({ collection_failed: "resolved", overspend_month: "open" });
  });

  it("keeps the other accounts of the round: only the one whose registration changed is discarded", async () => {
    const moved = await newAccount("400000000000072", { nektSourceSlug: "fonte-a" });
    const steady = await newAccount("400000000000073", { nektSourceSlug: "fonte-a" });
    const inner = stubClient({
      rows: { "400000000000072": THREE_DAYS, "400000000000073": THREE_DAYS },
      sources: { "fonte-a": source(SYNCED_TODAY), "fonte-b": source(SYNCED_TODAY) },
    });
    const platform: AdsPlatformClient = {
      ...inner,
      fetchDailyInsights: async (accountId, ...rest) => {
        const insights = await inner.fetchDailyInsights(accountId, ...rest);
        if (accountId === "400000000000072") await updateAdAccount(moved.account.id, { nektSourceSlug: "fonte-b" });
        return insights;
      },
    };
    const result = await runMetaAdsRound(platform, NOW, { sleep: instantSleep() });
    if (result.status !== "ran") throw new Error("round did not run");
    expect(await storedDays(moved.account.id)).toBe(0);
    expect(await storedDays(steady.account.id)).toBeGreaterThan(0);
    expect(result.run).toMatchObject({ status: "failed", error: "O gasto de parte das contas não pôde ser lido.", accountsRead: 1 });
  });
});

describe("source alerts in the alert list", () => {
  it("come with their client and account names like any other alert", async () => {
    const { client } = await newAccount("400000000000061");
    await runMetaAdsRound(stubClient({ rows: {}, sources: { [SLUG]: source(SYNCED_YESTERDAY) } }), NOW, { sleep: instantSleep() });
    const [alert] = (await listAgentAlerts({ state: ["open"] })).filter((item) => item.clientId === client.id);
    expect(alert).toMatchObject({ kind: "source_stale", accountName: "Conta 400000000000061" });
    expect(alert!.clientName).toContain(fx.run);
  });
});
