// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/app/assistant-actions", () => ({ askAction: vi.fn(), newChatAction: vi.fn() }));
vi.mock("@/app/actions", () => ({
  createTaskAction: vi.fn(),
  updateTaskAction: vi.fn(),
  deleteTaskAction: vi.fn(),
  setTaskStatusAction: vi.fn(),
  revertTaskStatusAction: vi.fn(),
  getTaskAction: vi.fn(async () => ({ ok: false as const, error: "x", fieldErrors: {} })),
  listTaskEventsAction: vi.fn(async () => ({ ok: true as const, data: { events: [] } })),
  listTaskGroupAction: vi.fn(async () => ({ ok: true as const, data: { tasks: [], hasMore: false } })),
  listTaskDueGroupAction: vi.fn(async () => ({ ok: true as const, data: { tasks: [], hasMore: false } })),
}));

import { WorkspaceTaskArea } from "@/app/_components/workspace/Workspace";
import type { WorkspaceFilter } from "@/app/workspace-filter";
import { TASK_DUE_GROUPS, TASK_STATUSES, type TaskListItem, type TaskStatus } from "@/data/types";
import { dueGroupForTask } from "@/app/_components/workspace/dates";
import { client } from "./workspace-helpers";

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

beforeEach(() => {
  seq = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(tasks: TaskListItem[], filter: Partial<WorkspaceFilter> = {}) {
  const current = { ...EMPTY_FILTER, ...filter };
  const statusCounts = Object.fromEntries(TASK_STATUSES.map((status) => [status, 0])) as Record<TaskStatus, number>;
  const dueCounts = Object.fromEntries(TASK_DUE_GROUPS.map((group) => [group, 0])) as Record<string, number>;
  for (const task of tasks) {
    statusCounts[task.status] += 1;
    dueCounts[dueGroupForTask(task, TODAY)] += 1;
  }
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
        hasAnyTasks: tasks.length > 0,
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

const groupTrigger = (label: string) => (button: HTMLButtonElement) =>
  button.hasAttribute("aria-expanded") && (button.textContent ?? "").includes(label);
const isOpen = (label: string) => buttons().find(groupTrigger(label))?.getAttribute("aria-expanded") === "true";

function tree() {
  const grandchild = item({ title: "Etapa bigorna" });
  const child = item({ title: "Entrega anzol", children: [grandchild] });
  const parent = item({ title: "Principal", children: [child] });
  return { parent, child, grandchild };
}

/** The same tree as the server sends it while searching, with one node marked. */
function searched(match: "child" | "grandchild") {
  const { parent, child, grandchild } = tree();
  if (match === "child") child.isSearchMatch = true;
  else grandchild.isSearchMatch = true;
  return [parent];
}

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
    const plain = tree();
    const done = item({ title: "Entregue", status: "done" });
    render([plain.parent], { ...groupBy });
    click(groupTrigger(openGroup));
    expect(isOpen(openGroup)).toBe(false);

    render([...searched("child"), { ...done, isSearchMatch: true }], { search: "anzol", ...groupBy });
    expect(isOpen(openGroup)).toBe(true);
    expect(isOpen(doneGroup)).toBe(true);
    // Toggling inside the search stays inside the search.
    click((button) => /^Ocultar filha/.test(button.textContent ?? ""));
    expect(text()).not.toContain("Entrega anzol");

    // A search with no result at all replaces the list and must not forget the preference either.
    render([], { search: "nada", ...groupBy });
    render([plain.parent], { ...groupBy });
    expect(isOpen(openGroup)).toBe(false);
    click(groupTrigger(openGroup));
    expect(text()).not.toContain("Entrega anzol");
  });
});
