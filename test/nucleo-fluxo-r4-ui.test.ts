// @vitest-environment happy-dom
// Round-4 reproductions of review-nucleo-fluxo-r3 (interface): each reproduction fails on the round-3
// head (ad02cb0) and passes once the finding is fixed. The controls pass before and after.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { taskEditorVersion } from "@/task-editor-version";
import type { TaskEventsPage } from "@/data/task-events";
import type { TaskEventWithAuthor } from "@/data/types";

type EventsResult = { ok: true; data: TaskEventsPage };

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const listTaskEventsAction = vi.fn(
  async (..._call: [taskId: string, cursor?: string, limit?: number]): Promise<EventsResult> => {
    void _call;
    return { ok: true, data: { events: [] } };
  },
);
const updateTaskAction = vi.fn(
  async (..._call: [taskId: string, changes: unknown]): Promise<{ ok: true; data: Record<string, never> }> => {
    void _call;
    return { ok: true, data: {} };
  },
);

vi.mock("@/app/actions", () => ({
  updateTaskAction: (...args: [string, unknown]) => updateTaskAction(...args),
  deleteTaskAction: async () => ({ ok: true, data: null }),
  createTaskAction: async () => ({ ok: true, data: {} }),
  setTaskStatusAction: async () => ({ ok: true, data: {} }),
  listTaskEventsAction: (...args: [string, string?, number?]) => listTaskEventsAction(...args),
}));

import { TaskEditor } from "@/app/_components/workspace/TaskEditor";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import type { ActivityType, TaskWithDetails } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  listTaskEventsAction.mockReset();
  listTaskEventsAction.mockImplementation(async () => ({ ok: true, data: { events: [] } }));
  updateTaskAction.mockReset();
  updateTaskAction.mockImplementation(async () => ({ ok: true, data: {} }));
  clearAllEditorDrafts();
});

function activityType(override: Partial<ActivityType> = {}): ActivityType {
  return {
    id: "type-id",
    name: "Design",
    area: "creative",
    skipsInternalReview: false,
    isUmbrella: false,
    position: 0,
    archivedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    ...override,
  };
}

let taskSequence = 0;
function task(override: Partial<TaskWithDetails> = {}): TaskWithDetails {
  taskSequence += 1;
  return {
    id: `task-id-${taskSequence}`,
    number: 100 + taskSequence,
    code: `IN-${100 + taskSequence}`,
    clientId: "client-id",
    assigneeId: null,
    parentId: null,
    activityTypeId: null,
    workstreamId: null,
    title: "Tarefa",
    description: null,
    status: "todo",
    priority: "normal",
    source: "manual",
    dueAt: null,
    copyUrl: null,
    kvUrl: null,
    creativeUrl: null,
    landingPageUrl: null,
    position: 0,
    externalRef: null,
    externalSyncedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    client: { id: "client-id", name: "Loja Vento Sul", slug: "loja-vento-sul", healthStatus: "ok" },
    activityType: null,
    workstream: null,
    children: [],
    derivedStatus: null,
    events: [],
    ...override,
  };
}

function event(n: number): TaskEventWithAuthor {
  return {
    id: `event-${n}`,
    taskId: "race-task",
    actorType: "system",
    actorUserId: null,
    actorLabel: "Sistema",
    kind: "field_changed",
    from: null,
    to: { field: `evento${n}` },
    fromPosition: null,
    createdAt: new Date(`2027-01-10T12:0${n}:00.000Z`),
    author: null,
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function mounted(element: React.ReactElement): Promise<{
  container: HTMLElement;
  root: Root;
  cleanup: () => Promise<void>;
}> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  return {
    container,
    root,
    cleanup: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    if (setter) setter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  await act(async () => {});
}

function editorElement(current: TaskWithDetails, types: ActivityType[] = []) {
  return createElement(TaskEditor, {
    today: "2026-12-18",
    task: current,
    activityTypes: types,
    workstreams: [],
    clients: [],
    depth: 0,
    onClose: () => {},
  });
}

function saveButton(container: HTMLElement): HTMLElement {
  const found = [...container.querySelectorAll("button")].find((button) => button.textContent === "Salvar");
  if (!found) throw new Error("save button not found");
  return found;
}

function showMoreButton(container: HTMLElement): HTMLElement | undefined {
  return [...container.querySelectorAll("button")].find((button) => button.textContent === "Mostrar mais");
}

/** The activity rows on screen, newest first, by their event number. */
function visibleEvents(container: HTMLElement): number[] {
  return [...(container.textContent ?? "").matchAll(/evento(\d+) alterado/g)].map((match) => Number(match[1]));
}

function titleInputOf(container: HTMLElement, value: string): HTMLInputElement {
  const found = [...container.querySelectorAll("input")].find((input) => input.value === value);
  if (!found) throw new Error(`title input with value ${value} not found`);
  return found;
}

function fieldOf(container: HTMLElement, label: string): Element {
  for (const box of container.querySelectorAll('[role="combobox"]')) {
    const field = box.closest(".astryx-field");
    if (field?.querySelector("label")?.textContent === label) return field;
  }
  throw new Error(`selector ${label} not found`);
}

/** What a selector currently shows (its combobox button text). */
function selectorText(container: HTMLElement, label: string): string {
  const box = fieldOf(container, label).querySelector('[role="combobox"]');
  return box?.textContent ?? "";
}

async function clickOption(container: HTMLElement, label: string, text: string): Promise<void> {
  const option = [...fieldOf(container, label).querySelectorAll('[role="option"]')].find(
    (candidate) => candidate.textContent === text,
  );
  if (!option) throw new Error(`option ${text} of ${label} not found`);
  await click(option as HTMLElement);
}

describe("r4 item 1: Mostrar mais while the activity reloads after a save", () => {
  it("does not skip an event when Mostrar mais is clicked during the reload", async () => {
    const reload = deferred<EventsResult>();
    const stalePage = deferred<EventsResult>();
    let firstPageCalls = 0;
    listTaskEventsAction.mockImplementation(async (_taskId: string, cursor?: string) => {
      if (cursor === undefined) {
        firstPageCalls += 1;
        if (firstPageCalls === 1) return { ok: true, data: { events: [7, 6, 5, 4, 3].map(event) } };
        return reload.promise;
      }
      if (cursor === "event-3") return stalePage.promise;
      if (cursor === "event-4") return { ok: true, data: { events: [3, 2, 1].map(event) } };
      return { ok: true, data: { events: [] } };
    });

    const before = task({ id: "race-task", title: "Antes" });
    const { container, root, cleanup } = await mounted(editorElement(before));
    try {
      await act(async () => {});
      expect(visibleEvents(container)).toEqual([7, 6, 5, 4, 3]);
      expect(showMoreButton(container)).toBeDefined();

      // Save a new title: the save writes event 8 and the activity starts reloading its first page.
      await typeInto(titleInputOf(container, "Antes"), "Depois");
      await click(saveButton(container));
      expect(updateTaskAction).toHaveBeenCalledTimes(1);
      const after = { ...before, title: "Depois", updatedAt: new Date(before.updatedAt.getTime() + 1000) };
      await act(async () => root.render(editorElement(after)));
      expect(firstPageCalls).toBe(2);

      // The race: click Mostrar mais before the reload answers, if the old page still offers it.
      const duringReload = showMoreButton(container);
      if (duringReload) await click(duringReload);

      // Both answers arrive in request order: first the reloaded page, then the stale page.
      await act(async () => {
        reload.resolve({ ok: true, data: { events: [8, 7, 6, 5, 4].map(event) } });
      });
      await act(async () => {
        stalePage.resolve({ ok: true, data: { events: [2, 1].map(event) } });
      });
      await act(async () => {});

      // Event 3 must still be reachable: the reloaded page is on screen and Mostrar mais continues from it.
      expect(visibleEvents(container)).toEqual([8, 7, 6, 5, 4]);
      const more = showMoreButton(container);
      if (!more) throw new Error("Mostrar mais button not found after the reload");
      await click(more);
      expect(listTaskEventsAction).toHaveBeenLastCalledWith("race-task", "event-4", 5);
      expect(visibleEvents(container)).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
    } finally {
      await cleanup();
    }
  });

  it("control: Mostrar mais without a reload loads the next page", async () => {
    router.refresh.mockClear();
    const current = task({ id: "race-task", title: "Antes" });
    const version = taskEditorVersion(current.updatedAt, null, false, []);
    listTaskEventsAction.mockImplementation(async (_taskId: string, cursor?: string) => {
      if (cursor === undefined) return { ok: true, data: { events: [7, 6, 5, 4, 3].map(event), version } };
      if (cursor === "event-3") return { ok: true, data: { events: [2, 1].map(event) } };
      return { ok: true, data: { events: [] } };
    });

    const { container, cleanup } = await mounted(editorElement(current));
    try {
      await act(async () => {});
      expect(visibleEvents(container)).toEqual([7, 6, 5, 4, 3]);
      const more = showMoreButton(container);
      if (!more) throw new Error("Mostrar mais button not found");
      await click(more);
      expect(visibleEvents(container)).toEqual([7, 6, 5, 4, 3, 2, 1]);
      expect(showMoreButton(container)).toBeUndefined();
      expect(router.refresh).not.toHaveBeenCalled();
    } finally {
      await cleanup();
    }
  });
});

describe("r4 item 2: Salvar sends the status the selector shows", () => {
  function briefingWithType(): TaskWithDetails {
    return task({
      id: "briefing-task",
      status: "briefing",
      activityTypeId: "type-id",
      activityType: {
        id: "type-id",
        name: "Design",
        area: "creative",
        skipsInternalReview: false,
        isUmbrella: false,
      },
    });
  }

  function briefingClearedByOther(): TaskWithDetails {
    return task({
      id: "briefing-task",
      status: "briefing",
      activityTypeId: null,
      activityType: null,
      updatedAt: new Date("2027-01-10T12:05:00.000Z"),
    });
  }

  it("does not send A fazer after another person clears the type", async () => {
    const { container, root, cleanup } = await mounted(editorElement(briefingWithType(), [activityType()]));
    try {
      await clickOption(container, "Status", "A fazer");
      expect(selectorText(container, "Status")).toBe("A fazer");

      // Another person clears the type; the editor receives the refreshed task.
      await act(async () => {
        root.render(editorElement(briefingClearedByOther(), [activityType()]));
      });
      await act(async () => {});
      expect(selectorText(container, "Status")).toBe("Briefing");

      await typeInto(titleInputOf(container, "Tarefa"), "Título novo");
      await click(saveButton(container));
      expect(updateTaskAction).toHaveBeenCalledTimes(1);
      const changes = updateTaskAction.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(changes.title).toBe("Título novo");
      expect(changes).not.toHaveProperty("status");
    } finally {
      await cleanup();
    }
  });

  it("does not send A fazer when a restored draft meets a task whose type was cleared", async () => {
    const first = await mounted(editorElement(briefingWithType(), [activityType()]));
    await clickOption(first.container, "Status", "A fazer");
    expect(selectorText(first.container, "Status")).toBe("A fazer");
    // Unmounting keeps the stored draft (a group move remounts the editor the same way).
    await first.cleanup();

    const { container, cleanup } = await mounted(editorElement(briefingClearedByOther(), [activityType()]));
    try {
      expect(selectorText(container, "Status")).toBe("Briefing");
      await typeInto(titleInputOf(container, "Tarefa"), "Título novo");
      await click(saveButton(container));
      expect(updateTaskAction).toHaveBeenCalledTimes(1);
      const changes = updateTaskAction.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(changes.title).toBe("Título novo");
      expect(changes).not.toHaveProperty("status");
    } finally {
      await cleanup();
    }
  });

  it("control: still sends A fazer when the refreshed task keeps its type", async () => {
    const { container, root, cleanup } = await mounted(editorElement(briefingWithType(), [activityType()]));
    try {
      await clickOption(container, "Status", "A fazer");
      const refreshed = briefingWithType();
      refreshed.updatedAt = new Date("2027-01-10T12:05:00.000Z");
      await act(async () => {
        root.render(editorElement(refreshed, [activityType()]));
      });
      await act(async () => {});
      expect(selectorText(container, "Status")).toBe("A fazer");

      await typeInto(titleInputOf(container, "Tarefa"), "Título novo");
      await click(saveButton(container));
      const changes = updateTaskAction.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(changes.title).toBe("Título novo");
      expect(changes.status).toBe("todo");
    } finally {
      await cleanup();
    }
  });
});
