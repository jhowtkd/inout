// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ShowToastFn } from "@astryxdesign/core/Toast";
import type { ActionResult } from "@/app/action-result";
import type { ClientSummary } from "@/data/types";
import { ClientActions } from "@/app/_components/workspace/ClientActions";
import { TaskEditor } from "@/app/_components/workspace/TaskEditor";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import { buttonLabels, client, currentDialog, failure, openDialog, press, task } from "./workspace-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions = vi.hoisted(() => ({
  deleteTaskAction: vi.fn(),
  deleteClientAction: vi.fn(),
  setClientArchivedAction: vi.fn(),
  listTaskEventsAction: async () => ({ ok: true, data: { events: [] } }),
}));
vi.mock("@/app/actions", () => actions);
const router = { refresh: vi.fn() };
const toast = vi.fn<ShowToastFn>(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@astryxdesign/core/Toast", () => ({ useToast: () => toast }));

describe.each([
  { name: "delete task", action: actions.deleteTaskAction, label: "Excluir" },
  { name: "delete client", action: actions.deleteClientAction, label: "Excluir" },
  { name: "archive client", action: actions.setClientArchivedAction, label: "Arquivar" },
  { name: "archive after blocked deletion", action: actions.setClientArchivedAction, label: "Arquivar cliente" },
])("$name", ({ name, action, label }) => {
  const onRemoved = vi.fn();
  let container: HTMLElement;
  let root: Root;

  beforeEach(async () => {
    vi.clearAllMocks();
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    if (name === "delete task") {
      await act(async () => root.render(createElement(TaskEditor, {
        today: "2026-12-18",
        task, activityTypes: [], workstreams: [], clients: [client], depth: 0, onClose: onRemoved,
      })));
    } else {
      await act(async () => root.render(createElement(ClientActions, {
        client, workstreams: [], isAdmin: false, onRemoved, onEdit: vi.fn(), onManageAccounts: vi.fn(),
      })));
    }
    await openConfirmation();
  });

  async function openConfirmation() {
    if (name === "delete task") {
      await press("Mais ações para IN-1");
      await press("Excluir tarefa");
    } else {
      await press("Mais ações para Loja");
      await press(name === "archive client" ? "Arquivar cliente" : "Excluir cliente");
      if (name === "archive after blocked deletion") {
        actions.deleteClientAction.mockResolvedValueOnce(failure);
        await press("Excluir", currentDialog());
      }
    }
    expect(buttonLabels(currentDialog())).toContain(label);
  }

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    clearAllEditorDrafts();
  });

  it("cancels before confirmation without running the action", async () => {
    await press("Cancelar", currentDialog());
    expect(openDialog()).toBeNull();
    expect(action).not.toHaveBeenCalled();
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it("blocks Cancel, Escape and backdrop until success", async () => {
    const pending = Promise.withResolvers<ActionResult<ClientSummary | null>>();
    action.mockReturnValueOnce(pending.promise);
    const dialog = currentDialog();
    await press(label, dialog);
    expect(action).toHaveBeenCalledOnce();
    expect(dialog.querySelector('button[aria-busy="true"]')).not.toBeNull();

    expect(buttonLabels(dialog)).toContain("Aguarde…");
    await press("Aguarde…", dialog);
    expect(openDialog()).toBe(dialog);
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => {
      dialog.dispatchEvent(escape);
    });
    expect(escape.defaultPrevented).toBe(true);
    expect(openDialog()).toBe(dialog);
    // Browser backdrop presses target the dialog element itself.
    await act(async () => {
      dialog.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      dialog.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      dialog.click();
    });
    expect(openDialog()).toBe(dialog);
    expect(onRemoved).not.toHaveBeenCalled();

    const data = action === actions.setClientArchivedAction ? client : null;
    await act(async () => pending.resolve({ ok: true, data }));
    expect(openDialog()).toBeNull();
    expect(buttonLabels(dialog)).toContain("Cancelar");
    expect(onRemoved).toHaveBeenCalledOnce();
  });

  if (name === "archive client") {
    it("ignores a delayed onHide from a replaced error", async () => {
      action.mockResolvedValueOnce(failure);
      await press(label, currentDialog());
      const [old] = toast.mock.calls.at(-1)!;
      await openConfirmation();
      action.mockResolvedValueOnce(failure);
      await press(label, currentDialog());
      const [current] = toast.mock.calls.at(-1)!;
      const dismiss = toast.mock.results.at(-1)!.value;
      old.onHide!("manual");
      await openConfirmation();
      action.mockResolvedValueOnce({ ok: true, data: client });
      await press(label, currentDialog());
      expect(dismiss).toHaveBeenCalledOnce();
      expect(() => current.onHide!("manual")).not.toThrow();
    });

    it("stops calling the error dismiss function after a successful retry", async () => {
      const dismiss = vi.fn();
      toast.mockReturnValueOnce(dismiss);
      action.mockResolvedValueOnce(failure);
      await press(label, currentDialog());
      expect(dismiss).not.toHaveBeenCalled();

      for (let i = 0; i < 2; i++) {
        await openConfirmation();
        action.mockResolvedValueOnce({ ok: true, data: client });
        await press(label, currentDialog());
        expect(dismiss).toHaveBeenCalledOnce();
      }
    });
  }

  const failureScenario = name === "delete client"
    ? "offers archiving instead of deletion on failure"
    : "closes automatically on failure and allows a new confirmation";

  it(failureScenario, async () => {
    const pending = Promise.withResolvers<ActionResult<never>>();
    action.mockReturnValueOnce(pending.promise);
    const dialog = currentDialog();
    await press(label, dialog);
    expect(buttonLabels(dialog)).toContain("Aguarde…");
    await act(async () => pending.resolve(failure));
    expect(dialog.open).toBe(false);
    expect(buttonLabels(dialog)).toContain("Cancelar");
    if (name === "delete client") {
      expect(currentDialog().textContent).toContain("Não foi possível excluir");
      expect(currentDialog().textContent).toContain(failure.error);
      expect(buttonLabels(currentDialog())).toContain("Arquivar cliente");
    } else {
      expect(openDialog()).toBeNull();
      await openConfirmation();
    }
    await press("Cancelar", currentDialog());
    expect(action).toHaveBeenCalledOnce();
    expect(openDialog()).toBeNull();
    expect(onRemoved).not.toHaveBeenCalled();
  });
});
