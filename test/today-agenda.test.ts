// The day of the person (#170): the week, the next deadline, the tasks to start by and what is left, always with the
// same rule as the list each number opens.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  createActivityType,
  createClient,
  getTaskGroupCounts,
  getTodayAgenda,
  getWorstOpenAlert,
  listPriorityQueue,
  listTasksBehind,
  updateClient,
  type PriorityViewer,
  type TaskStatus,
} from "@/data";
import { getDb } from "@/db/client";
import { agentAlerts, clients, tasks } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

// The admin numbers are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("today_agenda"), 60_000);
afterAll(() => teardownAgentTestDb());
afterEach(async () => {
  const { db } = getDb();
  await db.delete(agentAlerts);
  await db.delete(tasks);
  await db.delete(clients);
});

// Tuesday, 2026-12-15, 10:00 in São Paulo (UTC-3): the week goes from Monday 14 to Sunday 20.
const NOW = new Date("2026-12-15T13:00:00Z");
const noon = (day: string) => `${day}T15:00:00Z`;

const viewer = async (isAdmin = true): Promise<PriorityViewer> => ({ userId: (await fx.createUser()).id, isAdmin });
const newClient = (name = "Cliente A") => createClient({ name, slug: fx.slug() });

type Extra = Partial<Parameters<typeof insertTaskRow>[0]> & { assigneeId?: string };
async function add(clientId: string, title: string, day: string | null, { assigneeId, ...values }: Extra = {}) {
  const row = await insertTaskRow({ clientId, title, dueAt: day && (day.includes("T") ? day : noon(day)), status: "todo", ...values });
  if (assigneeId) await getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
  return row;
}
const titles = (items: { task: { title: string } }[]) => items.map(({ task }) => task.title);
const week = ({ week: days }: Awaited<ReturnType<typeof getTodayAgenda>>) => days.map(({ count }) => count);

describe("getTodayAgenda", () => {
  it("counts the week from Monday to Sunday, only with the agency, and finds the next deadline", async () => {
    const admin = await viewer();
    const client = await newClient();
    await add(client.id, "domingo passado", "2026-12-13");
    await add(client.id, "segunda", "2026-12-14");
    await add(client.id, "quinta", "2026-12-17");
    await add(client.id, "quinta, depois", "2026-12-17T20:00:00Z");
    await add(client.id, "domingo", "2026-12-20");
    await add(client.id, "outra segunda", "2026-12-21");
    await add(client.id, "com o cliente", "2026-12-16", { status: "awaiting_client" });
    await add(client.id, "em aprovação", "2026-12-15", { status: "client_review" });
    await add(client.id, "concluída", "2026-12-15", { status: "done" });

    const agenda = await getTodayAgenda(admin, NOW);
    expect(agenda.today).toBe("2026-12-15");
    expect(agenda.isAgencyWide).toBe(true);
    expect(agenda.week.map(({ day }) => day)).toEqual([
      "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20",
    ]);
    expect(week(agenda)).toEqual([1, 0, 0, 2, 0, 0, 1]);
    expect(agenda.next).toEqual({ day: "2026-12-17", title: "quinta", clientName: "Cliente A" });
    expect(agenda.total).toBe(8);
  });

  it("has nothing to say without tasks, and leaves archived clients out", async () => {
    const client = await newClient();
    await add(client.id, "de cliente arquivado", "2026-12-17");
    await updateClient(client.id, { archived: true });
    expect(await getTodayAgenda(await viewer(), NOW)).toMatchObject({
      week: Array.from({ length: 7 }, () => ({ count: 0 })),
      next: null,
      tasks: [],
      total: 0,
      rest: { overdue: 0, upcoming: 0, undated: 0, with_client: 0, today: 0 },
    });
  });

  it("suggests the queue on an ordinary day: three at most, without alerts, the underway first on a tie", async () => {
    const admin = await viewer();
    const client = await newClient();
    await add(client.id, "atrasada antiga", "2026-11-03");
    await add(client.id, "atrasada em andamento", "2026-12-10", { status: "internal_review" });
    await add(client.id, "atrasada urgente", "2026-12-11", { priority: "urgent" });
    await add(client.id, "atrasada recente", "2026-12-14");
    // Three deadlines are not a full day yet, and by themselves they do not reach the queue.
    for (const title of ["hoje 1", "hoje 2", "hoje 3"]) await add(client.id, title, "2026-12-15");
    await getDb().db.insert(agentAlerts).values({
      agent: "meta_ads", kind: "pace_above", severity: "critical", state: "open", title: "Aviso solto", detail: "Fictício.",
      metrics: {}, dedupeKey: `${fx.run}-solto`,
    });

    const agenda = await getTodayAgenda(admin, NOW);
    expect(titles(agenda.tasks)).toEqual(["atrasada urgente", "atrasada em andamento", "atrasada antiga"]);
    expect(agenda.tasks[0].reasons).toEqual(["overdue", "urgent"]);
    expect(agenda.rest).toEqual({ overdue: 1, upcoming: 3, undated: 0, with_client: 0, today: 3 });
    // The block in Tarefas keeps its own order, alerts included.
    const queue = await listPriorityQueue(admin, {}, NOW);
    expect(queue.map((item) => (item.kind === "task" ? item.task.title : item.alert.title))).toEqual([
      "atrasada urgente", "Aviso solto", "atrasada antiga",
    ]);
  });

  it("keeps to what is due today on a full day, with the same score, the underway first and then the oldest", async () => {
    const admin = await viewer();
    const client = await newClient();
    await add(client.id, "atrasada urgente", "2026-12-10", { priority: "urgent" });
    await add(client.id, "hoje baixa", "2026-12-15", { priority: "low" });
    await add(client.id, "hoje mais antiga", "2026-12-15T12:00:00Z");
    await add(client.id, "hoje em andamento", "2026-12-15", { status: "in_progress" });
    await add(client.id, "hoje com o cliente", "2026-12-15", { status: "client_review", priority: "urgent" });
    // Three with the agency: still an ordinary day, with the queue as it always was.
    expect(titles((await getTodayAgenda(admin, NOW)).tasks)).toEqual(["atrasada urgente", "hoje com o cliente"]);

    await add(client.id, "hoje alta", "2026-12-15", { priority: "high" });
    const agenda = await getTodayAgenda(admin, NOW);
    expect(week(agenda)[1]).toBe(4);
    expect(titles(agenda.tasks)).toEqual(["hoje alta", "hoje em andamento", "hoje mais antiga"]);
    expect(agenda.rest).toMatchObject({ overdue: 1, today: 1, with_client: 1 });
  });

  it("turns the day and the week at midnight in São Paulo", async () => {
    const admin = await viewer();
    const client = await newClient();
    // 23:30 of Sunday the 20th in São Paulo, already Monday in UTC.
    await add(client.id, "domingo à noite", "2026-12-21T02:30:00Z");
    await add(client.id, "segunda", "2026-12-21");

    const sunday = await getTodayAgenda(admin, new Date("2026-12-21T02:59:59Z"));
    expect(sunday.today).toBe("2026-12-20");
    expect(sunday.week[0].day).toBe("2026-12-14");
    expect(week(sunday)).toEqual([0, 0, 0, 0, 0, 0, 1]);
    expect(sunday.next?.title).toBe("segunda");

    const monday = await getTodayAgenda(admin, new Date("2026-12-21T03:00:00Z"));
    expect(monday.today).toBe("2026-12-21");
    expect(monday.week[0].day).toBe("2026-12-21");
    expect(week(monday)).toEqual([1, 0, 0, 0, 0, 0, 0]);
    expect(monday.next).toBeNull();
    expect(titles(monday.tasks)).toEqual(["domingo à noite"]);
  });

  it("shows a member only what is theirs", async () => {
    const member = await viewer(false);
    const client = await newClient();
    await add(client.id, "minha", "2026-12-17", { assigneeId: member.userId });
    await add(client.id, "minha atrasada", "2026-12-10", { assigneeId: member.userId });
    await add(client.id, "de ninguém", "2026-12-15");
    const agenda = await getTodayAgenda(member, NOW);
    expect(agenda).toMatchObject({ isAgencyWide: false, total: 2, next: { title: "minha" } });
    expect(week(agenda)).toEqual([0, 0, 0, 1, 0, 0, 0]);
    expect(titles(agenda.tasks)).toEqual(["minha atrasada"]);
  });

  it("matches the length of every list, for the agency and for a member", async () => {
    const member = await viewer(false);
    const [a, b] = [await newClient("Cliente A"), await newClient("Cliente B")];
    const umbrella = await createActivityType({ name: fx.name("Campanha"), area: "management", isUmbrella: true });
    const statuses: TaskStatus[] = ["todo", "in_progress", "client_review", "awaiting_client", "not_started"];
    const days = ["2026-12-01", "2026-12-14", "2026-12-15", "2026-12-15", "2026-12-18", "2027-01-04", null];
    let index = 0;
    for (const status of statuses) {
      for (const day of days) {
        index += 1;
        const priority = index % 4 === 0 ? "urgent" : "normal";
        await add(index % 2 ? a.id : b.id, `tarefa ${index}`, day, { status, priority, ...(index % 3 ? {} : { assigneeId: member.userId }) });
      }
    }
    await add(a.id, "guarda-chuva sem filhas", "2026-12-14", { activityTypeId: umbrella.id });

    for (const who of [await viewer(), member]) {
      const agenda = await getTodayAgenda(who, NOW);
      const { groups, total } = await getTaskGroupCounts(who, NOW);
      expect(agenda.total).toBe(total);
      const except = agenda.tasks.map(({ task }) => task.code);
      expect(except.length).toBeGreaterThan(0);
      for (const { day, count } of agenda.week) expect(await listTasksBehind(who, { day }, NOW), day).toHaveLength(count);
      expect(await listTasksBehind(who, { day: agenda.today, except }, NOW)).toHaveLength(agenda.rest.today);
      for (const group of ["overdue", "upcoming", "undated", "with_client"] as const) {
        expect(await listTasksBehind(who, { group }, NOW), group).toHaveLength(groups[group]);
        const rest = await listTasksBehind(who, { group, except }, NOW);
        expect(rest, group).toHaveLength(agenda.rest[group]);
        for (const { code } of rest) expect(except).not.toContain(code);
      }
    }
  });
});

describe("listTasksBehind", () => {
  it("lists late work from the latest miss, the rest from the nearest deadline, and says where a subtask sits", async () => {
    const admin = await viewer();
    const client = await newClient();
    const parent = await add(client.id, "Principal", null);
    await add(client.id, "antiga", "2026-11-01");
    await add(client.id, "recente", "2026-12-14", { parentId: parent.id });
    await add(client.id, "longe", "2027-02-01");
    await add(client.id, "perto", "2026-12-16");
    const lines = await listTasksBehind(admin, { group: "overdue" }, NOW);
    expect(lines.map(({ title, parentTitle }) => [title, parentTitle])).toEqual([["recente", "Principal"], ["antiga", null]]);
    expect((await listTasksBehind(admin, { group: "upcoming" }, NOW)).map(({ title }) => title)).toEqual(["perto", "longe"]);
    expect(await listTasksBehind(admin, { group: "undated" }, NOW)).toMatchObject([{ title: "Principal", dueAt: null }]);
  });

  it("refuses a group or a day that does not exist", async () => {
    const admin = await viewer();
    for (const slice of [{ group: "todas" as "overdue" }, { day: "2026-02-31" }, { day: "hoje" }, {}]) {
      await expect(listTasksBehind(admin, slice, NOW)).rejects.toMatchObject({ code: "invalid_input" });
    }
  });
});

describe("getWorstOpenAlert", () => {
  it("picks the most severe open alert the person may see, then the most recently notified", async () => {
    const admin = await viewer();
    const member = await viewer(false);
    const [mine, other] = [await newClient("Cliente A"), await newClient("Cliente B")];
    await add(mine.id, "minha", null, { assigneeId: member.userId });
    expect(await getWorstOpenAlert(admin)).toBeNull();

    let sequence = 0;
    const alert = (clientId: string | null, title: string, severity: "critical" | "warning", at: string, state: "open" | "acknowledged" = "open") =>
      getDb().db.insert(agentAlerts).values({
        agent: "meta_ads", clientId, kind: "pace_above", severity, state, title, detail: "Fictício.", metrics: {},
        dedupeKey: `${fx.run}-${(sequence += 1)}`, lastNotifiedAt: new Date(at),
      });
    await alert(mine.id, "atenção antiga", "warning", "2026-12-10T12:00:00Z");
    await alert(mine.id, "atenção nova", "warning", "2026-12-14T12:00:00Z");
    await alert(mine.id, "crítico já visto", "critical", "2026-12-14T12:00:00Z", "acknowledged");
    await alert(other.id, "crítico do outro cliente", "critical", "2026-12-01T12:00:00Z");
    expect(await getWorstOpenAlert(admin)).toEqual({ id: expect.any(String), title: "crítico do outro cliente", severity: "critical", clientName: "Cliente B" });
    expect(await getWorstOpenAlert(member)).toEqual({ id: expect.any(String), title: "atenção nova", severity: "warning", clientName: "Cliente A" });

    await updateClient(other.id, { archived: true });
    await alert(null, "rodada perdida", "critical", "2026-12-15T12:00:00Z");
    expect((await getWorstOpenAlert(admin))?.title).toBe("rodada perdida");
    expect((await getWorstOpenAlert(member))?.title).toBe("atenção nova");
  });
});
