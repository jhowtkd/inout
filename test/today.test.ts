import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getWorkspaceProps } from "@/app/workspace-props";
import { getDb } from "@/db/client";
import { agentAlerts, clients, tasks, users } from "@/db/schema";
import { createActivityType, createClient, getTodayOverview, TODAY_TOP_CLIENTS, updateClient } from "@/data";
import type { AgentAlertSeverity, AgentAlertState, TodayCounts } from "@/data";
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
