import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { clients, tasks } from "@/db/schema";
import {
  createActivityType,
  createClient,
  createWorkstream,
  getTaskGroupCounts,
  listTaskGroupLines,
  listTaskIdsInGroup,
  TASK_COUNT_GROUPS,
  TASK_GROUP_FIRST_SIZE,
  updateClient,
} from "@/data";
import type { PriorityViewer, TaskGroupListInput, TaskStatus } from "@/data";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

// The admin numbers are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("task_group_list"), 60_000);
afterAll(() => teardownAgentTestDb());
afterEach(async () => {
  const { db } = getDb();
  await db.delete(tasks);
  await db.delete(clients);
});

// A fixed Friday morning in São Paulo (UTC-3): today is 2026-12-18.
const NOW = new Date("2026-12-18T13:00:00Z");
const noon = (day: string) => `${day}T15:00:00Z`;

async function viewer(isAdmin: boolean): Promise<PriorityViewer> {
  return { userId: (await fx.createUser()).id, isAdmin };
}

const newClient = (name = "Cliente Exemplo") => createClient({ name, slug: fx.slug() });

async function task(
  clientId: string,
  title: string,
  dueAt: string | null,
  extra: Partial<Parameters<typeof insertTaskRow>[0]> & { assigneeId?: string; createdAt?: Date } = {},
) {
  const { assigneeId, createdAt, ...values } = extra;
  const row = await insertTaskRow({ clientId, title, dueAt, status: "todo", ...values });
  if (assigneeId || createdAt) await getDb().db.update(tasks).set({ assigneeId, createdAt }).where(eq(tasks.id, row.id));
  return row;
}

/** Many tasks in one insert, all with the same deadline and creation: only the number tells them apart. */
async function manyTasks(clientId: string, total: number, dueAt: string | null, status: TaskStatus = "todo") {
  await getDb().db.insert(tasks).values(
    Array.from({ length: total }, (_, index) => ({
      clientId,
      title: `Tarefa ${index + 1}`,
      status,
      dueAt: dueAt ? new Date(dueAt) : null,
      position: index,
    })),
  );
}

async function titles(who: PriorityViewer, input: TaskGroupListInput, now = NOW) {
  return (await listTaskGroupLines(who, input, now)).lines.map((line) => line.title);
}

describe("listTaskGroupLines: what each group holds, and in which order", () => {
  it("puts the three urgent tasks with the latest deadline on top of the late ones, then the latest deadline", async () => {
    const { id } = await newClient();
    await task(id, "Urgente antiga", noon("2026-03-02"), { priority: "urgent" });
    await task(id, "Normal de ontem", noon("2026-12-17"));
    await task(id, "Urgente de novembro", noon("2026-11-10"), { priority: "urgent" });
    await task(id, "Alta de outubro", noon("2026-10-10"), { priority: "high" });
    await task(id, "Urgente de dezembro", noon("2026-12-10"), { priority: "urgent" });
    await task(id, "Urgente de setembro", noon("2026-09-10"), { priority: "urgent" });
    await task(id, "Normal de janeiro", noon("2026-01-10"));

    const list = await listTaskGroupLines(await viewer(true), { group: "overdue", shown: 50 }, NOW);
    expect(list.urgentOnTop).toBe(3);
    expect(list.lines.map((line) => line.title)).toEqual([
      "Urgente de dezembro",
      "Urgente de novembro",
      "Urgente de setembro",
      "Normal de ontem",
      "Alta de outubro",
      "Urgente antiga",
      "Normal de janeiro",
    ]);
  });

  it("says how many urgent tasks are on top when there are fewer than three, and none outside the late group", async () => {
    const { id } = await newClient();
    await task(id, "Normal", noon("2026-12-17"));
    await task(id, "Urgente", noon("2026-12-01"), { priority: "urgent" });
    await task(id, "Urgente a vencer", noon("2026-12-20"), { priority: "urgent" });
    const me = await viewer(true);
    expect(await listTaskGroupLines(me, { group: "overdue" }, NOW)).toMatchObject({ urgentOnTop: 1 });
    expect(await titles(me, { group: "overdue" })).toEqual(["Urgente", "Normal"]);
    expect(await listTaskGroupLines(me, { group: "upcoming" }, NOW)).toMatchObject({ urgentOnTop: 0 });

    // Never more than the lines that came.
    await task(id, "Outra urgente", noon("2026-12-02"), { priority: "urgent" });
    expect(await listTaskGroupLines(me, { group: "overdue", shown: 1 }, NOW)).toMatchObject({ urgentOnTop: 1 });
  });

  it("orders the other groups: nearest deadline, urgent then newest, oldest deadline with none at the end", async () => {
    const { id } = await newClient();
    await task(id, "Vence em janeiro", noon("2027-01-05"));
    await task(id, "Vence hoje", noon("2026-12-18"));
    await task(id, "Sem prazo antiga", null, { createdAt: new Date("2026-01-01T12:00:00Z") });
    await task(id, "Sem prazo nova", null, { createdAt: new Date("2026-12-01T12:00:00Z") });
    await task(id, "Sem prazo urgente", null, { priority: "urgent", createdAt: new Date("2025-01-01T12:00:00Z") });
    await task(id, "Cliente sem prazo", null, { status: "awaiting_client" });
    await task(id, "Cliente em janeiro", noon("2027-01-05"), { status: "client_review" });
    await task(id, "Cliente em março", noon("2026-03-05"), { status: "awaiting_client" });
    const me = await viewer(true);
    expect(await titles(me, { group: "upcoming" })).toEqual(["Vence hoje", "Vence em janeiro"]);
    expect(await titles(me, { group: "undated" })).toEqual(["Sem prazo urgente", "Sem prazo nova", "Sem prazo antiga"]);
    expect(await titles(me, { group: "with_client" })).toEqual(["Cliente em março", "Cliente em janeiro", "Cliente sem prazo"]);
  });

  it("lists a subtask with its principal, and a childless umbrella in the stage it shows", async () => {
    const { id } = await newClient();
    const type = await createActivityType({ name: fx.name("Campanha"), area: "management", isUmbrella: true });
    const parent = await task(id, "Campanha com filha", noon("2026-12-01"), { activityTypeId: type.id });
    await task(id, "Filha", noon("2026-12-17"), { parentId: parent.id });
    await task(id, "Campanha vazia", noon("2026-12-02"), { activityTypeId: type.id, status: "awaiting_client" });
    const { lines, counts } = await listTaskGroupLines(await viewer(true), { group: "overdue" }, NOW);
    expect(lines.map(({ title, parentTitle, status }) => ({ title, parentTitle, status }))).toEqual([
      { title: "Filha", parentTitle: "Campanha com filha", status: "todo" },
      { title: "Campanha vazia", parentTitle: null, status: "not_started" },
    ]);
    expect(counts.overdue).toBe(2);
  });

  it("opens the first group that has tasks when none is asked, and Atrasadas when there is nothing", async () => {
    const me = await viewer(true);
    expect(await listTaskGroupLines(me, {}, NOW)).toEqual({
      today: "2026-12-18",
      counts: { overdue: 0, upcoming: 0, undated: 0, with_client: 0 },
      group: "overdue",
      lines: [],
      urgentOnTop: 0,
      stalled: 0,
    });
    const { id } = await newClient();
    await task(id, "Sem prazo", null);
    expect(await listTaskGroupLines(me, {}, NOW)).toMatchObject({ group: "undated", lines: [{ title: "Sem prazo" }] });
    // An empty group that was asked for by name stays.
    expect(await listTaskGroupLines(me, { group: "overdue" }, NOW)).toMatchObject({ group: "overdue", lines: [] });
  });
});

describe("listTaskGroupLines: batches", () => {
  it.each([
    [6, [6]],
    [7, [6, 7]],
    [50, [6, 50]],
    [51, [6, 51]],
    [56, [6, 56]],
    [57, [6, 56, 57]],
  ])("shows %i tasks in batches that only add at the end, even when all tie", async (total, sizes) => {
    const { id } = await newClient();
    for (const [group, dueAt] of [
      ["overdue", noon("2026-12-17")],
      ["upcoming", noon("2026-12-18")],
      ["undated", null],
    ] as const) {
      await getDb().db.delete(tasks);
      await manyTasks(id, total, dueAt);
      const me = await viewer(true);
      let shown = 0;
      let before: string[] = [];
      for (const size of sizes) {
        const list = await listTaskGroupLines(me, { group, shown: shown === 0 ? undefined : shown + 50 }, NOW);
        const codes = list.lines.map((line) => line.code);
        expect(codes).toHaveLength(size);
        expect(new Set(codes).size).toBe(size);
        expect(codes.slice(0, before.length)).toEqual(before);
        expect(list.counts[group]).toBe(total);
        before = codes;
        shown = codes.length;
      }
      expect(shown).toBe(total);
    }
  });

  it("neither repeats nor skips when somebody else finishes a task between two batches", async () => {
    const { id } = await newClient();
    await manyTasks(id, 60, noon("2026-12-17"));
    const me = await viewer(true);
    const first = await listTaskGroupLines(me, { group: "overdue" }, NOW);
    expect(first.lines).toHaveLength(TASK_GROUP_FIRST_SIZE);
    await getDb().db.update(tasks).set({ status: "done" }).where(eq(tasks.id, first.lines[2].id));
    const next = await listTaskGroupLines(me, { group: "overdue", shown: 56 }, NOW);
    const expected = (await listTaskIdsInGroup(me, "overdue", NOW)).map((row) => row.code);
    expect(next.lines.map((line) => line.code)).toEqual(expected.slice(0, 56));
    expect(next.counts.overdue).toBe(59);
  });
});

describe("listTaskGroupLines: filters, people and the day", () => {
  it("applies client, front, stage and search before counting and cutting, to every group", async () => {
    const [mine, other] = [await newClient("Cliente A"), await newClient("Cliente B")];
    const front = await createWorkstream({ clientId: mine.id, name: "Lançamento" });
    for (let index = 0; index < 8; index += 1) await task(other.id, `Vídeo ${index}`, noon("2026-12-17"));
    // The oldest of all: a cut before the filter would never reach it.
    await task(mine.id, "Roteiro do VÍDEO", noon("2026-01-05"), { workstreamId: front.id });
    await task(mine.id, "Legenda", noon("2026-01-04"), { description: "Para o vídeo novo", status: "in_progress" });
    await task(mine.id, "Vídeo sem prazo", null);
    const me = await viewer(true);
    const read = (input: TaskGroupListInput) => listTaskGroupLines(me, { group: "overdue", ...input }, NOW);

    const byClient = await read({ clientId: mine.id });
    expect(byClient.lines.map((line) => line.title)).toEqual(["Roteiro do VÍDEO", "Legenda"]);
    expect(byClient.counts).toEqual({ overdue: 2, upcoming: 0, undated: 1, with_client: 0 });

    const bySearch = await read({ clientId: mine.id, search: "video" });
    expect(bySearch.lines.map((line) => line.title)).toEqual(["Roteiro do VÍDEO", "Legenda"]);
    expect(bySearch.counts.undated).toBe(1);

    expect((await read({ workstreamId: front.id })).lines.map((line) => line.title)).toEqual(["Roteiro do VÍDEO"]);
    expect((await read({ status: "in_progress" })).counts).toEqual({ overdue: 1, upcoming: 0, undated: 0, with_client: 0 });
    expect((await read({ search: byClient.lines[1].code })).lines.map((line) => line.title)).toEqual(["Legenda"]);
    expect((await read({ search: "nada disso" })).counts).toEqual({ overdue: 0, upcoming: 0, undated: 0, with_client: 0 });
  });

  it("cuts by how late a task is, alone and with every other filter, before counting", async () => {
    const [mine, other] = [await newClient("Cliente A"), await newClient("Cliente B")];
    const front = await createWorkstream({ clientId: mine.id, name: "Lançamento" });
    // 1, 7, 8, 30 and 31 days late, today and with no deadline.
    for (const day of ["17", "11", "10"]) await task(mine.id, `Dia ${day}`, noon(`2026-12-${day}`));
    await task(mine.id, "Dia 18 de novembro", noon("2026-11-18"));
    await task(mine.id, "Dia 17 de novembro", noon("2026-11-17"));
    await task(mine.id, "Hoje", noon("2026-12-18"));
    await task(mine.id, "Sem prazo", null);
    await task(mine.id, "Com o cliente há 5 dias", noon("2026-12-13"), { status: "awaiting_client" });
    await task(mine.id, "Arte do lançamento", noon("2026-12-16"), { workstreamId: front.id, status: "in_progress" });
    await task(other.id, "Arte de outro cliente", noon("2026-12-16"), { status: "in_progress" });
    const me = await viewer(true);
    const read = (input: TaskGroupListInput) => listTaskGroupLines(me, { group: "overdue", shown: 50, ...input }, NOW);
    const names = async (input: TaskGroupListInput) => (await read(input)).lines.map((line) => line.title);

    expect(await names({ late: "ate7", clientId: mine.id })).toEqual(["Dia 17", "Arte do lançamento", "Dia 11"]);
    expect(await names({ late: "8a30" })).toEqual(["Dia 10", "Dia 18 de novembro"]);
    expect(await names({ late: "mais30" })).toEqual(["Dia 17 de novembro"]);
    // A delay band only cuts Atrasadas (and, for age slices, Com o cliente). The other queues keep their counts.
    expect((await read({ late: "ate7" })).counts).toEqual({ overdue: 4, upcoming: 1, undated: 1, with_client: 1 });
    expect((await read({ late: "ate7", group: "undated" })).lines.map((line) => line.title)).toEqual(["Sem prazo"]);
    const all = { late: "ate7", clientId: mine.id, workstreamId: front.id, status: "in_progress", search: "arte" } as const;
    expect(await read(all)).toMatchObject({ counts: { overdue: 1, with_client: 0 }, lines: [{ title: "Arte do lançamento" }] });
    expect((await read({ ...all, late: "8a30" })).counts.overdue).toBe(0);
  });

  it('counts as "paradas" what is with the agency, never started and more than 180 days late, and lists as many', async () => {
    const [client, other] = [await newClient("Cliente A"), await newClient("Cliente B")];
    const [admin, member] = [await viewer(true), await viewer(false)];
    const umbrella = await createActivityType({ name: fx.name("Campanha"), area: "management", isUmbrella: true });
    const [day180, day181] = [noon("2026-06-21"), noon("2026-06-20")];
    await task(client.id, "180 dias", day180, { status: "not_started" });
    await task(client.id, "181 dias", day181, { status: "not_started", assigneeId: member.userId });
    await task(client.id, "Já começada", day181, { status: "in_progress" });
    await task(client.id, "A fazer", day181, { status: "todo" });
    await task(client.id, "Com o cliente", day181, { status: "awaiting_client" });
    await task(client.id, "Campanha vazia", day181, { status: "in_progress", activityTypeId: umbrella.id });
    await manyTasks(other.id, 7, day181, "not_started");

    for (const [who, input, total] of [
      [admin, {}, 9],
      [admin, { clientId: client.id }, 2],
      [admin, { clientId: client.id, search: "181" }, 1],
      [admin, { status: "todo" }, 0],
      [member, {}, 1],
    ] as [PriorityViewer, TaskGroupListInput, number][]) {
      const { stalled, counts } = await listTaskGroupLines(who, input, NOW);
      expect(stalled, JSON.stringify(input)).toBe(total);
      // The shortcut replaces the age band and retains every other filter.
      const recent = await listTaskGroupLines(who, { ...input, group: "overdue", late: "ate7" }, NOW);
      expect(recent.stalled).toBe(total);
      const list = await listTaskGroupLines(who, { ...input, group: "overdue", late: "paradas", shown: 50 }, NOW);
      expect(list).toMatchObject({ stalled: total, counts: { overdue: total, with_client: counts.with_client } });
      expect(list.lines).toHaveLength(total);
    }
    // At midnight in São Paulo the one of 180 days turns 181.
    const midnight = new Date("2026-12-19T03:00:00Z");
    expect((await listTaskGroupLines(admin, { clientId: client.id }, midnight)).stalled).toBe(3);
  });

  it("shows a member only their own tasks, never those of an archived client, with the counts of the shared base", async () => {
    const [client, gone] = [await newClient("Cliente A"), await newClient("Cliente B")];
    const [admin, member] = [await viewer(true), await viewer(false)];
    await task(client.id, "Minha", noon("2026-12-17"), { assigneeId: member.userId });
    await task(client.id, "De ninguém", noon("2026-12-16"));
    await task(client.id, "Minha com o cliente", null, { assigneeId: member.userId, status: "awaiting_client" });
    await task(gone.id, "Arquivada", noon("2026-12-17"), { assigneeId: member.userId });
    await updateClient(gone.id, { archived: true });

    expect(await titles(member, { group: "overdue" })).toEqual(["Minha"]);
    expect(await titles(admin, { group: "overdue" })).toEqual(["Minha", "De ninguém"]);
    for (const who of [admin, member]) {
      const { groups } = await getTaskGroupCounts(who, NOW);
      for (const group of TASK_COUNT_GROUPS) {
        const { counts, lines } = await listTaskGroupLines(who, { group, shown: 50 }, NOW);
        expect(counts).toEqual(groups);
        expect(lines).toHaveLength(groups[group]);
      }
    }
  });

  it("moves what was due yesterday to Atrasadas at midnight in São Paulo, count and list together", async () => {
    const { id } = await newClient();
    await manyTasks(id, 60, noon("2026-12-18"));
    await task(id, "Vence amanhã", noon("2026-12-19"));
    const me = await viewer(true);
    const before = new Date("2026-12-19T02:59:59Z");
    const after = new Date("2026-12-19T03:00:00Z");

    const old = await listTaskGroupLines(me, { group: "upcoming" }, before);
    expect(old).toMatchObject({ today: "2026-12-18", counts: { overdue: 0, upcoming: 61 } });

    // "Mostrar mais" pressed after midnight on the list of the day before: the answer is all of the new day.
    const upcoming = await listTaskGroupLines(me, { group: "upcoming", shown: 56 }, after);
    expect(upcoming).toMatchObject({ today: "2026-12-19", counts: { overdue: 60, upcoming: 1 } });
    expect(upcoming.lines.map((line) => line.title)).toEqual(["Vence amanhã"]);
    expect((await listTaskGroupLines(me, { group: "overdue", shown: 56 }, after)).lines).toHaveLength(56);
  });

  it("rejects what is not a group, a filter or a sane amount", async () => {
    const me = await viewer(true);
    for (const input of [
      { group: "todas" },
      { shown: 0 },
      { shown: 1.5 },
      { clientId: "x" },
      { status: "aberta" },
      { late: "todas" },
      { viewer: { isAdmin: true } },
      null,
    ]) {
      await expect(listTaskGroupLines(me, input as TaskGroupListInput, NOW)).rejects.toMatchObject({ code: "invalid_input" });
    }
  });
});
