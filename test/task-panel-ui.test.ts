// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ToastViewport } from "@astryxdesign/core/Toast";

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
  getTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
}));

import { updateTaskAction } from "@/app/actions";
import { AlertActions } from "@/app/_components/workspace/AlertActions";
import { TaskPanel, type TaskPanelView } from "@/app/_components/workspace/TaskPanel";
import { clearAllEditorDrafts, findSession } from "@/app/_components/workspace/taskEditorState";
import type {
  ActivityType,
  AgentAlertListItem,
  ClientSummary,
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
    options: {
      onClose?: () => void;
      onOpenAlert?: (alert: AgentAlertListItem) => void;
      onOpenTask?: (code: string) => void;
    } = {},
  ) {
    const onClose = options.onClose ?? vi.fn();
    await act(async () => {
      // As the workspace does: mounted only while a task is open, anew for each one.
      // The toasts live in this tree too. In the viewport Astryx mounts by itself, the bar of "Desfazer" would go on
      // ticking after the unmount and past the end of the file.
      root.render(
        createElement(ToastViewport, { isTopLayer: false },
          panel && createElement(TaskPanel, {
            key: panel.code,
            backLabel: "Tarefas",
            today: "2026-12-18",
            panel,
            activityTypes: [standardType, fastType, umbrellaType],
            workstreams: [],
            clients: [client],
            onClose,
            ...(options.onOpenAlert ? { onOpenAlert: options.onOpenAlert } : {}),
            ...(options.onOpenTask ? { onOpenTask: options.onOpenTask } : {}),
          }),
        ),
      );
    });
    return { onClose };
  }

  it("shows the task, the pipeline step and the single forward action", async () => {
    const task = buildTask();
    await renderPanel({ code: task.code, task, isLoading: false });

    expect(host.textContent).toContain("Revisar criativos");
    expect([...host.querySelectorAll(".inout-task-top .astryx-text")].map((text) => text.textContent)).toEqual(["Loja Aurora", "IN-10", "Salvo"]);
    expect(host.textContent).toContain("etapa 3 de 8");
    expect(host.querySelector('[role="group"][aria-label="Etapa"]')!.textContent).toContain("A fazer");

    const advance = button("Avançar para Fazendo");
    expect(advance).not.toBeNull();
    await act(async () => {
      advance!.click();
    });
    expect(hoisted.setTaskStatusAction).toHaveBeenCalledTimes(1);
    expect(hoisted.setTaskStatusAction).toHaveBeenCalledWith("task-1", "in_progress", "todo");
  });

  // The notice stands where the title would touch the task, so it keeps the distance the title does (#237).
  it.each([1440, 390])("keeps the notice of a failed read away from the stage at %d px, and nothing else moves", async (width) => {
    const { happyDOM } = window as unknown as { happyDOM: { setViewport(size: { width: number; height: number }): void } };
    happyDOM.setViewport({ width, height: 844 });
    const sheet = document.createElement("style");
    sheet.textContent = ["frame", "task-page"].map((name) => readFileSync(`src/app/${name}.css`, "utf8")).join("\n");
    document.head.appendChild(sheet);
    try {
      const task = buildTask();
      // happy-dom does not split margin-block in two: the end is its last value.
      const room = (selector: string) => {
        const style = getComputedStyle(host.querySelector(selector)!);
        return style.getPropertyValue("margin-block-end") || style.getPropertyValue("margin-block").split(/ (?!.*\()/).at(-1)!;
      };
      document.documentElement.style.setProperty("--spacing-4", "1rem");
      document.documentElement.style.setProperty("--spacing-6", "1.5rem");
      await renderPanel({ code: task.code, task, isLoading: false });
      const underTitle = room(".inout-task-title");
      expect(underTitle).toBe(width === 1440 ? "1.5rem" : "1rem");

      await renderPanel({ code: task.code, task, isLoading: false, hasFailed: true });
      const notice = host.querySelector(".inout-part-failure")!;
      expect(notice.nextElementSibling!.className).toContain("inout-task-body");
      expect(room(".inout-part-failure")).toBe(underTitle);
      expect(room(".inout-task-title")).toBe(underTitle);

      // The notice in the place of the task has nothing under it.
      await renderPanel({ code: task.code, task: null, isLoading: false, hasFailed: true });
      expect(host.textContent).toContain("Não foi possível abrir esta tarefa");
      expect(["", "0px"]).toContain(room(".inout-part-failure"));
    } finally {
      sheet.remove();
      document.documentElement.removeAttribute("style");
      happyDOM.setViewport({ width: 1024, height: 768 });
    }
  });

  it("links a subtask back to its top-level task from the panel header area", async () => {
    const onOpenTask = vi.fn();
    const task = buildTask({
      parentId: "task-0",
      rootTask: { id: "task-0", code: "IN-9", title: "Campanha principal" },
    });
    await renderPanel({ code: task.code, task, isLoading: false }, { onOpenTask });

    const back = Array.from(host.querySelectorAll("button")).find((element) =>
      (element.textContent ?? "").includes("IN-9"),
    );
    expect(back).not.toBeNull();
    expect(back!.textContent).toContain("Campanha principal");
    await act(async () => {
      back!.click();
    });
    expect(onOpenTask).toHaveBeenCalledWith("IN-9");
  });

  it("shows no way back for a top-level task", async () => {
    const onOpenTask = vi.fn();
    const task = buildTask({ rootTask: null });
    await renderPanel({ code: task.code, task, isLoading: false }, { onOpenTask });

    const back = Array.from(host.querySelectorAll("button")).find((element) =>
      (element.textContent ?? "").includes("IN-9"),
    );
    expect(back).toBeUndefined();
    expect(onOpenTask).not.toHaveBeenCalled();
  });

  it("takes the initial focus on the title, never on a control", async () => {
    const task = buildTask();
    await renderPanel({ code: task.code, task: null, isLoading: true });
    expect(document.activeElement?.textContent).toBe("Carregando tarefa…");
    // The task arrives: its title is what is read now.
    await renderPanel({ code: task.code, task, isLoading: false });
    expect(document.activeElement).toBe(host.querySelector("h1"));
    expect(document.activeElement?.textContent).toBe("Revisar criativos");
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
    expect(hoisted.setTaskStatusAction).toHaveBeenCalledWith("task-2", "client_review", "in_progress");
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
    expect(hoisted.setTaskStatusAction).toHaveBeenCalledWith("task-3", "done", "awaiting_client");

    const done = buildTask({ id: "task-4", code: "IN-13", status: "done" });
    await renderPanel({ code: done.code, task: done, isLoading: false });
    expect(host.textContent).toContain("etapa 8 de 8");
    expect(button("Concluir tarefa")).toBeNull();
    expect(button("Avançar para Concluído")).toBeNull();
  });

  it("hides the forward action for an umbrella task and blocks it for a briefing without a type", async () => {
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
    expect(button("Avançar para A fazer")!.disabled || button("Avançar para A fazer")!.getAttribute("aria-disabled") === "true").toBe(true);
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
    const back = button("Voltar para Tarefas");
    expect(back).not.toBeNull();
    await act(async () => {
      back!.click();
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

  it("saves what is typed on switching, and keeps per task what could not be saved", async () => {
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
    vi.mocked(updateTaskAction).mockResolvedValueOnce({ ok: false, error: "Falhou.", fieldErrors: {} });

    // Switching to another task in the same panel never shows the neighbor's draft
    await renderPanel({ code: second.code, task: second, isLoading: false });
    expect(titleInput("Segunda tarefa")).not.toBeNull();
    expect(titleInput("Primeira editada")).toBeNull();
    expect(updateTaskAction).toHaveBeenCalledWith(first.id, { title: "Primeira editada" });
    expect(findSession(`panel:${second.id}`)?.state.touched.size).toBe(0);

    // Closing (Esc/X) and opening the first task again restores the stored draft
    await renderPanel(null);
    await renderPanel({ code: first.code, task: first, isLoading: false });
    expect(titleInput("Primeira editada")).not.toBeNull();

    // Saved at last, there is nothing left to keep.
    await act(async () => host.querySelector<HTMLElement>('[aria-label="Tentar de novo: Título"]')!.click());
    await renderPanel(null);
    await vi.waitFor(() => expect(findSession(`panel:${first.id}`)).toBeUndefined());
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
          onOpenAccount: vi.fn(),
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
    expect(button("Criar tarefa corretiva")).toBeNull();
    expect(button("Marcar como visto")).toBeNull();
    const open = button("Abrir tarefa IN-101");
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
    expect(button("Abrir tarefa IN-101")!.getAttribute("aria-disabled")).toBe("true");
  });

  it("keeps filing the corrective task when no task exists yet", async () => {
    await renderAlert(alertFixture(), vi.fn());
    expect(button("Abrir tarefa")).toBeNull();
    expect(button("Criar tarefa corretiva")).not.toBeNull();
  });
});
