// @vitest-environment happy-dom
// Motion tests (plan stage 10, Movimento.dc.html): the theme tokens, the shared motion CSS and the
// six moments. Each animation plays once; under prefers-reduced-motion nothing animates and the
// final state shows at once.
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ToastViewport } from "@astryxdesign/core/Toast";
import type { TaskWithDetails, WorkspaceTask } from "@/data/types";
import { AlertPaceBar } from "@/app/_components/workspace/AlertPaceBar";
import { RevealingMarkdown, WORD_REVEAL_MS } from "@/app/_components/workspace/RevealingMarkdown";
import { TaskGroups } from "@/app/_components/workspace/TaskGroups";
import { TaskItem } from "@/app/_components/workspace/TaskItem";
import { TaskPanel } from "@/app/_components/workspace/TaskPanel";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import {
  AGENT_ENTRY_MS,
  COMPLETION_HOLD_MS,
} from "@/app/_components/workspace/useTaskMotion";
import { client, task } from "./workspace-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions = vi.hoisted(() => {
  type ActionSuccess = { ok: true; data: null };
  type ActionFailure = { ok: false; error: string; fieldErrors: Record<string, string> };
  const ok = async (): Promise<ActionSuccess | ActionFailure> => ({ ok: true, data: null });
  return {
    setTaskStatusAction: vi.fn(ok),
    revertTaskStatusAction: vi.fn(ok),
    listTaskEventsAction: vi.fn(async () => ({ ok: true as const, data: { events: [] } })),
    getTaskAction: vi.fn(async () => ({ ok: false as const, error: "not mocked", fieldErrors: {} })),
    updateTaskAction: vi.fn(ok),
    deleteTaskAction: vi.fn(ok),
    createTaskAction: vi.fn(ok),
    createSubtaskAction: vi.fn(ok),
    updateSubtaskAction: vi.fn(ok),
    deleteSubtaskAction: vi.fn(ok),
    listTaskGroupAction: vi.fn(async () => ({ ok: true as const, data: { tasks: [], hasMore: false } })),
    listDeadlineWarningsAction: vi.fn(async () => ({
      ok: true as const,
      data: { warnings: [], total: 0, hasMore: false },
    })),
    listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
    acknowledgeAlertAction: vi.fn(ok),
    createCorrectiveTaskAction: vi.fn(ok),
  };
});
vi.mock("@/app/actions", () => actions);
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));

let reducedMotion = false;
let phone = false;

function stubMatchMedia() {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("prefers-reduced-motion")
      ? reducedMotion
      : query.includes("767")
        ? phone
        : false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  reducedMotion = false;
  phone = false;
  stubMatchMedia();
  actions.setTaskStatusAction.mockResolvedValue({ ok: true, data: null });
  actions.revertTaskStatusAction.mockResolvedValue({ ok: true, data: null });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  clearAllEditorDrafts();
});

async function render(element: ReactElement) {
  await act(async () => root.render(createElement(ToastViewport, { isTopLayer: false }, element)));
}

function taskWith(override: Partial<TaskWithDetails> = {}): TaskWithDetails {
  return { ...task, ...override };
}

function taskItem(item: WorkspaceTask, extra: Record<string, unknown> = {}) {
  return createElement(TaskItem, {
    task: item,
    clientChannel: "meta_ads",
    today: "2026-12-09",
    isExpanded: false,
    onExpandedChange: vi.fn(),
    activityTypes: [],
    workstreams: [],
    clients: [client],
    depth: 0,
    ...extra,
  });
}

function checkboxIn(scope: ParentNode): HTMLInputElement {
  const input = scope.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!input) throw new Error("checkbox not found");
  return input;
}

function rowWith(text: string): HTMLElement {
  const row = [...container.querySelectorAll<HTMLElement>(".astryx-list-item")].find((element) =>
    element.textContent?.includes(text),
  );
  if (!row) throw new Error(`row not found: ${text}`);
  return row;
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("motion.css", () => {
  it("covers the six moments with theme tokens, no hex and no px", async () => {
    const css = await readFile("src/app/motion.css", "utf8");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}/i);
    expect(css).not.toMatch(/\b\d+px\b/);

    // Concluir tarefa: círculo, traço, título e linha (List animatedLayout).
    expect(css).toContain(".inout-task-completing .astryx-checkbox-indicator");
    expect(css).toContain("var(--ease-spring)");
    expect(css).toContain("@keyframes inout-check-stroke");
    expect(css).toContain(".inout-task-completing .inout-task-title");
    expect(css).toContain(".inout-task-toggle .astryx-checkbox-indicator");

    // Item novo do agente: clarão azul na cor do agente.
    expect(css).toContain("@keyframes inout-agent-enter");
    expect(css).toContain("color-mix(in srgb, var(--color-accent) 30%, transparent)");
    expect(css).toContain("var(--duration-slow) var(--ease-entrance)");

    // Painel de detalhe: desliza 16 px (spacing-4) enquanto aparece.
    expect(css).toContain(".inout-panel-enter");
    expect(css).toContain("translate: var(--spacing-4) 0");
    expect(css).toContain("var(--duration-medium) var(--ease-entrance)");

    // Aviso com desfazer: 280 ms pela saída rápida.
    expect(css).toContain("[data-toast-id]");
    expect(css).toContain("transition-duration: var(--duration-toast)");
    expect(css).toContain("transition-timing-function: var(--ease-entrance)");

    // Fala do agente: pulso de 1,6 s e cursor azul.
    expect(css).toContain("animation-duration: var(--duration-pulse)");
    expect(css).toContain(".inout-caret");
    expect(css).toContain("var(--color-accent)");
    expect(css).toContain("@keyframes inout-caret-blink");

    // Agente respondendo: três pontos azuis em onda de 1,1 s, com atraso entre eles.
    expect(css).toContain(".inout-thinking-dots-dot");
    expect(css).toContain("animation: inout-thinking-dot 1.1s infinite");
    expect(css).toContain("animation-delay: 0.15s");
    expect(css).toContain("animation-delay: 0.3s");
    expect(css).toContain("@keyframes inout-thinking-dot");

    // Barra de ritmo: cresce até o gasto em 600 ms.
    expect(css).toContain(".inout-pace-bar .astryx-progress-bar-fill");
    expect(css).toContain("@keyframes inout-pace-fill");
    expect(css).toContain("var(--_progress-bar-fill");
  });

  it("turns every custom animation off under prefers-reduced-motion", async () => {
    const css = await readFile("src/app/motion.css", "utf8");
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toContain("animation: none");
    for (const selector of [
      ".inout-task-completing .astryx-checkbox-indicator",
      ".inout-task-completing .inout-task-title",
      ".inout-agent-enter",
      ".inout-panel-enter",
      ".inout-caret",
      ".inout-thinking-dots-dot",
      ".inout-pace-bar .astryx-progress-bar-fill",
    ]) {
      expect(reduced).toContain(selector);
    }
    // The toast override only applies when motion is allowed.
    expect(css).toContain("@media (prefers-reduced-motion: no-preference)");
  });
});

describe("animatedLayout wiring", () => {
  it("shares the workspace layout handle with the task lists and collapsibles", async () => {
    const workspace = await readFile("src/app/_components/workspace/Workspace.tsx", "utf8");
    expect(workspace).toContain("useAnimatedLayout({ containerRef: contentRef })");
    expect(workspace).toMatch(/<TaskGroups[\s\S]*?animatedLayout=\{animatedLayout\}/);
    expect(workspace).toMatch(/<TaskDueGroups[\s\S]*?animatedLayout=\{animatedLayout\}/);

    for (const file of ["TaskGroups.tsx", "TaskDueGroups.tsx"]) {
      const source = await readFile(`src/app/_components/workspace/${file}`, "utf8");
      expect(source).toContain("<List hasDividers edge=\"bleed\" density=\"balanced\" animatedLayout={animatedLayout}>");
      expect(source).toMatch(/<Collapsible\s+animatedLayout=\{animatedLayout\}/);
    }

    const item = await readFile("src/app/_components/workspace/TaskItem.tsx", "utf8");
    expect(item).toContain("itemKey={task.id}");
  });
});

describe("concluir tarefa", () => {
  it("plays the completion class once while the advance is in flight and clears afterwards", async () => {
    vi.useFakeTimers();
    const pending = Promise.withResolvers<{ ok: true; data: null }>();
    actions.setTaskStatusAction.mockReturnValueOnce(pending.promise);
    const onCompleting = vi.fn();
    const item = taskWith({ title: "Ajustar UTMs", status: "awaiting_client" });
    await render(taskItem(item, { onCompleting }));

    await act(async () => {
      checkboxIn(container).click();
    });
    expect(onCompleting).toHaveBeenCalledTimes(1);
    const row = rowWith("Ajustar UTMs");
    expect(row.classList.contains("inout-task-completing")).toBe(true);
    expect(row.querySelector(".inout-task-toggle")).not.toBeNull();
    const title = [...row.querySelectorAll<HTMLElement>(".astryx-text")].find(
      (element) => element.textContent === "Ajustar UTMs",
    );
    expect(title?.classList.contains("inout-task-title")).toBe(true);
    expect(title?.classList.contains("inout-task-title-done")).toBe(true);

    await act(async () => {
      pending.resolve({ ok: true, data: null });
      await Promise.resolve();
    });
    await act(async () => {
      vi.advanceTimersByTime(COMPLETION_HOLD_MS + 1);
    });
    expect(rowWith("Ajustar UTMs").classList.contains("inout-task-completing")).toBe(false);
    expect(actions.setTaskStatusAction).toHaveBeenCalledWith(item.id, "done");
  });

  it("reverts the completion class and tells the list when the advance fails", async () => {
    const pending = Promise.withResolvers<{ ok: false; error: string; fieldErrors: Record<string, string> }>();
    actions.setTaskStatusAction.mockReturnValueOnce(pending.promise);
    const onCompleting = vi.fn();
    const onCompletionCancelled = vi.fn();
    await render(taskItem(taskWith({ title: "Falha ao concluir", status: "awaiting_client" }), {
      onCompleting,
      onCompletionCancelled,
    }));

    await act(async () => {
      checkboxIn(container).click();
    });
    expect(rowWith("Falha ao concluir").classList.contains("inout-task-completing")).toBe(true);

    await act(async () => {
      pending.resolve({ ok: false, error: "Falha ao salvar", fieldErrors: {} });
      await Promise.resolve();
    });
    expect(onCompletionCancelled).toHaveBeenCalledWith(task.id);
    expect(rowWith("Falha ao concluir").classList.contains("inout-task-completing")).toBe(false);
    expect(container.textContent).toContain("Não salvou");
  });

  it("does not animate the completion with prefers-reduced-motion", async () => {
    reducedMotion = true;
    const onCompleting = vi.fn();
    const item = taskWith({ title: "Sem animação", status: "awaiting_client" });
    await render(taskItem(item, { onCompleting }));

    await act(async () => {
      checkboxIn(container).click();
    });
    await settle();
    expect(onCompleting).not.toHaveBeenCalled();
    expect(container.querySelector(".inout-task-completing")).toBeNull();
    expect(actions.setTaskStatusAction).toHaveBeenCalledWith(item.id, "done");
  });
});

describe("TaskGroups motion", () => {
  it("keeps the completed row in place during the animation and removes it after the hold", async () => {
    vi.useFakeTimers();
    const first = taskWith({ id: "task-a", code: "IN-1", title: "Concluir relatório", status: "awaiting_client" });
    const second = taskWith({ id: "task-b", code: "IN-2", title: "Outra tarefa", status: "awaiting_client" });
    const props = {
      clients: [client],
      today: "2026-12-09",
      activityTypes: [],
      workstreams: [],
    };
    await render(createElement(TaskGroups, { ...props, tasks: [first, second] }));

    expect(rowWith("Concluir relatório").getAttribute("data-astryx-item-key")).toBe("task-a");
    expect(rowWith("Outra tarefa").getAttribute("data-astryx-item-key")).toBe("task-b");

    await act(async () => {
      checkboxIn(rowWith("Concluir relatório")).click();
    });
    await settle();
    // The server refresh moves the task to the done group; the row stays pinned in the old group.
    await render(createElement(TaskGroups, { ...props, tasks: [second, { ...first, status: "done" }] }));

    const completing = rowWith("Concluir relatório");
    expect(completing.classList.contains("inout-task-completing")).toBe(true);
    const rows = [...container.querySelectorAll<HTMLElement>(".astryx-list-item")];
    expect(rows.findIndex((row) => row.textContent?.includes("Concluir relatório"))).toBe(0);
    expect(rows.findIndex((row) => row.textContent?.includes("Outra tarefa"))).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(COMPLETION_HOLD_MS + 1);
    });
    expect(container.textContent).not.toContain("Concluir relatório");
    expect(container.textContent).toContain("Outra tarefa");
  });

  it("uses the blue agent flash once for a new agent task and respects reduced motion", async () => {
    vi.useFakeTimers();
    const existing = taskWith({ id: "task-existing", code: "IN-1", title: "Já estava aqui", status: "todo" });
    const agentTask = taskWith({
      id: "task-agent",
      code: "IN-2",
      title: "Criada pelo agente",
      status: "todo",
      source: "agent",
    });
    const props = {
      clients: [client],
      today: "2026-12-09",
      activityTypes: [],
      workstreams: [],
    };

    await render(createElement(TaskGroups, { ...props, tasks: [existing] }));
    await render(createElement(TaskGroups, { ...props, tasks: [existing, agentTask] }));

    const entering = rowWith("Criada pelo agente");
    expect(entering.classList.contains("inout-agent-enter")).toBe(true);
    expect(entering.getAttribute("data-astryx-item-key")).toBe("task-agent");

    await act(async () => {
      vi.advanceTimersByTime(AGENT_ENTRY_MS + 1);
    });
    expect(rowWith("Criada pelo agente").classList.contains("inout-agent-enter")).toBe(false);

    // Under reduced motion a new agent task arrives already in its final state.
    await act(async () => root.unmount());
    root = createRoot(container);
    reducedMotion = true;
    await render(createElement(TaskGroups, { ...props, tasks: [existing] }));
    await render(createElement(TaskGroups, { ...props, tasks: [existing, agentTask] }));
    expect(rowWith("Criada pelo agente").classList.contains("inout-agent-enter")).toBe(false);
  });

  it("does not pin the completed row with prefers-reduced-motion", async () => {
    reducedMotion = true;
    const only = taskWith({ id: "task-only", code: "IN-1", title: "Sem espera", status: "awaiting_client" });
    await render(
      createElement(TaskGroups, {
        tasks: [only],
        clients: [client],
        today: "2026-12-09",
        activityTypes: [],
        workstreams: [],
      }),
    );
    await act(async () => {
      checkboxIn(rowWith("Sem espera")).click();
    });
    await settle();
    expect(container.querySelector(".inout-task-completing")).toBeNull();
    expect(rowWith("Sem espera")).toBeDefined();
  });
});

describe("detalhe, fala e ritmo", () => {
  it("slides the desktop detail content 16 px in; the phone sheet keeps its own motion", async () => {
    const panel = { code: task.code, task: taskWith({ client }), isLoading: false };
    const panelProps = {
      isOpen: true,
      today: "2026-12-18",
      panel,
      activityTypes: [],
      workstreams: [],
      clients: [client],
      onClose: vi.fn(),
    };
    await render(createElement(TaskPanel, panelProps));
    expect(document.querySelector(".inout-panel-enter")).not.toBeNull();

    await act(async () => root.unmount());
    root = createRoot(container);
    phone = true;
    await render(createElement(TaskPanel, panelProps));
    expect(document.querySelector(".inout-panel-enter")).toBeNull();
  });

  it("shows the blue caret while the agent speaks and drops it when the text completes", async () => {
    vi.useFakeTimers();
    await render(createElement(RevealingMarkdown, { text: "Alpha beta", reveal: true }));
    expect(container.querySelector(".inout-caret")).not.toBeNull();
    expect(container.textContent).toContain("Alpha beta");

    await act(async () => {
      vi.advanceTimersByTime(WORD_REVEAL_MS);
    });
    const visual = container.querySelector('[aria-hidden="true"]');
    expect(visual).not.toBeNull();
    expect(visual!.querySelector(".inout-caret")).not.toBeNull();
    expect((visual!.textContent ?? "").trim()).toBe("Alpha");
    expect(container.textContent).not.toContain("\u258D");

    await act(async () => {
      vi.advanceTimersByTime(WORD_REVEAL_MS);
    });
    expect(container.querySelector(".inout-caret")).toBeNull();
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(container.textContent).toContain("Alpha beta");
  });

  it("shows the agent text whole with no caret under reduced motion", async () => {
    reducedMotion = true;
    await render(createElement(RevealingMarkdown, { text: "Alpha beta", reveal: true }));
    expect(container.querySelector(".inout-caret")).toBeNull();
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(container.textContent).toContain("Alpha beta");
  });

  it("links task codes only in the completed reveal, never inside the hidden layers", async () => {
    vi.useFakeTimers();
    const onOpenTask = vi.fn();
    await render(createElement(RevealingMarkdown, { text: "Veja IN-123 agora", reveal: true, onOpenTask }));
    const findLink = () => [...container.querySelectorAll<HTMLElement>("a, button")]
      .find((el) => (el.getAttribute("aria-label") ?? el.textContent ?? "").includes("IN-123"));
    // While revealing, the visual layer is aria-hidden and the live layer is visually hidden:
    // neither may carry a focusable link.
    expect(findLink()).toBeUndefined();

    for (let i = 0; i < 3; i++) {
      await act(async () => {
        vi.advanceTimersByTime(WORD_REVEAL_MS);
      });
    }
    const link = findLink();
    expect(link, "link para IN-123 após a revelação").toBeDefined();
    await act(async () => {
      link!.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(onOpenTask).toHaveBeenCalledWith("IN-123");
  });

  it("marks the alert pace bar for the growth animation", async () => {
    await render(
      createElement(AlertPaceBar, {
        alert: {
          severity: "warning",
          dataAsOf: "2026-12-17",
          metrics: { monthTotalCents: 1475600, monthlyBudgetCents: 2100000, expectedCents: 1151613 },
        } as never,
      }),
    );
    expect(container.querySelector(".astryx-progress-bar.inout-pace-bar")).not.toBeNull();
  });
});
