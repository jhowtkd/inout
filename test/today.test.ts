import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addDaysKey, toAgentDayKey } from "@/agent/calendar";
import { parseWorkspaceFilter, workspaceFilterQuery, type WorkspaceFilter } from "@/app/workspace-filter";
import { overdueSubtitle } from "@/app/_components/workspace/OverdueList";
import { getWorkspaceProps } from "@/app/workspace-props";
import { getDb } from "@/db/client";
import { agentAlerts, clients, tasks, users } from "@/db/schema";
import {
  createActivityType,
  createClient,
  getTodayOverview,
  listOverdueTasks,
  TODAY_TOP_CLIENTS,
  updateClient,
} from "@/data";
import type { AgentAlertSeverity, AgentAlertState, OverdueSlice, TodayCounts } from "@/data";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

// The admin numbers are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("today"), 60_000);
afterAll(() => teardownAgentTestDb());
afterEach(async () => {
  const { db } = getDb();
  await db.delete(agentAlerts);
  await db.delete(tasks);
  await db.delete(clients);
});

// A fixed Friday morning in São Paulo (UTC-3): today is 2026-12-18 and the week ends on Sunday the 20th.
const NOW = new Date("2026-12-18T13:00:00Z");
const noon = (day: string) => `${day}T15:00:00Z`;
const LATE_1 = noon("2026-12-17");
const LATE_7 = noon("2026-12-11");
const LATE_8 = noon("2026-12-10");
const LATE_30 = noon("2026-11-18");
const LATE_31 = noon("2026-11-17");
const TODAY = noon("2026-12-18");
const SUNDAY = noon("2026-12-20");
const MONDAY = noon("2026-12-21");

function counts(values: Partial<TodayCounts> = {}): TodayCounts {
  return { upToWeek: 0, upToMonth: 0, older: 0, overdue: 0, dueByWeekEnd: 0, alerts: 0, criticalAlerts: 0, ...values };
}

async function viewer(isAdmin: boolean) {
  const user = await fx.createUser();
  return { userId: user.id, isAdmin };
}

async function newClient(name: string) {
  return createClient({ name, slug: fx.slug() });
}

async function task(
  clientId: string,
  title: string,
  dueAt: string | null,
  extra: Partial<Parameters<typeof insertTaskRow>[0]> & { assigneeId?: string } = {},
) {
  const { assigneeId, ...values } = extra;
  const row = await insertTaskRow({ clientId, title, dueAt, status: "todo", ...values });
  if (assigneeId) await getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
  return row;
}

let alertSequence = 0;
async function alert(clientId: string | null, severity: AgentAlertSeverity = "warning", state: AgentAlertState = "open") {
  alertSequence += 1;
  await getDb().db.insert(agentAlerts).values({
    agent: "meta_ads",
    clientId,
    kind: "pace_above",
    severity,
    state,
    title: `Aviso fictício ${alertSequence}`,
    detail: "Detalhe fictício de teste.",
    metrics: {},
    dedupeKey: `${fx.run}-today-${alertSequence}`,
  });
}

describe("getTodayOverview", () => {
  it("answers zeros when there is nothing", async () => {
    const overview = await getTodayOverview(await viewer(true), NOW);
    expect(overview).toEqual({
      today: "2026-12-18",
      isAgencyWide: true,
      totals: counts(),
      clients: [],
      others: null,
      withoutClient: null,
      recent: [],
    });
  });

  it("splits overdue tasks by age in São Paulo days and counts what is due until Sunday", async () => {
    const client = await newClient("Cliente Idades");
    for (const due of [LATE_1, LATE_7, LATE_8, LATE_30, LATE_31, TODAY, SUNDAY]) await task(client.id, due, due);
    // 23:00 of the 17th in São Paulo, although already the 18th in UTC: one day late.
    await task(client.id, "Virada", "2026-12-18T02:00:00Z");
    await task(client.id, "Semana que vem", MONDAY);
    await task(client.id, "Sem prazo", null);
    await task(client.id, "Concluída", LATE_1, { status: "done" });

    const overview = await getTodayOverview(await viewer(true), NOW);
    expect(overview.totals).toEqual(counts({ upToWeek: 3, upToMonth: 2, older: 1, overdue: 6, dueByWeekEnd: 2 }));
    expect(overview.clients).toEqual([
      { ...overview.totals, clientId: client.id, clientName: "Cliente Idades", clientSlug: client.slug },
    ]);
  });

  it("counts subtasks, leaves umbrella tasks and archived clients out", async () => {
    const client = await newClient("Cliente Ativo");
    const umbrella = await createActivityType({ name: fx.name("Campanha"), area: "management", isUmbrella: true });
    const mother = await task(client.id, "Guarda-chuva", LATE_1, { activityTypeId: umbrella.id });
    const child = await task(client.id, "Filha", LATE_1, { parentId: mother.id });
    await task(client.id, "Neta", LATE_8, { parentId: child.id });
    const archived = await newClient("Cliente Arquivado");
    await task(archived.id, "Fora", LATE_1);
    await alert(archived.id, "critical");
    await updateClient(archived.id, { archived: true });

    const overview = await getTodayOverview(await viewer(true), NOW);
    expect(overview.totals).toEqual(counts({ upToWeek: 1, upToMonth: 1, overdue: 2 }));
    expect(overview.clients.map((row) => row.clientName)).toEqual(["Cliente Ativo"]);
    expect(overview.recent.map((row) => row.title)).toEqual(["Filha"]);
  });

  it("counts a late umbrella task only while it has no children", async () => {
    const client = await newClient("Cliente Guarda-chuva");
    const umbrella = await createActivityType({ name: fx.name("Campanha"), area: "management", isUmbrella: true });
    // Stored as done: a childless umbrella is open whatever is stored.
    await task(client.id, "Sem filhas", LATE_1, { activityTypeId: umbrella.id, status: "done" });
    await task(client.id, "Sem filhas no domingo", SUNDAY, { activityTypeId: umbrella.id });
    const mother = await task(client.id, "Com filha", LATE_1, { activityTypeId: umbrella.id });
    await task(client.id, "Filha feita", LATE_1, { parentId: mother.id, status: "done" });

    const me = await viewer(true);
    const overview = await getTodayOverview(me, NOW);
    expect(overview.totals).toEqual(counts({ upToWeek: 1, overdue: 1 }));
    expect(overview.recent.map((row) => row.title)).toEqual(["Sem filhas"]);
    const listed = await listOverdueTasks(me, { slice: "todas" }, NOW);
    expect(listed.lines.map((row) => [row.title, row.status])).toEqual([["Sem filhas", "not_started"]]);
  });

  it("names the four clients with most overdue tasks and adds the rest up", async () => {
    const sizes = { Seis: 6, Cinco: 5, Quatro: 4, Três: 3, Dois: 2, Um: 1 };
    for (const [name, size] of Object.entries(sizes)) {
      const client = await newClient(name);
      for (let index = 0; index < size; index += 1) await task(client.id, `${name} ${index}`, LATE_31);
      if (size <= 2) await alert(client.id, size === 1 ? "critical" : "info");
    }
    const dueOnly = await newClient("Só no domingo");
    await task(dueOnly.id, "Domingo", SUNDAY);

    const overview = await getTodayOverview(await viewer(true), NOW);
    expect(TODAY_TOP_CLIENTS).toBe(4);
    expect(overview.clients.map((row) => [row.clientName, row.overdue])).toEqual([
      ["Seis", 6],
      ["Cinco", 5],
      ["Quatro", 4],
      ["Três", 3],
    ]);
    expect(overview.others).toEqual({
      ...counts({ older: 3, overdue: 3, dueByWeekEnd: 1, alerts: 2, criticalAlerts: 1 }),
      clientCount: 3,
    });
    expect(overview.totals).toEqual(
      counts({ older: 21, overdue: 21, dueByWeekEnd: 1, alerts: 2, criticalAlerts: 1 }),
    );
  });

  it("counts open alerts only, lists a client that only has one and keeps those without a client apart", async () => {
    const client = await newClient("Só alerta");
    await alert(client.id, "critical");
    await alert(client.id, "warning");
    await alert(client.id, "critical", "acknowledged");
    await alert(client.id, "critical", "resolved");
    await alert(null, "critical");

    const overview = await getTodayOverview(await viewer(true), NOW);
    expect(overview.clients).toEqual([
      { ...counts({ alerts: 2, criticalAlerts: 1 }), clientId: client.id, clientName: "Só alerta", clientSlug: client.slug },
    ]);
    expect(overview.withoutClient).toEqual(counts({ alerts: 1, criticalAlerts: 1 }));
    expect(overview.totals).toEqual(counts({ alerts: 3, criticalAlerts: 2 }));
  });

  it("shows a non-admin their own tasks and the alerts of the clients where they hold one", async () => {
    const me = await viewer(false);
    const someoneElse = await fx.createUser();
    const mine = await newClient("Meu cliente");
    const held = await newClient("Só tarefa concluída minha");
    const other = await newClient("Cliente alheio");
    await task(mine.id, "Minha atrasada", LATE_1, { assigneeId: me.userId });
    await task(mine.id, "De outra pessoa", LATE_1, { assigneeId: someoneElse.id });
    await task(mine.id, "Sem responsável", LATE_1);
    await task(held.id, "Feita", LATE_1, { assigneeId: me.userId, status: "done" });
    await task(other.id, "Alheia", LATE_1, { assigneeId: someoneElse.id });
    await alert(held.id, "warning");
    await alert(other.id, "critical");
    await alert(null, "critical");

    const overview = await getTodayOverview(me, NOW);
    expect(overview.isAgencyWide).toBe(false);
    expect(overview.totals).toEqual(counts({ upToWeek: 1, overdue: 1, alerts: 1 }));
    expect(overview.clients.map((row) => row.clientName)).toEqual(["Meu cliente", "Só tarefa concluída minha"]);
    expect(overview.withoutClient).toBeNull();
    expect(overview.recent.map((row) => row.title)).toEqual(["Minha atrasada"]);

    const admin = await getTodayOverview({ ...me, isAdmin: true }, NOW);
    expect(admin.totals).toEqual(counts({ upToWeek: 4, overdue: 4, alerts: 3, criticalAlerts: 2 }));
  });

  it("lists the latest misses of the last seven days, newest first", async () => {
    const client = await newClient("Recentes");
    await task(client.id, "Há oito dias", LATE_8);
    await task(client.id, "Há sete dias", LATE_7);
    await task(client.id, "Terça", noon("2026-12-15"));
    await task(client.id, "Ontem", LATE_1);
    await task(client.id, "Quarta", noon("2026-12-16"));
    await task(client.id, "Hoje", TODAY);

    const overview = await getTodayOverview(await viewer(true), NOW);
    expect(overview.recent.map((row) => row.title)).toEqual(["Ontem", "Quarta", "Terça"]);
    expect(overview.recent[0]).toMatchObject({ clientName: "Recentes", dueAt: new Date(LATE_1) });
    expect(overview.recent[0]!.code).toMatch(/^IN-\d+$/);
  });

  it("travels in the workspace props for whoever is looking", async () => {
    const [user] = await getDb().db.insert(users).values({ email: `${fx.run}-props@example.test` }).returning();
    const props = await getWorkspaceProps({ visao: "hoje" }, { userId: user!.id, isAdmin: false });
    expect(props.initialView).toBe("today");
    expect(props.todayOverview).toMatchObject({ isAgencyWide: false, totals: counts() });
    expect((await getWorkspaceProps({})).todayOverview).toBeNull();
  });
});

describe("the list behind the Hoje numbers", () => {
  it.each([false, true])("filters before paging overdue work 50 at a time (admin: %s)", async (admin) => {
    const who = await viewer(admin);
    const client = await newClient("Fila");
    const rows = await getDb().db.insert(tasks).values(Array.from({ length: 351 }, (_, i) => ({
      clientId: client.id, title: i === 350 ? "Revisão" : `Atrasada ${i}`, assigneeId: who.userId, dueAt: new Date(LATE_8),
    }))).returning({ id: tasks.id, code: tasks.code });
    if (!admin) await task(client.id, "Revisão alheia", LATE_1);
    await task(client.id, "Revisão futura", TODAY, { assigneeId: who.userId });
    const props = await getWorkspaceProps({ atraso: "todas" }, who, NOW);
    expect(props.overduePage?.total).toBe(351);
    expect(props.overdueList).toHaveLength(50);
    const ids = props.overdueList!.map((line) => line.id);
    for (let offset = 50; offset <= 350; offset += 50) {
      const page = await listOverdueTasks(who, { slice: "todas", offset }, NOW);
      expect(page.total).toBe(351);
      expect(page.lines).toHaveLength(offset === 350 ? 1 : 50);
      ids.push(...page.lines.map((line) => line.id));
    }
    expect(ids).toEqual(rows.map((row) => row.id));
    for (const search of ["revisao", rows[350].code.toLowerCase()]) {
      const page = await listOverdueTasks(who, { slice: "8a30", clientId: client.id, search }, NOW);
      expect(page).toMatchObject({ total: 1, lines: [rows[350]] });
    }
    const behind = await getWorkspaceProps({ lista: "atrasadas", exceto: rows[350].code, visao: "tarefas" }, who, NOW);
    expect(behind.linesBehind).toHaveLength(50);
    expect(behind.overduePage?.total).toBe(350);
    const omitted = await listOverdueTasks(who, { ...behind.overduePage!.filter, search: "revisao" }, NOW);
    expect(omitted).toEqual({ lines: [], total: 0 });
  });

  /** The props of the address a click produces, built the same way the screen builds it. */
  async function open(filter: Partial<WorkspaceFilter>, viewerOf: Awaited<ReturnType<typeof viewer>>) {
    const query = workspaceFilterQuery({
      clientSlug: null,
      status: null,
      workstreamId: null,
      search: "",
      taskCode: null,
      ...filter,
    });
    const params = Object.fromEntries(new URLSearchParams(query));
    expect(parseWorkspaceFilter(params)).toMatchObject(filter);
    return getWorkspaceProps(params, viewerOf);
  }

  /** Six clients with tasks of every age, subtasks, an umbrella and work of other people. */
  async function seed(userId: string) {
    const someoneElse = await fx.createUser();
    const umbrella = await createActivityType({ name: fx.name("Campanha"), area: "management", isUmbrella: true });
    const today = toAgentDayKey(new Date());
    const ago = (days: number) => noon(addDaysKey(today, -days));
    for (let index = 0; index < 6; index += 1) {
      const client = await newClient(`Cliente ${index}`);
      const mother = await task(client.id, "Guarda-chuva", ago(1), { activityTypeId: umbrella.id, assigneeId: userId });
      await task(client.id, "Filha minha", ago(3), { parentId: mother.id, assigneeId: userId });
      for (let extra = 0; extra <= index; extra += 1) {
        await task(client.id, "Minha recente", ago(7), { assigneeId: userId });
        await task(client.id, "Minha do mês", ago(8 + extra), { assigneeId: userId });
      }
      await task(client.id, "Minha antiga", ago(45), { assigneeId: userId });
      await task(client.id, "De outra pessoa", ago(2), { assigneeId: someoneElse.id });
      await task(client.id, "Sem responsável", ago(40));
      await task(client.id, "Feita", ago(2), { status: "done", assigneeId: userId });
      await task(client.id, "Ainda vence", ago(-1), { assigneeId: userId });
    }
    const archived = await newClient("Arquivado");
    await task(archived.id, "Fora", ago(2), { assigneeId: userId });
    await updateClient(archived.id, { archived: true });
  }

  it.each([
    ["admin", true],
    ["non-admin", false],
  ])("lists exactly as many tasks as the screen counts (%s)", async (_, isAdmin) => {
    const me = await viewer(isAdmin);
    await seed(me.userId);
    const overview = (await open({}, me)).todayOverview!;
    expect(overview.totals.overdue).toBeGreaterThan(0);
    expect(overview.others).not.toBeNull();

    const slices: [OverdueSlice, number][] = [
      ["todas", overview.totals.overdue],
      ["ate7", overview.totals.upToWeek],
      ["8a30", overview.totals.upToMonth],
      ["mais30", overview.totals.older],
    ];
    for (const [overdue, count] of slices) {
      const props = await open({ overdue }, me);
      expect(props.overduePage?.total, overdue).toBe(count);
      expect(props.overdueList, overdue).toHaveLength(Math.min(count, 50));
    }

    let listed = 0;
    for (const row of overview.clients) {
      const { overdueList } = await open({ overdue: "todas", clientSlug: row.clientSlug }, me);
      expect(overdueList, row.clientName).toHaveLength(row.overdue);
      expect(new Set(overdueList!.map((item) => item.clientName))).toEqual(new Set([row.clientName]));
      listed += overdueList!.length;
    }
    const rest = (await open({ overdue: "todas", otherClients: true }, me)).overdueList!;
    expect(rest).toHaveLength(overview.others!.overdue);
    expect(listed + rest.length).toBe(overview.totals.overdue);

    const all = (await open({ overdue: "todas" }, me)).overdueList!;
    while (all.length < overview.totals.overdue) {
      const more = await listOverdueTasks(me, { slice: "todas", offset: all.length });
      expect(more.lines.length).toBeGreaterThan(0);
      all.push(...more.lines);
    }
    const titles = new Set(all.map((item) => item.title));
    expect(titles.has("Filha minha")).toBe(true);
    for (const absent of ["Guarda-chuva", "Feita", "Ainda vence", "Fora"]) expect(titles.has(absent)).toBe(false);
    expect(titles.has("De outra pessoa")).toBe(isAdmin);
    expect(titles.has("Sem responsável")).toBe(isAdmin);
    expect(all.find((item) => item.title === "Filha minha")).toMatchObject({ parentTitle: "Guarda-chuva" });
    // The card of the latest misses is the top of the same list.
    expect(overview.recent).toHaveLength(3);
    expect((await open({ overdue: "ate7" }, me)).overdueList!.slice(0, 3).map((item) => item.id)).toEqual(
      overview.recent.map((item) => item.id),
    );
  });

  it("adds up as \"Outros\" the clients outside the four of whoever is looking", async () => {
    const me = await viewer(false);
    const admin = await viewer(true);
    const someoneElse = await fx.createUser();
    const today = toAgentDayKey(new Date());
    const late = noon(addDaysKey(today, -3));
    let smallest = "";
    for (const [name, size] of Object.entries({ Seis: 6, Cinco: 5, Quatro: 4, Três: 3, Dois: 2, Um: 1 })) {
      const client = await newClient(name);
      for (let index = 0; index < size; index += 1) await task(client.id, `${name} ${index}`, late, { assigneeId: me.userId });
      smallest = client.id;
    }
    // Other people's work makes the smallest client the biggest one, for the admin only.
    for (let index = 0; index < 20; index += 1) await task(smallest, "Alheia", late, { assigneeId: someoneElse.id });

    const namesIn = async (who: typeof me) =>
      [...new Set((await open({ overdue: "todas", otherClients: true }, who)).overdueList!.map((row) => row.clientName))].sort();
    expect(await namesIn(me)).toEqual(["Dois", "Um"]);
    expect(await namesIn(admin)).toEqual(["Dois", "Três"]);
  });

  it("treats a client written in a shape no slug has as a missing one", async () => {
    const me = await viewer(true);
    await seed(me.userId);
    const props = await getWorkspaceProps({ atraso: "todas", cliente: "Cliente-1" }, me);
    expect(props.overdueList).toEqual([]);
    expect(props.pageClientSlug).toBe("Cliente-1");
  });

  it("keeps a client that is gone in the filter of its overdue list", async () => {
    const me = await viewer(true);
    const props = await open({ overdue: "todas", clientSlug: "cliente-que-sumiu" }, me);
    expect(props.filter.clientSlug).toBe("cliente-que-sumiu");
  });

  it("calls the agency's list by that name only when no client cuts it", () => {
    expect(overdueSubtitle(6, "todas", true)).toBe("6 tarefas atrasadas · na agência toda, contando subtarefas");
    expect(overdueSubtitle(6, "todas", true, true)).toBe("6 tarefas atrasadas · de toda a equipe, contando subtarefas");
    expect(overdueSubtitle(6, "todas", false, true)).toBe("6 tarefas atrasadas · atribuídas a você, contando subtarefas");
  });

  it("answers an empty list, never everyone's, when the client in the address is gone", async () => {
    const user = await viewer(true);
    await seed(user.userId);
    expect((await open({ overdue: "todas" }, user)).overdueList!.length).toBeGreaterThan(0);
    expect((await open({ overdue: "todas", clientSlug: fx.slug() }, user)).overdueList).toEqual([]);
  });

  it("rejects an unknown slice and ignores it in the address", async () => {
    const me = await viewer(true);
    await expect(listOverdueTasks(me, { slice: "ontem" as OverdueSlice })).rejects.toThrow("Recorte inválido.");
    expect(parseWorkspaceFilter({ atraso: "ontem", clientes: "outros" })).not.toHaveProperty("overdue");
    expect((await getWorkspaceProps({ atraso: "ontem" }, me)).overdueList).toBeNull();
  });
});
