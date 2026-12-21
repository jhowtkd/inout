// @vitest-environment happy-dom
// Round-2 reproductions of review-nucleo-fluxo-r1 (interface): each test fails on the round-1 code
// and passes once the finding is fixed.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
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

vi.mock("@/app/actions", () => ({
  updateTaskAction: async () => ({ ok: true, data: {} }),
  deleteTaskAction: async () => ({ ok: true, data: null }),
  createTaskAction: async () => ({ ok: true, data: {} }),
  setTaskStatusAction: async () => ({ ok: true, data: {} }),
  listTaskEventsAction: (...args: [string, string?, number?]) => listTaskEventsAction(...args),
  listTaskGroupAction: async () => ({ ok: true, data: { tasks: [], hasMore: false } }),
  getTaskAction: async () => ({ ok: false, error: "not mocked", fieldErrors: {} }),
}));

import { TASK_ACTIVITY_PAGE_SIZE, TaskEditor, TaskEditorFields } from "@/app/_components/workspace/TaskEditor";
import { TaskGroups } from "@/app/_components/workspace/TaskGroups";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import { TaskItem } from "@/app/_components/workspace/TaskItem";
import type {
  ActivityType,
  ClientSummary,
  TaskStatus,
  TaskWithDetails,
  Workstream,
} from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  listTaskEventsAction.mockClear();
  listTaskEventsAction.mockResolvedValue({ ok: true, data: { events: [] } });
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

function client(override: Partial<ClientSummary> = {}): ClientSummary {
  return {
    id: "client-id",
    name: "Loja Vento Sul",
    slug: "loja-vento-sul",
    channel: "other",
    healthStatus: "ok",
    slaTargetMinutes: null,
    archivedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    openTaskCount: 0,
    totalTaskCount: 0,
    connectedAdAccountCount: 0,
    ...override,
  };
}

function workstream(override: Partial<Workstream> = {}): Workstream {
  return {
    id: "front-id",
    clientId: "client-id",
    name: "Varejo",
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

async function click(button: HTMLElement): Promise<void> {
  await act(async () => {
    button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  await act(async () => {});
}

function saveButton(container: HTMLElement): HTMLElement {
  const found = [...container.querySelectorAll("button")].find((button) => button.textContent === "Salvar");
  if (!found) throw new Error("save button not found");
  return found;
}

/** The option labels of a selector, read from its popup through its visible label. */
function selectorOptions(container: HTMLElement, label: string): string[] {
  const boxes = [...container.querySelectorAll('[role="combobox"]')];
  for (const box of boxes) {
    const field = box.closest(".astryx-field");
    if (field?.querySelector("label")?.textContent === label) {
      return [...(field.querySelectorAll('[role="option"]') ?? [])].map((option) => option.textContent ?? "");
    }
  }
  throw new Error(`selector ${label} not found`);
}

describe("finding 4: the delivery editor lists its steps", () => {
  it("shows the children inside the delivery editor and opens each of them", async () => {
    const step = task({ id: "step-id", title: "Etapa da entrega", status: "todo" });
    const delivery = task({ id: "delivery-id", title: "Entrega", parentId: "top-id", children: [step] });
    const { container, cleanup } = await mounted(
      createElement(TaskEditor, {
        today: "2026-12-18",
        task: delivery,
        activityTypes: [activityType()],
        workstreams: [],
        clients: [],
        depth: 1,
        onClose: () => {},
      }),
    );
    try {
      expect(container.innerHTML).toContain("Etapa da entrega");
      const editButtons = [...container.querySelectorAll("button")].filter(
        (button) => button.textContent === "Editar",
      );
      expect(editButtons.length).toBeGreaterThanOrEqual(1);
      await click(editButtons[0]);
      // The step's own editor opened inside the delivery editor: a second "Salvar" appeared.
      const saves = [...container.querySelectorAll("button")].filter(
        (button) => button.textContent === "Salvar",
      );
      expect(saves.length).toBe(2);
    } finally {
      await cleanup();
    }
  });
});

describe("finding 7: top-level editor offers every client fronts", () => {
  it("groups the active fronts of every client on a top-level task", async () => {
    const clientA = client({ id: "client-a", name: "Cliente A", slug: "cliente-a" });
    const clientB = client({ id: "client-b", name: "Cliente B", slug: "cliente-b" });
    const top = task({ id: "top-id", clientId: "client-a", parentId: null });
    const fronts = [
      workstream({ id: "front-a", clientId: "client-a", name: "Varejo A" }),
      workstream({ id: "front-b", clientId: "client-b", name: "Varejo B" }),
    ];
    const { container, cleanup } = await mounted(
      createElement(TaskEditor, {
        today: "2026-12-18",
        task: top,
        activityTypes: [],
        workstreams: fronts,
        clients: [clientA, clientB],
        depth: 0,
        onClose: () => {},
      }),
    );
    try {
      const options = selectorOptions(container, "Frente");
      expect(options.join(" ")).toContain("Varejo A");
      expect(options.join(" ")).toContain("Varejo B");
      expect(container.innerHTML).toContain("Cliente B");
    } finally {
      await cleanup();
    }
  });
});

describe("finding 8: status options come from the saved status", () => {
  function fieldsElement(savedStatus: TaskStatus, draftStatus: TaskStatus, selectedTypeId: string | null = null) {
    return createElement(TaskEditorFields, {
      today: "2026-12-18",
      taskId: "task-id",
      status: draftStatus,
      savedStatus,
      priority: "normal",
      dueDay: undefined,
      dueInputRef: { current: null },
      title: "",
      description: "",
      activityTypeId: selectedTypeId,
      workstreamId: null,
      links: { copyUrl: "", kvUrl: "", creativeUrl: "", landingPageUrl: "" },
      activityTypes: selectedTypeId ? [activityType({ id: selectedTypeId })] : [],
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
    });
  }

  it("offers the transitions from the saved status, not from the unsaved draft", async () => {
    // Saved "A fazer", draft "Fazendo" (not saved yet): the server still sees "A fazer".
    const { container, cleanup } = await mounted(fieldsElement("todo", "in_progress"));
    try {
      expect(selectorOptions(container, "Status")).toEqual(["A fazer", "Fazendo", "Briefing"]);
    } finally {
      await cleanup();
    }
  });

  it("hides A fazer from Briefing until a type is chosen", async () => {
    const withoutType = await mounted(fieldsElement("briefing", "briefing", null));
    try {
      expect(selectorOptions(withoutType.container, "Status")).toEqual(["Briefing"]);
    } finally {
      await withoutType.cleanup();
    }
    const withType = await mounted(fieldsElement("briefing", "briefing", "type-id"));
    try {
      expect(selectorOptions(withType.container, "Status")).toEqual(["Briefing", "A fazer"]);
    } finally {
      await withType.cleanup();
    }
  });

  it("shows the status error next to the selector", async () => {
    const element = createElement(TaskEditorFields, {
      today: "2026-12-18",
      taskId: "task-id",
      status: "todo",
      savedStatus: "todo",
      priority: "normal",
      dueDay: undefined,
      dueInputRef: { current: null },
      title: "",
      description: "",
      activityTypeId: null,
      workstreamId: null,
      links: { copyUrl: "", kvUrl: "", creativeUrl: "", landingPageUrl: "" },
      activityTypes: [],
      workstreamOptions: [],
      savedLinks: { copyUrl: null, kvUrl: null, creativeUrl: null, landingPageUrl: null },
      fieldErrors: { status: "Não é possível mover de A fazer para Concluído." },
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
    });
    const { container, cleanup } = await mounted(element);
    try {
      expect(container.innerHTML).toContain("Não é possível mover de A fazer para Concluído.");
    } finally {
      await cleanup();
    }
  });
});

describe("finding 12: the editor loads the activity per task", () => {
  it("fetches the task events when the editor opens, with more on demand", async () => {
    const firstPage = Array.from({ length: TASK_ACTIVITY_PAGE_SIZE }, (_, index) => ({
      id: `event-page1-${index}`,
      taskId: "task-id",
      actorType: "user" as const,
      actorUserId: "user-1",
      actorLabel: null,
      kind: "status_changed" as const,
      from: "todo",
      to: "in_progress",
      fromPosition: null,
      createdAt: new Date("2027-01-15T12:00:00.000Z"),
      author: { name: "Mariana Silva", email: "mariana@example.test" },
    }));
    listTaskEventsAction.mockResolvedValueOnce({ ok: true, data: { events: firstPage } });
    listTaskEventsAction.mockResolvedValueOnce({
      ok: true,
      data: {
        events: [
          {
            id: "event-1",
            taskId: "task-id",
            actorType: "system" as const,
            actorUserId: null,
            actorLabel: "seed",
            kind: "created" as const,
            from: null,
            to: null,
            fromPosition: null,
            createdAt: new Date("2027-01-10T12:00:00.000Z"),
            author: null,
          },
        ],
      },
    });
    const { container, cleanup } = await mounted(
      createElement(TaskEditor, {
        today: "2026-12-18",
        task: task({ id: "task-id", events: [] }),
        activityTypes: [activityType()],
        workstreams: [],
        clients: [],
        depth: 0,
        onClose: () => {},
      }),
    );
    try {
      await act(async () => {});
      expect(listTaskEventsAction).toHaveBeenCalledWith("task-id", undefined, TASK_ACTIVITY_PAGE_SIZE);
      expect(container.innerHTML).toContain("Mariana Silva");
      expect(container.innerHTML).toContain("Status: A fazer → Fazendo");
      const more = [...container.querySelectorAll("button")].find(
        (button) => button.textContent === "Mostrar mais",
      );
      if (!more) throw new Error("show more button not found");
      await click(more);
      expect(listTaskEventsAction).toHaveBeenCalledWith(
        "task-id",
        `event-page1-${TASK_ACTIVITY_PAGE_SIZE - 1}`,
        TASK_ACTIVITY_PAGE_SIZE,
      );
      expect(container.innerHTML).toContain("Tarefa criada");
    } finally {
      await cleanup();
    }
  });
});

describe("finding 13: the draft survives a group move", () => {
  it("keeps the typed title when the task moves groups while the editor is open", async () => {
    const clients = [client()];
    const first = task({ id: "moving-id", title: "Título salvo", status: "todo", derivedStatus: null });
    const { container, root, cleanup } = await mounted(
      createElement(TaskGroups, {
        tasks: [first],
        clients,
        today: "2027-01-10",
        activityTypes: [],
        workstreams: [],
      }),
    );
    try {
      const edit = [...container.querySelectorAll("button")].find((button) => button.textContent === "Editar");
      if (!edit) throw new Error("edit button not found");
      await click(edit);
      const titleInput = [...container.querySelectorAll("input")].find((input) => input.value === "Título salvo");
      if (!titleInput) throw new Error("title input not found");
      await typeInto(titleInput, "Título digitado");

      // Another delivery advances: the list arrives again with the campaign in "Fazendo".
      const moved = { ...first, derivedStatus: "in_progress" as const };
      await act(async () => {
        root.render(
          createElement(TaskGroups, {
            tasks: [moved],
            clients,
            today: "2027-01-10",
            activityTypes: [],
            workstreams: [],
          }),
        );
      });
      const reopened = [...container.querySelectorAll("input")].find(
        (input) => input.getAttribute("aria-label") === "Título" || input.value.startsWith("Título"),
      );
      expect(reopened?.value).toBe("Título digitado");
    } finally {
      await cleanup();
    }
  });
});

describe("finding 14: removing a link another person just saved", () => {
  it("enables saving after the externally saved link is cleared", async () => {
    const { container, root, cleanup } = await mounted(
      createElement(TaskEditor, {
        today: "2026-12-18",
        task: task({ id: "link-task-id", copyUrl: null }),
        activityTypes: [],
        workstreams: [],
        clients: [],
        depth: 0,
        onClose: () => {},
      }),
    );
    try {
      expect(saveButton(container).getAttribute("aria-disabled")).toBe("true");
      // Another person saves a link while this editor is open: the field syncs.
      await act(async () => {
        root.render(
          createElement(TaskEditor, {
            today: "2026-12-18",
            task: task({ id: "link-task-id", copyUrl: "https://exemplo.test/copy" }),
            activityTypes: [],
            workstreams: [],
            clients: [],
            depth: 0,
            onClose: () => {},
          }),
        );
      });
      const linkInput = [...container.querySelectorAll("input")].find(
        (input) => input.value === "https://exemplo.test/copy",
      );
      if (!linkInput) throw new Error("link input not found");
      await typeInto(linkInput, "");
      expect(saveButton(container).getAttribute("aria-disabled")).not.toBe("true");
    } finally {
      await cleanup();
    }
  });
});

describe("finding 15: the row toggle on a finished task", () => {
  it("locks the checkbox on done tasks instead of offering an uncheck the server refuses", async () => {
    const done = task({ id: "done-id", title: "Concluída", status: "done" });
    const { container, cleanup } = await mounted(
      createElement(TaskItem, {
        task: done,
        clientChannel: null,
        today: "2027-01-10",
        isExpanded: false,
        onExpandedChange: () => {},
        activityTypes: [],
        workstreams: [],
        clients: [],
        depth: 0,
      }),
    );
    try {
      const checkbox = container.querySelector('input[type="checkbox"]');
      expect(checkbox?.getAttribute("aria-disabled")).toBe("true");
    } finally {
      await cleanup();
    }
  });

  it("leaves the checkbox free on open tasks", async () => {
    const open = task({ id: "open-id", title: "Aberta", status: "todo" });
    const { container, cleanup } = await mounted(
      createElement(TaskItem, {
        task: open,
        clientChannel: null,
        today: "2027-01-10",
        isExpanded: false,
        onExpandedChange: () => {},
        activityTypes: [],
        workstreams: [],
        clients: [],
        depth: 0,
      }),
    );
    try {
      const checkbox = container.querySelector('input[type="checkbox"]');
      expect(checkbox?.getAttribute("aria-disabled")).not.toBe("true");
    } finally {
      await cleanup();
    }
  });
});
