import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { runMetaAdsRound } from "@/agent/run";
import * as notify from "@/agent/notify";
import { applyDraft } from "@/agent/notify";
import type { AlertDraft } from "@/agent/evaluate";
import { closeSharedDb, getDb } from "@/db/client";
import { adAccountBalance, adAccountDaily, adAccounts, agentAlerts, clients, taskEvents, tasks } from "@/db/schema";
import {
  acknowledgeAlert,
  createAdAccount,
  createClient,
  createCorrectiveTask,
  DataError,
  deleteClient,
  getAgentAlert,
  listAgentAlerts,
  setAccountBudgetForMonth,
  updateClient,
} from "@/data";
import { row, stubClient } from "./agent-helpers";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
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

describe("deleteClient", () => {
  it.each(["ad account", "agent alert"])("explains the conflict with only an %s and no tasks", async (link) => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    if (link === "ad account") {
      await createAdAccount({
        clientId: client.id,
        platform: "meta",
        externalAccountId: "400000000000004",
        name: "Conta de teste",
      });
    } else {
      await applyDraft(
        draft("collection_failed", `${fx.run}:falha:2026-12`),
        { agent: "meta_ads", clientId: client.id, adAccountId: null },
        new Date("2026-12-10T12:00:00-03:00"),
      );
    }

    await expect(deleteClient(client.id)).rejects.toMatchObject({
      code: "conflict",
      message: "Este cliente tem tarefas, contas de anúncio ou avisos do agente. Arquive o cliente em vez de excluir.",
    });
  });
});

it("undoes only the current client archive and restores exactly its open and seen alerts", async () => {
  const client = await createClient({ name: fx.name(), slug: fx.slug() });
  const viewer = await fx.createUser();
  const context = { agent: "meta_ads" as const, clientId: client.id, adAccountId: null };
  const alerts = await getDb().db.insert(agentAlerts).values([
    { ...context, ...draft("overspend_month", fx.slug()) },
    { ...context, ...draft("pace_below", fx.slug()), state: "acknowledged", acknowledgedBy: viewer.id },
    { ...context, ...draft("pace_above", fx.slug()), state: "resolved" },
  ]).returning();
  const replaced = draft("pace_above", fx.slug());
  await applyDraft(replaced, context, new Date());
  const states = () => Promise.all(alerts.map(async ({ id }) => (await getAgentAlert(id)).state));
  const { archivedAt } = await updateClient(client.id, { archived: true });
  expect(await states()).toEqual(["resolved", "resolved", "resolved"]);
  await applyDraft(replaced, context, new Date());
  await updateClient(client.id, { archived: false }, archivedAt!);
  expect(await states()).toEqual(["open", "acknowledged", "resolved"]);
  expect((await getAgentAlert(alerts[1].id)).acknowledgedBy).toBe(viewer.id);

  await updateClient(client.id, { archived: true });
  await expect(updateClient(client.id, { archived: false }, archivedAt!)).rejects.toMatchObject({ code: "conflict" });
  await updateClient(client.id, { archived: false });
  expect(await states()).toEqual(["resolved", "resolved", "resolved"]);
});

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

describe("applyDraft", () => {
  it("preserves the history when an alert is resolved during a silent correction", async () => {
    const { db } = getDb();
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const context = { agent: "meta_ads" as const, clientId: client.id, adAccountId: null };
    const original = draft("pace_below", `${fx.run}:pace_below:2026-12`);
    const notifiedAt = new Date("2026-12-10T12:00:00-03:00");
    await applyDraft(original, context, notifiedAt);
    const correction = {
      ...original,
      detail: "Moeda presumida: BRL",
      metrics: { currencyAssumed: true },
      dataAsOf: "2026-12-10",
    };
    const sameKey = eq(agentAlerts.dedupeKey, original.dedupeKey);

    const { pending, resolved } = await db.transaction(async (tx) => {
      // Let applyDraft read the open row on another connection, but hold its write until resolution commits.
      await tx.select().from(agentAlerts).where(sameKey).for("update");
      const write = vi.spyOn(db, "update");
      try {
        const pending = applyDraft(correction, context, new Date("2026-12-11T12:00:00-03:00"));
        await vi.waitFor(() => expect(write).toHaveBeenCalledWith(agentAlerts));
        const [resolved] = await tx.update(agentAlerts).set({ state: "resolved" }).where(sameKey).returning();
        return { pending, resolved };
      } finally {
        write.mockRestore();
      }
    });

    await expect(pending).resolves.toBe("silent");
    expect(await db.select().from(agentAlerts).where(sameKey)).toEqual([resolved]);
  });
});

describe("applyDraft in a round", () => {
  // A round visits every active account, so give it a database of its own.
  beforeAll(() => setupAgentTestDb("renotify"), 60_000);
  afterAll(teardownAgentTestDb);

  it("preserves history and stays silent when an alert is resolved during renotification", async () => {
    const { db } = getDb();
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const viewer = await fx.createUser();
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "400000000000005",
      name: "Conta de teste",
      nektSourceSlug: "fonte-teste",
    });
    await setAccountBudgetForMonth(account.id, "2026-12", 10000);
    const original = draft("overspend_month", `${account.id}:overspend_month:2026-12`);
    await applyDraft(
      { ...original, metrics: { overCents: 100 } },
      { agent: "meta_ads", clientId: client.id, adAccountId: account.id },
      new Date("2026-12-10T12:00:00-03:00"),
    );

    // The excess rises from 100 to 500 cents, so the round must attempt a re-notification.
    const platform = stubClient({ rows: { [account.externalAccountId]: [row("2026-12-10", 10500)] } });
    const now = new Date("2026-12-11T12:00:00-03:00");
    const sameKey = eq(agentAlerts.dedupeKey, original.dedupeKey);
    const apply = vi.spyOn(notify, "applyDraft");
    const write = vi.spyOn(db, "update");
    try {
      const { pending, resolved } = await db.transaction(async (tx) => {
        await tx.select().from(agentAlerts).where(sameKey).for("update");
        const pending = runMetaAdsRound(platform, now);
        // Wait for the update applyDraft itself issues (after it read the live alert), not for the earlier
        // zero-row resolve updates of the collection: committing before applyDraft reads the row would make
        // it open a fresh alert instead of trying a silent renotification.
        await vi.waitFor(() => {
          const applyOrder = apply.mock.invocationCallOrder[0];
          expect(applyOrder).toBeGreaterThan(0);
          const renotification = write.mock.calls.some(([table], index) =>
            table === agentAlerts && write.mock.invocationCallOrder[index] > applyOrder);
          expect(renotification).toBe(true);
        });
        const [resolved] = await tx
          .update(agentAlerts)
          .set({ state: "resolved", acknowledgedBy: viewer.id })
          .where(sameKey)
          .returning();
        return { pending, resolved };
      });

      await expect(pending).resolves.toMatchObject({ status: "ran", run: { status: "ok", alertsOpened: 0 } });
      expect(await db.select().from(agentAlerts).where(sameKey)).toEqual([resolved]);
      expect(apply).toHaveBeenCalledTimes(1);
      expect(apply).toHaveResolvedWith("silent");
      expect(await listAgentAlerts({ state: "open" })).toEqual([]);
    } finally {
      write.mockRestore();
      apply.mockRestore();
    }

    // Only the next round can open a fresh alert for the still-active account.
    await expect(runMetaAdsRound(platform, now)).resolves.toMatchObject({ status: "ran", run: { alertsOpened: 1 } });
    expect(await db.select().from(agentAlerts).where(sameKey)).toHaveLength(2);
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

describe("acknowledgeAlert races", () => {
  it("never overwrites a parallel resolution", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const dedupeKey = `${fx.run}:corrida:pace:2026-12`;
    await applyDraft(
      draft("pace_below", dedupeKey),
      { agent: "meta_ads", clientId: client.id, adAccountId: null },
      new Date("2026-12-10T12:00:00-03:00"),
    );
    const [alert] = (await listAgentAlerts({ state: "open" })).filter((row) => row.dedupeKey === dedupeKey);
    const viewer = await fx.createUser();

    const holder = await getDb().pool.connect();
    try {
      await holder.query("begin");
      await holder.query("select 1 from agent_alerts where id = $1 for update", [alert.id]);
      const pending = acknowledgeAlert(alert.id, viewer.id);
      // The acknowledgement reaches its write and blocks on the held row; meanwhile the worker
      // resolves the alert and commits first.
      await new Promise((resolve) => setTimeout(resolve, 200));
      await holder.query("update agent_alerts set state = 'resolved' where id = $1", [alert.id]);
      await holder.query("commit");

      await expect(pending).rejects.toThrow("Este aviso já foi resolvido.");
      expect((await getAgentAlert(alert.id)).state).toBe("resolved");
    } finally {
      holder.release();
    }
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
      status: "not_started",
      source: "agent",
      assigneeId: owner.id,
    });
    expect(task.description).toContain("Gastou R$ 600 de R$ 500.");
    expect(task.description).toContain("overspend_month");
    expect(linked).toMatchObject({ state: "acknowledged", acknowledgedBy: owner.id, createdTaskId: task.id });
    expect((await getAgentAlert(alert.id)).createdTaskId).toBe(task.id);
    const listed = (await listAgentAlerts({ state: "acknowledged" })).find((row) => row.id === alert.id);
    expect(listed?.createdTaskId).toBe(task.id);
    expect(listed?.createdTaskCode).toBe(task.code);

    const second = await createCorrectiveTask(alert.id, owner.id);
    expect(second.task.id).toBe(task.id);
    const filed = await getDb().db.select().from(tasks).where(inArray(tasks.clientId, [client.id]));
    expect(filed).toHaveLength(1);

    // The history names who clicked, even though the task itself comes from the agent; the repeat
    // click above must not file a second creation.
    const createdEvents = await getDb()
      .db.select()
      .from(taskEvents)
      .where(and(eq(taskEvents.taskId, task.id), eq(taskEvents.kind, "created")));
    expect(createdEvents).toHaveLength(1);
    expect(createdEvents[0].actorUserId).toBe(owner.id);
    expect(createdEvents[0].actorType).toBe("user");
  });

  it("files exactly one task for parallel clicks", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "400000000000002",
      name: "Conta Principal",
    });
    await applyDraft(
      draft("overspend_month", `${account.id}:overspend_month:2026-12`),
      { agent: "meta_ads", clientId: client.id, adAccountId: account.id },
      new Date("2026-12-10T12:00:00-03:00"),
    );
    const [alert] = (await listAgentAlerts({ state: "open" })).filter(
      (row) => row.dedupeKey === `${account.id}:overspend_month:2026-12`,
    );
    const first = await fx.createUser();
    const second = await fx.createUser();

    const [a, b] = await Promise.all([
      createCorrectiveTask(alert.id, first.id),
      createCorrectiveTask(alert.id, second.id),
    ]);
    expect(a.task.id).toBe(b.task.id);
    const filed = await getDb().db.select().from(tasks).where(inArray(tasks.clientId, [client.id]));
    expect(filed).toHaveLength(1);
  });

  it("leaves no task behind when the link cannot be saved", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "400000000000003",
      name: "Conta Principal",
    });
    await applyDraft(
      draft("overspend_month", `${account.id}:overspend_month:2026-12`),
      { agent: "meta_ads", clientId: client.id, adAccountId: account.id },
      new Date("2026-12-10T12:00:00-03:00"),
    );
    const [alert] = (await listAgentAlerts({ state: "open" })).filter(
      (row) => row.dedupeKey === `${account.id}:overspend_month:2026-12`,
    );
    const owner = await fx.createUser();

    // Fault injection scoped to this alert row: linking it fails, nothing else is touched.
    const { db } = getDb();
    await db.execute(sql`create or replace function raise_boom_test() returns trigger language plpgsql as $$
      begin raise exception 'boom de teste'; end; $$`);
    await db.execute(sql.raw(`drop trigger if exists boom_link_test on agent_alerts`));
    await db.execute(
      sql.raw(
        `create trigger boom_link_test before update on agent_alerts for each row ` +
          `when (old.id = '${alert.id}') execute function raise_boom_test()`,
      ),
    );
    try {
      await expect(createCorrectiveTask(alert.id, owner.id)).rejects.toThrow();
    } finally {
      await db.execute(sql.raw(`drop trigger if exists boom_link_test on agent_alerts`));
    }
    expect(await db.select().from(tasks).where(eq(tasks.clientId, client.id))).toEqual([]);
  });

  it("locks the not_started group before the client row, like createTask", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const dedupeKey = `${fx.run}:ordem:overspend_month:2026-12`;
    await applyDraft(
      draft("overspend_month", dedupeKey),
      { agent: "meta_ads", clientId: client.id, adAccountId: null },
      new Date("2026-12-10T12:00:00-03:00"),
    );
    const [alert] = (await listAgentAlerts({ state: "open" })).filter((row) => row.dedupeKey === dedupeKey);
    const owner = await fx.createUser();

    // Another writer holds the not_started group advisory lock, like a concurrent createTask would.
    const holder = await getDb().pool.connect();
    await holder.query("BEGIN");
    await holder.query("SELECT pg_advisory_xact_lock(hashtext('inout:tasks:position:not_started'))");
    try {
      const pending = createCorrectiveTask(alert.id, owner.id);
      const state = await Promise.race([
        pending.then(() => "finished", () => "finished"),
        new Promise((resolve) => setTimeout(() => resolve("waiting"), 300)),
      ]);
      expect(state).toBe("waiting");

      // While it waits for the group, the client row is still free: the order is group -> clients.
      const probe = await getDb().pool.connect();
      try {
        await probe.query("BEGIN");
        await probe.query("SELECT id FROM clients WHERE id = $1 FOR UPDATE NOWAIT", [client.id]);
      } finally {
        await probe.query("ROLLBACK").catch(() => undefined);
        probe.release();
      }

      await holder.query("COMMIT");
      const { task } = await pending;
      expect(task.clientId).toBe(client.id);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
  });

  it("pages the alert history in the database", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    // Critical and notified in the future: ours sort before any seed or parallel-suite alert.
    for (const [index, day] of ["08", "09", "10"].entries()) {
      await applyDraft(
        draft("overspend_month", `${fx.run}:paginacao:${index}:2026-12`),
        { agent: "meta_ads", clientId: client.id, adAccountId: null },
        new Date(`2027-01-${day}T12:00:00-03:00`),
      );
    }
    const prefix = `${fx.run}:paginacao`;
    const first = await listAgentAlerts({ state: "open" }, { limit: 2, offset: 0 });
    expect(first).toHaveLength(2);
    expect(first.every((alert) => alert.dedupeKey.startsWith(prefix))).toBe(true);
    const second = await listAgentAlerts({ state: "open" }, { limit: 2, offset: 2 });
    expect(second[0].dedupeKey.startsWith(prefix)).toBe(true);
    const ids = [...first, ...second].map((alert) => alert.id);
    expect(new Set(ids).size).toBe(ids.length);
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
