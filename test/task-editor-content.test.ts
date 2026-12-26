// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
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
  listTaskEventsAction: (...args: [string, string?, number?]) => listTaskEventsAction(...args),
}));

import { TaskEditor, TaskEditorFields } from "@/app/_components/workspace/TaskEditor";
import type { ActivityType, TaskStatus, TaskWithDetails } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

function fieldsElement(status: TaskStatus, types: ActivityType[], selectedTypeId: string | null = null) {
  return createElement(TaskEditorFields, {
    today: "2026-12-18",
    taskId: "task-id",
    status,
    savedStatus: status,
    priority: "normal",
    dueDay: undefined,
    dueInputRef: { current: null },
    title: "",
    description: "",
    activityTypeId: selectedTypeId,
    workstreamId: null,
    links: { copyUrl: "", kvUrl: "", creativeUrl: "", landingPageUrl: "" },
    activityTypes: types,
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

async function mounted(element: React.ReactElement): Promise<{ container: HTMLElement; cleanup: () => Promise<void> }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  return {
    container,
    cleanup: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe("status selector (real path)", () => {
  it("offers the current status plus only the allowed transitions", async () => {
    const { container, cleanup } = await mounted(fieldsElement("todo", []));
    try {
      expect(selectorOptions(container, "Status")).toEqual(["A fazer", "Fazendo", "Briefing"]);
    } finally {
      await cleanup();
    }
  });

  it("offers the client review jump only when the type waives the internal review", async () => {
    const waived = activityType({ id: "waived", skipsInternalReview: true });
    const plain = activityType({ id: "plain" });
    const skipping = await mounted(fieldsElement("in_progress", [waived, plain], "waived"));
    try {
      expect(selectorOptions(skipping.container, "Status")).toEqual(["Fazendo", "Aprovação interna", "Aprovação cliente"]);
    } finally {
      await skipping.cleanup();
    }
    const kept = await mounted(fieldsElement("in_progress", [waived, plain], "plain"));
    try {
      expect(selectorOptions(kept.container, "Status")).toEqual(["Fazendo", "Aprovação interna"]);
    } finally {
      await kept.cleanup();
    }
  });

  it("offers only itself past the end of the pipeline", async () => {
    const { container, cleanup } = await mounted(fieldsElement("done", []));
    try {
      expect(selectorOptions(container, "Status")).toEqual(["Concluído"]);
    } finally {
      await cleanup();
    }
  });

  it("locks the status of an umbrella task and says where it comes from", async () => {
    const umbrella = activityType({ id: "umbrella", name: "Tarefa Guarda-chuva", isUmbrella: true });
    const { container, cleanup } = await mounted(fieldsElement("not_started", [umbrella], "umbrella"));
    try {
      expect(selectorOptions(container, "Status")).toEqual(["Calculado das filhas"]);
      const boxes = [...container.querySelectorAll('[role="combobox"]')];
      const status = boxes.find((box) => box.closest(".astryx-field")?.querySelector("label")?.textContent === "Status");
      expect(status?.getAttribute("aria-disabled")).toBe("true");
      expect(container.innerHTML).toContain("o status dela é calculado das filhas");
    } finally {
      await cleanup();
    }
  });
});

function taskWithLinksAndActivity(): TaskWithDetails {
  return {
    id: "task-id",
    number: 101,
    code: "IN-101",
    clientId: "client-id",
    assigneeId: null,
    parentId: null,
    activityTypeId: "type-id",
    workstreamId: null,
    title: "Com links",
    description: null,
    status: "in_progress",
    priority: "normal",
    source: "manual",
    dueAt: null,
    copyUrl: "https://exemplo.test/copy",
    kvUrl: null,
    creativeUrl: "https://exemplo.test/criativo",
    landingPageUrl: null,
    position: 0,
    externalRef: null,
    externalSyncedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    client: { id: "client-id", name: "Loja Vento Sul", slug: "loja-vento-sul", healthStatus: "ok" },
    activityType: { id: "type-id", name: "Design", area: "creative", skipsInternalReview: false, isUmbrella: false },
    workstream: null,
    children: [],
    derivedStatus: null,
    events: [
      {
        id: "event-2",
        taskId: "task-id",
        actorType: "user",
        actorUserId: "user-1",
        actorLabel: null,
        kind: "status_changed",
        from: "todo",
        to: "in_progress",
        fromPosition: null,
        createdAt: new Date("2027-01-15T12:00:00.000Z"),
        author: { name: "Mariana Silva", email: "mariana@example.test" },
      },
      {
        id: "event-1",
        taskId: "task-id",
        actorType: "system",
        actorUserId: null,
        actorLabel: "seed",
        kind: "created",
        from: null,
        to: null,
        fromPosition: null,
        createdAt: new Date("2027-01-10T12:00:00.000Z"),
        author: null,
      },
    ],
  };
}

describe("editor links and activity (real path)", () => {
  it("shows the saved links opening in a new tab", async () => {
    const { container, cleanup } = await mounted(
      createElement(TaskEditor, {
        today: "2026-12-18",
        task: taskWithLinksAndActivity(),
        activityTypes: [activityType()],
        workstreams: [],
        clients: [],
        depth: 0,
        onClose: () => {},
      }),
    );
    try {
      const links = [...container.querySelectorAll("a")].filter((anchor) => anchor.textContent?.includes("Abrir"));
      expect(links.map((anchor) => anchor.getAttribute("href")).sort()).toEqual([
        "https://exemplo.test/copy",
        "https://exemplo.test/criativo",
      ]);
      for (const anchor of links) expect(anchor.getAttribute("target")).toBe("_blank");
    } finally {
      await cleanup();
    }
  });

  it("lists the activity newest first, with who, what and when", async () => {
    listTaskEventsAction.mockResolvedValueOnce({ ok: true, data: { events: taskWithLinksAndActivity().events } });
    const { container, cleanup } = await mounted(
      createElement(TaskEditor, {
        today: "2026-12-18",
        task: taskWithLinksAndActivity(),
        activityTypes: [activityType()],
        workstreams: [],
        clients: [],
        depth: 0,
        onClose: () => {},
      }),
    );
    try {
      await act(async () => {});
      const html = container.innerHTML;
      expect(html).toContain("Histórico");
      expect(html).toContain("Mariana Silva");
      expect(html).toContain("Status: A fazer → Fazendo");
      // 12:00 UTC is 09:00 in São Paulo
      expect(html).toContain("15/01/2027, 09:00");
      expect(html).toContain("Tarefa criada");
      // Newest first: the status change reads before the creation
      expect(html.indexOf("Status: A fazer → Fazendo")).toBeLessThan(html.indexOf("Tarefa criada"));
    } finally {
      await cleanup();
    }
  });
});
