// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { TaskEventsPage } from "@/data/task-events";

const router = { refresh: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/app/assistant-actions", () => ({ askAction: vi.fn(), newChatAction: vi.fn() }));

const hoisted = vi.hoisted(() => ({
  listTaskDueGroupAction: vi.fn(),
  getTaskAction: vi.fn(),
  listTaskEventsAction: vi.fn(
    async (): Promise<{ ok: true; data: TaskEventsPage }> => ({ ok: true, data: { events: [] } }),
  ),
}));

vi.mock("@/app/actions", () => ({
  createTaskAction: vi.fn(async () => ({ ok: true as const, data: {} })),
  updateTaskAction: vi.fn(async () => ({ ok: true as const, data: {} })),
  deleteTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  setTaskStatusAction: vi.fn(async () => ({ ok: true as const, data: {} })),
  revertTaskStatusAction: vi.fn(async () => ({ ok: true as const, data: {} })),
  listTaskEventsAction: (...args: unknown[]) => hoisted.listTaskEventsAction(...(args as [])),
  listTaskDueGroupAction: (...args: unknown[]) => hoisted.listTaskDueGroupAction(...(args as [])),
  listTaskGroupAction: vi.fn(async () => ({ ok: true as const, data: { tasks: [], hasMore: false } })),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
  getTaskAction: (...args: unknown[]) => hoisted.getTaskAction(...(args as [])),
  searchTasksAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  createClientAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateClientAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteClientAction: vi.fn(async () => ({ ok: true as const, data: null })),
  setClientArchivedAction: vi.fn(async () => ({ ok: true as const, data: null })),
  logoutAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createSubtaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateSubtaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteSubtaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  listAdAccountsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  createAdAccountAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateAdAccountAction: vi.fn(async () => ({ ok: true as const, data: null })),
  setAdAccountActiveAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createWorkstreamAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateWorkstreamAction: vi.fn(async () => ({ ok: true as const, data: null })),
}));

import { TaskDueGroups } from "@/app/_components/workspace/TaskDueGroups";
import { Workspace } from "@/app/_components/workspace/Workspace";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import type { AuthUser } from "@/auth/users";
import {
  TASK_DUE_GROUPS,
  TASK_STATUSES,
  type ClientSummary,
  type CompanionSummary,
  type TaskDueCounts,
  type TaskListItem,
  type TaskStatusCounts,
} from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
{
  // Desktop viewport: happy-dom's own matchMedia would count its default width as compact.
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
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
  openTaskCount: 1,
  totalTaskCount: 1,
  connectedAdAccountCount: 0,
};

const USER: AuthUser = {
  id: "user-ficticio",
  email: "equipe@agencia.example.test",
  name: "Equipe Fictícia",
  avatarUrl: null,
  role: "member",
};

const EMPTY_COUNTS: TaskStatusCounts = Object.fromEntries(TASK_STATUSES.map((status) => [status, 0])) as TaskStatusCounts;
const EMPTY_DUE_COUNTS: TaskDueCounts = Object.fromEntries(TASK_DUE_GROUPS.map((group) => [group, 0])) as TaskDueCounts;
const SUMMARY: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };
const FRONT_ID = "123e4567-e89b-12d3-a456-426614174000";
const EMPTY_FILTER = { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null };

let seq = 0;
function leanTask(override: Partial<TaskListItem> = {}): TaskListItem {
  seq += 1;
  return {
    id: `22222222-2222-4222-8222-${String(seq).padStart(12, "0")}`,
    number: 100 + seq,
    code: `IN-${100 + seq}`,
    clientId: CLIENT.id,
    assigneeId: null,
    parentId: null,
    activityTypeId: null,
    workstreamId: null,
    title: `Tarefa ${seq}`,
    status: "todo",
    priority: "normal",
    source: "manual",
    dueAt: null,
    position: seq,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    client: { id: CLIENT.id, name: CLIENT.name, slug: CLIENT.slug, healthStatus: "ok" },
    activityType: null,
    workstream: null,
    children: [],
    derivedStatus: null,
    detailsLoaded: false,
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

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  await act(async () => {});
}

function buttonContaining(container: HTMLElement, text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes(text));
  if (!found) throw new Error(`button containing "${text}" not found`);
  return found;
}

function buttonWithExactText(container: HTMLElement, text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((button) => button.textContent === text);
  if (!found) throw new Error(`button "${text}" not found`);
  return found;
}

function controlByText(container: HTMLElement, text: string): HTMLElement {
  const candidates = [...container.querySelectorAll<HTMLElement>('[role="radio"], input[type="radio"], label, button')];
  const found = candidates.find((element) => {
    if (element.getAttribute("aria-label") === text) return true;
    if (element.tagName === "INPUT") return false;
    if (element.tagName === "LABEL") return element.textContent?.trim() === text;
    return element.textContent?.trim() === text;
  });
  if (!found) throw new Error(`control "${text}" not found`);
  return found;
}

beforeEach(() => {
  router.replace.mockReset();
  router.refresh.mockReset();
  hoisted.listTaskDueGroupAction.mockReset();
  hoisted.getTaskAction.mockReset();
  hoisted.listTaskEventsAction.mockReset();
  hoisted.listTaskEventsAction.mockResolvedValue({ ok: true, data: { events: [] } });
  clearAllEditorDrafts();
});

afterEach(() => {
  clearAllEditorDrafts();
});

describe("TaskDueGroups", () => {
  it("renders the due groups in order, filters rows into buckets and pages Concluídas on demand", async () => {
    const late = leanTask({ title: "Atrasada", dueAt: new Date("2026-12-17T15:00:00Z") });
    const today = leanTask({ title: "Para hoje", dueAt: new Date("2026-12-18T15:00:00Z") });
    const week = leanTask({ title: "Fim de semana", dueAt: new Date("2026-12-19T15:00:00Z") });
    const later = leanTask({ title: "Semana que vem", dueAt: new Date("2026-12-21T15:00:00Z") });
    const noDue = leanTask({ title: "Sem data", dueAt: null });
    const dueCounts: TaskDueCounts = { late: 1, today: 1, week: 1, later: 1, no_due: 1, done: 2 };

    const { container, cleanup } = await mounted(
      createElement(TaskDueGroups, {
        tasks: [late, today, week, later, noDue],
        clients: [CLIENT],
        today: "2026-12-18",
        activityTypes: [],
        workstreams: [],
        dueCounts,
        filter: EMPTY_FILTER,
        selectedClientId: null,
      }),
    );

    try {
      const labels = ["Atrasadas", "Hoje", "Esta semana", "Depois", "Sem prazo", "Concluídas"];
      const text = container.textContent ?? "";
      for (const label of labels) expect(text).toContain(label);
      const positions = labels.map((label) => text.indexOf(label));
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
      expect(text).toContain("Atrasada");
      expect(text).toContain("Para hoje");
      expect(text).toContain("Fim de semana");
      expect(text).toContain("Semana que vem");
      expect(text).toContain("Sem data");
      // Each open group is expanded with its count in the trigger
      expect(buttonContaining(container, "Atrasadas").textContent).toContain("1");
      expect(buttonContaining(container, "Atrasadas").getAttribute("aria-expanded")).toBe("true");

      const doneTrigger = buttonContaining(container, "Concluídas");
      expect(doneTrigger.textContent).toContain("2");
      expect(doneTrigger.getAttribute("aria-expanded")).toBe("false");
      expect(hoisted.listTaskDueGroupAction).not.toHaveBeenCalled();

      const done1 = leanTask({ id: "33333333-3333-4333-8333-000000000001", title: "Concluída 1", status: "done" });
      const done2 = leanTask({ id: "33333333-3333-4333-8333-000000000002", title: "Concluída 2", status: "done" });
      const pending = Promise.withResolvers<{ ok: true; data: { tasks: TaskListItem[]; hasMore: boolean } }>();
      hoisted.listTaskDueGroupAction.mockReturnValueOnce(pending.promise);
      await click(doneTrigger);

      expect(hoisted.listTaskDueGroupAction).toHaveBeenCalledTimes(1);
      expect(hoisted.listTaskDueGroupAction).toHaveBeenLastCalledWith({ group: "done", limit: 50, offset: 0 });
      expect(container.textContent).toContain("Carregando tarefas…");

      await act(async () => pending.resolve({ ok: true, data: { tasks: [done1], hasMore: true } }));
      expect(container.textContent).toContain("Concluída 1");
      expect(buttonWithExactText(container, "Carregar mais")).toBeDefined();

      hoisted.listTaskDueGroupAction.mockResolvedValueOnce({ ok: false, error: "Falha", fieldErrors: {} });
      await click(buttonWithExactText(container, "Carregar mais"));
      expect(container.textContent).toContain("Não foi possível carregar mais tarefas.");

      hoisted.listTaskDueGroupAction.mockResolvedValueOnce({
        ok: true,
        data: { tasks: [done1, done2], hasMore: false },
      });
      await click(buttonWithExactText(container, "Tentar de novo"));

      expect(hoisted.listTaskDueGroupAction).toHaveBeenLastCalledWith({ group: "done", limit: 50, offset: 1 });
      expect((container.textContent ?? "").match(new RegExp(done1.code, "g"))).toHaveLength(1);
      expect(container.textContent).toContain("Concluída 2");
      expect([...container.querySelectorAll("button")].some((b) => b.textContent === "Carregar mais")).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it("passes the active filters to the due page action and discards stale responses after a filter change", async () => {
    const first = leanTask({ title: "Aberta 1", dueAt: new Date("2026-12-17T15:00:00Z") });
    const staleNext = leanTask({ title: "Fantasma do filtro antigo", dueAt: new Date("2026-12-17T15:00:00Z") });
    const dueCounts: TaskDueCounts = { ...EMPTY_DUE_COUNTS, late: 2 };
    const filterA = { ...EMPTY_FILTER, status: "todo" as const, workstreamId: FRONT_ID, search: "alfa" };
    const filterB = { ...filterA, search: "beta" };

    const pending = Promise.withResolvers<{ ok: true; data: { tasks: TaskListItem[]; hasMore: boolean } }>();
    hoisted.listTaskDueGroupAction.mockReturnValueOnce(pending.promise);

    const view = (filter: typeof filterA) =>
      createElement(TaskDueGroups, {
        tasks: [first],
        clients: [CLIENT],
        today: "2026-12-18",
        activityTypes: [],
        workstreams: [],
        dueCounts,
        filter,
        selectedClientId: CLIENT.id,
      });

    const { container, root, cleanup } = await mounted(view(filterA));
    try {
      await click(buttonWithExactText(container, "Carregar mais"));
      expect(hoisted.listTaskDueGroupAction).toHaveBeenCalledWith({
        clientId: CLIENT.id,
        workstreamId: FRONT_ID,
        search: "alfa",
        status: "todo",
        group: "late",
        limit: 50,
        offset: 1,
      });

      await act(async () => root.render(view(filterB)));
      await act(async () => pending.resolve({ ok: true, data: { tasks: [staleNext], hasMore: false } }));
      expect(container.textContent).not.toContain("Fantasma do filtro antigo");
    } finally {
      await cleanup();
    }
  });

  it("announces each loaded batch and moves focus to its first new row; on failure it focuses retry", async () => {
    const past = new Date("2026-12-17T15:00:00Z");
    const first = leanTask({ title: "Atrasada inicial", dueAt: past });
    const new1 = leanTask({ title: "Lote um A", dueAt: past });
    const new2 = leanTask({ title: "Lote um B", dueAt: past });
    const new3 = leanTask({ title: "Lote final", dueAt: past });
    const dueCounts: TaskDueCounts = { ...EMPTY_DUE_COUNTS, late: 4 };
    const live = (container: HTMLElement) =>
      [...container.querySelectorAll('[role="status"][aria-live="polite"]')].find((el) =>
        /carregad|Não foi possível carregar mais/.test(el.textContent ?? ""),
      );
    const focusedRowId = () =>
      (document.activeElement as HTMLElement | null)?.closest("[data-task-row-id]")?.getAttribute("data-task-row-id");

    const { container, cleanup } = await mounted(
      createElement(TaskDueGroups, {
        tasks: [first],
        clients: [CLIENT],
        today: "2026-12-18",
        activityTypes: [],
        workstreams: [],
        dueCounts,
        filter: EMPTY_FILTER,
        selectedClientId: null,
      }),
    );

    try {
      hoisted.listTaskDueGroupAction.mockResolvedValueOnce({ ok: true, data: { tasks: [new1, new2, new1], hasMore: true } });
      const loadMore = buttonWithExactText(container, "Carregar mais");
      loadMore.focus();
      await click(loadMore);

      expect(container.textContent).toContain("Lote um A");
      expect(live(container)?.textContent).toBe("2 tarefas carregadas");
      expect(focusedRowId()).toBe(new1.id);

      hoisted.listTaskDueGroupAction.mockResolvedValueOnce({ ok: false, error: "Falha", fieldErrors: {} });
      const loadMoreAgain = buttonWithExactText(container, "Carregar mais");
      loadMoreAgain.focus();
      await click(loadMoreAgain);

      expect(live(container)?.textContent).toContain("Não foi possível carregar mais tarefas.");
      expect(document.activeElement?.textContent).toBe("Tentar de novo");

      hoisted.listTaskDueGroupAction.mockResolvedValueOnce({ ok: true, data: { tasks: [new3], hasMore: false } });
      await click(buttonWithExactText(container, "Tentar de novo"));

      expect(live(container)?.textContent).toBe("1 tarefa carregada");
      expect(focusedRowId()).toBe(new3.id);
      expect([...container.querySelectorAll("button")].some((b) => b.textContent === "Carregar mais")).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it("starts Concluídas expanded with preloaded tasks when the status=done filter is active", async () => {
    const done = leanTask({ title: "Concluída filtrada", status: "done", dueAt: null });
    const dueCounts: TaskDueCounts = { ...EMPTY_DUE_COUNTS, done: 1 };

    const { container, cleanup } = await mounted(
      createElement(TaskDueGroups, {
        tasks: [done],
        clients: [CLIENT],
        today: "2026-12-18",
        activityTypes: [],
        workstreams: [],
        dueCounts,
        filter: { ...EMPTY_FILTER, status: "done" },
        selectedClientId: null,
      }),
    );

    try {
      const doneTrigger = buttonContaining(container, "Concluídas");
      expect(doneTrigger.getAttribute("aria-expanded")).toBe("true");
      expect(container.textContent).toContain("Concluída filtrada");
      expect(hoisted.listTaskDueGroupAction).not.toHaveBeenCalled();
    } finally {
      await cleanup();
    }
  });
});

describe("Workspace grouping by due date", () => {
  function workspace(overrides: Record<string, unknown> = {}) {
    return createElement(Workspace, {
      user: USER,
      clients: [CLIENT],
      tasks: [],
      statusCounts: EMPTY_COUNTS,
      summary: SUMMARY,
      activityTypes: [],
      workstreams: [],
      filter: EMPTY_FILTER,
      pageClientSlug: null,
      ...overrides,
    });
  }

  it("shows Agrupar por in the header and navigates with grupo=prazo preserving filters", async () => {
    const filter = { ...EMPTY_FILTER, clientSlug: CLIENT.slug, status: "todo" as const, search: "urgente" };
    const { container, root, cleanup } = await mounted(workspace({ filter }));
    try {
      const group = container.querySelector('[role="radiogroup"]');
      expect(group?.getAttribute("aria-label")).toBe("Agrupar por");
      expect(container.textContent).toContain("Agrupar por");

      await click(controlByText(container, "Prazo"));
      expect(router.replace).toHaveBeenLastCalledWith(
        "/?cliente=loja-vento-sul&status=todo&busca=urgente&grupo=prazo",
        { scroll: false },
      );

      // When the address lands with the due grouping, due groups show and the segment is selected.
      const dueDay = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      const dueTask = leanTask({ title: "Vence daqui a um mês", dueAt: dueDay });
      const dueFilter = { ...filter, groupBy: "due" as const };
      await act(async () =>
        root.render(
          workspace({
            filter: dueFilter,
            tasks: [dueTask],
            statusCounts: { ...EMPTY_COUNTS, todo: 1 },
            dueCounts: { ...EMPTY_DUE_COUNTS, later: 1 },
          }),
        ),
      );
      expect(container.textContent).toContain("Depois");
      expect(container.textContent).toContain("Vence daqui a um mês");
      const prazo = controlByText(container, "Prazo");
      const prazoChecked =
        prazo.getAttribute("aria-checked") === "true" ||
        (prazo.tagName === "INPUT" && (prazo as HTMLInputElement).checked) ||
        Boolean(prazo.querySelector<HTMLInputElement>('input[type="radio"]')?.checked);
      expect(prazoChecked).toBe(true);

      router.replace.mockClear();
      await click(controlByText(container, "Etapa"));
      expect(router.replace).toHaveBeenLastCalledWith(
        "/?cliente=loja-vento-sul&status=todo&busca=urgente",
        { scroll: false },
      );
    } finally {
      await cleanup();
    }
  });
});
