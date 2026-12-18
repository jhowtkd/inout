import { afterAll, afterEach, describe, expect, it } from "vitest";
import { toAgentDayKey } from "@/agent/calendar";
import { getWorkspaceProps } from "@/app/workspace-props";
import { closeSharedDb } from "@/db/client";
import {
  TASK_DUE_GROUPS,
  TASK_GROUP_PAGE_SIZE,
  createActivityType,
  createClient,
  createWorkstream,
  listTaskDueGroupPage,
  listWorkspaceTaskGroups,
  listWorkspaceTaskGroupsByDue,
  updateClient,
  type TaskDueCounts,
} from "@/data";
import { createFixtures, insertTaskRow } from "./fixtures";

const fx = createFixtures();

afterEach(() => fx.cleanup());
afterAll(() => closeSharedDb());

// A fixed Friday morning in São Paulo (UTC-3): today is 2026-12-18; the week ends Sunday 2026-12-20.
const NOW = new Date("2026-12-18T13:00:00Z");
const DUE_LATE = "2026-12-17T15:00:00Z";
const DUE_TODAY = "2026-12-18T15:00:00Z";
const DUE_SATURDAY = "2026-12-19T15:00:00Z";
const DUE_SUNDAY = "2026-12-20T15:00:00Z";
const DUE_LATER = "2026-12-21T15:00:00Z";

function total(counts: Partial<TaskDueCounts>): number {
  return TASK_DUE_GROUPS.reduce((sum, group) => sum + (counts[group] ?? 0), 0);
}

function totalStatus(counts: Record<string, number>): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}

describe("listWorkspaceTaskGroupsByDue and listTaskDueGroupPage", () => {
  it("counts root tasks per due bucket in São Paulo time matching the status grouping", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const umbrellaType = await createActivityType({
      name: fx.name("Campanha"),
      area: "management",
      isUmbrella: true,
    });

    const late = await insertTaskRow({ clientId: client.id, title: "Atrasada", status: "todo", dueAt: DUE_LATE });
    const lateChild = await insertTaskRow({
      clientId: client.id,
      parentId: late.id,
      title: "Filha da atrasada",
      status: "todo",
      dueAt: DUE_TODAY,
    });
    const today = await insertTaskRow({
      clientId: client.id,
      title: "Hoje",
      status: "in_progress",
      dueAt: DUE_TODAY,
    });
    const saturday = await insertTaskRow({
      clientId: client.id,
      title: "Sábado",
      status: "not_started",
      dueAt: DUE_SATURDAY,
    });
    const sunday = await insertTaskRow({
      clientId: client.id,
      title: "Domingo",
      status: "not_started",
      dueAt: DUE_SUNDAY,
    });
    const later = await insertTaskRow({ clientId: client.id, title: "Depois", status: "todo", dueAt: DUE_LATER });
    const noDue = await insertTaskRow({ clientId: client.id, title: "Sem prazo", status: "todo", dueAt: null });
    const donePlain = await insertTaskRow({
      clientId: client.id,
      title: "Concluída",
      status: "done",
      dueAt: DUE_LATE,
    });
    const umbrellaDone = await insertTaskRow({
      clientId: client.id,
      title: "Campanha concluída",
      status: "done",
      activityTypeId: umbrellaType.id,
      dueAt: DUE_TODAY,
    });
    await insertTaskRow({
      clientId: client.id,
      parentId: umbrellaDone.id,
      title: "Entrega concluída",
      status: "done",
    });
    const umbrellaOpen = await insertTaskRow({
      clientId: client.id,
      title: "Campanha aberta",
      status: "done",
      activityTypeId: umbrellaType.id,
      dueAt: DUE_TODAY,
    });
    await insertTaskRow({
      clientId: client.id,
      parentId: umbrellaOpen.id,
      title: "Entrega a fazer",
      status: "todo",
    });

    const due = await listWorkspaceTaskGroupsByDue({ clientId: client.id }, {}, NOW);
    const status = await listWorkspaceTaskGroups({ clientId: client.id });
    expect(due.dueCounts).toEqual({ late: 1, today: 2, week: 2, later: 1, no_due: 1, done: 2 });
    expect(due.statusCounts).toEqual(status.statusCounts);
    expect(due.statusCounts).toEqual({ not_started: 2, briefing: 0, todo: 4, in_progress: 1, internal_review: 0, client_review: 0, awaiting_client: 0, done: 2 });
    expect(total(due.dueCounts)).toBe(totalStatus(due.statusCounts));
    expect(total(due.dueCounts)).toBe(9);

    // Initial load omits completed rows (they live in the collapsed group at the end) and only lists roots.
    const initialIds = due.tasks.map((task) => task.id).sort();
    expect(initialIds).toEqual([late.id, today.id, saturday.id, sunday.id, later.id, noDue.id, umbrellaOpen.id].sort());
    expect(initialIds).not.toContain(donePlain.id);
    expect(initialIds).not.toContain(umbrellaDone.id);
    expect(initialIds).not.toContain(lateChild.id);
    for (const item of due.tasks) {
      expect(item.detailsLoaded).toBe(false);
      expect("description" in item).toBe(false);
    }
    const openUmbrella = due.tasks.find((task) => task.id === umbrellaOpen.id);
    expect(openUmbrella?.derivedStatus).toBe("todo");
    expect(openUmbrella?.children).toHaveLength(1);

    // Completed tasks are counted but loaded only when the done bucket or the status=done filter asks.
    const donePage = await listTaskDueGroupPage({ clientId: client.id, group: "done" }, NOW);
    expect(donePage.tasks.map((task) => task.id).sort()).toEqual([donePlain.id, umbrellaDone.id].sort());

    const doneFiltered = await listWorkspaceTaskGroupsByDue({ clientId: client.id, status: "done" }, {}, NOW);
    expect(doneFiltered.dueCounts).toEqual({ late: 0, today: 0, week: 0, later: 0, no_due: 0, done: 2 });
    expect(doneFiltered.tasks.map((task) => task.id).sort()).toEqual([donePlain.id, umbrellaDone.id].sort());

    // An open status filter keeps only that status in its due buckets and matches the status grouping.
    const todoDue = await listWorkspaceTaskGroupsByDue({ clientId: client.id, status: "todo" }, {}, NOW);
    const todoStatus = await listWorkspaceTaskGroups({ clientId: client.id, status: "todo" });
    expect(todoDue.dueCounts).toEqual({ late: 1, today: 1, week: 0, later: 1, no_due: 1, done: 0 });
    expect(todoDue.statusCounts).toEqual(todoStatus.statusCounts);
    expect(todoDue.tasks.map((task) => task.id).sort()).toEqual(todoStatus.tasks.map((task) => task.id).sort());
  });

  it("moves a task to another bucket at São Paulo midnight, with a fixed now", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const task = await insertTaskRow({
      clientId: client.id,
      title: "Vence em 18/12",
      status: "todo",
      dueAt: DUE_TODAY,
    });

    // 2026-12-18 23:59 in São Paulo: still today there (already 19/12 in UTC).
    const beforeMidnight = new Date("2026-12-19T02:59:00Z");
    const before = await listWorkspaceTaskGroupsByDue({ clientId: client.id }, {}, beforeMidnight);
    expect(before.dueCounts).toEqual({ late: 0, today: 1, week: 0, later: 0, no_due: 0, done: 0 });
    const beforePage = await listTaskDueGroupPage({ clientId: client.id, group: "today" }, beforeMidnight);
    expect(beforePage.tasks.map((item) => item.id)).toEqual([task.id]);

    // 2026-12-19 00:00 in São Paulo: the same task is now late.
    const atMidnight = new Date("2026-12-19T03:00:00Z");
    const after = await listWorkspaceTaskGroupsByDue({ clientId: client.id }, {}, atMidnight);
    expect(after.dueCounts).toEqual({ late: 1, today: 0, week: 0, later: 0, no_due: 0, done: 0 });
    const afterToday = await listTaskDueGroupPage({ clientId: client.id, group: "today" }, atMidnight);
    expect(afterToday.tasks).toEqual([]);
    const afterLate = await listTaskDueGroupPage({ clientId: client.id, group: "late" }, atMidnight);
    expect(afterLate.tasks.map((item) => item.id)).toEqual([task.id]);
  });

  it("keeps the next week after Sunday and works on a Sunday", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    await insertTaskRow({ clientId: client.id, title: "Segunda", status: "todo", dueAt: DUE_LATER });
    await insertTaskRow({ clientId: client.id, title: "Domingo", status: "todo", dueAt: DUE_SUNDAY });

    const friday = await listWorkspaceTaskGroupsByDue({ clientId: client.id }, {}, NOW);
    expect(friday.dueCounts).toEqual({ late: 0, today: 0, week: 1, later: 1, no_due: 0, done: 0 });

    // Sunday 2026-12-20 10:00 in São Paulo: the Sunday task is today, Monday stays later.
    const sundayNoon = new Date("2026-12-20T13:00:00Z");
    const sunday = await listWorkspaceTaskGroupsByDue({ clientId: client.id }, {}, sundayNoon);
    expect(sunday.dueCounts).toEqual({ late: 0, today: 1, week: 0, later: 1, no_due: 0, done: 0 });
  });

  it("keeps front, search, status and archived-client filters consistent in both groupings", async () => {
    const active = await createClient({ name: fx.name("Ativo"), slug: fx.slug("ativo") });
    const archived = await createClient({ name: fx.name("Arquivado"), slug: fx.slug("arquivado") });
    const front = await createWorkstream({ clientId: active.id, name: "Tráfego" });

    const inFront = await insertTaskRow({
      clientId: active.id,
      workstreamId: front.id,
      title: `${fx.run} Alvo`,
      status: "todo",
      dueAt: DUE_LATE,
    });
    const other = await insertTaskRow({
      clientId: active.id,
      title: `${fx.run} Outra`,
      status: "not_started",
      dueAt: DUE_LATER,
    });
    await insertTaskRow({
      clientId: archived.id,
      title: `${fx.run} Oculta`,
      status: "todo",
      dueAt: DUE_LATE,
    });
    await updateClient(archived.id, { archived: true });

    const byFrontDue = await listWorkspaceTaskGroupsByDue({ clientId: active.id, workstreamId: front.id }, {}, NOW);
    const byFrontStatus = await listWorkspaceTaskGroups({ clientId: active.id, workstreamId: front.id });
    expect(byFrontDue.tasks.map((task) => task.id)).toEqual([inFront.id]);
    expect(byFrontDue.dueCounts).toEqual({ late: 1, today: 0, week: 0, later: 0, no_due: 0, done: 0 });
    expect(byFrontDue.statusCounts).toEqual(byFrontStatus.statusCounts);

    const bySearchDue = await listWorkspaceTaskGroupsByDue({ clientId: active.id, search: fx.run }, {}, NOW);
    const bySearchStatus = await listWorkspaceTaskGroups({ clientId: active.id, search: fx.run });
    expect(bySearchDue.tasks.map((task) => task.id).sort()).toEqual([inFront.id, other.id].sort());
    expect(bySearchDue.dueCounts).toEqual({ late: 1, today: 0, week: 0, later: 1, no_due: 0, done: 0 });
    expect(bySearchDue.statusCounts).toEqual(bySearchStatus.statusCounts);

    const acrossActive = await listWorkspaceTaskGroupsByDue({ search: fx.run }, {}, NOW);
    expect(acrossActive.tasks.map((task) => task.id).sort()).toEqual([inFront.id, other.id].sort());
    expect(acrossActive.dueCounts).toEqual({ late: 1, today: 0, week: 0, later: 1, no_due: 0, done: 0 });
  });

  it("caps each due bucket by limit and pages deterministically with listTaskDueGroupPage", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const created: string[] = [];
    for (let index = 1; index <= 5; index += 1) {
      const row = await insertTaskRow({
        clientId: client.id,
        title: `Item ${index}`,
        status: "todo",
        dueAt: DUE_LATE,
        position: index,
      });
      created.push(row.id);
    }

    const initial = await listWorkspaceTaskGroupsByDue({ clientId: client.id }, { limit: 2 }, NOW);
    expect(initial.dueCounts.late).toBe(5);
    expect(initial.tasks.map((task) => task.id)).toEqual(created.slice(0, 2));

    const page1 = await listTaskDueGroupPage({ clientId: client.id, group: "late", limit: 2, offset: 0 }, NOW);
    expect(page1.hasMore).toBe(true);
    expect(page1.tasks.map((task) => task.id)).toEqual(created.slice(0, 2));

    const page2 = await listTaskDueGroupPage({ clientId: client.id, group: "late", limit: 2, offset: 2 }, NOW);
    expect(page2.hasMore).toBe(true);
    expect(page2.tasks.map((task) => task.id)).toEqual(created.slice(2, 4));

    const page3 = await listTaskDueGroupPage({ clientId: client.id, group: "late", limit: 2, offset: 4 }, NOW);
    expect(page3.hasMore).toBe(false);
    expect(page3.tasks.map((task) => task.id)).toEqual(created.slice(4, 5));
    expect(TASK_GROUP_PAGE_SIZE).toBe(50);
  });

  it("rejects invalid due grouping or pagination inputs strictly", async () => {
    await expect(listWorkspaceTaskGroupsByDue({ unknownKey: "x" }, {}, NOW)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(listWorkspaceTaskGroupsByDue({}, { limit: 0 }, NOW)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(listTaskDueGroupPage({ group: "invalid" }, NOW)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(listTaskDueGroupPage({}, NOW)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(listTaskDueGroupPage({ group: "late", status: "blocked" }, NOW)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(listTaskDueGroupPage({ group: "late", offset: -1 }, NOW)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(listTaskDueGroupPage({ group: "late", limit: 101 }, NOW)).rejects.toMatchObject({
      code: "invalid_input",
    });
  });
});

describe("getWorkspaceProps due grouping", () => {
  it("serves due tasks and counts for ?grupo=prazo and keeps the default status view intact", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const today = toAgentDayKey(new Date());
    const dueToday = await insertTaskRow({
      clientId: client.id,
      title: "Vence hoje",
      dueAt: `${today}T12:00:00.000Z`,
    });

    const dueProps = await getWorkspaceProps({ grupo: "prazo", cliente: client.slug });
    expect(dueProps.filter.groupBy).toBe("due");
    expect(dueProps.tasks.map((task) => task.id)).toEqual([dueToday.id]);
    expect(dueProps.statusCounts.not_started).toBe(1);
    expect(dueProps.dueCounts?.late ?? 0).toBe(0);
    expect(dueProps.dueCounts?.today).toBe(1);

    const defaultProps = await getWorkspaceProps({ cliente: client.slug });
    expect(defaultProps.filter.groupBy).toBeUndefined();
    expect(defaultProps.dueCounts).toBeUndefined();
    expect(defaultProps.tasks.map((task) => task.id)).toEqual([dueToday.id]);
  });
});
