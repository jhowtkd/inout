// @vitest-environment happy-dom
// Round-3 reproductions of review-nucleo-fluxo-r2 (interface): each test fails on the round-2 code
// and passes once the finding is fixed. The two controls pass before and after.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { taskEditorVersion } from "@/task-editor-version";
import type { TaskEventsPage } from "@/data/task-events";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const listTaskEventsAction = vi.fn(
  async (
    ..._call: [taskId: string, cursor?: string, limit?: number]
  ): Promise<{ ok: true; data: TaskEventsPage }> => {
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
  deleteTaskAction: vi.fn(async () => ({ ok: true, data: null })),
  createTaskAction: async () => ({ ok: true, data: {} }),
  setTaskStatusAction: async () => ({ ok: true, data: {} }),
  listTaskEventsAction: (...args: [string, string?, number?]) => listTaskEventsAction(...args),
  listTaskGroupAction: async () => ({ ok: true, data: { tasks: [], hasMore: false } }),
  getTaskAction: async () => ({ ok: false, error: "not mocked", fieldErrors: {} }),
}));

import { deleteTaskAction } from "@/app/actions";
import { TASK_ACTIVITY_PAGE_SIZE, TaskEditor, TaskEditorFields } from "@/app/_components/workspace/TaskEditor";
import { TaskGroups } from "@/app/_components/workspace/TaskGroups";
import { TaskItem } from "@/app/_components/workspace/TaskItem";
import { clearAllEditorDrafts, loadEditorDraft } from "@/app/_components/workspace/taskEditorState";
import type { ActivityType, TaskWithDetails } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  router.refresh.mockClear();
  listTaskEventsAction.mockReset();
  updateTaskAction.mockClear();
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

function buttonWithText(container: HTMLElement, label: string, index = 0): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].filter((item) => item.textContent === label).at(index);
  if (!button) throw new Error(`button ${label} not found`);
  return button;
}

async function clickDeleteFromMenu(container: HTMLElement, code: string): Promise<void> {
  const more = container.querySelector<HTMLButtonElement>(`button[aria-label="Mais ações para ${code}"]`);
  if (!more) throw new Error(`more actions button for ${code} not found`);
  await click(more);
  const menuId = more.getAttribute("aria-controls");
  const menu = menuId ? document.getElementById(menuId) : null;
  if (!menu) throw new Error(`menu for ${code} not found`);
  const item = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (element) => element.textContent?.trim() === "Excluir tarefa",
  );
  if (!item) throw new Error("Excluir tarefa menuitem not found");
  await click(item);
}

async function expandRowChildren(container: HTMLElement, index = 0): Promise<void> {
  const button = [...container.querySelectorAll("button")]
    .filter((item) => /^Mostrar filhas? \(/.test(item.textContent ?? ""))
    .at(index);
  if (!button) throw new Error("expand row children button not found");
  await click(button);
}

function taskGroups(campaign: TaskWithDetails, delivery: TaskWithDetails, activityTypes: ActivityType[]) {
  return createElement(TaskGroups, {
    tasks: [{ ...campaign, children: [delivery], derivedStatus: delivery.derivedStatus ?? delivery.status }],
    activityTypes,
    workstreams: [],
    clients: [],
    today: "2027-01-10",
  });
}

function saveButton(container: HTMLElement): HTMLElement {
  return buttonWithText(container, "Salvar");
}

function fieldOf(container: HTMLElement, label: string): Element {
  for (const box of container.querySelectorAll('[role="combobox"]')) {
    const field = box.closest(".astryx-field");
    if (field?.querySelector("label")?.textContent === label) return field;
  }
  throw new Error(`selector ${label} not found`);
}

/** The option labels of a selector, read from its popup through its visible label. */
function selectorOptions(container: HTMLElement, label: string): string[] {
  return [...fieldOf(container, label).querySelectorAll('[role="option"]')].map(
    (option) => option.textContent ?? "",
  );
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

async function clickClear(container: HTMLElement, label: string): Promise<void> {
  const button = [...fieldOf(container, label).querySelectorAll("button")].find(
    (candidate) => candidate.getAttribute("aria-label") === `Clear ${label}`,
  );
  if (!button) throw new Error(`clear button of ${label} not found`);
  await click(button);
}

function firstPage(version: string | null) {
  return { ok: true as const, data: { events: [], version } };
}

describe("r3 item 3: the activity reloads after a save", () => {
  it("refreshes once when opening a task advanced by someone else", async () => {
    const before = task();
    const after = { ...before, status: "in_progress" as const, updatedAt: new Date(before.updatedAt.getTime() + 1000) };
    listTaskEventsAction.mockResolvedValue(firstPage(taskEditorVersion(after.updatedAt, null, false, [])));
    const { container, root, cleanup } = await mounted(editorElement(before));
    try {
      expect(router.refresh).toHaveBeenCalledTimes(1);
      await act(async () => root.render(editorElement(after)));
      expect(selectorText(container, "Status")).toBe("Fazendo");
      expect(selectorOptions(container, "Status")).not.toContain("Briefing");
      expect(router.refresh).toHaveBeenCalledTimes(1);
    } finally {
      await cleanup();
    }
  });

  it("does not refresh when opening an up-to-date task", async () => {
    const current = task();
    listTaskEventsAction.mockResolvedValueOnce(firstPage(taskEditorVersion(new Date(current.updatedAt), null, false, [])));
    const { cleanup } = await mounted(editorElement(current));
    try {
      expect(listTaskEventsAction).toHaveBeenCalledTimes(1);
      expect(router.refresh).not.toHaveBeenCalled();
    } finally {
      await cleanup();
    }
  });

  it("fetches the first page again when the task arrives with a new updatedAt", async () => {
    const before = task({ id: "act-task", updatedAt: new Date("2027-01-10T12:00:00.000Z") });
    const { container, root, cleanup } = await mounted(editorElement(before));
    try {
      await act(async () => {});
      expect(listTaskEventsAction).toHaveBeenCalledTimes(1);
      // The save echoes back: same id, newer updatedAt. The activity must show the change it recorded.
      const after = task({
        id: "act-task",
        title: "Depois",
        updatedAt: new Date("2027-01-10T12:05:00.000Z"),
      });
      await act(async () => {
        root.render(editorElement(after));
      });
      await act(async () => {});
      expect(listTaskEventsAction).toHaveBeenCalledTimes(2);
      expect(listTaskEventsAction).toHaveBeenLastCalledWith("act-task", undefined, TASK_ACTIVITY_PAGE_SIZE);
      void container;
    } finally {
      await cleanup();
    }
  });

  it("versions the saved type, not a pending Design selection", async () => {
    const design = activityType();
    const before = task({ status: "not_started" });
    listTaskEventsAction.mockResolvedValue(firstPage(taskEditorVersion(before.updatedAt, null, false, [])));
    const { container, root, cleanup } = await mounted(editorElement(before, [design]));
    try {
      await clickOption(container, "Tipo de atividade", "Design");
      expect(saveButton(container).getAttribute("aria-disabled")).not.toBe("true");
      expect(updateTaskAction).not.toHaveBeenCalled();
      expect(listTaskEventsAction).toHaveBeenCalledTimes(1);
      expect(router.refresh).not.toHaveBeenCalled();

      await click(saveButton(container));
      expect(updateTaskAction).toHaveBeenCalledWith(before.id, { activityTypeId: design.id });
      expect(listTaskEventsAction).toHaveBeenCalledTimes(1);
      const after = {
        ...before,
        activityTypeId: design.id,
        activityType: design,
        updatedAt: new Date(before.updatedAt.getTime() + 1000),
      };
      listTaskEventsAction.mockResolvedValue(firstPage(taskEditorVersion(after.updatedAt, design, false, [])));
      await act(async () => root.render(editorElement(after, [design])));
      expect(listTaskEventsAction).toHaveBeenCalledTimes(2);
      expect(router.refresh).not.toHaveBeenCalled();
    } finally {
      await cleanup();
    }
  });

  it("reloads activity only once when a title save returns a new updatedAt", async () => {
    const before = task({ id: "save-task", title: "Antes" });
    listTaskEventsAction.mockResolvedValueOnce(firstPage(taskEditorVersion(before.updatedAt, null, false, [])));
    const { container, root, cleanup } = await mounted(editorElement(before));
    try {
      await act(async () => {});
      expect(listTaskEventsAction).toHaveBeenCalledTimes(1);
      const titleInput = [...container.querySelectorAll("input")].find((input) => input.value === "Antes");
      if (!titleInput) throw new Error("title input not found");
      await typeInto(titleInput, "Depois");
      await click(saveButton(container));
      expect(updateTaskAction).toHaveBeenCalledTimes(1);
      expect(listTaskEventsAction).toHaveBeenCalledTimes(1);
      const after = { ...before, title: "Depois", updatedAt: new Date(before.updatedAt.getTime() + 1000) };
      listTaskEventsAction.mockResolvedValueOnce(firstPage(taskEditorVersion(after.updatedAt, null, false, [])));
      await act(async () => root.render(editorElement(after)));
      expect(router.refresh).not.toHaveBeenCalled();
      expect(listTaskEventsAction).toHaveBeenCalledTimes(2);
      expect(listTaskEventsAction).toHaveBeenLastCalledWith("save-task", undefined, TASK_ACTIVITY_PAGE_SIZE);
    } finally {
      await cleanup();
    }
  });
});

describe("collapsing child editors", () => {
  function hierarchy() {
    const delivery = task({ title: "Entrega" });
    const step = task({ parentId: delivery.id, title: "Etapa" });
    const substep = task({ parentId: step.id, title: "Subetapa" });
    step.children = [substep];
    delivery.children = [step];
    return { delivery, step, substep };
  }

  async function mountList(...tasks: TaskWithDetails[]) {
    const list = (tasks: TaskWithDetails[]) => createElement(TaskGroups, {
      tasks, activityTypes: [], workstreams: [], clients: [], today: "2027-01-10",
    });
    const { container, root, cleanup } = await mounted(list(tasks));
    return {
      container,
      cleanup,
      refresh: (...updated: TaskWithDetails[]) => act(async () => root.render(list(updated))),
      titles: () => [...container.querySelectorAll("input")].map((input) => input.value),
      press: (label: string, index = -1) => click(buttonWithText(container, label, index)),
      deleteFromMenu: (target: TaskWithDetails) => clickDeleteFromMenu(container, target.code),
      draft: async (target: TaskWithDetails) => {
        const input = [...container.querySelectorAll("input")].find((item) => item.value === target.title);
        if (!input) throw new Error("title not found");
        await typeInto(input, "Rascunho");
      },
    };
  }

  // The mock leaves the row in place so we can reopen it after onClose.
  async function confirmDelete(target: TaskWithDetails) {
    const dialog = document.querySelector<HTMLElement>('dialog[open][role="alertdialog"]');
    if (!dialog) throw new Error("delete dialog not found");
    expect(dialog.textContent).toContain(target.code);
    await click(buttonWithText(dialog, "Excluir"));
  }

  it("keeps the new delivery open when deletion closes the previous one in the same React batch", async () => {
    const deleted = task({ title: "Anterior" });
    const delivery = task({ title: "Outra" });
    const { container, titles, press, cleanup } = await mountList(deleted, delivery);
    const editor = vi.spyOn(await import("@/app/_components/workspace/TaskEditor"), "TaskEditor");
    try {
      await press("Editar", 0);
      const [{ task: opened, onClose }] = editor.mock.calls[0];
      expect(opened.id).toBe(deleted.id);
      expect(titles()).toContain(deleted.title);

      // Don't let React flush effects between the click and the previous editor's deletion callback.
      await act(() => {
        buttonWithText(container, "Editar").click();
        onClose();
      });
      expect(titles()).toContain(delivery.title);
      expect(titles()).not.toContain(deleted.title);
    } finally {
      editor.mockRestore();
      await cleanup();
    }
  });

  it("keeps the other delivery and its step open when a pending deletion finishes", async () => {
    const deleted = task({ title: "Anterior" });
    const { delivery, step } = hierarchy();
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof deleteTaskAction>>>();
    vi.mocked(deleteTaskAction).mockReturnValueOnce(pending.promise);
    const { titles, press, deleteFromMenu, cleanup } = await mountList(deleted, delivery);
    try {
      await press("Editar", 0);
      await deleteFromMenu(deleted);
      await confirmDelete(deleted);
      expect(deleteTaskAction).toHaveBeenLastCalledWith(deleted.id);
      expect(titles()).toContain(deleted.title);

      await press("Editar"); // delivery
      await press("Editar"); // step
      expect(titles()).toContain(step.title);
      await act(async () => pending.resolve({ ok: true, data: null }));
      expect(titles()).toContain(delivery.title);
      expect(titles()).toContain(step.title);
      expect(titles()).not.toContain(deleted.title);
    } finally {
      await cleanup();
    }
  });

  it.each(["button", "switch", "delete"])(
    "reopens the main editor with steps collapsed but drafts intact after %s",
    async (action) => {
      const other = task({ title: "Outra" });
      const { delivery, step, substep } = hierarchy();
      const { titles, press, deleteFromMenu, draft, cleanup } = await mountList(other, delivery);
      try {
        await press("Editar"); // delivery
        await press("Editar"); // step
        await draft(step);
        await press("Editar"); // substep
        expect(titles()).toContain(substep.title);

        if (action === "switch") {
          await press("Editar", 0);
          expect(titles()).toContain(other.title);
        } else if (action === "delete") {
          await deleteFromMenu(delivery);
          await confirmDelete(delivery);
        } else {
          await press("Fechar");
        }
        expect(titles()).not.toContain(delivery.title);
        await press("Editar");
        expect(titles()).toContain(delivery.title);
        expect(titles()).not.toContain("Rascunho");
        expect(titles()).not.toContain(step.title);
        await press("Editar");
        expect(titles()).toContain("Rascunho");
        expect(titles()).not.toContain(substep.title);
      } finally {
        await cleanup();
      }
    },
  );

  it.each(["button", "delete"])("collapses only the closed step's substeps after %s", async (action) => {
    const { delivery, step, substep } = hierarchy();
    const sibling = task({ parentId: delivery.id, title: "Irmã" });
    delivery.children.push(sibling);
    const { titles, press, deleteFromMenu, draft, cleanup } = await mountList(delivery);
    try {
      await press("Editar"); // delivery
      await press("Editar"); // sibling
      await press("Editar"); // step
      await press("Editar"); // substep
      await draft(substep);
      if (action === "delete") {
        await deleteFromMenu(step);
        await confirmDelete(step);
      } else {
        await press("Fechar", 0);
      }
      expect(titles()).not.toContain(step.title);
      expect(titles()).toContain(sibling.title);
      await press("Editar");
      expect(titles()).toContain(step.title);
      expect(titles()).not.toContain("Rascunho");
      expect(titles()).not.toContain(substep.title);
      await press("Editar");
      expect(titles()).toContain("Rascunho");
    } finally {
      await cleanup();
    }
  });

  it("keeps the step open on server refresh", async () => {
    const { delivery, step } = hierarchy();
    const { titles, press, refresh, cleanup } = await mountList(delivery);
    try {
      await press("Editar");
      await press("Editar");
      expect(titles()).toContain(step.title);
      await refresh({ ...delivery, children: [{ ...step, title: "Atualizada" }] });
      expect(titles()).toContain("Atualizada");
    } finally {
      await cleanup();
    }
  });

  it("keeps row editors independent and remembers row substeps even after closing the row step", async () => {
    const { delivery, step, substep } = hierarchy();
    const { container, titles, press, cleanup } = await mountList(delivery);
    try {
      await expandRowChildren(container);
      await press("Editar", 0); // row step
      await press("Editar", 0); // row substep
      await press("Editar"); // delivery
      await press("Editar"); // editor step
      expect(titles().filter((value) => value === step.title)).toHaveLength(2);
      await press("Fechar");
      expect(titles()).not.toContain(delivery.title);
      expect(titles()).toContain(step.title);
      expect(titles()).toContain(substep.title);
      await press("Fechar", 0);
      await press("Editar", 0);
      expect(titles()).toContain(substep.title);
    } finally {
      await cleanup();
    }
  });
});

describe("changes by colleagues while the list is open", () => {
  it.each(["new step", "archived umbrella"])(
    "keeps the delivery open when a refresh moves the campaign to another group: %s",
    async (change) => {
      const umbrella = activityType({ id: "campaign", name: "Campanha", isUmbrella: true });
      const campaign = task({ title: "Campanha", activityType: umbrella, activityTypeId: umbrella.id });
      const type = activityType({ isUmbrella: change === "new step" });
      const delivery = task({
        parentId: campaign.id,
        title: "Entrega",
        activityType: type,
        activityTypeId: type.id,
        status: "in_progress",
      });
      const step = task({ parentId: delivery.id, title: "Etapa inicial", status: "in_progress" });
      const added = task({ parentId: delivery.id, title: "Etapa nova", status: "not_started" });
      const archived = { ...type, isUmbrella: true, archivedAt: new Date() };
      const before = change === "new step"
        ? { ...delivery, children: [step], derivedStatus: "in_progress" as const }
        : delivery;
      const after = {
        ...delivery,
        activityType: change === "new step" ? type : archived,
        children: change === "new step" ? [step, added] : [],
        derivedStatus: "not_started" as const,
      };
      const version = taskEditorVersion(
        after.updatedAt,
        after.activityType,
        change === "archived umbrella",
        after.children.map((item) => item.id),
      );
      listTaskEventsAction.mockResolvedValue(firstPage(version));
      const { container, root, cleanup } = await mounted(taskGroups(campaign, before, [umbrella, type]));
      try {
        await expandRowChildren(container);
        await click(buttonWithText(container, "Editar"));
        expect(listTaskEventsAction).toHaveBeenCalledWith(delivery.id, undefined, TASK_ACTIVITY_PAGE_SIZE);
        expect(router.refresh).toHaveBeenCalledTimes(1);
        expect(container.textContent).not.toContain(added.title);
        expect(selectorText(container, "Status")).toBe(change === "new step" ? "Calculado das filhas" : "Fazendo");

        const catalogue = change === "new step" ? [umbrella, type] : [umbrella];
        await act(async () => root.render(taskGroups(campaign, after, catalogue)));
        expect(container.textContent).toContain("Não iniciado");
        expect(selectorText(container, "Status")).toBe("Calculado das filhas");
        if (change === "new step") expect(container.textContent).toContain(added.title);
        expect(router.refresh).toHaveBeenCalledTimes(1);
      } finally {
        await cleanup();
      }
    },
  );

  it.each(["row", "editor"])(
    "keeps the open step and its draft across groups until explicitly closed from the campaign %s",
    async (source) => {
      const type = activityType({ isUmbrella: true });
      const campaign = task({ activityType: type, activityTypeId: type.id });
      const delivery = task({ parentId: campaign.id, activityType: type, activityTypeId: type.id });
      const step = task({ parentId: delivery.id, title: "Etapa salva" });
      const list = (status: "todo" | "in_progress") => taskGroups(campaign, {
        ...delivery, derivedStatus: status, children: [{ ...step, status }],
      }, [type]);
      const { container, root, cleanup } = await mounted(list("todo"));
      const button = (label: string) => buttonWithText(container, label, source === "editor" ? -1 : 0);
      const titles = () => [...container.querySelectorAll("input")].map((input) => input.value);
      try {
        if (source === "editor") await click(button("Editar")); // campaign
        else await expandRowChildren(container);
        await click(button("Editar")); // delivery
        await click(button("Editar")); // step
        const title = [...container.querySelectorAll("input")].find((input) => input.value === step.title);
        if (!title) throw new Error("step title not found");
        await typeInto(title, "Rascunho");
        await act(async () => root.render(list("in_progress")));
        expect(titles().filter((value) => value === "Rascunho")).toHaveLength(1);

        // The step has its own close button after the delivery's.
        await click(buttonWithText(container, "Fechar", 1));
        expect(titles()).not.toContain("Rascunho");
        expect(container.textContent).toContain(step.title);
        await click(button("Editar"));
        expect(titles()).toContain(step.title);
      } finally {
        await cleanup();
      }
    },
  );

  it.each(["delivery", "step"])(
    "isolates the %s drafts in both lists when a colleague deletes another delivery",
    // Remounts every open editor at once; under CPU load it needs more than the default 5 s.
    { timeout: 15_000 },
    async (level) => {
      const type = activityType({ isUmbrella: true });
      const campaign = task({ activityType: type, activityTypeId: type.id });
      const delivery = task({ parentId: campaign.id, title: "Entrega A", status: "in_progress" });
      const sibling = task({ parentId: campaign.id, title: "Entrega B", status: "not_started" });
      const step = task({ parentId: delivery.id, title: "Etapa", status: "in_progress" });
      const target = level === "step" ? step : delivery;
      if (level === "step") {
        delivery.activityType = type;
        delivery.activityTypeId = type.id;
        delivery.children = [step];
      }
      const list = (deleted: boolean) => createElement(TaskGroups, {
        tasks: [{
          ...campaign,
          children: deleted ? [delivery] : [delivery, sibling],
          derivedStatus: deleted ? delivery.status : sibling.status,
        }],
        activityTypes: [type], workstreams: [], clients: [], today: "2027-01-10",
      });
      const { container, root, cleanup } = await mounted(list(false));
      const edit = (index: number) => click(buttonWithText(container, "Editar", index));
      const titles = () => [...container.querySelectorAll("input")].filter(
        (input) => input.value === target.title || input.value.startsWith("Rascunho"),
      );
      try {
        await expandRowChildren(container);
        await edit(-1); // campaign
        await edit(0); // A in the row
        await edit(-2); // A in the campaign editor, just before B
        if (level === "step") {
          await edit(0);
          await edit(-2);
        }
        expect(titles()).toHaveLength(2);
        await typeInto(titles()[0], "Rascunho da linha");
        listTaskEventsAction.mockResolvedValueOnce(firstPage(null));
        await edit(0); // B
        expect(listTaskEventsAction).toHaveBeenLastCalledWith(sibling.id, undefined, TASK_ACTIVITY_PAGE_SIZE);
        expect(router.refresh).toHaveBeenCalledTimes(1);
        await act(async () => root.render(list(true)));
        expect(titles().map((input) => input.value)).toEqual(["Rascunho da linha", target.title]);

        await typeInto(titles()[1], "Rascunho do editor");
        await click(buttonWithText(container, "Fechar", level === "step" ? 1 : 0));
        expect(loadEditorDraft(`row:${target.id}`)).toBeNull();
        expect(loadEditorDraft(`editor:${target.id}`)?.values.title).toBe("Rascunho do editor");
        await edit(0);
        expect(titles().map((input) => input.value)).toEqual([target.title, "Rascunho do editor"]);

        expect(loadEditorDraft(campaign.id)).not.toBeNull();
        await click(buttonWithText(container, "Fechar", -1)); // campaign
        expect(loadEditorDraft(campaign.id)).toBeNull();
      } finally {
        await cleanup();
      }
    },
  );

  async function editDeliveryTitle(container: HTMLElement, saved: string, value: string) {
    await expandRowChildren(container);
    await click(buttonWithText(container, "Editar"));
    const title = [...container.querySelectorAll("input")].find((input) => input.value === saved);
    if (!title) throw new Error("delivery title not found");
    await typeInto(title, value);
  }

  it("saves a restored delivery draft and accepts a later title from a colleague", async () => {
    const campaign = task();
    const delivery = task({ parentId: campaign.id, title: "Entrega" });
    const { container, root, cleanup } = await mounted(taskGroups(campaign, delivery, []));
    try {
      await editDeliveryTitle(container, delivery.title, "Editada");
      const moved = { ...delivery, status: "in_progress" as const };
      await act(async () => root.render(taskGroups(campaign, moved, [])));
      await click(saveButton(container));
      expect(updateTaskAction).toHaveBeenCalledWith(delivery.id, { title: "Editada" });

      const updated = {
        ...moved, title: "Atualizada pelo colega", updatedAt: new Date(moved.updatedAt.getTime() + 1000),
      };
      await act(async () => root.render(taskGroups(campaign, updated, [])));
      expect([...container.querySelectorAll("input")].map((input) => input.value)).toContain(updated.title);
    } finally {
      await cleanup();
    }
  });

  it("clears the delivery draft when a pending save finishes after unmount", async () => {
    const campaign = task();
    const delivery = task({ parentId: campaign.id, title: "Entrega" });
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof updateTaskAction>>>();
    updateTaskAction.mockReturnValueOnce(pending.promise);
    const { container, root, cleanup } = await mounted(taskGroups(campaign, delivery, []));
    try {
      await editDeliveryTitle(container, delivery.title, "Editada");
      await click(saveButton(container));
      await act(async () => root.render(null));
      expect(loadEditorDraft(`row:${delivery.id}`)?.values.title).toBe("Editada");
      await act(async () => pending.resolve({ ok: true, data: {} }));
      expect(loadEditorDraft(`row:${delivery.id}`)).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it("closes the deleted delivery without closing its sibling", async () => {
    const campaign = task();
    const children = ["Primeira", "Segunda"].map((title) => task({ parentId: campaign.id, title }));
    const { container, cleanup } = await mounted(createElement(TaskGroups, {
      tasks: [{ ...campaign, children }],
      activityTypes: [],
      workstreams: [],
      clients: [],
      today: "2027-01-10",
    }));
    try {
      await expandRowChildren(container);
      await click(buttonWithText(container, "Editar"));
      await click(buttonWithText(container, "Editar"));
      await clickDeleteFromMenu(container, children[0].code);
      await click(buttonWithText(document.body, "Excluir"));
      expect(loadEditorDraft(`row:${children[0].id}`)).toBeNull();
      const titles = [...container.querySelectorAll("input")].map((input) => input.value);
      expect(titles).not.toContain("Primeira");
      expect(titles).toContain("Segunda");
    } finally {
      await cleanup();
    }
  });

  it("refreshes once when the type becomes an archived umbrella", async () => {
    const type = activityType();
    const before = task({ activityTypeId: type.id, activityType: type });
    const archived = { ...type, isUmbrella: true, archivedAt: new Date() };
    listTaskEventsAction.mockResolvedValue(firstPage(taskEditorVersion(before.updatedAt, archived, true, [])));
    const { container, root, cleanup } = await mounted(editorElement(before, [type]));
    try {
      expect(router.refresh).toHaveBeenCalledTimes(1);
      expect(selectorOptions(container, "Status")).toContain("Fazendo");
      await act(async () => root.render(editorElement({ ...before, activityType: archived })));
      expect(selectorText(container, "Status")).toBe("Calculado das filhas");
      expect(router.refresh).toHaveBeenCalledTimes(1);
    } finally {
      await cleanup();
    }
  });

  it("refreshes once for deletion even if a new activity instance still sees no task", async () => {
    const before = task();
    listTaskEventsAction.mockResolvedValue(firstPage(null));
    const { root, cleanup } = await mounted(editorElement(before));
    try {
      expect(router.refresh).toHaveBeenCalledTimes(1);
      await act(async () => root.render(editorElement({ ...before })));
      expect(listTaskEventsAction).toHaveBeenCalledTimes(1);
      // A stale list snapshot can even remount the activity with a different version.
      await act(async () => root.render(editorElement({ ...before, children: [task()] })));
      expect(listTaskEventsAction).toHaveBeenCalledTimes(2);
      expect(router.refresh).toHaveBeenCalledTimes(1);
    } finally {
      await cleanup();
    }
  });

  it("refreshes once when a direct child was added", async () => {
    const before = task();
    const child = task({ parentId: before.id, title: "Entrega nova" });
    listTaskEventsAction.mockResolvedValue(firstPage(taskEditorVersion(before.updatedAt, null, false, [child.id])));
    const { container, root, cleanup } = await mounted(editorElement(before));
    try {
      expect(router.refresh).toHaveBeenCalledTimes(1);
      await act(async () => root.render(editorElement({ ...before, children: [child] })));
      expect(container.textContent).toContain(child.title);
      expect(router.refresh).toHaveBeenCalledTimes(1);
    } finally {
      await cleanup();
    }
  });

  it("does not refresh for an unchanged archived type and reordered children", async () => {
    const archived = activityType({ isUmbrella: true, archivedAt: new Date() });
    const children = [task({ id: "b" }), task({ id: "a" })];
    const current = task({ activityTypeId: archived.id, activityType: archived, children });
    const version = taskEditorVersion(current.updatedAt, archived, true, ["a", "b"]);
    listTaskEventsAction.mockResolvedValue(firstPage(version));
    const { cleanup } = await mounted(editorElement(current, [activityType({ id: "other" })]));
    try {
      expect(router.refresh).not.toHaveBeenCalled();
    } finally {
      await cleanup();
    }
  });

  it("compares the active catalogue rules displayed by the editor", async () => {
    const saved = activityType();
    const current = task({ activityTypeId: saved.id, activityType: saved });
    const active = { ...saved, isUmbrella: true };
    const version = taskEditorVersion(current.updatedAt, active, false, []);
    listTaskEventsAction.mockResolvedValue(firstPage(version));
    const { container, cleanup } = await mounted(editorElement(current, [active]));
    try {
      expect(selectorText(container, "Status")).toBe("Calculado das filhas");
      expect(router.refresh).not.toHaveBeenCalled();
    } finally {
      await cleanup();
    }
  });

  it("ends loading without treating a failed read as deletion", async () => {
    listTaskEventsAction.mockRejectedValueOnce(new Error("offline"));
    const { container, cleanup } = await mounted(editorElement(task()));
    try {
      expect(container.textContent).toContain("Nenhuma atividade registrada.");
      expect(router.refresh).not.toHaveBeenCalled();
    } finally {
      await cleanup();
    }
  });

  it("can request the same version again after catching up", async () => {
    const type = activityType();
    const current = task({ activityTypeId: type.id, activityType: type });
    const version = taskEditorVersion(current.updatedAt, type, true, []);
    listTaskEventsAction.mockResolvedValue(firstPage(version));
    const { root, cleanup } = await mounted(editorElement(current, [type]));
    try {
      expect(router.refresh).toHaveBeenCalledTimes(1);
      await act(async () => root.render(editorElement(current, [])));
      expect(router.refresh).toHaveBeenCalledTimes(1);
      // The list shows the type active again, but the server has already re-archived it.
      await act(async () => root.render(editorElement(current, [type])));
      expect(router.refresh).toHaveBeenCalledTimes(2);
    } finally {
      await cleanup();
    }
  });

  it("ignores a deletion reported by a discarded first page", async () => {
    const pending = Promise.withResolvers<ReturnType<typeof firstPage>>();
    const before = task();
    const after = { ...before, updatedAt: new Date(before.updatedAt.getTime() + 1000) };
    listTaskEventsAction.mockReturnValueOnce(pending.promise);
    listTaskEventsAction.mockResolvedValueOnce(firstPage(taskEditorVersion(after.updatedAt, null, false, [])));
    const { root, cleanup } = await mounted(editorElement(before));
    try {
      await act(async () => root.render(editorElement(after)));
      await act(async () => pending.resolve(firstPage(null)));
      expect(router.refresh).not.toHaveBeenCalled();
    } finally {
      await cleanup();
    }
  });
});

it("locks status for a saved archived umbrella without offering it as a choice", async () => {
  const archived = activityType({ id: "archived", name: "Campanha", isUmbrella: true, archivedAt: new Date() });
  const current = task({ activityTypeId: archived.id, activityType: archived, derivedStatus: "in_progress" });
  const { container, cleanup } = await mounted(editorElement(current, [activityType()]));
  try {
    const statusBox = () => fieldOf(container, "Status").querySelector('[role="combobox"]');
    expect(statusBox()?.getAttribute("aria-disabled")).toBe("true");
    expect(selectorText(container, "Status")).toBe("Calculado das filhas");
    expect(selectorOptions(container, "Tipo de atividade")).not.toContain(archived.name);
    await clickOption(container, "Tipo de atividade", "Design");
    expect(statusBox()?.getAttribute("aria-disabled")).not.toBe("true");
    expect(selectorText(container, "Status")).toBe("A fazer");
  } finally {
    await cleanup();
  }
});

it("omits a pending advance when the saved type becomes an archived umbrella", async () => {
  const design = activityType();
  const before = task({ activityTypeId: design.id, activityType: design });
  const archived = activityType({ id: "archived", name: "Campanha", isUmbrella: true, archivedAt: new Date() });
  const { container, root, cleanup } = await mounted(editorElement(before, [design]));
  try {
    await clickOption(container, "Status", "Fazendo");
    expect(selectorText(container, "Status")).toBe("Fazendo");
    const after = { ...before, activityTypeId: archived.id, activityType: archived };
    await act(async () => root.render(editorElement(after, [design])));
    expect(selectorText(container, "Status")).toBe("Calculado das filhas");
    const title = [...container.querySelectorAll("input")].find((input) => input.value === before.title);
    if (!title) throw new Error("title input not found");
    await typeInto(title, "Novo título");
    await click(saveButton(container));
    expect(updateTaskAction).toHaveBeenCalledWith(before.id, { title: "Novo título" });
  } finally {
    await cleanup();
  }
});

describe("r3 item 4: clearing the type reverts an A fazer draft", () => {
  it("does not offer A fazer for a briefing draft left at todo without a type", async () => {
    const { container, cleanup } = await mounted(
      createElement(TaskEditorFields, {
        today: "2026-12-18",
        taskId: "task-id",
        status: "todo",
        savedStatus: "briefing",
        priority: "normal",
        dueDay: undefined,
        dueInputRef: { current: null },
        title: "",
        description: "",
        activityTypeId: null,
        workstreamId: null,
        links: { copyUrl: "", kvUrl: "", creativeUrl: "", landingPageUrl: "" },
        activityTypes: [activityType()],
        workstreamOptions: [],
        savedLinks: { copyUrl: null, kvUrl: null, creativeUrl: null, landingPageUrl: null },
        fieldErrors: {},
        isDisabled: false,
        canAddChildren: true,
        addChildPlaceholder: "Adicionar entrega...",
        isWorkstreamLocked: false,
        onStatusChange: () => {},
        onPriorityChange: () => {},
        onDueDayChange: () => {},
        onActivityTypeChange: () => {},
        onWorkstreamChange: () => {},
        onTitleChange: () => {},
        onDescriptionChange: () => {},
        onLinkChange: () => {},
        onSave: () => {},
      }),
    );
    try {
      expect(selectorOptions(container, "Status")).toEqual(["Briefing"]);
      expect(selectorText(container, "Status")).toBe("Briefing");
    } finally {
      await cleanup();
    }
  });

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

  it("reverts the form status to the saved one when the type is cleared after choosing A fazer", async () => {
    const { container, cleanup } = await mounted(editorElement(briefingWithType(), [activityType()]));
    try {
      await clickOption(container, "Status", "A fazer");
      expect(selectorText(container, "Status")).toBe("A fazer");
      await clickClear(container, "Tipo de atividade");
      expect(selectorOptions(container, "Status")).toEqual(["Briefing"]);
      expect(selectorText(container, "Status")).toBe("Briefing");
      // Saving now sends only the cleared type: no status the server would refuse.
      await click(saveButton(container));
      expect(updateTaskAction).toHaveBeenCalledTimes(1);
      const changes = updateTaskAction.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(changes.activityTypeId).toBeNull();
      expect(changes).not.toHaveProperty("status");
    } finally {
      await cleanup();
    }
  });

  it("control: keeps A fazer when the type stays chosen", async () => {
    const { container, cleanup } = await mounted(editorElement(briefingWithType(), [activityType()]));
    try {
      await clickOption(container, "Status", "A fazer");
      await click(saveButton(container));
      const changes = updateTaskAction.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(changes.status).toBe("todo");
    } finally {
      await cleanup();
    }
  });
});

describe("r3 item 5: the row checkbox in briefing without a type", () => {
  function itemElement(current: TaskWithDetails) {
    return createElement(TaskItem, {
      task: current,
      clientChannel: null,
      today: "2027-01-10",
      isExpanded: false,
      onExpandedChange: () => {},
      activityTypes: [],
      workstreams: [],
      clients: [],
      depth: 0,
    });
  }

  it("disables the checkbox in briefing without a type, like the editor hides A fazer", async () => {
    const { container, cleanup } = await mounted(
      itemElement(task({ id: "row-briefing", status: "briefing", activityTypeId: null })),
    );
    try {
      const checkbox = container.querySelector('input[type="checkbox"]');
      expect(checkbox?.getAttribute("aria-disabled")).toBe("true");
    } finally {
      await cleanup();
    }
  });

  it("control: leaves the checkbox free in briefing with a type", async () => {
    const { container, cleanup } = await mounted(
      itemElement(
        task({
          id: "row-typed",
          status: "briefing",
          activityTypeId: "type-id",
          activityType: {
            id: "type-id",
            name: "Design",
            area: "creative",
            skipsInternalReview: false,
            isUmbrella: false,
          },
        }),
      ),
    );
    try {
      const checkbox = container.querySelector('input[type="checkbox"]');
      expect(checkbox?.getAttribute("aria-disabled")).not.toBe("true");
    } finally {
      await cleanup();
    }
  });

  it("control: leaves the checkbox free in todo without a type", async () => {
    const { container, cleanup } = await mounted(
      itemElement(task({ id: "row-todo", status: "todo", activityTypeId: null })),
    );
    try {
      const checkbox = container.querySelector('input[type="checkbox"]');
      expect(checkbox?.getAttribute("aria-disabled")).not.toBe("true");
    } finally {
      await cleanup();
    }
  });
});
