// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const hoisted = vi.hoisted(() => ({
  setTaskStatusAction: vi.fn(async () => ({ ok: true as const, data: null })),
  revertTaskStatusAction: vi.fn(async () => ({ ok: true as const, data: null })),
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({
    ok: true as const,
    data: { alert: null, task: { code: "IN-101" } },
  })),
}));

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/actions", () => ({
  setTaskStatusAction: hoisted.setTaskStatusAction,
  revertTaskStatusAction: hoisted.revertTaskStatusAction,
  acknowledgeAlertAction: hoisted.acknowledgeAlertAction,
  createCorrectiveTaskAction: hoisted.createCorrectiveTaskAction,
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  listTaskEventsAction: vi.fn(async () => ({ ok: true as const, data: { events: [] } })),
  updateTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  listTaskGroupAction: vi.fn(async () => ({ ok: true as const, data: { tasks: [], hasMore: false } })),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
  getTaskAction: vi.fn(async () => ({ ok: false as const, error: "not mocked", fieldErrors: {} })),
}));

import { AlertActions } from "@/app/_components/workspace/AlertActions";
import { CompanionPanel } from "@/app/_components/workspace/CompanionPanel";
import { TaskPanel, type TaskPanelView } from "@/app/_components/workspace/TaskPanel";
import { clearAllEditorDrafts, loadEditorDraft } from "@/app/_components/workspace/taskEditorState";
import type {
  ActivityType,
  AgentAlertListItem,
  ClientSummary,
  CompanionSummary,
  PriorityItem,
  PriorityTaskItem,
  TaskWithDetails,
} from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function stubMatchMedia(isPhone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: isPhone && query.includes("767"),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

const client: ClientSummary = {
  id: "client-1",
  name: "Loja Aurora",
  slug: "loja-aurora",
  channel: "meta_ads",
  healthStatus: "ok",
  slaTargetMinutes: null,
  archivedAt: null,
  createdAt: new Date("2026-12-10T12:00:00.000Z"),
  updatedAt: new Date("2026-12-10T12:00:00.000Z"),
  openTaskCount: 1,
  totalTaskCount: 1,
  connectedAdAccountCount: 0,
};

const standardType: ActivityType = {
  id: "type-1",
  name: "Criativo",
  area: "creative",
  skipsInternalReview: false,
  isUmbrella: false,
  position: 0,
  archivedAt: null,
  createdAt: new Date("2026-12-10T12:00:00.000Z"),
  updatedAt: new Date("2026-12-10T12:00:00.000Z"),
};

const fastType: ActivityType = { ...standardType, id: "type-2", name: "Gestão", area: "management", skipsInternalReview: true };
const umbrellaType: ActivityType = { ...standardType, id: "type-3", name: "Campanha", isUmbrella: true };

function buildTask(overrides: Partial<TaskWithDetails> = {}): TaskWithDetails {
  const activityType = standardType;
  return {
    id: "task-1",
    number: 10,
    code: "IN-10",
    clientId: client.id,
    client: { id: client.id, name: client.name, slug: client.slug, healthStatus: "ok" },
    assigneeId: null,
    parentId: null,
    activityTypeId: activityType.id,
    activityType: { id: activityType.id, name: activityType.name, area: activityType.area, skipsInternalReview: activityType.skipsInternalReview, isUmbrella: activityType.isUmbrella },
    workstreamId: null,
    workstream: null,
    title: "Revisar criativos",
    description: null,
    status: "todo",
    priority: "high",
    source: "manual",
    dueAt: null,
    copyUrl: null,
    kvUrl: null,
    creativeUrl: null,
    landingPageUrl: null,
    position: 0,
    externalRef: null,
    externalSyncedAt: null,
    createdAt: new Date("2026-12-10T12:00:00.000Z"),
    updatedAt: new Date("2026-12-10T12:00:00.000Z"),
    children: [],
    derivedStatus: null,
    events: [],
    ...overrides,
  };
}

function alertFixture(overrides: Partial<AgentAlertListItem> = {}): AgentAlertListItem {
  return {
    id: "alert-1",
    agent: "meta_ads",
    clientId: client.id,
    adAccountId: "conta-1",
    kind: "overspend_month",
    severity: "critical",
    state: "open",
    title: "Gasto acima da verba",
    detail: "A conta gastou acima do previsto. Fonte: Meta Ads.",
    metrics: {},
    dataAsOf: "2026-12-10",
    dedupeKey: "conta-1:overspend_month:2026-12",
    lastNotifiedAt: new Date("2026-12-10T12:00:00.000Z"),
    createdTaskId: null,
    acknowledgedBy: null,
    createdAt: new Date("2026-12-10T12:00:00.000Z"),
    updatedAt: new Date("2026-12-10T12:00:00.000Z"),
    clientName: client.name,
    clientSlug: client.slug,
    accountName: "Aurora · Meta",
    ...overrides,
  };
}

function priorityTask(overrides: Partial<PriorityTaskItem["task"]> = {}): PriorityTaskItem {
  return {
    kind: "task",
    score: 7,
    reasons: ["overdue", "urgent"],
    task: {
      id: "task-1",
      code: "IN-310",
      title: "Revisar criativos",
      status: "in_progress",
      priority: "urgent",
      dueAt: new Date("2026-12-17T15:00:00Z"),
      clientName: "Loja Aurora",
      clientSlug: "loja-aurora",
      rootCode: null,
      rootTitle: null,
      ...overrides,
    },
  };
}

const summary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };

describe("TaskPanel", () => {
  let host: HTMLElement;
  let root: Root;

  beforeEach(() => {
    stubMatchMedia(false);
    clearAllEditorDrafts();
    hoisted.setTaskStatusAction.mockClear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  const button = (label: string) =>
    Array.from(host.querySelectorAll("button")).find((element) => element.textContent?.trim() === label) ?? null;

  const titleInput = (value: string) =>
    Array.from(host.querySelectorAll("input")).find((input) => input.value === value) ?? null;

  async function renderPanel(
    panel: TaskPanelView | null,
    options: { isOpen?: boolean; onClose?: () => void; onOpenAlert?: (alert: AgentAlertListItem) => void } = {},
  ) {
    const onClose = options.onClose ?? vi.fn();
    await act(async () => {
      root.render(
        createElement(TaskPanel, {
          isOpen: options.isOpen ?? true,
          panel,
          activityTypes: [standardType, fastType, umbrellaType],
          workstreams: [],
          clients: [client],
          onClose,
          ...(options.onOpenAlert ? { onOpenAlert: options.onOpenAlert } : {}),
        }),
      );
    });
    return { onClose };
  }

  it("shows the task, the pipeline step and the single forward action", async () => {
    const task = buildTask();
    await renderPanel({ code: task.code, task, isLoading: false });

    expect(host.textContent).toContain("Revisar criativos");
    expect(host.textContent).toContain("Loja Aurora · IN-10");
    expect(host.textContent).toContain("etapa 3 de 8");
    // All eight pipeline steps are labelled in the stepper
    for (const label of ["Não iniciado", "Briefing", "A fazer", "Fazendo", "Aprovação interna", "Aprovação cliente", "Aguardando cliente", "Concluído"]) {
      expect(host.textContent).toContain(label);
    }

    const advance = button("Avançar para Fazendo");
    expect(advance).not.toBeNull();
    await act(async () => {
      advance!.click();
    });
    expect(hoisted.setTaskStatusAction).toHaveBeenCalledTimes(1);
    expect(hoisted.setTaskStatusAction).toHaveBeenCalledWith("task-1", "in_progress");
  });

  it("takes initial focus on the content area instead of the header close button", async () => {
    const task = buildTask();
    await renderPanel({ code: task.code, task, isLoading: false });

    // The header close button carries a tooltip on focus; starting there would make the first Escape
    // dismiss the tooltip instead of the panel, so the scrollable content is the data-autofocus target.
    const target = host.querySelector<HTMLElement>("[data-autofocus]");
    expect(target).not.toBeNull();
    expect(target!.getAttribute("tabindex")).toBe("-1");
    expect(target!.textContent).toContain("etapa 3 de 8");
    expect(target!.querySelector("button")?.textContent?.trim()).toBe("Avançar para Fazendo");
  });

  it("skips the internal review when the activity type waives it", async () => {
    const task = buildTask({
      id: "task-2",
      code: "IN-11",
      status: "in_progress",
      activityTypeId: fastType.id,
      activityType: { id: fastType.id, name: fastType.name, area: fastType.area, skipsInternalReview: true, isUmbrella: false },
    });
    await renderPanel({ code: task.code, task, isLoading: false });

    expect(host.textContent).toContain("etapa 4 de 8");
    const advance = button("Avançar para Aprovação cliente");
    expect(advance).not.toBeNull();
    await act(async () => {
      advance!.click();
    });
    expect(hoisted.setTaskStatusAction).toHaveBeenCalledWith("task-2", "client_review");
  });

  it("offers the finish action on the last waiting step and nothing once done", async () => {
    const waiting = buildTask({ id: "task-3", code: "IN-12", status: "awaiting_client" });
    await renderPanel({ code: waiting.code, task: waiting, isLoading: false });
    expect(host.textContent).toContain("etapa 7 de 8");
    const finish = button("Concluir tarefa");
    expect(finish).not.toBeNull();
    await act(async () => {
      finish!.click();
    });
    expect(hoisted.setTaskStatusAction).toHaveBeenCalledWith("task-3", "done");

    const done = buildTask({ id: "task-4", code: "IN-13", status: "done" });
    await renderPanel({ code: done.code, task: done, isLoading: false });
    expect(host.textContent).toContain("etapa 8 de 8");
    expect(button("Concluir tarefa")).toBeNull();
    expect(button("Avançar para Concluído")).toBeNull();
  });

  it("hides the forward action for an umbrella task and for a briefing without a type", async () => {
    const umbrella = buildTask({
      id: "task-5",
      code: "IN-14",
      status: "in_progress",
      derivedStatus: "in_progress",
      activityTypeId: umbrellaType.id,
      activityType: { id: umbrellaType.id, name: umbrellaType.name, area: umbrellaType.area, skipsInternalReview: false, isUmbrella: true },
    });
    await renderPanel({ code: umbrella.code, task: umbrella, isLoading: false });
    expect(host.textContent).toContain("etapa 4 de 8");
    expect(button("Avançar para Aprovação interna")).toBeNull();
    expect(button("Avançar para Aprovação cliente")).toBeNull();

    const untyped = buildTask({ id: "task-6", code: "IN-15", status: "briefing", activityTypeId: null, activityType: null });
    await renderPanel({ code: untyped.code, task: untyped, isLoading: false });
    expect(button("Avançar para A fazer")).toBeNull();
  });

  it("marks a task created by an agent alert", async () => {
    const agentTask = buildTask({ id: "task-7", code: "IN-16", source: "agent" });
    await renderPanel({ code: agentTask.code, task: agentTask, isLoading: false });
    expect(host.textContent).toContain("Criada a partir de um aviso do agente");

    const manualTask = buildTask({ id: "task-8", code: "IN-17", source: "manual" });
    await renderPanel({ code: manualTask.code, task: manualTask, isLoading: false });
    expect(host.textContent).not.toContain("Criada a partir de um aviso do agente");
  });

  it("leads from the agent badge back to the alert that created the task", async () => {
    const agentTask = buildTask({ id: "task-9", code: "IN-18", source: "agent" });
    const sourceAlert = alertFixture({ state: "acknowledged", createdTaskId: "task-9", createdTaskCode: "IN-18" });
    const onOpenAlert = vi.fn();
    await renderPanel({ code: agentTask.code, task: agentTask, sourceAlert, isLoading: false }, { onOpenAlert });
    const badge = button("Criada a partir de um aviso do agente");
    expect(badge).not.toBeNull();
    expect(badge!.getAttribute("aria-label")).toBe("Criada a partir de um aviso do agente — abrir o aviso");
    await act(async () => {
      badge!.click();
    });
    expect(onOpenAlert).toHaveBeenCalledWith(sourceAlert);

    // Without the linked alert, the badge stays a plain label.
    await renderPanel({ code: agentTask.code, task: agentTask, isLoading: false }, { onOpenAlert });
    expect(button("Criada a partir de um aviso do agente")).toBeNull();
    expect(host.textContent).toContain("Criada a partir de um aviso do agente");
    expect(host.querySelector('button[aria-label^="Criada a partir de um aviso do agente"]')).toBeNull();
  });

  it("shows a loading state while the direct link lands", async () => {
    await renderPanel({ code: "IN-10", task: null, isLoading: true });
    const live = Array.from(host.querySelectorAll('[aria-live="polite"]'));
    expect(live.some((element) => (element.textContent ?? "").includes("Carregando tarefa…"))).toBe(true);
    expect(host.textContent).not.toContain("Tarefa não encontrada");
  });

  it("explains a missing code and closes from its own button", async () => {
    const { onClose } = await renderPanel({ code: "IN-999", task: null, isLoading: false });
    expect(host.textContent).toContain("Tarefa não encontrada");
    expect(host.textContent).toContain("Não existe uma tarefa com o código IN-999.");
    const close = button("Fechar");
    expect(close).not.toBeNull();
    await act(async () => {
      close!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the header close button", async () => {
    const task = buildTask();
    const { onClose } = await renderPanel({ code: task.code, task, isLoading: false });
    const close = Array.from(host.querySelectorAll("button")).find((element) =>
      ["Fechar", "Close"].includes(element.getAttribute("aria-label") ?? ""),
    );
    expect(close).toBeDefined();
    await act(async () => {
      close!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the panel draft per task across switching and closing, and clears it on Fechar edição", async () => {
    const first = buildTask({ id: "task-a", code: "IN-20", title: "Primeira tarefa" });
    const second = buildTask({ id: "task-b", code: "IN-21", title: "Segunda tarefa" });
    await renderPanel({ code: first.code, task: first, isLoading: false });

    const firstTitle = titleInput("Primeira tarefa");
    expect(firstTitle).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      if (setter) setter.call(firstTitle!, "Primeira editada");
      else firstTitle!.value = "Primeira editada";
      firstTitle!.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    expect(loadEditorDraft(`panel:${first.id}`)).not.toBeNull();

    // Switching to another task in the same panel never shows the neighbor's draft
    await renderPanel({ code: second.code, task: second, isLoading: false });
    expect(titleInput("Segunda tarefa")).not.toBeNull();
    expect(titleInput("Primeira editada")).toBeNull();
    expect(loadEditorDraft(`panel:${second.id}`)?.touched.size).toBe(0);

    // Closing (Esc/X) and opening the first task again restores the stored draft
    await renderPanel(null, { isOpen: false });
    await renderPanel({ code: first.code, task: first, isLoading: false });
    expect(titleInput("Primeira editada")).not.toBeNull();

    // "Fechar edição" clears the panel draft and closes
    const { onClose } = await renderPanel({ code: first.code, task: first, isLoading: false });
    const closeEdit = button("Fechar edição");
    expect(closeEdit).not.toBeNull();
    await act(async () => {
      closeEdit!.click();
    });
    expect(loadEditorDraft(`panel:${first.id}`)).toBeNull();
    expect(onClose).toHaveBeenCalled();
  });
});

describe("AlertActions open task", () => {
  let host: HTMLElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  async function renderAlert(alert: AgentAlertListItem, onOpenTask?: (code: string) => void) {
    await act(async () => {
      root.render(
        createElement(AlertActions, {
          alert,
          onOpenClient: vi.fn(),
          ...(onOpenTask ? { onOpenTask } : {}),
        }),
      );
    });
  }

  const button = (label: string) =>
    Array.from(host.querySelectorAll("button")).find((element) => element.textContent?.trim() === label) ?? null;

  it("shows the task code and opens the linked task", async () => {
    const onOpenTask = vi.fn();
    await renderAlert(
      alertFixture({ state: "acknowledged", createdTaskId: "task-1", createdTaskCode: "IN-101" }),
      onOpenTask,
    );
    expect(host.textContent).toContain("IN-101");
    expect(button("Criar tarefa corretiva")).toBeNull();
    expect(button("Marcar como visto")).toBeNull();
    const open = button("Abrir tarefa");
    expect(open).not.toBeNull();
    expect((open as HTMLButtonElement).disabled).toBe(false);
    await act(async () => {
      open!.click();
    });
    expect(onOpenTask).toHaveBeenCalledWith("IN-101");
  });

  it("disables opening when the code or the handler is missing", async () => {
    const onOpenTask = vi.fn();
    await renderAlert(alertFixture({ state: "acknowledged", createdTaskId: "task-1", createdTaskCode: null }), onOpenTask);
    const withoutCode = button("Abrir tarefa")!;
    expect(withoutCode.getAttribute("aria-disabled")).toBe("true");
    await act(async () => {
      withoutCode.click();
    });
    expect(onOpenTask).not.toHaveBeenCalled();

    await renderAlert(alertFixture({ state: "acknowledged", createdTaskId: "task-1", createdTaskCode: "IN-101" }));
    expect(button("Abrir tarefa")!.getAttribute("aria-disabled")).toBe("true");
  });

  it("keeps filing the corrective task when no task exists yet", async () => {
    await renderAlert(alertFixture(), vi.fn());
    expect(button("Abrir tarefa")).toBeNull();
    expect(button("Criar tarefa corretiva")).not.toBeNull();
  });
});

describe("CompanionPanel Comece por", () => {
  let host: HTMLElement;
  let root: Root;

  beforeEach(() => {
    stubMatchMedia(false);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  const priorityAlert: PriorityItem = {
    kind: "alert",
    score: 6,
    reasons: ["alert_without_task"],
    alert: {
      id: "alert-1",
      title: "Gasto acima da verba",
      severity: "critical",
      clientId: client.id,
      clientName: client.name,
      clientSlug: client.slug,
    },
  };

  async function renderCompanion(priorities: PriorityItem[], showFocus: boolean) {
    const onOpenPriorityTask = vi.fn();
    const onOpenAlerts = vi.fn();
    await act(async () => {
      root.render(
        createElement(CompanionPanel, {
          summary,
          alerts: [],
          lastRun: null,
          today: "2026-12-18",
          priorities,
          showFocus,
          onOpenClient: vi.fn(),
          onOpenPriorityTask,
          onOpenAlerts,
        }),
      );
    });
    return { onOpenPriorityTask, onOpenAlerts };
  }

  it("lists the queue while away from the task view and opens a task in the panel", async () => {
    const first = priorityTask();
    const { onOpenPriorityTask, onOpenAlerts } = await renderCompanion([first, priorityAlert], true);

    expect(host.textContent).toContain("Comece por");
    expect(host.textContent).toContain("IN-310");
    expect(host.textContent).toContain("Revisar criativos");
    expect(host.textContent).toContain("Loja Aurora · Atrasada desde 17 de dez. · Urgente");
    expect(host.textContent).toContain("AVISO");
    expect(host.textContent).toContain("Gasto acima da verba");

    const taskItem = Array.from(host.querySelectorAll("button")).find((element) =>
      (element.textContent ?? "").includes("IN-310"),
    );
    expect(taskItem).toBeDefined();
    await act(async () => {
      taskItem!.click();
    });
    expect(onOpenPriorityTask).toHaveBeenCalledTimes(1);
    expect(onOpenPriorityTask).toHaveBeenCalledWith(first.task);
    expect(onOpenAlerts).not.toHaveBeenCalled();

    const alertItem = Array.from(host.querySelectorAll("button")).find((element) =>
      (element.textContent ?? "").includes("Gasto acima da verba"),
    );
    expect(alertItem).toBeDefined();
    await act(async () => {
      alertItem!.click();
    });
    expect(onOpenAlerts).toHaveBeenCalledTimes(1);
  });

  it("stays out of the right panel while the task view is on screen", async () => {
    await renderCompanion([priorityTask()], false);
    expect(host.textContent).not.toContain("Comece por");
  });
});
