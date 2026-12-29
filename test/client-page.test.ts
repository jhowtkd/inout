// The rules of the page of a client (#178), with the database: who holds the late work, the three next steps, whose
// numbers they are, and that every number is the length of the list it opens.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  createActivityType,
  createClient,
  getClientPage,
  getTodayOverview,
  listOverdueTasks,
  listTaskGroupLines,
  updateClient,
  type ActiveClientPage,
  type PriorityViewer,
} from "@/data";
import { getDb } from "@/db/client";
import { agentAlerts, clients, tasks, users } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

const fx = createFixtures();
beforeAll(() => setupAgentTestDb("client_page"), 60_000);
afterAll(() => teardownAgentTestDb());
afterEach(async () => {
  const { db } = getDb();
  await db.delete(agentAlerts);
  await db.delete(tasks);
  await db.delete(clients);
});

// A fixed Friday morning in São Paulo (UTC-3): today is 2026-12-18.
const NOW = new Date("2026-12-18T13:00:00Z");
const noon = (day: string) => `${day}T15:00:00Z`;
const YESTERDAY = noon("2026-12-17");
const LONG_AGO = noon("2026-10-05");

type Row = Awaited<ReturnType<typeof createClient>>;
const newClient = (name = "Clínica Exemplo") => createClient({ name, slug: fx.slug() });
async function viewer(isAdmin: boolean, name: string | null = null): Promise<PriorityViewer> {
  const { id } = await fx.createUser();
  await getDb().db.update(users).set({ name }).where(eq(users.id, id));
  return { userId: id, isAdmin };
}
async function task(
  { id: clientId }: Row,
  title: string,
  dueAt: string | null,
  { assigneeId, ...values }: Partial<Parameters<typeof insertTaskRow>[0]> & { assigneeId?: string } = {},
) {
  const row = await insertTaskRow({ clientId, title, dueAt, status: "todo", ...values });
  if (assigneeId) await getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
  return row;
}
const waiting = { status: "awaiting_client" } as const;
let sequence = 0;
async function alert({ id: clientId }: Row, values: Partial<typeof agentAlerts.$inferInsert> = {}) {
  sequence += 1;
  await getDb().db.insert(agentAlerts).values({
    agent: "meta_ads",
    kind: "no_spend_active",
    severity: "warning",
    title: `Aviso ${sequence}`,
    detail: "Detalhe.",
    metrics: {},
    dedupeKey: `chave-${sequence}`,
    clientId,
    ...values,
  });
}

/** The page, after checking what must hold for any data: each number is the length of the list it opens. */
async function page(client: Row, who: PriorityViewer, now = NOW): Promise<ActiveClientPage> {
  const result = await getClientPage(who, client.slug, now);
  if (result.state !== "active") throw new Error(`the page is ${result.state}`);
  const { overdue, openTasks, topic, oldestTopic, topicCount } = result;
  const late = (filter: Partial<Parameters<typeof listOverdueTasks>[1]> = {}) =>
    listOverdueTasks(who, { slice: "todas", clientId: client.id, ...filter }, now).then((page) => page.lines);
  expect(await late({ holder: "agency" })).toHaveLength(overdue.withAgency);
  expect(await late({ holder: "client" })).toHaveLength(overdue.withClient);
  expect(await late()).toHaveLength(overdue.withAgency + overdue.withClient);
  const { counts } = await listTaskGroupLines(who, { clientId: client.id }, now);
  expect(Object.values(counts).reduce((sum, value) => sum + value, 0)).toBe(openTasks);
  for (const row of [topic, oldestTopic]) {
    if (row) expect(await late({ holder: "client", topicCode: row.code }), row.title).toHaveLength(row.taskCount);
  }
  expect(topicCount > 0).toBe(overdue.withClient > 0);
  return result;
}

describe("getClientPage: com quem está o atraso", () => {
  it("splits the late work of that client alone between agency and client, adding up to its total", async () => {
    const [client, other] = [await newClient(), await newClient("Outro")];
    for (const day of ["2026-12-17", "2026-11-02"]) await task(client, "Da agência", noon(day));
    for (const day of ["2026-12-16", "2026-12-01", "2026-10-01"]) await task(client, "Do cliente", noon(day), waiting);
    await task(client, "Em aprovação", LONG_AGO, { status: "client_review" });
    // Open, but not late; the last one is not even open.
    await task(client, "Vence hoje", noon("2026-12-18"));
    await task(client, "Sem prazo", null, waiting);
    await task(client, "Concluída", YESTERDAY, { status: "done" });
    await task(other, "De outro cliente", YESTERDAY);

    const admin = await viewer(true);
    const result = await page(client, admin);
    expect(result).toMatchObject({ name: "Clínica Exemplo", today: "2026-12-18", isAgencyWide: true });
    expect(result.overdue).toEqual({ withAgency: 2, withClient: 4 });
    expect(result.openTasks).toBe(8);
    // The same total "Hoje" and Diretoria give this client
    const { clients: rows } = await getTodayOverview(admin, NOW);
    expect(rows.find(({ clientId }) => clientId === client.id)?.overdue).toBe(6);
  });

  it("has nothing late, no step and no number made up for a client without tasks", async () => {
    const result = await page(await newClient(), await viewer(true));
    expect(result).toMatchObject({
      overdue: { withAgency: 0, withClient: 0 },
      openTasks: 0,
      alerts: [],
      nextTask: null,
      topic: null,
      oldestTopic: null,
      topicCount: 0,
    });
  });

  it("turns the day at midnight in São Paulo, not in UTC", async () => {
    const client = await newClient();
    await task(client, "Da agência", noon("2026-12-18"));
    await task(client, "Do cliente", noon("2026-12-18"), waiting);
    const admin = await viewer(true);
    const lateEvening = await page(client, admin, new Date("2026-12-19T02:59:00Z"));
    expect([lateEvening.today, lateEvening.overdue]).toEqual(["2026-12-18", { withAgency: 0, withClient: 0 }]);
    expect([lateEvening.nextTask, lateEvening.topic]).toEqual([null, null]);
    const afterMidnight = await page(client, admin, new Date("2026-12-19T03:00:00Z"));
    expect([afterMidnight.today, afterMidnight.overdue]).toEqual(["2026-12-19", { withAgency: 1, withClient: 1 }]);
    expect([afterMidnight.nextTask?.task.title, afterMidnight.topic?.title]).toEqual(["Da agência", "Do cliente"]);
  });
});

describe("getClientPage: próximos passos", () => {
  it("brings the open alerts of the client, worst first and then the oldest", async () => {
    const [client, other] = [await newClient(), await newClient("Outro")];
    await alert(client, { title: "Recente", createdAt: new Date("2026-12-10T12:00:00Z") });
    await alert(client, { title: "Antigo", createdAt: new Date("2026-12-01T12:00:00Z") });
    await alert(client, { title: "Crítico", severity: "critical", createdAt: new Date("2026-12-17T12:00:00Z") });
    await alert(client, { title: "Visto", severity: "critical", state: "acknowledged" });
    await alert(client, { title: "Resolvido", severity: "critical", state: "resolved" });
    await alert(other, { title: "De outro cliente", severity: "critical" });
    const { alerts } = await page(client, await viewer(true));
    expect(alerts.map(({ title }) => title)).toEqual(["Crítico", "Antigo", "Recente"]);
  });

  it("brings the first task of the queue that is with the agency, even when one with the client ranks above", async () => {
    const client = await newClient();
    await task(client, "Espera aprovação", LONG_AGO, { status: "client_review", priority: "urgent" });
    await task(client, "Espera resposta", LONG_AGO, { ...waiting, priority: "urgent" });
    await task(client, "Alta de ontem", YESTERDAY, { priority: "high" });
    await task(client, "Comum mais antiga", LONG_AGO);
    await task(await newClient("Outro"), "De outro cliente", LONG_AGO, { priority: "urgent" });
    const { nextTask } = await page(client, await viewer(true));
    expect(nextTask).toMatchObject({ reasons: ["overdue", "high"], task: { title: "Alta de ontem" }, assignee: null });
  });

  it("suggests no task that the queue would not, nor the umbrella", async () => {
    const client = await newClient();
    const umbrella = await createActivityType({ name: fx.name("Campanha"), area: "management", isUmbrella: true });
    await task(client, "Só vence hoje", noon("2026-12-18"));
    await task(client, "Guarda-chuva", LONG_AGO, { activityTypeId: umbrella.id, priority: "urgent" });
    expect((await page(client, await viewer(true))).nextTask).toBeNull();
  });

  it("says who has the task: the viewer, someone else by name, or nobody", async () => {
    const client = await newClient();
    const [me, bruno, unnamed] = [await viewer(true, "Ana Exemplo"), await viewer(false, "Bruno Modelo"), await viewer(false)];
    const row = await task(client, "Atrasada", YESTERDAY, { assigneeId: me.userId });
    const assignee = async () => (await page(client, me)).nextTask!.assignee;
    const give = (assigneeId: string | null) => getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
    expect(await assignee()).toEqual({ isViewer: true, name: "Ana Exemplo" });
    const shouted = { ...me, userId: me.userId.toUpperCase() };
    expect((await page(client, shouted)).nextTask!.assignee).toEqual({ isViewer: true, name: "Ana Exemplo" });
    await give(bruno.userId);
    expect(await assignee()).toEqual({ isViewer: false, name: "Bruno Modelo" });
    await give(unnamed.userId);
    expect(await assignee()).toEqual({ isViewer: false, name: null });
    await give(null);
    expect(await assignee()).toBeNull();
  });

  it("brings the topic with most tasks waiting, and the oldest one, counting children and grandchildren", async () => {
    const client = await newClient();
    const campaign = await task(client, "Semana da Saúde", null);
    const child = await task(client, "Roteiro", noon("2026-12-02"), { ...waiting, parentId: campaign.id });
    await task(client, "Legenda", noon("2026-12-03"), { ...waiting, parentId: child.id });
    await task(client, "Fachada", noon("2026-11-28"), waiting);
    // As many as the campaign, but of another client
    const other = await newClient("Outro");
    for (const day of ["2026-10-01", "2026-10-02", "2026-10-03"]) await task(other, "À espera", noon(day), waiting);

    const { topic, oldestTopic, topicCount } = await page(client, await viewer(true));
    expect(topic).toMatchObject({ code: campaign.code, title: "Semana da Saúde", taskCount: 2, oldestDue: new Date(noon("2026-12-02")) });
    expect(oldestTopic).toMatchObject({ title: "Fachada", taskCount: 1, oldestDue: new Date(noon("2026-11-28")) });
    expect(topicCount).toBe(2);
  });

  it("breaks a tie by the oldest deadline, compared by day, and then by the task number", async () => {
    const client = await newClient();
    await task(client, "Novo", noon("2026-12-10"), waiting);
    await task(client, "Primeiro do dia", "2026-12-01T20:00:00Z", waiting);
    await task(client, "Segundo do dia", "2026-12-01T12:00:00Z", waiting);
    const { topic, oldestTopic } = await page(client, await viewer(true));
    expect([topic?.title, oldestTopic?.title]).toEqual(["Primeiro do dia", "Primeiro do dia"]);
  });
});

describe("getClientPage: quem vê o quê e o cliente que não abre", () => {
  it("counts only their own work for a member, and shows the alerts only where they hold a task", async () => {
    const client = await newClient();
    const [member, stranger] = [await viewer(false), await viewer(false)];
    await task(client, "Minha", YESTERDAY, { assigneeId: member.userId });
    await task(client, "Minha com o cliente", YESTERDAY, { ...waiting, assigneeId: member.userId });
    await task(client, "De ninguém", LONG_AGO, { priority: "urgent" });
    await task(client, "Também de ninguém", LONG_AGO, waiting);
    await alert(client);

    const own = await page(client, member);
    expect(own).toMatchObject({ isAgencyWide: false, openTasks: 2, overdue: { withAgency: 1, withClient: 1 }, topicCount: 1 });
    expect([own.nextTask?.task.title, own.topic?.title, own.alerts.length]).toEqual(["Minha", "Minha com o cliente", 1]);

    const none = await page(client, stranger);
    expect(none).toMatchObject({ openTasks: 0, alerts: [], nextTask: null, topic: null });

    const all = await page(client, await viewer(true));
    expect(all).toMatchObject({ openTasks: 4, overdue: { withAgency: 2, withClient: 2 }, topicCount: 2 });
    expect(all.nextTask?.task.title).toBe("De ninguém");
  });

  it("answers that the client is archived, with its name and date and no number", async () => {
    const client = await newClient("Café Encerrado");
    await task(client, "Atrasada", YESTERDAY);
    await updateClient(client.id, { archived: true });
    expect(await getClientPage(await viewer(true), client.slug, NOW)).toEqual({
      state: "archived",
      name: "Café Encerrado",
      archivedAt: expect.any(Date),
    });
  });

  it.each(["nao-existe", "", "Clinica Exemplo", "a\u0000b", "%"])("answers that %j does not exist", async (slug) => {
    await newClient();
    expect(await getClientPage(await viewer(true), slug, NOW)).toEqual({ state: "missing" });
  });

  it("rejects an invalid viewer and a topic that is not a code", async () => {
    const client = await newClient();
    await expect(getClientPage({ userId: "x", isAdmin: true }, client.slug, NOW)).rejects.toMatchObject({ code: "invalid_input" });
    const list = listOverdueTasks(await viewer(true), { slice: "todas", topicCode: "x" }, NOW);
    await expect(list).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("reads everything in one read-only snapshot", async () => {
    const client = await newClient();
    const who = await viewer(true);
    const spy = vi.spyOn(getDb().db, "transaction");
    try {
      await getClientPage(who, client.slug, NOW);
      expect(spy.mock.calls.map(([, config]) => config)).toEqual([{ isolationLevel: "repeatable read", accessMode: "read only" }]);
    } finally {
      spy.mockRestore();
    }
  });
});
