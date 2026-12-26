// @vitest-environment happy-dom
// Screen tests for the undo toast of a status advance (plan stage 5): Desfazer action, remaining time
// bar, the revert call and its refusal, on the task row and on the detail panel.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ToastViewport } from "@astryxdesign/core/Toast";
import { TaskPanel } from "@/app/_components/workspace/TaskPanel";
import { TaskItem } from "@/app/_components/workspace/TaskItem";
import { eventDescription } from "@/app/_components/workspace/labels";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import { UNDO_TOAST_DURATION_MS } from "@/app/_components/workspace/useUndoAdvance";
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
  updateTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  listTaskGroupAction: vi.fn(async () => ({ ok: true as const, data: { tasks: [], hasMore: false } })),
  listDeadlineWarningsAction: vi.fn(async () => ({
    ok: true as const,
    data: { warnings: [], total: 0, hasMore: false },
  })),
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({
    ok: true as const,
    data: { alert: null, task: { code: "IN-101" } },
  })),
  };
});
vi.mock("@/app/actions", () => actions);
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));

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

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  stubMatchMedia(false);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  clearAllEditorDrafts();
});

async function render(element: ReactElement) {
  await act(async () => root.render(createElement(ToastViewport, { isTopLayer: false }, element)));
}

function toastRows() {
  return [...document.querySelectorAll<HTMLElement>("[data-toast-id]")];
}

function toastWith(text: string) {
  return toastRows().find((row) => (row.textContent ?? "").includes(text)) ?? null;
}

function undoButton(row: HTMLElement) {
  return (
    [...row.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.trim() === "Desfazer",
    ) ?? null
  );
}

function buttonByText(text: string) {
  return (
    [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.trim() === text,
    ) ?? null
  );
}

function taskItem() {
  return createElement(TaskItem, {
    task,
    clientChannel: "meta_ads",
    today: "2026-12-09",
    isExpanded: false,
    onExpandedChange: vi.fn(),
    activityTypes: [],
    workstreams: [],
    clients: [client],
    depth: 0,
  });
}

async function advanceRow() {
  await render(taskItem());
  const checkbox = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!checkbox) throw new Error("checkbox not found");
  await act(async () => {
    checkbox.click();
  });
}

describe("advance with undo", () => {
  it("shows Desfazer and the remaining-time bar after advancing, and reverts when clicked", async () => {
    await advanceRow();
    expect(actions.setTaskStatusAction).toHaveBeenCalledWith(task.id, "in_progress");

    const undoRow = toastWith("IN-1 → Fazendo");
    expect(undoRow).not.toBeNull();
    const bar = undoRow!.querySelector<HTMLElement>('[role="progressbar"]');
    expect(bar).not.toBeNull();
    expect(bar!.getAttribute("aria-valuemax")).toBe(String(UNDO_TOAST_DURATION_MS));
    expect(Number(bar!.getAttribute("aria-valuenow"))).toBeLessThanOrEqual(UNDO_TOAST_DURATION_MS);
    const undo = undoButton(undoRow!);
    expect(undo).not.toBeNull();

    await act(async () => {
      undo!.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(actions.revertTaskStatusAction).toHaveBeenCalledWith(task.id);
    expect(toastWith("Avanço desfeito: IN-1 voltou para A fazer.")).not.toBeNull();
  });

  it("shows the server refusal when the undo is no longer allowed", async () => {
    actions.revertTaskStatusAction.mockResolvedValueOnce({
      ok: false as const,
      error: "Passaram mais de 10 segundos desde o avanço: não é possível desfazer.",
      fieldErrors: {},
    });
    await advanceRow();
    const undo = undoButton(toastWith("IN-1 → Fazendo")!);
    expect(undo).not.toBeNull();

    await act(async () => {
      undo!.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(actions.revertTaskStatusAction).toHaveBeenCalledWith(task.id);
    expect(
      toastWith("Passaram mais de 10 segundos desde o avanço: não é possível desfazer."),
    ).not.toBeNull();
  });

  it("offers the same undo toast from the detail panel", async () => {
    const taskWithClient = { ...task, client: { id: client.id, name: client.name, slug: client.slug, healthStatus: client.healthStatus } };
    await render(
      createElement(TaskPanel, {
        backLabel: "Tarefas",
        today: "2026-12-18",
        panel: { code: task.code, task: taskWithClient, isLoading: false },
        activityTypes: [],
        workstreams: [],
        clients: [client],
        onClose: vi.fn(),
      }),
    );
    const advance = buttonByText("Avançar para Fazendo");
    expect(advance).not.toBeNull();
    await act(async () => {
      advance!.click();
    });
    expect(actions.setTaskStatusAction).toHaveBeenCalledWith(task.id, "in_progress");

    const undoRow = toastWith("IN-1 → Fazendo");
    expect(undoRow).not.toBeNull();
    expect(undoRow!.querySelector('[role="progressbar"]')).not.toBeNull();
    const undo = undoButton(undoRow!);
    expect(undo).not.toBeNull();
    await act(async () => {
      undo!.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(actions.revertTaskStatusAction).toHaveBeenCalledWith(task.id);
    expect(toastWith("Avanço desfeito: IN-1 voltou para A fazer.")).not.toBeNull();
  });
});

describe("reversal history wording", () => {
  it("describes the reversal event in the task activity", () => {
    expect(eventDescription({ kind: "status_reverted", from: "in_progress", to: "todo" }, "2026-12-18")).toBe(
      "Status revertido: Fazendo → A fazer",
    );
    expect(eventDescription({ kind: "status_changed", from: "todo", to: "in_progress" }, "2026-12-18")).toBe(
      "Status: A fazer → Fazendo",
    );
  });
});

describe("chase history wording", () => {
  it("names the chase and its reversal without showing anything else of the event", () => {
    expect(eventDescription({ kind: "client_chased", from: null, to: { channel: "email" } }, "2026-12-18")).toBe(
      "Cobrança registrada",
    );
    expect(eventDescription({ kind: "client_chase_reverted", from: { channel: "email" }, to: null }, "2026-12-18")).toBe(
      "Cobrança desfeita",
    );
  });
});
