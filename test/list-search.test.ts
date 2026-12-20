import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { closeSharedDb, getDb } from "@/db/client";
import {
  createClient,
  createWorkstream,
  getTask,
  listTaskDueGroupPage,
  listTaskGroupPage,
  listWorkspaceTaskGroups,
  listWorkspaceTaskGroupsByDue,
  searchTasksForPalette,
  updateClient,
  updateTask,
  type TaskListItem,
} from "@/data";
import { createFixtures, insertTaskRow } from "./fixtures";

const fx = createFixtures();

afterEach(() => fx.cleanup());
afterAll(() => closeSharedDb());

async function newClient(label = "Cliente") {
  return createClient({ name: fx.name(label), slug: fx.slug() });
}

/** Root, delivery and step, the deepest tree the product allows. */
async function newTree(clientId: string, label: string, workstreamId: string | null = null) {
  const root = await insertTaskRow({ clientId, workstreamId, title: `${label} principal` });
  const child = await insertTaskRow({
    clientId,
    workstreamId,
    parentId: root.id,
    title: `${label} entrega anzol`,
  });
  const grandchild = await insertTaskRow({
    clientId,
    workstreamId,
    parentId: child.id,
    title: `${label} etapa bigorna`,
  });
  return { root, child, grandchild };
}

/** The ids the search marked as the match itself, at any depth. */
function matched(tasks: TaskListItem[]): string[] {
  return tasks.flatMap((task) => [...(task.isSearchMatch ? [task.id] : []), ...matched(task.children)]);
}

/** Both groupings of the list, for the same filter. */
async function search(filter: { clientId: string; search: string; workstreamId?: string; status?: string }) {
  const byStatus = await listWorkspaceTaskGroups(filter);
  const byDue = await listWorkspaceTaskGroupsByDue(filter);
  return { byStatus, byDue };
}

describe("list search", () => {
  it("finds a child and a grandchild by title and by code, showing the root that holds them", async () => {
    const client = await newClient();
    const { root, child, grandchild } = await newTree(client.id, fx.run);

    for (const [term, hit] of [
      [`${fx.run} entrega anzol`, child.id],
      [child.code, child.id],
      [`${fx.run} etapa bigorna`, grandchild.id],
      [grandchild.code.toLowerCase(), grandchild.id],
    ]) {
      const { byStatus, byDue } = await search({ clientId: client.id, search: term });
      expect(byStatus.tasks.map((task) => task.id), term).toEqual([root.id]);
      expect(byDue.tasks.map((task) => task.id), term).toEqual([root.id]);
      expect(matched(byStatus.tasks), term).toEqual([hit]);
      expect(matched(byDue.tasks), term).toEqual([hit]);
    }
  });

  it("counts a root once however many of its descendants match", async () => {
    const client = await newClient();
    const { root } = await newTree(client.id, fx.run);
    await insertTaskRow({ clientId: client.id, parentId: root.id, title: `${fx.run} segunda entrega` });

    const { byStatus, byDue } = await search({ clientId: client.id, search: fx.run });
    expect(byStatus.tasks.map((task) => task.id)).toEqual([root.id]);
    expect(byStatus.statusCounts.not_started).toBe(1);
    expect(byDue.statusCounts.not_started).toBe(1);
    expect(byDue.dueCounts.no_due).toBe(1);
  });

  it("ignores accents and upper case like the command palette, in both directions", async () => {
    const client = await newClient();
    const accented = await insertTaskRow({ clientId: client.id, title: `Relatórios de março ${fx.run}` });
    const plain = await insertTaskRow({ clientId: client.id, title: `Relatorios de marco ${fx.run}` });
    const parent = await insertTaskRow({ clientId: client.id, title: `Mãe ${fx.run}` });
    const child = await insertTaskRow({
      clientId: client.id,
      parentId: parent.id,
      title: `RELATÓRIOS de Março ${fx.run}`,
    });
    const expected = [accented.id, plain.id, child.id].sort();

    for (const term of [`relatorios de marco ${fx.run}`, `RELATÓRIOS DE MARÇO ${fx.run}`]) {
      const { byStatus, byDue } = await search({ clientId: client.id, search: term });
      expect(matched(byStatus.tasks).sort(), term).toEqual(expected);
      expect(matched(byDue.tasks).sort(), term).toEqual(expected);
      expect(byStatus.statusCounts.not_started, term).toBe(3);
      expect((await searchTasksForPalette(term)).map((hit) => hit.id).sort(), term).toEqual(expected);
    }
  });

  it("applies the same folding to the description, on the root and on a child", async () => {
    const client = await newClient();
    const root = await insertTaskRow({ clientId: client.id, title: "Raiz", description: `Revisão ${fx.run}` });
    const parent = await insertTaskRow({ clientId: client.id, title: "Outra raiz" });
    const child = await insertTaskRow({
      clientId: client.id,
      parentId: parent.id,
      title: "Filha",
      description: `REVISAO ${fx.run}`,
    });

    const { byStatus } = await search({ clientId: client.id, search: `revisao ${fx.run}` });
    expect(byStatus.tasks.map((task) => task.id)).toEqual([root.id, parent.id]);
    expect(matched(byStatus.tasks)).toEqual([root.id, child.id]);
  });

  it("keeps LIKE wildcards literal", async () => {
    const client = await newClient();
    const literal = await insertTaskRow({ clientId: client.id, title: `Meta 50%_off ${fx.run}` });
    await insertTaskRow({ clientId: client.id, title: `Meta 500 off ${fx.run}` });

    const { byStatus } = await search({ clientId: client.id, search: `50%_off ${fx.run}` });
    expect(byStatus.tasks.map((task) => task.id)).toEqual([literal.id]);
  });

  it("loads a match that only exists among completed tasks, in both groupings", async () => {
    const client = await newClient();
    const done = await insertTaskRow({ clientId: client.id, title: `Entregue ${fx.run}`, status: "done" });

    const { byStatus, byDue } = await search({ clientId: client.id, search: done.code });
    expect(byStatus.tasks.map((task) => task.id)).toEqual([done.id]);
    expect(byStatus.statusCounts.done).toBe(1);
    expect(byDue.tasks.map((task) => task.id)).toEqual([done.id]);
    expect(byDue.dueCounts.done).toBe(1);

    // Without a search, completed tasks still wait for the group to be opened.
    expect((await listWorkspaceTaskGroups({ clientId: client.id })).tasks).toEqual([]);
    expect((await listWorkspaceTaskGroupsByDue({ clientId: client.id })).tasks).toEqual([]);
  });

  it("pages roots found through a descendant", async () => {
    const client = await newClient();
    const first = await newTree(client.id, fx.run);
    const second = await newTree(client.id, fx.run);
    const filter = { clientId: client.id, search: `${fx.run} etapa bigorna` };

    const initial = await listWorkspaceTaskGroups(filter, { limit: 1 });
    expect(initial.tasks.map((task) => task.id)).toEqual([first.root.id]);
    expect(initial.statusCounts.not_started).toBe(2);

    const status = await listTaskGroupPage({ ...filter, status: "not_started", limit: 1, offset: 1 });
    expect(status.tasks.map((task) => task.id)).toEqual([second.root.id]);
    expect(matched(status.tasks)).toEqual([second.grandchild.id]);

    const due = await listTaskDueGroupPage({ ...filter, group: "no_due", limit: 1, offset: 1 });
    expect(due.tasks.map((task) => task.id)).toEqual([second.root.id]);
    expect(matched(due.tasks)).toEqual([second.grandchild.id]);
  });

  it("never returns a subtask from outside the scope of the list", async () => {
    const mine = await newClient("Meu");
    const other = await newClient("Outro");
    const archived = await newClient("Arquivado");
    const front = await createWorkstream({ clientId: mine.id, name: fx.name("Frente") });
    const inFront = await newTree(mine.id, fx.run, front.id);
    const outOfFront = await newTree(mine.id, fx.run);
    const foreign = await newTree(other.id, fx.run);
    const hidden = await newTree(archived.id, fx.run);
    await updateClient(archived.id, { archived: true });

    // Another client selected: its subtasks stay out, even by exact code.
    const byClient = await search({ clientId: mine.id, search: foreign.child.code });
    expect(byClient.byStatus.tasks).toEqual([]);
    expect(byClient.byDue.tasks).toEqual([]);

    // Another front selected.
    const byFront = await search({ clientId: mine.id, workstreamId: front.id, search: outOfFront.child.code });
    expect(byFront.byStatus.tasks).toEqual([]);
    expect(byFront.byDue.tasks).toEqual([]);
    const inside = await search({ clientId: mine.id, workstreamId: front.id, search: inFront.child.code });
    expect(inside.byStatus.tasks.map((task) => task.id)).toEqual([inFront.root.id]);

    // Archived client, with no client selected.
    for (const node of [hidden.child, hidden.grandchild]) {
      expect((await listWorkspaceTaskGroups({ search: node.code })).tasks.map((task) => task.id)).not.toContain(
        hidden.root.id,
      );
      expect((await listWorkspaceTaskGroupsByDue({ search: node.code })).tasks.map((task) => task.id)).not.toContain(
        hidden.root.id,
      );
    }
    expect((await listWorkspaceTaskGroups({ clientId: archived.id, search: fx.run })).tasks).toEqual([]);
  });

  it.each(["status", "due", "status page", "due page"])(
    "reads the match and the rows from one snapshot, so a rename in between cannot mislabel a row (%s)",
    async (entry) => {
      const client = await newClient();
      const parent = await insertTaskRow({ clientId: client.id, title: `Raiz ${fx.run}` });
      const child = await insertTaskRow({ clientId: client.id, parentId: parent.id, title: `Natal ${fx.run}` });
      const filter = { clientId: client.id, search: `natal ${fx.run}` };

      // Rename the match right before the first query that follows the text comparison.
      const { db } = getDb();
      const real = db.transaction.bind(db);
      let renamed = false;
      const spy = vi.spyOn(db, "transaction").mockImplementation((work, config) => {
        if (!config?.isolationLevel) return real(work, config);
        return real(async (tx) => {
          const execute = tx.execute.bind(tx);
          vi.spyOn(tx, "execute").mockImplementation(((query: Parameters<typeof execute>[0]) => {
            const run = async () => {
              if (!renamed) {
                renamed = true;
                await updateTask(child.id, { title: `Páscoa ${fx.run}` });
              }
              return execute(query);
            };
            return run();
          }) as typeof tx.execute);
          return work(tx);
        }, config);
      });
      try {
        const result =
          entry === "status"
            ? await listWorkspaceTaskGroups(filter)
            : entry === "due"
              ? await listWorkspaceTaskGroupsByDue(filter)
              : entry === "status page"
                ? await listTaskGroupPage({ ...filter, status: "not_started" })
                : await listTaskDueGroupPage({ ...filter, group: "no_due" });
        expect(renamed).toBe(true);
        expect(result.tasks[0].children).toMatchObject([{ title: `Natal ${fx.run}`, isSearchMatch: true }]);
      } finally {
        spy.mockRestore();
      }
    },
  );

  it("still finds a step by its description after only its priority changed, at the save the details carry", async () => {
    const client = await newClient();
    const { child, grandchild } = await newTree(client.id, fx.run);
    await updateTask(grandchild.id, { description: `Páscoa ${fx.run}` });
    const filter = { clientId: client.id, search: `pascoa ${fx.run}` };
    const listed = await search(filter);
    await updateTask(grandchild.id, { priority: "high" });

    const [step] = (await getTask(child.id)).children;
    const read = await search(filter);
    for (const grouping of ["byStatus", "byDue"] as const) {
      const before = listed[grouping].tasks[0].children[0].children[0];
      const after = read[grouping].tasks[0].children[0].children[0];
      // The mark needs the same date in both copies, so the next reading of the list brings it back.
      expect(step.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
      expect(after).toMatchObject({ id: grandchild.id, isSearchMatch: true, updatedAt: step.updatedAt });
    }
  });

  it("marks nothing when there is no search", async () => {
    const client = await newClient();
    await newTree(client.id, fx.run);
    const groups = await listWorkspaceTaskGroups({ clientId: client.id });
    expect(matched(groups.tasks)).toEqual([]);
  });
});
