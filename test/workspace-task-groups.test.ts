import { and, eq, isNull } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { closeSharedDb, getDb } from "@/db/client";
import { tasks } from "@/db/schema";
import {
  TASK_GROUP_PAGE_SIZE,
  TASK_STATUSES,
  createActivityType,
  createClient,
  createTask,
  createWorkstream,
  getTask,
  listTaskGroupPage,
  listWorkspaceTaskGroups,
  updateClient,
  updateTask,
  type TaskStatus,
} from "@/data";
import { createFixtures, insertTaskRow } from "./fixtures";

const fx = createFixtures();

afterEach(() => fx.cleanup());
afterAll(() => closeSharedDb());

async function advanceThrough(taskId: string, path: readonly TaskStatus[]) {
  for (const status of path) {
    await updateTask(taskId, { status });
  }
}

describe("listWorkspaceTaskGroups and listTaskGroupPage", () => {
  it("uses one read-only snapshot per response even without a search", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    await insertTaskRow({ clientId: client.id, title: "Pendente" });
    const transaction = vi.spyOn(getDb().db, "transaction");
    try {
      await listWorkspaceTaskGroups({ clientId: client.id });
      await listTaskGroupPage({ clientId: client.id, status: "not_started" });
      const snapshot = { isolationLevel: "repeatable read", accessMode: "read only" };
      expect(transaction.mock.calls.map(([, config]) => config)).toEqual([snapshot, snapshot]);
    } finally {
      transaction.mockRestore();
    }
  });

  it("matches getTask displayed status for plain and nested umbrella tasks while omitting done rows by default", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const plainType = await createActivityType({ name: fx.name("Design"), area: "creative" });
    const umbrellaType = await createActivityType({
      name: fx.name("Campanha"),
      area: "management",
      isUmbrella: true,
    });

    const plainTodo = await createTask({ clientId: client.id, title: "Simples a fazer", activityTypeId: plainType.id });
    await advanceThrough(plainTodo.id, ["briefing", "todo"]);

    const plainDone = await createTask({ clientId: client.id, title: "Simples concluída", activityTypeId: plainType.id });
    await advanceThrough(plainDone.id, [
      "briefing",
      "todo",
      "in_progress",
      "internal_review",
      "client_review",
      "awaiting_client",
      "done",
    ]);

    // Childless umbrella with contradictory stored "done": derived displayed status must be not_started.
    await insertTaskRow({
      clientId: client.id,
      title: "Guarda-chuva sem filhas",
      status: "done",
      activityTypeId: umbrellaType.id,
    });

    // Mixed umbrella: least advanced child is in_progress.
    const mixedUmbrella = await createTask({
      clientId: client.id,
      title: "Campanha mista",
      activityTypeId: umbrellaType.id,
    });
    const mixedDoing = await createTask({ parentId: mixedUmbrella.id, title: "Entrega fazendo", activityTypeId: plainType.id });
    await advanceThrough(mixedDoing.id, ["briefing", "todo", "in_progress"]);
    const mixedDone = await createTask({ parentId: mixedUmbrella.id, title: "Entrega feita", activityTypeId: plainType.id });
    await advanceThrough(mixedDone.id, [
      "briefing",
      "todo",
      "in_progress",
      "internal_review",
      "client_review",
      "awaiting_client",
      "done",
    ]);

    // All-done umbrella -> displayed status is done.
    const doneUmbrella = await createTask({
      clientId: client.id,
      title: "Campanha concluída",
      activityTypeId: umbrellaType.id,
    });
    const doneChild = await createTask({ parentId: doneUmbrella.id, title: "Entrega única feita", activityTypeId: plainType.id });
    await advanceThrough(doneChild.id, [
      "briefing",
      "todo",
      "in_progress",
      "internal_review",
      "client_review",
      "awaiting_client",
      "done",
    ]);

    // 3-level umbrella with stored "done" on root & delivery, plain "todo" step -> displayed status is todo.
    const deepUmbrella = await insertTaskRow({
      clientId: client.id,
      title: "Campanha profunda",
      status: "done",
      activityTypeId: umbrellaType.id,
    });
    const deepDelivery = await insertTaskRow({
      clientId: client.id,
      parentId: deepUmbrella.id,
      title: "Entrega guarda-chuva",
      status: "done",
      activityTypeId: umbrellaType.id,
    });
    await insertTaskRow({
      clientId: client.id,
      parentId: deepDelivery.id,
      title: "Etapa a fazer",
      status: "todo",
      activityTypeId: plainType.id,
    });

    // 3-level umbrella ending in a childless umbrella grandchild -> derived status is not_started.
    const deepChildlessRoot = await insertTaskRow({
      clientId: client.id,
      title: "Campanha com neta sem filhas",
      status: "done",
      activityTypeId: umbrellaType.id,
    });
    const deepChildlessMid = await insertTaskRow({
      clientId: client.id,
      parentId: deepChildlessRoot.id,
      title: "Entrega guarda-chuva",
      status: "done",
      activityTypeId: umbrellaType.id,
    });
    await insertTaskRow({
      clientId: client.id,
      parentId: deepChildlessMid.id,
      title: "Etapa guarda-chuva sem filhas",
      status: "done",
      activityTypeId: umbrellaType.id,
    });

    const rootRows = await getDb().db.select({ id: tasks.id }).from(tasks)
      .where(and(eq(tasks.clientId, client.id), isNull(tasks.parentId)));
    const fullAll = await Promise.all(rootRows.map((row) => getTask(row.id)));
    const groups = await listWorkspaceTaskGroups({ clientId: client.id });

    // Status counts agree with each root task's displayed status across every pipeline status.
    for (const status of TASK_STATUSES) {
      const expected = fullAll.filter((task) => (task.derivedStatus ?? task.status) === status);
      expect(groups.statusCounts[status]).toBe(expected.length);
      const filtered = await listWorkspaceTaskGroups({ clientId: client.id, status });
      expect(new Set(filtered.tasks.map((task) => task.id))).toEqual(new Set(expected.map((task) => task.id)));
      expect(filtered.statusCounts[status]).toBe(expected.length);
    }

    // Done tasks (plainDone and doneUmbrella) are excluded from the default initial load, while counted in statusCounts.
    expect(groups.statusCounts.done).toBe(2);
    expect(groups.tasks.some((task) => (task.derivedStatus ?? task.status) === "done")).toBe(false);
    const doneFiltered = await listWorkspaceTaskGroups({ clientId: client.id, status: "done" });
    expect(doneFiltered.tasks.map((task) => task.id).sort()).toEqual([plainDone.id, doneUmbrella.id].sort());

    // Lean projection omits editor fields at every tree level.
    for (const item of [...groups.tasks, ...doneFiltered.tasks]) {
      expect(item.detailsLoaded).toBe(false);
      for (const omitted of ["description", "copyUrl", "kvUrl", "creativeUrl", "landingPageUrl", "events"]) {
        expect(omitted in item).toBe(false);
      }
      for (const child of item.children) {
        expect(child.detailsLoaded).toBe(false);
        expect("description" in child).toBe(false);
      }
    }
  });

  it("keeps source in the lean projection for root and child agent tasks", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const parent = await createTask({ clientId: client.id, title: "Do agente", source: "agent" });
    const child = await createTask({ parentId: parent.id, title: "Etapa do agente", source: "agent" });
    const page = await listTaskGroupPage({ clientId: client.id, status: "not_started" });
    const row = page.tasks.find((item) => item.id === parent.id);
    expect(row?.source).toBe("agent");
    expect(row?.children.find((item) => item.id === child.id)?.source).toBe("agent");
  });

  it("matches description search, respects workstream filters and hides archived clients", async () => {
    const active = await createClient({ name: fx.name("Ativo"), slug: fx.slug("ativo") });
    const archived = await createClient({ name: fx.name("Arquivado"), slug: fx.slug("arquivado") });
    const front = await createWorkstream({ clientId: active.id, name: "Tráfego" });
    const secretTerm = `segredo-${fx.run}`;

    const matchedByDescription = await createTask({
      clientId: active.id,
      workstreamId: front.id,
      title: `${fx.run} Visível`,
      description: `Detalhe com ${secretTerm} dentro`,
    });
    const otherFrontTask = await createTask({ clientId: active.id, title: `${fx.run} Sem frente` });
    await createTask({ clientId: archived.id, title: `${fx.run} Oculta` });
    await updateClient(archived.id, { archived: true });

    const bySearch = await listWorkspaceTaskGroups({ clientId: active.id, search: secretTerm });
    expect(bySearch.tasks.map((task) => task.id)).toEqual([matchedByDescription.id]);
    expect(bySearch.statusCounts.not_started).toBe(1);

    const byFront = await listWorkspaceTaskGroups({ clientId: active.id, workstreamId: front.id });
    expect(byFront.tasks.map((task) => task.id)).toEqual([matchedByDescription.id]);
    expect(byFront.tasks.map((task) => task.id)).not.toContain(otherFrontTask.id);

    const acrossActive = await listWorkspaceTaskGroups({ search: fx.run });
    expect(acrossActive.tasks.map((task) => task.id).sort()).toEqual(
      [matchedByDescription.id, otherFrontTask.id].sort(),
    );
  });

  it("caps open groups by limit and pages deterministically with listTaskGroupPage", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const created: string[] = [];
    for (let index = 1; index <= 5; index += 1) {
      const row = await createTask({ clientId: client.id, title: `Item ${index}` });
      created.push(row.id);
    }

    const initial = await listWorkspaceTaskGroups({ clientId: client.id }, { limit: 2 });
    expect(initial.statusCounts.not_started).toBe(5);
    expect(initial.tasks).toHaveLength(2);
    expect(initial.tasks.map((task) => task.id)).toEqual(created.slice(0, 2));

    const page1 = await listTaskGroupPage({ clientId: client.id, status: "not_started", limit: 2, offset: 0 });
    expect(page1.hasMore).toBe(true);
    expect(page1.tasks.map((task) => task.id)).toEqual(created.slice(0, 2));

    const page2 = await listTaskGroupPage({ clientId: client.id, status: "not_started", limit: 2, offset: 2 });
    expect(page2.hasMore).toBe(true);
    expect(page2.tasks.map((task) => task.id)).toEqual(created.slice(2, 4));

    const page3 = await listTaskGroupPage({ clientId: client.id, status: "not_started", limit: 2, offset: 4 });
    expect(page3.hasMore).toBe(false);
    expect(page3.tasks.map((task) => task.id)).toEqual(created.slice(4, 5));

    const [stored] = await getDb().db.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, created[0]));
    expect(stored.id).toBe(created[0]);
    expect(TASK_GROUP_PAGE_SIZE).toBe(50);
  });

  it("rejects invalid filter or pagination inputs strictly", async () => {
    await expect(listWorkspaceTaskGroups({ unknownKey: "x" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(listWorkspaceTaskGroups({}, { limit: 0 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(listTaskGroupPage({ status: "invalid" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(listTaskGroupPage({ status: "done", offset: -1 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(listTaskGroupPage({ status: "done", limit: 101 })).rejects.toMatchObject({ code: "invalid_input" });
  });
});
