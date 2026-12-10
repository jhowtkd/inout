import { afterAll, afterEach, describe, expect, it } from "vitest";
import { inArray, like } from "drizzle-orm";
import { applyDraft } from "@/agent/notify";
import type { AlertDraft } from "@/agent/evaluate";
import { closeSharedDb, getDb } from "@/db/client";
import { adAccountBalance, adAccountDaily, adAccounts, agentAlerts, clients, tasks } from "@/db/schema";
import {
  acknowledgeAlert,
  createAdAccount,
  createClient,
  createCorrectiveTask,
  DataError,
  getAgentAlert,
  listAgentAlerts,
} from "@/data";
import { createFixtures } from "./fixtures";

const fx = createFixtures();

async function cleanup() {
  const { db } = getDb();
  const ownClients = db.select({ id: clients.id }).from(clients).where(like(clients.slug, `${fx.run}-%`));
  const ownAccounts = db.select({ id: adAccounts.id }).from(adAccounts).where(inArray(adAccounts.clientId, ownClients));
  await db.delete(agentAlerts).where(inArray(agentAlerts.clientId, ownClients));
  await db.delete(adAccountDaily).where(inArray(adAccountDaily.adAccountId, ownAccounts));
  await db.delete(adAccountBalance).where(inArray(adAccountBalance.adAccountId, ownAccounts));
  await db.delete(adAccounts).where(inArray(adAccounts.id, ownAccounts));
  await fx.cleanup();
}

afterEach(cleanup);
afterAll(() => closeSharedDb());

function draft(kind: AlertDraft["kind"], dedupeKey: string): AlertDraft {
  const severity = kind === "overspend_month" ? "critical" : kind === "no_spend_active" ? "info" : "warning";
  return {
    kind,
    severity,
    title: `Aviso ${kind}`,
    detail: `Detalhe ${kind} com números e fonte.`,
    metrics: {},
    dataAsOf: "2026-12-09",
    dedupeKey,
  };
}

describe("listAgentAlerts", () => {
  it("orders critical first, then most recently notified, and filters by state", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const context = { agent: "meta_ads" as const, clientId: client.id, adAccountId: null };
    const key = (label: string) => `${fx.run}:lista:${label}:2026-12`;
    await applyDraft(draft("pace_below", key("pace")), context, new Date("2026-12-10T10:00:00-03:00"));
    await applyDraft(draft("no_spend_active", key("nospend")), context, new Date("2026-12-10T11:00:00-03:00"));
    await applyDraft(draft("overspend_month", key("over")), context, new Date("2026-12-10T09:00:00-03:00"));
    await applyDraft(draft("pace_above", key("acima")), context, new Date("2026-12-10T12:00:00-03:00"));

    // Scoped by dedupe key: a parallel round may raise a collection failure on this same client.
    const keys = new Set([key("pace"), key("nospend"), key("over"), key("acima")]);
    const own = <T extends { dedupeKey: string }>(alerts: T[]): T[] => alerts.filter((alert) => keys.has(alert.dedupeKey));
    const open = own(await listAgentAlerts({ state: "open" }));
    expect(open.map((alert) => alert.kind)).toEqual(["overspend_month", "pace_above", "pace_below", "no_spend_active"]);
    expect(open[0].clientName).toBe(client.name);
    expect(open[0].clientSlug).toBe(client.slug);

    const viewer = await fx.createUser();
    await acknowledgeAlert(open[0].id, viewer.id);
    expect(own(await listAgentAlerts({ state: "open" })).map((alert) => alert.kind)).toEqual([
      "pace_above",
      "pace_below",
      "no_spend_active",
    ]);
    expect(own(await listAgentAlerts({ state: "acknowledged" })).map((alert) => alert.kind)).toEqual(["overspend_month"]);
    expect(own(await listAgentAlerts({ state: "resolved" }))).toEqual([]);
  });
});

describe("acknowledgeAlert", () => {
  it("marks an open alert as seen, keeps the first acknowledgement, and refuses resolved ones", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const dedupeKey = `${fx.run}:visto:pace:2026-12`;
    await applyDraft(
      draft("pace_below", dedupeKey),
      { agent: "meta_ads", clientId: client.id, adAccountId: null },
      new Date("2026-12-10T12:00:00-03:00"),
    );
    const [alert] = (await listAgentAlerts({ state: "open" })).filter((row) => row.dedupeKey === dedupeKey);
    const first = await fx.createUser();
    const seen = await acknowledgeAlert(alert.id, first.id);
    expect(seen).toMatchObject({ state: "acknowledged", acknowledgedBy: first.id });

    const second = await fx.createUser();
    const again = await acknowledgeAlert(alert.id, second.id);
    expect(again).toMatchObject({ state: "acknowledged", acknowledgedBy: first.id });

    await getDb().db.update(agentAlerts).set({ state: "resolved" }).where(inArray(agentAlerts.id, [alert.id]));
    await expect(acknowledgeAlert(alert.id, second.id)).rejects.toThrow("Este aviso já foi resolvido.");
    await expect(acknowledgeAlert("00000000-0000-4000-8000-000000000000", first.id)).rejects.toThrow("Aviso não encontrado.");
  });
});

describe("createCorrectiveTask", () => {
  it("files a top-level task in the client, links it and acknowledges the alert, exactly once", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "400000000000001",
      name: "Conta Principal",
    });
    await applyDraft(
      { ...draft("overspend_month", `${account.id}:overspend_month:2026-12`), detail: "Gastou R$ 600 de R$ 500. Fonte: Meta Ads." },
      { agent: "meta_ads", clientId: client.id, adAccountId: account.id },
      new Date("2026-12-10T12:00:00-03:00"),
    );
    const [alert] = (await listAgentAlerts({ state: "open" })).filter(
      (row) => row.dedupeKey === `${account.id}:overspend_month:2026-12`,
    );
    const owner = await fx.createUser();

    const { alert: linked, task } = await createCorrectiveTask(alert.id, owner.id);
    expect(task).toMatchObject({
      clientId: client.id,
      title: "Corrigir: Aviso overspend_month",
      priority: "urgent",
      status: "todo",
      assigneeId: owner.id,
    });
    expect(task.description).toContain("Gastou R$ 600 de R$ 500.");
    expect(task.description).toContain("overspend_month");
    expect(linked).toMatchObject({ state: "acknowledged", acknowledgedBy: owner.id, createdTaskId: task.id });
    expect((await getAgentAlert(alert.id)).createdTaskId).toBe(task.id);

    const second = await createCorrectiveTask(alert.id, owner.id);
    expect(second.task.id).toBe(task.id);
    const filed = await getDb().db.select().from(tasks).where(inArray(tasks.clientId, [client.id]));
    expect(filed).toHaveLength(1);
  });

  it("refuses resolved alerts", async () => {
    const owner = await fx.createUser();
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const dedupeKey = `${fx.run}:resolvido:pace:2026-12`;
    await applyDraft(
      draft("pace_below", dedupeKey),
      { agent: "meta_ads", clientId: client.id, adAccountId: null },
      new Date("2026-12-10T12:00:00-03:00"),
    );
    const [alert] = (await listAgentAlerts({ state: "open" })).filter((row) => row.dedupeKey === dedupeKey);
    await getDb().db.update(agentAlerts).set({ state: "resolved" }).where(inArray(agentAlerts.id, [alert.id]));
    const failure = await createCorrectiveTask(alert.id, owner.id).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(DataError);
    expect((failure as DataError).message).toBe("Este aviso já foi resolvido.");
  });
});
