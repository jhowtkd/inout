// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskEventsPage } from "@/data/task-events";

const router = { refresh: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/app/assistant-actions", () => ({ quotaAction: vi.fn(), newChatAction: vi.fn() }));

const hoisted = vi.hoisted(() => ({
  listTaskGroupAction: vi.fn(),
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
  listTaskEventsAction: (...args: unknown[]) => hoisted.listTaskEventsAction(...(args as [])),
  listTaskGroupAction: (...args: unknown[]) => hoisted.listTaskGroupAction(...(args as [])),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
  getTaskAction: (...args: unknown[]) => hoisted.getTaskAction(...(args as [])),
}));

import { TaskGroups } from "@/app/_components/workspace/TaskGroups";
import { Workspace } from "@/app/_components/workspace/Workspace";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import type { AuthUser } from "@/auth/users";
import {
  TASK_STATUSES,
  type ActivityType,
  type ClientSummary,
  type CompanionSummary,
  type TaskListItem,
  type TaskStatus,
  type TaskStatusCounts,
  type TaskWithDetails,
} from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!window.matchMedia) {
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

function fullTask(from: TaskListItem, override: Partial<TaskWithDetails> = {}): TaskWithDetails {
  const { detailsLoaded: _ignored, ...rest } = from;
  void _ignored;
  return {
    ...rest,
    description: null,
    copyUrl: null,
    kvUrl: null,
    creativeUrl: null,
    landingPageUrl: null,
    externalRef: null,
    externalSyncedAt: null,
    events: [],
    children: [],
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

beforeEach(() => {
  hoisted.listTaskGroupAction.mockReset();
  hoisted.getTaskAction.mockReset();
  hoisted.listTaskEventsAction.mockReset();
  hoisted.listTaskEventsAction.mockResolvedValue({ ok: true, data: { events: [] } });
  clearAllEditorDrafts();
});

afterEach(() => {
  clearAllEditorDrafts();
});

describe("TaskGroups pagination and lazy loading", () => {
  it("keeps 200 rows and the edited row focused across atomic refreshes, failures and retries", async () => {
    const items = Array.from({ length: 220 }, () => leanTask());
    const props = {
      clients: [CLIENT], today: "2027-01-10", activityTypes: [], workstreams: [],
      statusCounts: { todo: items.length },
    };
    const view = (search = "") => createElement(TaskGroups, {
      ...props,
      tasks: items.slice(0, 50),
      filter: { clientSlug: null, status: null, workstreamId: null, search, taskCode: null },
    });
    const page = async ({ offset, limit }: { offset: number; limit: number }) => ({
      ok: true, data: { tasks: items.slice(offset, offset + limit), hasMore: offset + limit < items.length },
    });
    hoisted.listTaskGroupAction.mockImplementation(page);
    const { container, root, cleanup } = await mounted(view());
    const rows = () => [...container.querySelectorAll<HTMLElement>("[data-task-row-id]")];
    try {
      await act(async () => root.render(view()));
      expect(hoisted.listTaskGroupAction).not.toHaveBeenCalled();
      for (let i = 0; i < 3; i++) await click(buttonWithExactText(container, "Carregar mais"));
      const edit = buttonWithExactText(rows()[189], "Editar");
      edit.focus();
      items[189] = { ...items[189], title: "Salva" };
      await act(async () => root.render(view()));
      expect(rows()).toHaveLength(200);
      expect(rows()[189].textContent).toContain("Salva");
      expect(document.activeElement).toBe(edit);

      const pending = Promise.withResolvers<{ ok: false }>();
      items[80] = { ...items[80], title: "Primeiro lote" };
      hoisted.listTaskGroupAction.mockImplementationOnce(page).mockReturnValueOnce(pending.promise);
      await act(async () => root.render(view()));
      expect(rows()[80].textContent).not.toContain("Primeiro lote");
      await act(async () => pending.resolve({ ok: false }));
      expect(rows()[80].textContent).not.toContain("Primeiro lote");
      expect(document.activeElement).toBe(edit);
      await click(buttonWithExactText(container, "Tentar de novo"));
      expect(rows()[80].textContent).toContain("Primeiro lote");
      expect(rows().map((row) => row.dataset.taskRowId)).toEqual(items.slice(0, 200).map((item) => item.id));
      await click(buttonWithExactText(container, "Carregar mais"));
      expect(rows().map((row) => row.dataset.taskRowId)).toEqual(items.map((item) => item.id));

      const stale = Promise.withResolvers<Awaited<ReturnType<typeof page>>>();
      hoisted.listTaskGroupAction.mockImplementationOnce(page).mockReturnValueOnce(stale.promise);
      await act(async () => root.render(view()));
      await act(async () => root.render(view("outro")));
      await act(async () => stale.resolve(page({ offset: 150, limit: 70 })));
      expect(rows()).toHaveLength(50);
      expect(hoisted.listTaskGroupAction.mock.calls.every(([call]) => call.limit <= 100)).toBe(true);
    } finally {
      await cleanup();
    }
  }, 30_000);

  it("corrects a stale count when another task arrives at the end of a group", async () => {
    const onGroupTotal = vi.fn();
    const { container, cleanup } = await mounted(createElement(TaskGroups, {
      tasks: [leanTask()], clients: [CLIENT], today: "2027-01-10", activityTypes: [], workstreams: [],
      statusCounts: { todo: 2 }, onGroupTotal,
    }));
    try {
      hoisted.listTaskGroupAction.mockResolvedValueOnce({ ok: true, data: { tasks: [leanTask(), leanTask()], hasMore: false } });
      await click(buttonWithExactText(container, "Carregar mais"));
      expect(container.querySelectorAll("[data-task-row-id]")).toHaveLength(3);
      expect(buttonContaining(container, "A fazer").textContent).toContain("3");
      expect(onGroupTotal).toHaveBeenCalledWith("todo", 3);
    } finally {
      await cleanup();
    }
  });

  it("keeps Concluído collapsed until clicked, loads pages on demand, deduplicates and retries", async () => {
    const openTask = leanTask({ title: "Aberta", status: "not_started" });
    const done1 = leanTask({ id: "33333333-3333-4333-8333-000000000001", title: "Concluída 1", status: "done" });
    const done2 = leanTask({ id: "33333333-3333-4333-8333-000000000002", title: "Concluída 2", status: "done" });
    const statusCounts: TaskStatusCounts = { ...EMPTY_COUNTS, not_started: 1, done: 3 };

    const { container, cleanup } = await mounted(
      createElement(TaskGroups, {
        tasks: [openTask],
        clients: [CLIENT],
        today: "2027-01-10",
        activityTypes: [],
        workstreams: [],
        statusCounts,
        filter: { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null },
        selectedClientId: null,
      }),
    );

    try {
      expect(container.textContent).toContain("Aberta");
      const doneTrigger = buttonContaining(container, "Concluído");
      expect(doneTrigger.textContent).toContain("3");
      expect(doneTrigger.getAttribute("aria-expanded")).toBe("false");
      expect(container.textContent).not.toContain("Concluída 1");
      expect(hoisted.listTaskGroupAction).not.toHaveBeenCalled();

      const pendingFirst = Promise.withResolvers<{ ok: true; data: { tasks: TaskListItem[]; hasMore: boolean } }>();
      hoisted.listTaskGroupAction.mockReturnValueOnce(pendingFirst.promise);
      await click(doneTrigger);

      expect(hoisted.listTaskGroupAction).toHaveBeenCalledTimes(1);
      expect(hoisted.listTaskGroupAction).toHaveBeenLastCalledWith({ status: "done", limit: 50, offset: 0 });
      expect(container.textContent).toContain("Carregando tarefas…");

      await act(async () => pendingFirst.resolve({ ok: true, data: { tasks: [done1], hasMore: true } }));
      expect(container.textContent).toContain("Concluída 1");
      expect(buttonWithExactText(container, "Carregar mais")).toBeDefined();

      hoisted.listTaskGroupAction.mockResolvedValueOnce({ ok: false, error: "Falha", fieldErrors: {} });
      await click(buttonWithExactText(container, "Carregar mais"));
      expect(container.textContent).toContain("Não foi possível carregar mais tarefas.");

      hoisted.listTaskGroupAction.mockResolvedValueOnce({
        ok: true,
        data: { tasks: [done1, done2], hasMore: false },
      });
      await click(buttonWithExactText(container, "Tentar de novo"));

      expect(hoisted.listTaskGroupAction).toHaveBeenLastCalledWith({ status: "done", limit: 50, offset: 1 });
      expect((container.textContent ?? "").match(new RegExp(done1.code, "g"))).toHaveLength(1);
      expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(3);
      expect(container.textContent).toContain("Concluída 2");
      expect([...container.querySelectorAll("button")].some((b) => b.textContent === "Carregar mais")).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it("discards a stale Carregar mais response after a filter change", async () => {
    const first = leanTask({ title: "Em andamento 1", status: "in_progress" });
    const staleNext = leanTask({ title: "Fantasma do filtro antigo", status: "in_progress" });
    const statusCounts: TaskStatusCounts = { ...EMPTY_COUNTS, in_progress: 2 };
    const filterA = { clientSlug: null, status: "in_progress" as const, workstreamId: "front", search: "alfa", taskCode: null };
    const filterB = { ...filterA, search: "beta" };

    const pending = Promise.withResolvers<{ ok: true; data: { tasks: TaskListItem[]; hasMore: boolean } }>();
    hoisted.listTaskGroupAction.mockReturnValueOnce(pending.promise);

    const view = (filter: typeof filterA) =>
      createElement(TaskGroups, {
        tasks: [first],
        clients: [CLIENT],
        today: "2027-01-10",
        activityTypes: [],
        workstreams: [],
        statusCounts,
        filter,
        selectedClientId: CLIENT.id,
      });

    const { container, root, cleanup } = await mounted(view(filterA));
    try {
      await click(buttonWithExactText(container, "Carregar mais"));
      expect(hoisted.listTaskGroupAction).toHaveBeenCalledWith({
        clientId: CLIENT.id,
        workstreamId: filterA.workstreamId,
        search: "alfa",
        status: "in_progress",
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
    const first = leanTask({ title: "Aberta inicial", status: "not_started" });
    const new1 = leanTask({ title: "Lote um A", status: "not_started" });
    const new2 = leanTask({ title: "Lote um B", status: "not_started" });
    const new3 = leanTask({ title: "Lote final", status: "not_started" });
    const statusCounts: TaskStatusCounts = { ...EMPTY_COUNTS, not_started: 4 };
    const live = (container: HTMLElement) =>
      [...container.querySelectorAll('[role="status"][aria-live="polite"]')].find((el) =>
        /carregad|Não foi possível carregar mais/.test(el.textContent ?? ""),
      );
    const focusedRowId = () =>
      (document.activeElement as HTMLElement | null)?.closest("[data-task-row-id]")?.getAttribute("data-task-row-id");

    const { container, cleanup } = await mounted(
      createElement(TaskGroups, {
        tasks: [first],
        clients: [CLIENT],
        today: "2027-01-10",
        activityTypes: [],
        workstreams: [],
        statusCounts,
        filter: { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null },
        selectedClientId: null,
      }),
    );

    try {
      hoisted.listTaskGroupAction.mockResolvedValueOnce({ ok: true, data: { tasks: [new1, new2, new1], hasMore: true } });
      const loadMore = buttonWithExactText(container, "Carregar mais");
      loadMore.focus();
      await click(loadMore);

      expect(container.textContent).toContain("Lote um A");
      expect(live(container)?.textContent).toBe("2 tarefas carregadas");
      expect(focusedRowId()).toBe(new1.id);

      hoisted.listTaskGroupAction.mockResolvedValueOnce({ ok: false, error: "Falha", fieldErrors: {} });
      const loadMoreAgain = buttonWithExactText(container, "Carregar mais");
      loadMoreAgain.focus();
      await click(loadMoreAgain);

      expect(live(container)?.textContent).toContain("Não foi possível carregar mais tarefas.");
      expect(document.activeElement?.textContent).toBe("Tentar de novo");

      hoisted.listTaskGroupAction.mockResolvedValueOnce({ ok: true, data: { tasks: [new3], hasMore: false } });
      await click(buttonWithExactText(container, "Tentar de novo"));

      expect(live(container)?.textContent).toBe("1 tarefa carregada");
      expect(focusedRowId()).toBe(new3.id);
      expect([...container.querySelectorAll("button")].some((b) => b.textContent === "Carregar mais")).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it("starts Concluído expanded with preloaded tasks when status=done filter is active", async () => {
    const done = leanTask({ title: "Concluída filtrada", status: "done" });
    const statusCounts: TaskStatusCounts = { ...EMPTY_COUNTS, done: 1 };

    const { container, cleanup } = await mounted(
      createElement(TaskGroups, {
        tasks: [done],
        clients: [CLIENT],
        today: "2027-01-10",
        activityTypes: [],
        workstreams: [],
        statusCounts,
        filter: { clientSlug: null, status: "done", workstreamId: null, search: "", taskCode: null },
        selectedClientId: null,
      }),
    );

    try {
      const doneTrigger = buttonContaining(container, "Concluído");
      expect(doneTrigger.getAttribute("aria-expanded")).toBe("true");
      expect(container.textContent).toContain("Concluída filtrada");
      expect(hoisted.listTaskGroupAction).not.toHaveBeenCalled();
    } finally {
      await cleanup();
    }
  });

  it("keeps row children collapsed by default and remembers expanded children across group moves", async () => {
    const umbrella: ActivityType = {
      id: "type-umbrella",
      name: "Campanha",
      area: "management",
      skipsInternalReview: false,
      isUmbrella: true,
      position: 0,
      archivedAt: null,
      createdAt: new Date("2027-01-10T12:00:00.000Z"),
      updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    };
    const child = leanTask({ title: "Entrega filha", status: "todo" });
    const campaign = leanTask({
      title: "Campanha mãe",
      activityTypeId: umbrella.id,
      activityType: umbrella,
      children: [child],
      derivedStatus: "todo",
    });

    const renderGroup = (derivedStatus: TaskStatus) =>
      createElement(TaskGroups, {
        tasks: [{ ...campaign, derivedStatus, children: [{ ...child, status: derivedStatus }] }],
        clients: [CLIENT],
        today: "2027-01-10",
        activityTypes: [umbrella],
        workstreams: [],
      });

    const { container, root, cleanup } = await mounted(renderGroup("todo"));
    try {
      const toggle = buttonContaining(container, "Mostrar filha (0/1)");
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(container.textContent).not.toContain("Entrega filha");

      await click(toggle);
      const opened = buttonContaining(container, "Ocultar filha (0/1)");
      expect(opened.getAttribute("aria-expanded")).toBe("true");
      expect(container.textContent).toContain("Entrega filha");

      await act(async () => root.render(renderGroup("in_progress")));
      expect(container.textContent).toContain("Fazendo");
      expect(container.textContent).toContain("Entrega filha");
    } finally {
      await cleanup();
    }
  });

  it("loads full task details on demand when expanding a lean task editor and retries on failure", async () => {
    const item = leanTask({ title: "Tarefa enxuta", status: "todo" });
    const pending = Promise.withResolvers<{ ok: false; error: string; fieldErrors: Record<string, string> }>();
    hoisted.getTaskAction.mockReturnValueOnce(pending.promise);

    const { container, cleanup } = await mounted(
      createElement(TaskGroups, {
        tasks: [item],
        clients: [CLIENT],
        today: "2027-01-10",
        activityTypes: [],
        workstreams: [],
      }),
    );

    try {
      await click(buttonWithExactText(container, "Editar"));
      expect(hoisted.getTaskAction).toHaveBeenCalledTimes(1);
      expect(hoisted.getTaskAction).toHaveBeenLastCalledWith(item.id);
      expect(container.textContent).toContain("Carregando detalhes…");

      await act(async () =>
        pending.resolve({ ok: false, error: "Erro ao carregar tarefa", fieldErrors: {} }),
      );
      expect(container.textContent).toContain("Erro ao carregar tarefa");

      hoisted.getTaskAction.mockResolvedValueOnce({
        ok: true,
        data: fullTask(item, {
          description: "Descrição completa sob demanda",
          copyUrl: "https://exemplo.test/copy",
        }),
      });
      await click(buttonWithExactText(container, "Tentar de novo"));

      expect(hoisted.getTaskAction).toHaveBeenCalledTimes(2);
      const textarea = container.querySelector("textarea");
      expect(textarea?.value).toBe("Descrição completa sob demanda");
      const link = [...container.querySelectorAll("a")].find((a) => a.textContent?.includes("Abrir"));
      expect(link?.getAttribute("href")).toBe("https://exemplo.test/copy");
    } finally {
      await cleanup();
    }
  });

  it("renders collapsed Concluído instead of empty state when only done tasks exist", () => {
    const summary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };
    const html = renderToStaticMarkup(
      createElement(Workspace, {
        user: USER,
        clients: [CLIENT],
        tasks: [],
        statusCounts: { ...EMPTY_COUNTS, done: 4 },
        summary,
        activityTypes: [],
        workstreams: [],
        filter: { clientSlug: CLIENT.slug, status: null, workstreamId: null, search: "", taskCode: null },
        pageClientSlug: CLIENT.slug,
      }),
    );

    expect(html).toContain("Concluído");
    expect(html).toContain(">4<");
    expect(html).not.toContain("Crie a primeira tarefa");
  });
});
