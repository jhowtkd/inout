// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const router = { refresh: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/app/assistant-actions", () => ({ askAction: vi.fn(), newChatAction: vi.fn() }));

const hoisted = vi.hoisted(() => ({
  deleteTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  listTaskEventsAction: vi.fn(async () => ({ ok: true as const, data: { events: [] } })),
}));

vi.mock("@/app/actions", () => ({
  createTaskAction: vi.fn(async () => ({ ok: true as const, data: {} })),
  updateTaskAction: vi.fn(async () => ({ ok: true as const, data: {} })),
  deleteTaskAction: hoisted.deleteTaskAction,
  setTaskStatusAction: vi.fn(async () => ({ ok: true as const, data: {} })),
  listTaskEventsAction: hoisted.listTaskEventsAction,
  listTaskGroupAction: vi.fn(async () => ({ ok: true as const, data: { tasks: [], hasMore: false } })),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
  getTaskAction: vi.fn(async () => ({ ok: false as const, error: "not mocked", fieldErrors: {} })),
}));

import { TaskEditor } from "@/app/_components/workspace/TaskEditor";
import { TaskGroups } from "@/app/_components/workspace/TaskGroups";
import * as TaskItemModule from "@/app/_components/workspace/TaskItem";
import { Workspace } from "@/app/_components/workspace/Workspace";
import { TaskAreaHarness } from "./quick-create-harness";
import {
  clearAllEditorDrafts,
  editorDraftKey,
  loadEditorDraft,
  saveEditorDraft,
  snapshotTask,
} from "@/app/_components/workspace/taskEditorState";
import type { AuthUser } from "@/auth/users";
import type { ClientSummary, CompanionSummary, TaskWithDetails } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
{
  // Desktop viewport: happy-dom's own matchMedia would count its default width as compact.
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

const CLIENT: ClientSummary = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Loja Vento Sul",
  slug: "loja-vento-sul",
  channel: "other",
  healthStatus: "ok",
  slaTargetMinutes: null,
  archivedAt: null,
  createdAt: new Date("2027-01-10T12:00:00.000Z"),
  updatedAt: new Date("2027-01-10T12:00:00.000Z"),
  openTaskCount: 2,
  totalTaskCount: 2,
  connectedAdAccountCount: 0,
};

const USER: AuthUser = {
  id: "user-ficticio",
  email: "equipe@agencia.example.test",
  name: "Equipe Fictícia",
  avatarUrl: null,
  role: "member",
};

let seq = 0;
function fullTask(override: Partial<TaskWithDetails> = {}): TaskWithDetails {
  seq += 1;
  return {
    id: `44444444-4444-4444-8444-${String(seq).padStart(12, "0")}`,
    number: 100 + seq,
    code: `IN-${100 + seq}`,
    clientId: CLIENT.id,
    assigneeId: null,
    parentId: null,
    activityTypeId: null,
    workstreamId: null,
    title: `Tarefa ${seq}`,
    description: null,
    status: "todo",
    priority: "normal",
    source: "manual",
    dueAt: null,
    copyUrl: null,
    kvUrl: null,
    creativeUrl: null,
    landingPageUrl: null,
    position: seq,
    externalRef: null,
    externalSyncedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    client: { id: CLIENT.id, name: CLIENT.name, slug: CLIENT.slug, healthStatus: "ok" },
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
    cleanup: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  await act(async () => {});
}

beforeEach(() => {
  vi.stubGlobal("fetch", async () => Response.json({ overview: null }));
  hoisted.deleteTaskAction.mockClear();
  hoisted.listTaskEventsAction.mockClear();
  clearAllEditorDrafts();
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearAllEditorDrafts();
});

describe("TaskGroups per-campaign isolation (#41)", () => {
  it("does not re-render sibling campaigns when toggling row children or opening a child editor", async () => {
    const childA = fullTask({ title: "Entrega A" });
    const campaignA = fullTask({ title: "Campanha A", children: [childA] });
    const childB = fullTask({ title: "Entrega B" });
    const campaignB = fullTask({ title: "Campanha B", children: [childB] });

    const renderedIds: string[] = [];
    const OriginalTaskItem = TaskItemModule.TaskItem;
    const spy = vi.spyOn(TaskItemModule, "TaskItem").mockImplementation((props) => {
      renderedIds.push(props.task.id);
      return OriginalTaskItem(props);
    });

    const { container, cleanup } = await mounted(
      createElement(TaskGroups, {
        tasks: [campaignA, campaignB],
        clients: [CLIENT],
        today: "2027-01-10",
        activityTypes: [],
        workstreams: [],
      }),
    );

    try {
      expect(renderedIds).toEqual([campaignA.id, campaignB.id]);

      renderedIds.length = 0;
      const showButtons = [...container.querySelectorAll("button")].filter((button) =>
        /^Mostrar filhas? \(/.test(button.textContent ?? ""),
      );
      expect(showButtons).toHaveLength(2);
      await click(showButtons[0]!);
      expect(renderedIds).toEqual([campaignA.id]);
      expect(renderedIds).not.toContain(campaignB.id);

      renderedIds.length = 0;
      const firstChildEdit = [...container.querySelectorAll("button")].find(
        (button) => button.textContent === "Editar",
      );
      expect(firstChildEdit).toBeDefined();
      await click(firstChildEdit!);
      expect(renderedIds).toEqual([campaignA.id]);
      expect(renderedIds).not.toContain(campaignB.id);
    } finally {
      spy.mockRestore();
      await cleanup();
    }
  });
});

describe("overdue subtasks on the collapsed root (#115)", () => {
  it("warns about an open overdue child before expanding and shows the child deadline expanded", async () => {
    const doneOverdue = fullTask({
      title: "Filha concluída vencida",
      status: "done",
      dueAt: new Date("2027-01-05T12:00:00.000Z"),
    });
    const overdueChild = fullTask({
      title: "Filha vencida aberta",
      dueAt: new Date("2027-01-05T12:00:00.000Z"),
    });
    const root = fullTask({ title: "Principal sem prazo", children: [doneOverdue, overdueChild] });

    const { container, cleanup } = await mounted(
      createElement(TaskGroups, {
        tasks: [root],
        clients: [CLIENT],
        today: "2027-01-10",
        activityTypes: [],
        workstreams: [],
      }),
    );

    try {
      // Before expanding: the collapsed root (itself without a deadline) warns about the open overdue child.
      expect(container.textContent).toContain("Sem prazo");
      expect(container.textContent).toContain("1 subtarefa vencida");
      expect(container.textContent).not.toContain("Atrasada · 5 de jan.");

      const show = [...container.querySelectorAll("button")].find((button) =>
        /^Mostrar filhas? \(/.test(button.textContent ?? ""),
      );
      expect(show).toBeDefined();
      await click(show!);

      // Expanded: the child row carries its own deadline; the done overdue child does not count as overdue.
      expect(container.textContent).toContain("Atrasada · 5 de jan.");
      expect(container.textContent).not.toContain("1 subtarefa vencida");
    } finally {
      await cleanup();
    }
  });

  it("counts an overdue grandchild below its child", async () => {
    const grandchild = fullTask({ title: "Neta vencida", dueAt: new Date("2027-01-02T12:00:00.000Z") });
    const child = fullTask({ title: "Filha sem prazo", children: [grandchild] });
    const root = fullTask({ title: "Principal com neta vencida", children: [child] });

    const { container, cleanup } = await mounted(
      createElement(TaskGroups, {
        tasks: [root],
        clients: [CLIENT],
        today: "2027-01-10",
        activityTypes: [],
        workstreams: [],
      }),
    );

    try {
      expect(container.textContent).toContain("1 subtarefa vencida");
      const show = [...container.querySelectorAll("button")].find((button) =>
        /^Mostrar filhas? \(/.test(button.textContent ?? ""),
      );
      await click(show!);
      // The child row names the overdue step below it even before the child's editor opens.
      expect(container.textContent).toContain("1 subtarefa vencida abaixo");

      // Once the child's own editor is open, the steps below carry their deadlines and the summary goes away.
      const childEdit = [...container.querySelectorAll("button")].find((button) =>
        (button.getAttribute("aria-label") ?? "").includes("Filha sem prazo"),
      );
      expect(childEdit).toBeDefined();
      await click(childEdit!);
      expect(container.textContent).not.toContain("1 subtarefa vencida abaixo");
    } finally {
      await cleanup();
    }
  });

  it("keeps the overdue warning while a lean child's details fail to load", async () => {
    const grandchild = fullTask({ title: "Neta vencida enxuta", dueAt: new Date("2027-01-02T12:00:00.000Z") });
    const child = { ...fullTask({ title: "Filha enxuta", children: [grandchild] }), detailsLoaded: false as const };
    const root = fullTask({ title: "Principal da filha enxuta", children: [child] });

    const { container, cleanup } = await mounted(
      createElement(TaskGroups, {
        tasks: [root],
        clients: [CLIENT],
        today: "2027-01-10",
        activityTypes: [],
        workstreams: [],
      }),
    );

    try {
      const show = [...container.querySelectorAll("button")].find((button) =>
        /^Mostrar filhas? \(/.test(button.textContent ?? ""),
      );
      await click(show!);
      expect(container.textContent).toContain("1 subtarefa vencida abaixo");

      // Opening the lean child only reaches the loader (its steps stay off screen), and with the mocked
      // getTaskAction failing, the warning must survive in the failure notice instead of vanishing.
      const childEdit = [...container.querySelectorAll("button")].find((button) =>
        (button.getAttribute("aria-label") ?? "").includes("Filha enxuta"),
      );
      expect(childEdit).toBeDefined();
      await click(childEdit!);
      await act(async () => {});
      expect(container.textContent).toContain("not mocked");
      expect(container.textContent).toContain("1 subtarefa vencida abaixo");
    } finally {
      await cleanup();
    }
  });
});

describe("TaskEditor draft cleanup on delete (#41)", () => {
  it("clears standalone, row and editor draft slots when deleting a task from the row", async () => {
    const target = fullTask({ title: "Entrega alvo" });
    const other = fullTask({ title: "Outra entrega" });
    const values = { ...snapshotTask(target), title: "Rascunho pendente" };
    const touched = new Set(["title"] as const);

    saveEditorDraft(editorDraftKey(target.id), values, touched);
    saveEditorDraft(editorDraftKey(target.id, "row"), values, touched);
    saveEditorDraft(editorDraftKey(target.id, "editor"), values, touched);
    saveEditorDraft(editorDraftKey(other.id, "row"), snapshotTask(other), touched);

    const onClose = vi.fn();
    const { container, cleanup } = await mounted(
      createElement(TaskEditor, {
        today: "2026-12-18",
        task: target,
        draftOrigin: "row",
        activityTypes: [],
        workstreams: [],
        clients: [CLIENT],
        depth: 1,
        onClose,
      }),
    );

    try {
      const moreBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="Mais ações para ${target.code}"]`);
      expect(moreBtn).not.toBeNull();
      await click(moreBtn!);

      const menuId = moreBtn!.getAttribute("aria-controls");
      const menu = menuId ? document.getElementById(menuId) : null;
      expect(menu).not.toBeNull();
      const deleteBtn = [...menu!.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (button) => button.textContent?.trim() === "Excluir tarefa",
      );
      expect(deleteBtn).toBeDefined();
      await click(deleteBtn!);

      const dialog = document.querySelector<HTMLElement>('dialog[open][role="alertdialog"]');
      expect(dialog).not.toBeNull();
      const confirmBtn = [...dialog!.querySelectorAll("button")].find(
        (button) => button.textContent === "Excluir",
      );
      expect(confirmBtn).toBeDefined();
      await click(confirmBtn!);

      expect(hoisted.deleteTaskAction).toHaveBeenCalledWith(target.id);
      expect(onClose).toHaveBeenCalledOnce();
      expect(loadEditorDraft(target.id)).toBeNull();
      expect(loadEditorDraft(`row:${target.id}`)).toBeNull();
      expect(loadEditorDraft(`editor:${target.id}`)).toBeNull();
      expect(loadEditorDraft(`row:${other.id}`)).not.toBeNull();
    } finally {
      await cleanup();
    }
  });
});

describe("Workspace loading feedback during navigation (F-03)", () => {
  it("shows aria-busy and searching status while keeping QuickCreateBar active", async () => {
    // Below 1280 px, where the bar is part of the list; wider, it opens over the page.
    const desktop = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...desktop(query), matches: query.includes("1279") })) as typeof desktop;
    const sample = fullTask({ title: "Campanha em pauta" });
    const { container, cleanup } = await mounted(
      createElement(TaskAreaHarness, {
        clients: [CLIENT],
        selectedClient: CLIENT,
        pageClientSlug: CLIENT.slug,
        workstreams: [],
        tasks: [sample],
        filter: { clientSlug: CLIENT.slug, status: null, workstreamId: null, search: "", taskCode: null },
        activityTypes: [],
        today: "2027-01-10",
        hasAnyTasks: true,
        hasNarrowingFilter: false,
        isNavigating: true,
        isSearching: true,
        onCreateClient: () => {},
        onClearFilters: () => {},
      }),
    );

    try {
      const busyRegion = container.querySelector('[aria-busy="true"]');
      expect(busyRegion).not.toBeNull();
      const status = busyRegion!.querySelector('[role="status"]');
      expect(status?.textContent).toContain("Buscando tarefas…");
      const newTask = [...container.querySelectorAll("button")].find((button) => button.textContent === "Nova tarefa");
      await click(newTask!);
      const quickInput = [...container.querySelectorAll<HTMLInputElement>("input")].find((input) =>
        input.placeholder.includes("Nova tarefa"),
      );
      expect(quickInput?.disabled).toBe(false);
    } finally {
      await cleanup();
      window.matchMedia = desktop;
    }
  });

  it("renders skeletons instead of flashing empty states while navigating with no rows yet", async () => {
    const { container, cleanup } = await mounted(
      createElement(TaskAreaHarness, {
        clients: [CLIENT],
        selectedClient: null,
        pageClientSlug: null,
        workstreams: [],
        tasks: [],
        filter: { clientSlug: null, status: null, workstreamId: null, search: "termo", taskCode: null },
        activityTypes: [],
        today: "2027-01-10",
        hasAnyTasks: false,
        hasNarrowingFilter: true,
        isNavigating: true,
        isSearching: false,
        onCreateClient: () => {},
        onClearFilters: () => {},
      }),
    );

    try {
      const busyRegion = container.querySelector('[aria-busy="true"]');
      expect(busyRegion).not.toBeNull();
      expect(busyRegion!.querySelector('[role="status"]')?.textContent).toContain("Carregando tarefas…");
      expect(container.textContent).not.toContain("Nenhuma tarefa encontrada");
      expect(container.textContent).not.toContain("Crie a primeira tarefa");
    } finally {
      await cleanup();
    }
  });

  it("never disables the search input in Workspace", async () => {
    const summary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };
    const { container, cleanup } = await mounted(
      createElement(Workspace, {
        user: USER,
        clients: [CLIENT],
        tasks: [],
        summary,
        activityTypes: [],
        workstreams: [],
        filter: { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null },
        pageClientSlug: null,
      }),
    );

    try {
      const search = container.querySelector<HTMLInputElement>('input[type="search"]');
      expect(search).not.toBeNull();
      expect(search!.disabled).toBe(false);
      expect(search!.getAttribute("aria-disabled")).not.toBe("true");
    } finally {
      await cleanup();
    }
  });
});
