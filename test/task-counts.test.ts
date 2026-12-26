import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db/client";
import { clients, tasks } from "@/db/schema";
import {
  CLIENT_WAITING_STATUSES,
  createActivityType,
  createClient,
  getClientOverdueSplit,
  getTaskGroupCounts,
  getTodayOverview,
  isWithClient,
  listTaskIdsInGroup,
  TASK_COUNT_GROUPS,
  TASK_STATUSES,
  updateClient,
} from "@/data";
import type { PriorityViewer, TaskCountGroup, TaskStatus } from "@/data";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

// The admin numbers are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("task_counts"), 60_000);
afterAll(() => teardownAgentTestDb());
afterEach(async () => {
  const { db } = getDb();
  await db.delete(tasks);
  await db.delete(clients);
});

// A fixed Friday morning in São Paulo (UTC-3): today is 2026-12-18.
const NOW = new Date("2026-12-18T13:00:00Z");
const noon = (day: string) => `${day}T15:00:00Z`;
const YESTERDAY = noon("2026-12-17");
const LONG_AGO = noon("2026-10-05");
const TODAY = noon("2026-12-18");
const NEXT_MONTH = noon("2027-01-20");

async function viewer(isAdmin: boolean): Promise<PriorityViewer> {
  const user = await fx.createUser();
  return { userId: user.id, isAdmin };
}

async function newClient(name: string) {
  return createClient({ name, slug: fx.slug() });
}

async function umbrellaType() {
  return createActivityType({ name: fx.name("Campanha"), area: "management", isUmbrella: true });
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

/**
 * The titles in each group, after checking what must hold for any data: each count is the length of its list,
 * no task is in two groups, the groups add up to the total, and the overdue split is the total of "Hoje".
 */
async function checkedGroups(who: PriorityViewer, now = NOW): Promise<Record<TaskCountGroup, string[]>> {
  const counts = await getTaskGroupCounts(who, now);
  const titles = {} as Record<TaskCountGroup, string[]>;
  const ids: string[] = [];
  for (const group of TASK_COUNT_GROUPS) {
    const listed = await listTaskIdsInGroup(who, group, now);
    expect(counts.groups[group], group).toBe(listed.length);
    ids.push(...listed.map((row) => row.id));
    const rows = listed.length
      ? await getDb().db.select().from(tasks).where(inArray(tasks.id, listed.map((row) => row.id)))
      : [];
    expect(rows.map((row) => row.code).sort()).toEqual(listed.map((row) => row.code).sort());
    titles[group] = rows.map((row) => row.title).sort();
  }
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.length).toBe(counts.total);

  const { totals } = await getTodayOverview(who, now);
  expect(counts.overdue.withAgency).toBe(counts.groups.overdue);
  expect(counts.overdue.withAgency + counts.overdue.withClient).toBe(totals.overdue);

  const split = await getClientOverdueSplit(who, now);
  const sum = (key: "withAgency" | "withClient") => split.reduce((total, row) => total + row[key], 0);
  expect({ withAgency: sum("withAgency"), withClient: sum("withClient") }).toEqual(counts.overdue);
  return titles;
}

describe("isWithClient", () => {
  it("is true only for the two stages that wait on the client", () => {
    expect(CLIENT_WAITING_STATUSES).toEqual(["client_review", "awaiting_client"]);
    expect(TASK_STATUSES.filter(isWithClient)).toEqual(["client_review", "awaiting_client"]);
  });
});

describe("getTaskGroupCounts and listTaskIdsInGroup", () => {
  it("answers zeros when there is nothing", async () => {
    const me = await viewer(true);
    expect(await getTaskGroupCounts(me, NOW)).toEqual({
      groups: { overdue: 0, upcoming: 0, undated: 0, with_client: 0 },
      total: 0,
      overdue: { withAgency: 0, withClient: 0 },
    });
    expect(await listTaskIdsInGroup(me, "overdue", NOW)).toEqual([]);
    expect(await getClientOverdueSplit(me, NOW)).toEqual([]);
  });

  it("puts every status and deadline in exactly one group", async () => {
    const client = await newClient("Cliente Exemplo");
    const deadlines = { ontem: YESTERDAY, hoje: TODAY, depois: NEXT_MONTH, "sem prazo": null };
    const expected: Record<TaskCountGroup, string[]> = { overdue: [], upcoming: [], undated: [], with_client: [] };
    const groupOf: Record<keyof typeof deadlines, TaskCountGroup> = {
      ontem: "overdue",
      hoje: "upcoming",
      depois: "upcoming",
      "sem prazo": "undated",
    };
    const waiting: TaskStatus[] = ["client_review", "awaiting_client"];
    for (const status of TASK_STATUSES) {
      for (const [name, dueAt] of Object.entries(deadlines)) {
        const title = `${status} ${name}`;
        await task(client.id, title, dueAt, { status });
        // A finished task is in no group; one that waits on the client is there whatever its deadline.
        if (status === "done") continue;
        expected[waiting.includes(status) ? "with_client" : groupOf[name as keyof typeof deadlines]].push(title);
      }
    }
    for (const list of Object.values(expected)) list.sort();

    const me = await viewer(true);
    expect(await checkedGroups(me)).toEqual(expected);
    expect(await getTaskGroupCounts(me, NOW)).toEqual({
      groups: { overdue: 5, upcoming: 10, undated: 5, with_client: 8 },
      total: 28,
      overdue: { withAgency: 5, withClient: 2 },
    });
  });

  it("shows a member only what is assigned to them, and an admin the whole agency", async () => {
    const client = await newClient("Cliente Exemplo");
    const [admin, member, other] = [await viewer(true), await viewer(false), await viewer(false)];
    await task(client.id, "Minha atrasada", YESTERDAY, { assigneeId: member.userId });
    await task(client.id, "Minha com o cliente", null, { assigneeId: member.userId, status: "awaiting_client" });
    await task(client.id, "De outra pessoa", YESTERDAY, { assigneeId: other.userId, status: "client_review" });
    await task(client.id, "Sem responsável", null);

    expect(await checkedGroups(member)).toEqual({
      overdue: ["Minha atrasada"],
      upcoming: [],
      undated: [],
      with_client: ["Minha com o cliente"],
    });
    expect(await checkedGroups(other)).toEqual({
      overdue: [],
      upcoming: [],
      undated: [],
      with_client: ["De outra pessoa"],
    });
    expect(await checkedGroups(admin)).toEqual({
      overdue: ["Minha atrasada"],
      upcoming: [],
      undated: ["Sem responsável"],
      with_client: ["De outra pessoa", "Minha com o cliente"],
    });
  });

  it("counts children and grandchildren, and leaves out the umbrella that has them and archived clients", async () => {
    const client = await newClient("Cliente Exemplo");
    const umbrella = await umbrellaType();
    const mother = await task(client.id, "Guarda-chuva", YESTERDAY, { activityTypeId: umbrella.id });
    const child = await task(client.id, "Filha", NEXT_MONTH, { parentId: mother.id });
    await task(client.id, "Neta", YESTERDAY, { parentId: child.id, status: "client_review" });
    const archived = await newClient("Cliente Arquivado");
    await task(archived.id, "Fora", YESTERDAY);
    await task(archived.id, "Fora com o cliente", YESTERDAY, { status: "awaiting_client" });
    await updateClient(archived.id, { archived: true });

    expect(await checkedGroups(await viewer(true))).toEqual({
      overdue: [],
      upcoming: ["Filha"],
      undated: [],
      with_client: ["Neta"],
    });
  });

  it("counts a childless umbrella only once it is late, and always with the agency", async () => {
    const client = await newClient("Cliente Exemplo");
    const activityTypeId = (await umbrellaType()).id;
    // What is stored in an umbrella is not what it shows: without children it is "Não iniciado".
    for (const status of ["not_started", "client_review", "done"] as const) {
      await task(client.id, `Atrasada ${status}`, YESTERDAY, { activityTypeId, status });
      await task(client.id, `Futura ${status}`, NEXT_MONTH, { activityTypeId, status });
      await task(client.id, `Sem prazo ${status}`, null, { activityTypeId, status });
    }

    expect(await checkedGroups(await viewer(true))).toEqual({
      overdue: ["Atrasada client_review", "Atrasada done", "Atrasada not_started"],
      upcoming: [],
      undated: [],
      with_client: [],
    });
  });

  it("turns the day at midnight in São Paulo, not in UTC", async () => {
    const client = await newClient("Cliente Exemplo");
    const me = await viewer(true);
    // 23:00 of the 18th in São Paulo, already the 19th in UTC.
    await task(client.id, "Dia 18 à noite", "2026-12-19T02:00:00Z");
    await task(client.id, "Dia 18", TODAY);

    const lateEvening = await checkedGroups(me, new Date("2026-12-19T02:30:00Z")); // 23:30 of the 18th
    expect(lateEvening.upcoming).toEqual(["Dia 18", "Dia 18 à noite"]);
    expect(lateEvening.overdue).toEqual([]);

    const afterMidnight = await checkedGroups(me, new Date("2026-12-19T03:00:00Z")); // 00:00 of the 19th
    expect(afterMidnight.upcoming).toEqual([]);
    expect(afterMidnight.overdue).toEqual(["Dia 18", "Dia 18 à noite"]);
  });

  it("rejects a group that does not exist and an invalid viewer", async () => {
    const me = await viewer(true);
    await expect(listTaskIdsInGroup(me, "todas" as TaskCountGroup, NOW)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(getTaskGroupCounts({ userId: "x", isAdmin: true }, NOW)).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("getClientOverdueSplit", () => {
  it("splits each client's overdue tasks and gives the oldest deadline waiting on the client", async () => {
    const both = await newClient("Cliente A");
    await task(both.id, "Agência, a mais antiga", noon("2026-09-01"));
    await task(both.id, "Cliente, ontem", YESTERDAY, { status: "awaiting_client" });
    await task(both.id, "Cliente, antiga", LONG_AGO, { status: "client_review" });
    await task(both.id, "Cliente, no prazo", NEXT_MONTH, { status: "client_review" });
    const agencyOnly = await newClient("Cliente B");
    await task(agencyOnly.id, "Agência", YESTERDAY);
    await task(agencyOnly.id, "Cliente, no prazo", TODAY, { status: "awaiting_client" });
    const onTime = await newClient("Cliente C");
    await task(onTime.id, "Futura", NEXT_MONTH);
    await task(onTime.id, "Cliente, sem prazo", null, { status: "awaiting_client" });

    const me = await viewer(true);
    const rows = await getClientOverdueSplit(me, NOW);
    expect(rows).toEqual([
      {
        clientId: both.id,
        clientName: "Cliente A",
        clientSlug: both.slug,
        withAgency: 1,
        withClient: 2,
        older: 2,
        oldestDueWithClient: new Date(LONG_AGO),
      },
      {
        clientId: agencyOnly.id,
        clientName: "Cliente B",
        clientSlug: agencyOnly.slug,
        withAgency: 1,
        withClient: 0,
        older: 0,
        oldestDueWithClient: null,
      },
    ]);
    await checkedGroups(me);
  });

  it("gives a member only the clients where one of their own tasks is late", async () => {
    const member = await viewer(false);
    const mine = await newClient("Cliente A");
    await task(mine.id, "Minha", YESTERDAY, { assigneeId: member.userId, status: "client_review" });
    await task(mine.id, "De outra pessoa", LONG_AGO, { status: "client_review" });
    await task((await newClient("Cliente B")).id, "De outra pessoa", YESTERDAY);

    expect(await getClientOverdueSplit(member, NOW)).toMatchObject([
      { clientId: mine.id, withAgency: 0, withClient: 1, oldestDueWithClient: new Date(YESTERDAY) },
    ]);
  });
});

describe("the reads", () => {
  it("run once each, in a read-only repeatable read transaction", async () => {
    const me = await viewer(true);
    for (const name of ["Cliente A", "Cliente B", "Cliente C"]) await task((await newClient(name)).id, "Atrasada", YESTERDAY);
    const { db } = getDb();
    const spy = vi.spyOn(db, "transaction");
    try {
      await getTaskGroupCounts(me, NOW);
      await listTaskIdsInGroup(me, "overdue", NOW);
      await getClientOverdueSplit(me, NOW);
      expect(spy.mock.calls.map(([, config]) => config)).toEqual(
        Array.from({ length: 3 }, () => ({ isolationLevel: "repeatable read", accessMode: "read only" })),
      );
    } finally {
      spy.mockRestore();
    }
  });
});
