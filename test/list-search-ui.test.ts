// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/app/assistant-actions", () => ({ askAction: vi.fn(), newChatAction: vi.fn() }));
const actions = vi.hoisted(() => ({
  getTask: vi.fn(),
  listTaskGroup: vi.fn(),
  listTaskDueGroup: vi.fn(),
}));
vi.mock("@/app/actions", () => ({
  createTaskAction: vi.fn(),
  updateTaskAction: vi.fn(),
  deleteTaskAction: vi.fn(),
  setTaskStatusAction: vi.fn(),
  revertTaskStatusAction: vi.fn(),
  getTaskAction: actions.getTask,
  listTaskEventsAction: vi.fn(async () => ({ ok: true as const, data: { events: [] } })),
  listTaskGroupAction: actions.listTaskGroup,
  listTaskDueGroupAction: actions.listTaskDueGroup,
}));

import { WorkspaceTaskArea } from "@/app/_components/workspace/Workspace";
import type { WorkspaceFilter } from "@/app/workspace-filter";
import {
  TASK_DUE_GROUPS,
  TASK_STATUSES,
  type TaskListItem,
  type TaskStatus,
  type TaskWithDetails,
} from "@/data/types";
import { dueGroupForTask } from "@/app/_components/workspace/dates";
import { client, task as detailedTask } from "./workspace-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  addListener: () => undefined,
  removeListener: () => undefined,
  dispatchEvent: () => false,
})) as typeof window.matchMedia;

const TODAY = "2027-03-10";

let seq = 0;
function item(override: Partial<TaskListItem> = {}): TaskListItem {
  seq += 1;
  return {
    id: `33333333-3333-4333-8333-${String(seq).padStart(12, "0")}`,
    number: 100 + seq,
    code: `IN-${100 + seq}`,
    clientId: client.id,
    assigneeId: null,
    parentId: null,
    activityTypeId: null,
    workstreamId: null,
    title: `Item ${seq}`,
    status: "todo",
    priority: "normal",
    source: "manual",
    dueAt: null,
    position: seq,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    client: { id: client.id, name: client.name, slug: client.slug, healthStatus: "ok" },
    activityType: null,
    workstream: null,
    children: [],
    derivedStatus: null,
    detailsLoaded: false,
    ...override,
  };
}

const EMPTY_FILTER: WorkspaceFilter = {
  clientSlug: null,
  status: null,
  workstreamId: null,
  search: "",
  taskCode: null,
};

let container: HTMLDivElement;
let root: Root;

const page = (tasks: TaskListItem[]) => ({ ok: true as const, data: { tasks, hasMore: false } });

/** What getTaskAction answers for a lean row: the same tree with the editor fields and no search mark. */
function detailed(item: TaskListItem): TaskWithDetails {
  return {
    ...detailedTask,
    id: item.id,
    code: item.code,
    title: item.title,
    status: item.status,
    parentId: item.parentId,
    updatedAt: item.updatedAt,
    children: item.children.map(detailed),
  };
}

beforeEach(() => {
  seq = 0;
  router.refresh.mockReset();
  actions.getTask.mockReset().mockResolvedValue({ ok: false as const, error: "x", fieldErrors: {} });
  actions.listTaskGroup.mockReset().mockResolvedValue(page([]));
  actions.listTaskDueGroup.mockReset().mockResolvedValue(page([]));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(tasks: TaskListItem[], filter: Partial<WorkspaceFilter> = {}, unloadedDone = 0) {
  const current = { ...EMPTY_FILTER, ...filter };
  const statusCounts = Object.fromEntries(TASK_STATUSES.map((status) => [status, 0])) as Record<TaskStatus, number>;
  const dueCounts = Object.fromEntries(TASK_DUE_GROUPS.map((group) => [group, 0])) as Record<string, number>;
  for (const task of tasks) {
    statusCounts[task.status] += 1;
    dueCounts[dueGroupForTask(task, TODAY)] += 1;
  }
  // Completed tasks the server counted and did not send: the group asks for them when it opens.
  statusCounts.done += unloadedDone;
  dueCounts.done += unloadedDone;
  act(() => {
    root.render(
      createElement(WorkspaceTaskArea, {
        clients: [client],
        selectedClient: null,
        pageClientSlug: null,
        workstreams: [],
        tasks,
        statusCounts,
        dueCounts,
        filter: current,
        activityTypes: [],
        today: TODAY,
        hasAnyTasks: tasks.length + unloadedDone > 0,
        hasNarrowingFilter: Boolean(current.search || current.status),
        isNavigating: false,
        isSearching: false,
        onCreateClient: vi.fn(),
        onClearFilters: vi.fn(),
      }),
    );
  });
}

const text = () => container.textContent ?? "";
const buttons = () => [...container.querySelectorAll("button")];

function click(predicate: (button: HTMLButtonElement) => boolean) {
  const button = buttons().find(predicate);
  if (!button) throw new Error("button not found");
  act(() => button.click());
}

function type(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** The text of every row that carries the search mark. */
const markedRows = () =>
  [...container.querySelectorAll("*")]
    .filter((node) => node.childElementCount === 0 && node.textContent === "Corresponde à busca")
    .map((node) => node.parentElement?.textContent ?? "");

const groupTrigger = (label: string) => (button: HTMLButtonElement) =>
  button.hasAttribute("aria-expanded") && (button.textContent ?? "").includes(label);
const isOpen = (label: string) => buttons().find(groupTrigger(label))?.getAttribute("aria-expanded") === "true";

function tree() {
  const grandchild = item({ title: "Etapa bigorna" });
  const child = item({ title: "Entrega anzol", children: [grandchild] });
  const parent = item({ title: "Principal", children: [child] });
  return { parent, child, grandchild };
}

type Tree = ReturnType<typeof tree>;

/** The same tree as the server sends it while searching, with one node marked. */
function marked({ parent, child, grandchild }: Tree, match: "child" | "grandchild") {
  return {
    ...parent,
    children: [
      {
        ...child,
        ...(match === "child" ? { isSearchMatch: true } : {}),
        children: [{ ...grandchild, ...(match === "grandchild" ? { isSearchMatch: true } : {}) }],
      },
    ],
  };
}

const searched = (match: "child" | "grandchild") => [marked(tree(), match)];

/** A tree with real parent links, as the server sends it. */
function linked(): Tree {
  const nodes = tree();
  nodes.child.parentId = nodes.parent.id;
  nodes.grandchild.parentId = nodes.child.id;
  return nodes;
}

const labelled = (prefix: string) => (button: HTMLButtonElement) =>
  (button.getAttribute("aria-label") ?? "").startsWith(prefix);
const settle = () => act(async () => {});
const STALE = "Não foi possível atualizar os detalhes";
const retry = (button: HTMLButtonElement) => (button.textContent ?? "").includes("Tentar de novo");

describe.each(["status", "due"] as const)("search results in the list, grouped by %s", (grouping) => {
  const groupBy = grouping === "due" ? { groupBy: "due" as const } : {};
  const openGroup = grouping === "due" ? "Sem prazo" : "A fazer";
  const doneGroup = grouping === "due" ? "Concluídas" : "Concluído";

  it("opens the path to a matching child and says which one matched", () => {
    render(searched("child"), { search: "anzol", ...groupBy });
    expect(text()).toContain("Principal");
    expect(text()).toContain("Entrega anzol");
    expect(text().match(/Corresponde à busca/g)).toHaveLength(1);
    expect(text()).not.toContain("Etapa bigorna");
  });

  it("opens the path down to a matching grandchild", () => {
    render(searched("grandchild"), { search: "bigorna", ...groupBy });
    expect(text()).toContain("Entrega anzol");
    expect(text()).toContain("Etapa bigorna");
    expect(text().match(/Corresponde à busca/g)).toHaveLength(1);
  });

  it("opens the completed group when the result is there", () => {
    const done = item({ title: "Entregue", status: "done", isSearchMatch: true });
    render([done], { search: "entregue", ...groupBy });
    expect(isOpen(doneGroup)).toBe(true);
    expect(buttons().some((button) => button.getAttribute("aria-label")?.startsWith("Editar tarefa IN-"))).toBe(true);
  });

  it("restores the expansion the person had after the search is cleared", () => {
    const nodes = tree();
    const done = item({ title: "Entregue", status: "done" });
    render([nodes.parent], { ...groupBy });
    click((button) => /^Mostrar filha/.test(button.textContent ?? ""));
    expect(text()).toContain("Entrega anzol");

    // The same tasks come back marked: hiding them inside the search stays inside the search.
    render([marked(nodes, "child"), { ...done, isSearchMatch: true }], { search: "anzol", ...groupBy });
    expect(isOpen(doneGroup)).toBe(true);
    click((button) => /^Ocultar filha/.test(button.textContent ?? ""));
    expect(text()).not.toContain("Entrega anzol");
    render([nodes.parent], { ...groupBy });
    expect(text()).toContain("Entrega anzol");

    click(groupTrigger(openGroup));
    render([marked(nodes, "child")], { search: "anzol", ...groupBy });
    expect(isOpen(openGroup)).toBe(true);
    // A search with no result at all replaces the list and must not forget the preference either.
    render([], { search: "nada", ...groupBy });
    render([nodes.parent], { ...groupBy });
    expect(isOpen(openGroup)).toBe(false);
    click(groupTrigger(openGroup));
    expect(text()).toContain("Entrega anzol");
  });

  it.each(["with a result", "with no result"])(
    "loads the completed rows again when the open group comes back after a search %s",
    async (kind) => {
      const open = item({ title: "Aberta" });
      const done = item({ title: "Entregue", status: "done" });
      const load = grouping === "due" ? actions.listTaskDueGroup : actions.listTaskGroup;
      load.mockResolvedValue(page([done]));

      render([open], { ...groupBy }, 1);
      click(groupTrigger(doneGroup));
      await settle();
      expect(text()).toContain("Entregue");
      expect(load).toHaveBeenCalledTimes(1);

      render(kind === "with a result" ? [{ ...done, isSearchMatch: true }] : [], { search: "entregue", ...groupBy });
      await settle();
      render([open], { ...groupBy }, 1);
      await settle();
      expect(isOpen(doneGroup)).toBe(true);
      expect(text()).toContain("Entregue");
      expect(text()).not.toContain("Nenhuma tarefa neste grupo");
      expect(load).toHaveBeenCalledTimes(2);
    },
  );

  it("asks once for the completed rows while the request is in flight", async () => {
    const open = item({ title: "Aberta" });
    const load = grouping === "due" ? actions.listTaskDueGroup : actions.listTaskGroup;
    load.mockReturnValue(new Promise(() => {}));
    render([open], { ...groupBy }, 1);
    click(groupTrigger(doneGroup));
    click(groupTrigger(doneGroup));
    click(groupTrigger(doneGroup));
    await settle();
    render([open], { search: "nada", ...groupBy });
    render([open], { ...groupBy }, 1);
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(text()).toContain("Carregando tarefas…");
    click(groupTrigger(doneGroup));
    click(groupTrigger(doneGroup));
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not offer to add a step under the matching grandchild", async () => {
    const nodes = linked();
    actions.getTask.mockResolvedValue({ ok: true as const, data: detailed(nodes.grandchild) });
    render([marked(nodes, "grandchild")], { search: "bigorna", ...groupBy });
    click(labelled(`Editar subtarefa ${nodes.grandchild.code}`));
    await settle();
    expect(text()).toContain("Atividade");
    expect(container.querySelector('input[placeholder^="Adicionar"]')).toBeNull();
  });

  it("tries the completed rows again when the group is reopened after an empty page", async () => {
    const open = item({ title: "Aberta" });
    const done = item({ title: "Entregue", status: "done" });
    const load = grouping === "due" ? actions.listTaskDueGroup : actions.listTaskGroup;
    load.mockResolvedValueOnce(page([])).mockResolvedValue(page([done]));

    render([open], { ...groupBy }, 1);
    click(groupTrigger(doneGroup));
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    click(groupTrigger(doneGroup));
    click(groupTrigger(doneGroup));
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(text()).toContain("Entregue");
  });

  describe.each(["delivery", "root"] as const)("with the %s editor open when a title below it is saved", (opened) => {
    /** The lean tree before and after the save, and what the editor loads for each. */
    function renamed() {
      const before = linked();
      const target = opened === "delivery" ? before.grandchild : before.child;
      target.title = "Natal";
      const after = structuredClone(before);
      const saved = opened === "delivery" ? after.grandchild : after.child;
      saved.title = "Páscoa";
      saved.updatedAt = new Date("2027-02-02T12:00:00.000Z");
      const edited = (nodes: Tree) => (opened === "delivery" ? nodes.child : nodes.parent);
      const results = marked(after, opened === "delivery" ? "grandchild" : "child");
      return { before, after, edited, results };
    }

    async function openEditor({ before, edited }: ReturnType<typeof renamed>) {
      actions.getTask.mockResolvedValue({ ok: true as const, data: detailed(edited(before)) });
      render([before.parent], { ...groupBy });
      if (opened === "delivery") {
        click((button) => /^Mostrar filha/.test(button.textContent ?? ""));
        click(labelled(`Editar subtarefa ${before.child.code}`));
      } else {
        click(labelled(`Editar tarefa ${before.parent.code}`));
      }
      await settle();
      expect(text()).toContain("Natal");
    }

    it("shows the saved title next to the mark and keeps what was being typed", async () => {
      const scenario = renamed();
      await openEditor(scenario);
      const draft = () =>
        [...container.querySelectorAll("input")].find((input) =>
          [scenario.edited(scenario.before).title, "Rascunho"].includes(input.value),
        );
      type(draft()!, "Rascunho");

      actions.getTask.mockResolvedValue({ ok: true as const, data: detailed(scenario.edited(scenario.after)) });
      render([scenario.results], { search: "pascoa", ...groupBy });
      await settle();
      expect(text()).not.toContain("Natal");
      // The delivery editor hides its step from the row; the root editor shows the child beside the row list.
      expect(markedRows()).toHaveLength(opened === "delivery" ? 1 : 2);
      expect(markedRows().every((row) => row.includes("Páscoa"))).toBe(true);
      expect(draft()?.value).toBe("Rascunho");
    });

    it("does not mark the old title when the new details cannot be loaded", async () => {
      const scenario = renamed();
      await openEditor(scenario);

      actions.getTask.mockResolvedValue({ ok: false as const, error: "x", fieldErrors: {} });
      render([scenario.results], { search: "pascoa", ...groupBy });
      await settle();
      expect(text()).toContain("Natal");
      expect(markedRows().filter((row) => row.includes("Natal"))).toEqual([]);
    });

    it.each(["is refused", "never arrives"])(
      "says the details are old when the new reading %s, and trying again brings the saved title",
      async (failure) => {
        const scenario = renamed();
        await openEditor(scenario);
        const before = scenario.edited(scenario.before).title;
        const draft = () =>
          [...container.querySelectorAll("input")].find((input) => [before, "Rascunho"].includes(input.value));
        type(draft()!, "Rascunho");
        const input = draft();

        if (failure === "is refused") actions.getTask.mockResolvedValue({ ok: false as const, error: "x", fieldErrors: {} });
        else actions.getTask.mockRejectedValue(new Error("offline"));
        render([scenario.results], { search: "pascoa", ...groupBy });
        await settle();
        expect(text()).toContain(STALE);
        expect(router.refresh).not.toHaveBeenCalled();

        // A refined search finds the same save, so nothing but the person asks for the details again.
        render([scenario.results], { search: "pasc", ...groupBy });
        await settle();
        expect(actions.getTask).toHaveBeenCalledTimes(2);
        expect(text()).toContain(STALE);
        click(retry);
        await settle();
        expect(actions.getTask).toHaveBeenCalledTimes(3);
        expect(text()).toContain(STALE);

        actions.getTask.mockResolvedValue({ ok: true as const, data: detailed(scenario.edited(scenario.after)) });
        click(retry);
        await settle();
        expect(text()).not.toContain(STALE);
        expect(buttons().some(retry)).toBe(false);
        expect(text()).not.toContain("Natal");
        expect(markedRows()).toHaveLength(opened === "delivery" ? 1 : 2);
        expect(markedRows().every((row) => row.includes("Páscoa"))).toBe(true);
        // The notice came and went around the same editor: what was typed and where the person was stay.
        expect(draft()?.value).toBe("Rascunho");
        expect(draft()).toBe(input);
      },
    );
  });

  it("follows a renamed step inside the delivery opened from the main task's editor", async () => {
    const before = linked();
    before.grandchild.title = "Natal";
    const after = structuredClone(before);
    after.grandchild.title = "Páscoa";
    after.grandchild.updatedAt = new Date("2027-02-02T12:00:00.000Z");
    actions.getTask.mockResolvedValue({ ok: true as const, data: detailed(before.parent) });
    render([before.parent], { ...groupBy });
    click(labelled(`Editar tarefa ${before.parent.code}`));
    await settle();
    click(labelled(`Editar subtarefa ${before.child.code}`));
    await settle();
    expect(text()).toContain("Natal");

    actions.getTask.mockResolvedValue({ ok: true as const, data: detailed(after.parent) });
    render([marked(after, "grandchild")], { search: "pascoa", ...groupBy });
    await settle();
    expect(actions.getTask).toHaveBeenCalledTimes(2);
    expect(text()).not.toContain("Natal");
    // Once in the row's own list and once inside the two open editors.
    expect(markedRows()).toHaveLength(2);
    expect(markedRows().every((row) => row.includes("Páscoa"))).toBe(true);
  });

  describe("with details newer than the list", () => {
    /** The step matches by its description; someone else then changes only its priority. */
    function reprioritized() {
      const listed = linked();
      const saved = structuredClone(listed);
      saved.grandchild.priority = "high";
      saved.grandchild.updatedAt = new Date("2027-02-02T12:00:00.000Z");
      return { listed, saved };
    }

    it("asks for the list once and keeps the mark when it arrives", async () => {
      const { listed, saved } = reprioritized();
      actions.getTask.mockResolvedValue({ ok: true as const, data: detailed(saved.child) });
      render([marked(listed, "grandchild")], { search: "pascoa", ...groupBy });
      expect(markedRows()).toHaveLength(1);
      click(labelled(`Editar subtarefa ${listed.child.code}`));
      await settle();
      expect(router.refresh).toHaveBeenCalledTimes(1);

      // The list comes back changed, so the details are read again, but still behind on the step: the same
      // difference does not ask twice.
      const behind = structuredClone(listed);
      behind.child.updatedAt = new Date("2027-02-01T12:00:00.000Z");
      render([marked(behind, "grandchild")], { search: "pascoa", ...groupBy });
      await settle();
      expect(actions.getTask).toHaveBeenCalledTimes(2);
      expect(router.refresh).toHaveBeenCalledTimes(1);

      render([marked(saved, "grandchild")], { search: "pascoa", ...groupBy });
      await settle();
      expect(markedRows()).toEqual([expect.stringContaining(saved.grandchild.title)]);
      expect(router.refresh).toHaveBeenCalledTimes(1);

      // A later save seen first by the details is another difference.
      const later = structuredClone(saved);
      later.grandchild.updatedAt = new Date("2027-02-03T12:00:00.000Z");
      const newest = structuredClone(later);
      newest.grandchild.updatedAt = new Date("2027-02-04T12:00:00.000Z");
      actions.getTask.mockResolvedValue({ ok: true as const, data: detailed(newest.child) });
      render([marked(later, "grandchild")], { search: "pascoa", ...groupBy });
      await settle();
      expect(router.refresh).toHaveBeenCalledTimes(2);
    });

    it("does not ask for the list when only the details are behind or both agree", async () => {
      const { listed, saved } = reprioritized();
      actions.getTask.mockResolvedValue({ ok: true as const, data: detailed(listed.child) });
      render([marked(listed, "grandchild")], { search: "pascoa", ...groupBy });
      click(labelled(`Editar subtarefa ${listed.child.code}`));
      await settle();
      expect(router.refresh).not.toHaveBeenCalled();

      // The list moves first: the details are on their way, and asking for the list would be useless.
      let answer: (value: unknown) => void = () => {};
      actions.getTask.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      render([marked(saved, "grandchild")], { search: "pascoa", ...groupBy });
      await settle();
      expect(router.refresh).not.toHaveBeenCalled();
      await act(async () => answer({ ok: true as const, data: detailed(saved.child) }));
      expect(router.refresh).not.toHaveBeenCalled();
      expect(markedRows()).toHaveLength(1);
    });
  });

  it.each(["before", "after"])("says which step matched when the delivery is opened %s the search", async (when) => {
    const nodes = linked();
    actions.getTask.mockResolvedValue({ ok: true as const, data: detailed(nodes.child) });
    const open = () => click(labelled(`Editar subtarefa ${nodes.child.code}`));
    if (when === "before") {
      render([nodes.parent], { ...groupBy });
      click((button) => /^Mostrar filha/.test(button.textContent ?? ""));
      open();
      await settle();
    }
    render([marked(nodes, "grandchild")], { search: "bigorna", ...groupBy });
    if (when === "after") open();
    await settle();
    expect(text().match(/Corresponde à busca/g)).toHaveLength(1);
    expect(text().match(/Etapa bigorna/g)).toHaveLength(1);
  });
});
