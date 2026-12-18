import { afterAll, afterEach, describe, expect, it } from "vitest";
import { eq, inArray, like } from "drizzle-orm";
import { getWorkspaceProps } from "@/app/workspace-props";
import { closeSharedDb, getDb } from "@/db/client";
import { agentAlerts, clients, tasks } from "@/db/schema";
import {
  createActivityType,
  createClient,
  createCorrectiveTask,
  DataError,
  listPriorityQueue,
  PRIORITY_MIN_SCORE,
  PRIORITY_QUEUE_SIZE,
  PRIORITY_WEIGHTS,
  updateClient,
} from "@/data";
import type { AgentAlertSeverity, AgentAlertState, PriorityItem } from "@/data";
import { createFixtures, insertTaskRow } from "./fixtures";

const fx = createFixtures();

async function cleanup() {
  const { db } = getDb();
  const ownClients = db.select({ id: clients.id }).from(clients).where(like(clients.slug, `${fx.run}-%`));
  await db.delete(agentAlerts).where(inArray(agentAlerts.clientId, ownClients));
  await db.delete(agentAlerts).where(like(agentAlerts.dedupeKey, `${fx.run}-%`));
  await fx.cleanup();
}

afterEach(cleanup);
afterAll(() => closeSharedDb());

// A fixed Friday morning in São Paulo (UTC-3): "today" is 2026-12-18 whatever the day the suite runs.
const NOW = new Date("2026-12-18T13:00:00Z");
const YESTERDAY = "2026-12-17T15:00:00Z";
const TODAY = "2026-12-18T21:00:00Z";
const NEXT_WEEK = "2026-12-23T15:00:00Z";

let alertSequence = 0;
async function insertAlert(values: {
  clientId: string | null;
  severity: AgentAlertSeverity;
  state?: AgentAlertState;
  title?: string;
  lastNotifiedAt?: Date;
}) {
  alertSequence += 1;
  const [row] = await getDb()
    .db.insert(agentAlerts)
    .values({
      agent: "meta_ads",
      clientId: values.clientId,
      kind: "pace_above",
      severity: values.severity,
      state: values.state ?? "open",
      title: values.title ?? `Aviso fictício ${alertSequence}`,
      detail: "Detalhe fictício de teste.",
      metrics: {},
      dedupeKey: `${fx.run}-alert-${alertSequence}`,
      ...(values.lastNotifiedAt ? { lastNotifiedAt: values.lastNotifiedAt } : {}),
    })
    .returning();
  return row;
}

async function assign(taskId: string, userId: string) {
  await getDb().db.update(tasks).set({ assigneeId: userId }).where(eq(tasks.id, taskId));
}

const titles = (items: PriorityItem[]) => items.map((item) => (item.kind === "task" ? item.task.title : item.alert.title));

async function adminViewer() {
  const user = await fx.createUser();
  return { userId: user.id, isAdmin: true };
}

describe("listPriorityQueue", () => {
  it("keeps the validated weights", () => {
    expect(PRIORITY_WEIGHTS).toEqual({
      overdue: 4,
      dueToday: 2,
      urgent: 3,
      high: 2,
      low: -1,
      clientCriticalAlert: 3,
      clientWarningAlert: 1,
      fromAgent: 1,
      awaitingClient: -3,
      alertCritical: 6,
      alertWarning: 3,
      alertInfo: 1,
    });
    expect(PRIORITY_MIN_SCORE).toBe(3);
    expect(PRIORITY_QUEUE_SIZE).toBe(3);
  });

  it("scores deadline and priority, drops what stays under the minimum and says why each item is there", async () => {
    const viewer = await adminViewer();
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    await insertTaskRow({ clientId: client.id, title: "atrasada urgente", priority: "urgent", dueAt: YESTERDAY });
    await insertTaskRow({ clientId: client.id, title: "hoje alta", priority: "high", dueAt: TODAY });
    await insertTaskRow({ clientId: client.id, title: "atrasada baixa", priority: "low", dueAt: YESTERDAY });
    await insertTaskRow({ clientId: client.id, title: "atrasada normal", dueAt: YESTERDAY });
    // Under the minimum: nothing pressing, the client's turn, or only a deadline today
    await insertTaskRow({ clientId: client.id, title: "sem prazo", priority: "high" });
    await insertTaskRow({ clientId: client.id, title: "semana que vem alta", priority: "high", dueAt: NEXT_WEEK });
    await insertTaskRow({ clientId: client.id, title: "com o cliente", status: "awaiting_client", dueAt: YESTERDAY });
    await insertTaskRow({ clientId: client.id, title: "só hoje", dueAt: TODAY });
    // Finished work never enters, whatever its score would be
    await insertTaskRow({ clientId: client.id, title: "concluída", status: "done", priority: "urgent", dueAt: YESTERDAY });

    const all = await listPriorityQueue(viewer, { clientId: client.id, limit: 20 }, NOW);
    expect(all.map((item) => [titles([item])[0], item.score, item.reasons])).toEqual([
      ["atrasada urgente", 7, ["overdue", "urgent"]],
      // Same score: the earliest deadline first
      ["atrasada normal", 4, ["overdue"]],
      ["hoje alta", 4, ["due_today", "high"]],
      ["atrasada baixa", 3, ["overdue"]],
    ]);

    // The default size is the three best
    const top = await listPriorityQueue(viewer, { clientId: client.id }, NOW);
    expect(titles(top)).toEqual(["atrasada urgente", "atrasada normal", "hoje alta"]);
  });

  it("orders a tie by the earliest deadline, then by the oldest task", async () => {
    const viewer = await adminViewer();
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    await insertTaskRow({ clientId: client.id, title: "urgente sem prazo", priority: "urgent" });
    await insertTaskRow({ clientId: client.id, title: "urgente depois", priority: "urgent", dueAt: NEXT_WEEK });
    await insertTaskRow({ clientId: client.id, title: "urgente sem prazo mais nova", priority: "urgent" });

    const items = await listPriorityQueue(viewer, { clientId: client.id, limit: 20 }, NOW);
    expect(titles(items)).toEqual(["urgente depois", "urgente sem prazo", "urgente sem prazo mais nova"]);
  });

  it("compares days in São Paulo time, not in UTC", async () => {
    const viewer = await adminViewer();
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    // 23:00 of the 17th in São Paulo, already the 18th in UTC
    const lateNight = new Date("2026-12-18T02:00:00Z");
    await insertTaskRow({ clientId: client.id, title: "dia 17 em SP", priority: "high", dueAt: "2026-12-18T01:00:00Z" });
    await insertTaskRow({ clientId: client.id, title: "dia 16 em SP", priority: "high", dueAt: "2026-12-17T02:30:00Z" });
    await insertTaskRow({ clientId: client.id, title: "dia 18 em SP", priority: "urgent", dueAt: "2026-12-18T03:30:00Z" });

    const items = await listPriorityQueue(viewer, { clientId: client.id, limit: 20 }, lateNight);
    expect(items.map((item) => [titles([item])[0], item.score, item.reasons])).toEqual([
      ["dia 16 em SP", 6, ["overdue", "high"]],
      ["dia 17 em SP", 4, ["due_today", "high"]],
      ["dia 18 em SP", 3, ["urgent"]],
    ]);
  });

  it("raises the tasks of a client with an open alert and lists the alert nobody turned into a task", async () => {
    const viewer = await adminViewer();
    const critical = await createClient({ name: fx.name(), slug: fx.slug() });
    const warning = await createClient({ name: fx.name(), slug: fx.slug() });
    const info = await createClient({ name: fx.name(), slug: fx.slug() });
    await insertTaskRow({ clientId: critical.id, title: "tarefa em cliente crítico" });
    await insertTaskRow({ clientId: critical.id, title: "urgente em cliente crítico", priority: "urgent" });
    await insertTaskRow({ clientId: warning.id, title: "alta em cliente com atenção", priority: "high" });
    await insertTaskRow({ clientId: info.id, title: "alta em cliente com informativo", priority: "high" });
    await insertAlert({ clientId: critical.id, severity: "critical", title: "alerta crítico" });
    // The worst open alert of the client counts, once
    await insertAlert({ clientId: critical.id, severity: "warning", title: "alerta atenção do crítico" });
    await insertAlert({ clientId: warning.id, severity: "warning", title: "alerta atenção" });
    await insertAlert({ clientId: info.id, severity: "info", title: "alerta informativo" });

    const ofCritical = await listPriorityQueue(viewer, { clientId: critical.id, limit: 20 }, NOW);
    expect(ofCritical.map((item) => [item.kind, titles([item])[0], item.score, item.reasons])).toEqual([
      // On a tie the task comes before the alert
      ["task", "urgente em cliente crítico", 6, ["urgent", "client_critical_alert"]],
      ["alert", "alerta crítico", 6, ["alert_without_task"]],
      ["task", "tarefa em cliente crítico", 3, ["client_critical_alert"]],
      ["alert", "alerta atenção do crítico", 3, ["alert_without_task"]],
    ]);

    const ofWarning = await listPriorityQueue(viewer, { clientId: warning.id, limit: 20 }, NOW);
    expect(ofWarning.map((item) => [titles([item])[0], item.score, item.reasons])).toEqual([
      ["alta em cliente com atenção", 3, ["high", "client_warning_alert"]],
      ["alerta atenção", 3, ["alert_without_task"]],
    ]);

    // An informative alert neither raises the tasks nor reaches the minimum by itself
    expect(await listPriorityQueue(viewer, { clientId: info.id, limit: 20 }, NOW)).toEqual([]);
  });

  it("keeps the alert scoring its corrective task while it is only seen, until it is resolved", async () => {
    const viewer = await adminViewer();
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const alert = await insertAlert({ clientId: client.id, severity: "critical", title: "alerta com tarefa" });
    await insertAlert({ clientId: client.id, severity: "critical", state: "resolved", title: "alerta resolvido" });

    const { task } = await createCorrectiveTask(alert.id, viewer.userId);
    const items = await listPriorityQueue(viewer, { clientId: client.id, limit: 20 }, NOW);
    // The alert became acknowledged, so it is no longer a standalone item, but it still counts for the
    // client's tasks until resolved (D11)
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "task",
      score: PRIORITY_WEIGHTS.urgent + PRIORITY_WEIGHTS.clientCriticalAlert + PRIORITY_WEIGHTS.fromAgent,
      reasons: ["urgent", "client_critical_alert", "from_agent"],
      task: {
        id: task.id,
        code: task.code,
        clientSlug: client.slug,
        clientName: client.name,
        rootCode: null,
        rootTitle: null,
      },
    });

    await getDb().db.update(agentAlerts).set({ state: "resolved" }).where(eq(agentAlerts.id, alert.id));
    const resolved = await listPriorityQueue(viewer, { clientId: client.id, limit: 20 }, NOW);
    expect(resolved[0]).toMatchObject({
      score: PRIORITY_WEIGHTS.urgent + PRIORITY_WEIGHTS.fromAgent,
      reasons: ["urgent", "from_agent"],
    });
  });

  it("counts an acknowledged alert on the client's tasks but does not list it as a standalone item", async () => {
    const viewer = await adminViewer();
    const criticalClient = await createClient({ name: fx.name(), slug: fx.slug() });
    const warningClient = await createClient({ name: fx.name(), slug: fx.slug() });
    await insertTaskRow({ clientId: criticalClient.id, title: "tarefa do cliente crítico" });
    await insertTaskRow({ clientId: warningClient.id, title: "alta do cliente com atenção", priority: "high" });
    const critical = await insertAlert({
      clientId: criticalClient.id,
      severity: "critical",
      state: "acknowledged",
      title: "crítico visto",
    });
    await insertAlert({
      clientId: warningClient.id,
      severity: "warning",
      state: "acknowledged",
      title: "atenção visto",
    });

    const criticalItems = await listPriorityQueue(viewer, { clientId: criticalClient.id, limit: 20 }, NOW);
    expect(criticalItems).toHaveLength(1);
    expect(criticalItems[0]).toMatchObject({ kind: "task", score: 3, reasons: ["client_critical_alert"] });
    const warningItems = await listPriorityQueue(viewer, { clientId: warningClient.id, limit: 20 }, NOW);
    expect(warningItems).toHaveLength(1);
    expect(warningItems[0]).toMatchObject({ kind: "task", score: 3, reasons: ["high", "client_warning_alert"] });

    // Resolved: leaves the client's tasks and the standalone queue for good
    await getDb().db.update(agentAlerts).set({ state: "resolved" }).where(eq(agentAlerts.id, critical.id));
    expect(await listPriorityQueue(viewer, { clientId: criticalClient.id, limit: 20 }, NOW)).toEqual([]);
  });

  it("leaves out umbrella tasks and archived clients", async () => {
    const viewer = await adminViewer();
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const umbrella = await createActivityType({ name: fx.name("Tipo"), area: "creative", isUmbrella: true });
    const parent = await insertTaskRow({
      clientId: client.id,
      title: "guarda-chuva",
      priority: "urgent",
      dueAt: YESTERDAY,
      activityTypeId: umbrella.id,
    });
    const child = await insertTaskRow({
      clientId: client.id,
      title: "filha",
      priority: "urgent",
      dueAt: YESTERDAY,
      parentId: parent.id,
    });

    const grandchild = await insertTaskRow({ clientId: client.id, title: "neta", priority: "urgent", parentId: child.id });

    const items = await listPriorityQueue(viewer, { clientId: client.id, limit: 20 }, NOW);
    expect(titles(items)).toEqual(["filha", "neta"]);
    // The work area lists top-level tasks: a child and a grandchild both name the task they sit under
    expect(items.map((item) => item.kind === "task" && [item.task.rootCode, item.task.rootTitle])).toEqual([
      [parent.code, "guarda-chuva"],
      [parent.code, "guarda-chuva"],
    ]);
    expect(grandchild.parentId).toBe(child.id);

    await insertAlert({ clientId: client.id, severity: "critical" });
    await updateClient(client.id, { archived: true });
    expect(await listPriorityQueue(viewer, { clientId: client.id, limit: 20 }, NOW)).toEqual([]);
  });

  it("shows a member only the tasks assigned to them and the alerts of the clients where they hold a task", async () => {
    const member = await fx.createUser();
    const other = await fx.createUser();
    const mine = await createClient({ name: fx.name(), slug: fx.slug() });
    const theirs = await createClient({ name: fx.name(), slug: fx.slug() });
    const myTask = await insertTaskRow({ clientId: mine.id, title: "minha urgente", priority: "urgent", dueAt: YESTERDAY });
    const colleagueTask = await insertTaskRow({ clientId: mine.id, title: "da colega", priority: "urgent", dueAt: YESTERDAY });
    await insertTaskRow({ clientId: mine.id, title: "sem responsável", priority: "urgent", dueAt: YESTERDAY });
    const elsewhere = await insertTaskRow({ clientId: theirs.id, title: "outro cliente", priority: "urgent", dueAt: YESTERDAY });
    await assign(myTask.id, member.id);
    await assign(colleagueTask.id, other.id);
    await assign(elsewhere.id, other.id);
    await insertAlert({ clientId: mine.id, severity: "warning", title: "alerta do meu cliente" });
    await insertAlert({ clientId: theirs.id, severity: "critical", title: "alerta de outro cliente" });
    // An alert without a client, newer than any other: only an admin handles it
    const global = await insertAlert({
      clientId: null,
      severity: "critical",
      title: `${fx.run} alerta global`,
      lastNotifiedAt: new Date("2999-01-01T00:00:00Z"),
    });

    const memberQueue = await listPriorityQueue({ userId: member.id, isAdmin: false }, { limit: 20 }, NOW);
    expect(titles(memberQueue)).toEqual(["minha urgente", "alerta do meu cliente"]);
    // The member's own task also gets the points of the client's alert
    expect(memberQueue[0]).toMatchObject({ score: 8, reasons: ["overdue", "urgent", "client_warning_alert"] });

    // Someone with no task at all sees an empty queue
    const nobody = await fx.createUser();
    expect(await listPriorityQueue({ userId: nobody.id, isAdmin: false }, { limit: 20 }, NOW)).toEqual([]);

    // The admin's alert list starts with the global one (other suites may add tasks, so only the alerts are checked)
    const adminQueue = await listPriorityQueue({ userId: other.id, isAdmin: true }, { limit: 20 }, NOW);
    const adminAlerts = adminQueue.filter((item) => item.kind === "alert");
    expect(adminAlerts[0]).toMatchObject({
      score: PRIORITY_WEIGHTS.alertCritical,
      alert: { id: global.id, clientId: null, clientName: null, clientSlug: null },
    });
    // With a client selected, an alert without a client is out even for the admin
    const scoped = await listPriorityQueue({ userId: other.id, isAdmin: true }, { clientId: mine.id, limit: 20 }, NOW);
    expect(scoped.some((item) => item.kind === "alert" && item.alert.id === global.id)).toBe(false);
  });

  it("reaches the workspace only for a known viewer, follows the selected client and steps aside under a filter", async () => {
    const viewer = await adminViewer();
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const task = await insertTaskRow({ clientId: client.id, title: "urgente do cliente", priority: "urgent" });

    const selected = await getWorkspaceProps({ cliente: client.slug }, viewer);
    expect(selected.priorities.map((item) => item.kind === "task" && item.task.id)).toEqual([task.id]);

    // No viewer (a caller that does not know who is looking): no queue rather than someone else's
    expect((await getWorkspaceProps({ cliente: client.slug })).priorities).toEqual([]);
    // Looking for something specific: status, front or search
    expect((await getWorkspaceProps({ cliente: client.slug, status: "todo" }, viewer)).priorities).toEqual([]);
    expect((await getWorkspaceProps({ cliente: client.slug, busca: "urgente" }, viewer)).priorities).toEqual([]);
    expect(
      (await getWorkspaceProps({ cliente: client.slug, frente: "00000000-0000-4000-8000-000000000000" }, viewer)).priorities,
    ).toEqual([]);
  });

  it("rejects identifiers that are not UUIDs", async () => {
    await expect(listPriorityQueue({ userId: "x", isAdmin: true })).rejects.toBeInstanceOf(DataError);
    const viewer = await adminViewer();
    await expect(listPriorityQueue(viewer, { clientId: "x" })).rejects.toBeInstanceOf(DataError);
  });
});
