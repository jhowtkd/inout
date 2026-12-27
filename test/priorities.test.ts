import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray, like } from "drizzle-orm";
import { getDb } from "@/db/client";
import { agentAlerts, clients, tasks } from "@/db/schema";
import {
  createActivityType,
  createClient,
  createCorrectiveTask,
  DataError,
  listTasksToStart,
  getNextClientTask,
  getWorstOpenAlert,
  listOpenClientAlerts,
  PRIORITY_MIN_SCORE,
  PRIORITY_QUEUE_SIZE,
  PRIORITY_WEIGHTS,
  updateClient,
} from "@/data";
import type { AgentAlertSeverity, AgentAlertState, PriorityTaskItem } from "@/data";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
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
beforeAll(() => setupAgentTestDb("priorities"));
afterAll(() => teardownAgentTestDb());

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

const titles = (items: PriorityTaskItem[]) => items.map((item) => item.task.title);

async function adminViewer() {
  const user = await fx.createUser();
  return { userId: user.id, isAdmin: true };
}

describe("listTasksToStart", () => {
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
    });
    expect(PRIORITY_MIN_SCORE).toBe(3);
    expect(PRIORITY_QUEUE_SIZE).toBe(3);
  });

  it("scores deadline and priority, drops what stays under the minimum and says why each item is there", async () => {
    const viewer = await adminViewer();
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const first = await insertTaskRow({ clientId: client.id, title: "atrasada urgente", priority: "urgent", dueAt: YESTERDAY });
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

    const all = await listTasksToStart(viewer, false, NOW);
    expect(all.map((item) => [titles([item])[0], item.score, item.reasons])).toEqual([
      ["atrasada urgente", 7, ["overdue", "urgent"]],
      // Same score: the earliest deadline first
      ["atrasada normal", 4, ["overdue"]],
      ["hoje alta", 4, ["due_today", "high"]],
    ]);
    await getDb().db.delete(tasks).where(eq(tasks.id, first.id));
    const next = await listTasksToStart(viewer, false, NOW);
    expect(titles(next)).toEqual(["atrasada normal", "hoje alta", "atrasada baixa"]);
    expect(next[2]).toMatchObject({ score: 3, reasons: ["overdue"] });
    await getDb().db.delete(tasks).where(eq(tasks.id, next[2].task.id));
    expect(titles(await listTasksToStart(viewer, false, NOW))).toEqual(["atrasada normal", "hoje alta"]);
  });

  it("orders a tie by the earliest deadline, then by the oldest task", async () => {
    const viewer = await adminViewer();
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    await insertTaskRow({ clientId: client.id, title: "urgente sem prazo", priority: "urgent" });
    await insertTaskRow({ clientId: client.id, title: "urgente depois", priority: "urgent", dueAt: NEXT_WEEK });
    await insertTaskRow({ clientId: client.id, title: "urgente sem prazo mais nova", priority: "urgent" });

    const items = await listTasksToStart(viewer, false, NOW);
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

    const items = await listTasksToStart(viewer, false, lateNight);
    expect(items.map((item) => [titles([item])[0], item.score, item.reasons])).toEqual([
      ["dia 16 em SP", 6, ["overdue", "high"]],
      ["dia 17 em SP", 4, ["due_today", "high"]],
      ["dia 18 em SP", 3, ["urgent"]],
    ]);
  });

  it("raises the tasks of a client with an open alert according to the worst severity", async () => {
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

    const suggestions = await listTasksToStart(viewer, false, NOW);
    const ofCritical = suggestions.filter(({ task }) => task.clientSlug === critical.slug);
    expect(ofCritical.map((item) => [item.kind, titles([item])[0], item.score, item.reasons])).toEqual([
      ["task", "urgente em cliente crítico", 6, ["urgent", "client_critical_alert"]],
      ["task", "tarefa em cliente crítico", 3, ["client_critical_alert"]],
    ]);

    const ofWarning = suggestions.filter(({ task }) => task.clientSlug === warning.slug);
    expect(ofWarning.map((item) => [titles([item])[0], item.score, item.reasons])).toEqual([
      ["alta em cliente com atenção", 3, ["high", "client_warning_alert"]],
    ]);

    // An informative alert does not raise the score.
    expect(await getNextClientTask(viewer, info.id, NOW)).toBeNull();
  });

  it("keeps the alert scoring its corrective task while it is only seen, until it is resolved", async () => {
    const viewer = await adminViewer();
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const alert = await insertAlert({ clientId: client.id, severity: "critical", title: "alerta com tarefa" });
    await insertAlert({ clientId: client.id, severity: "critical", state: "resolved", title: "alerta resolvido" });

    const { task } = await createCorrectiveTask(alert.id, viewer.userId);
    const items = await listTasksToStart(viewer, false, NOW);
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
    const resolved = await listTasksToStart(viewer, false, NOW);
    expect(resolved[0]).toMatchObject({
      score: PRIORITY_WEIGHTS.urgent + PRIORITY_WEIGHTS.fromAgent,
      reasons: ["urgent", "from_agent"],
    });
  });

  it("counts an acknowledged alert on the client's tasks", async () => {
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

    const suggestions = await listTasksToStart(viewer, false, NOW);
    const criticalItems = suggestions.filter(({ task }) => task.clientSlug === criticalClient.slug);
    expect(criticalItems).toHaveLength(1);
    expect(criticalItems[0]).toMatchObject({ kind: "task", score: 3, reasons: ["client_critical_alert"] });
    const warningItems = suggestions.filter(({ task }) => task.clientSlug === warningClient.slug);
    expect(warningItems).toHaveLength(1);
    expect(warningItems[0]).toMatchObject({ kind: "task", score: 3, reasons: ["high", "client_warning_alert"] });

    // Resolved alerts no longer affect the score.
    await getDb().db.update(agentAlerts).set({ state: "resolved" }).where(eq(agentAlerts.id, critical.id));
    expect(await getNextClientTask(viewer, criticalClient.id, NOW)).toBeNull();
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

    const items = await listTasksToStart(viewer, false, NOW);
    expect(titles(items)).toEqual(["filha", "neta"]);
    // The work area lists top-level tasks: a child and a grandchild both name the task they sit under
    expect(items.map((item) => item.kind === "task" && [item.task.rootCode, item.task.rootTitle])).toEqual([
      [parent.code, "guarda-chuva"],
      [parent.code, "guarda-chuva"],
    ]);
    expect(grandchild.parentId).toBe(child.id);

    await insertAlert({ clientId: client.id, severity: "critical" });
    await updateClient(client.id, { archived: true });
    expect(await listTasksToStart(viewer, false, NOW)).toEqual([]);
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

    const memberViewer = { userId: member.id, isAdmin: false };
    const memberQueue = await listTasksToStart(memberViewer, false, NOW);
    expect(titles(memberQueue)).toEqual(["minha urgente"]);
    // The member's own task also gets the points of the client's alert
    expect(memberQueue[0]).toMatchObject({ score: 8, reasons: ["overdue", "urgent", "client_warning_alert"] });

    expect((await listOpenClientAlerts(memberViewer)).map(({ title }) => title)).toEqual(["alerta do meu cliente"]);
    const admin = { userId: other.id, isAdmin: true };
    expect(await getWorstOpenAlert(admin)).toMatchObject({ id: global.id, clientName: null });
    expect((await listOpenClientAlerts(admin)).some(({ id }) => id === global.id)).toBe(false);

    // Someone with no task at all sees an empty queue
    const nobody = await fx.createUser();
    const unassigned = { userId: nobody.id, isAdmin: false };
    expect(await listTasksToStart(unassigned, false, NOW)).toEqual([]);
    expect(await listOpenClientAlerts(unassigned)).toEqual([]);
    expect(await getWorstOpenAlert(unassigned)).toBeNull();
  });

  it("rejects identifiers that are not UUIDs", async () => {
    expect(() => listTasksToStart({ userId: "x", isAdmin: true }, false)).toThrow(DataError);
    const viewer = await adminViewer();
    await expect(getNextClientTask(viewer, "x")).rejects.toBeInstanceOf(DataError);
  });
});
