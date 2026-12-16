// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ToastViewport } from "@astryxdesign/core/Toast";
import type { ActionResult } from "@/app/action-result";
import type { ClientSummary, TaskWithDetails } from "@/data/types";
import { ClientActions } from "@/app/_components/workspace/ClientActions";
import { TaskEditor } from "@/app/_components/workspace/TaskEditor";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions = vi.hoisted(() => ({
  deleteTaskAction: vi.fn(),
  deleteClientAction: vi.fn(),
  setClientArchivedAction: vi.fn(),
  listTaskEventsAction: async () => ({ ok: true, data: { events: [] } }),
}));
vi.mock("@/app/actions", () => actions);
const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const client: ClientSummary = {
  id: "client-id",
  name: "Loja",
  slug: "loja",
  channel: "other",
  healthStatus: "ok",
  slaTargetMinutes: null,
  archivedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  openTaskCount: 0,
  totalTaskCount: 0,
};

const task: TaskWithDetails = {
  id: "task-id",
  number: 1,
  code: "IN-1",
  clientId: client.id,
  client,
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
  createdAt: new Date(),
  updatedAt: new Date(),
  activityType: null,
  workstream: null,
  children: [],
  derivedStatus: null,
  events: [],
};

const failure = { ok: false, error: "Falha na ação", fieldErrors: {} } as const;

function openDialog() {
  return document.querySelector<HTMLDialogElement>('dialog[open][role="alertdialog"]');
}

function currentDialog() {
  const dialog = openDialog();
  if (!dialog) throw new Error("Expected an open confirmation");
  return dialog;
}

function buttonLabels(dialog: HTMLDialogElement) {
  return [...dialog.querySelectorAll("button")].map((button) => button.textContent.trim());
}

async function press(label: string, scope: ParentNode = document) {
  const button = [...scope.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find(
    (item) => item.textContent.trim() === label || item.getAttribute("aria-label") === label,
  );
  if (!button) throw new Error(`Control not found: ${label}`);
  await act(async () => {
    button.focus();
    button.click();
  });
}

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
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

function editor(item = task, onClose = vi.fn()) {
  return createElement(TaskEditor, {
    key: item.id, task: item, activityTypes: [], workstreams: [], clients: [client], depth: 0, onClose,
  });
}

function clientActions(item = client, onRemoved = vi.fn()) {
  return createElement(ClientActions, {
    client: item, workstreams: [], isAdmin: false, onRemoved, onEdit: vi.fn(), onManageAccounts: vi.fn(),
  });
}

function messages() {
  return [...document.querySelectorAll("[data-toast-id]")].map((row) => row.textContent.trim());
}

describe("action feedback", () => {
  async function deleteTask() {
    await press("Excluir tarefa");
    await press("Excluir", currentDialog());
  }

  it("replaces three failed deletions with the latest error and keeps the success separate", async () => {
    await render(editor());
    for (const error of ["Primeiro", "Segundo", "Último"]) {
      actions.deleteTaskAction.mockResolvedValueOnce({ ...failure, error });
      await deleteTask();
      expect(messages()).toEqual([error]);
    }
    actions.deleteTaskAction.mockResolvedValueOnce({ ok: true, data: null });
    await deleteTask();
    expect(messages().sort()).toEqual(["IN-1 excluída.", "Último"]);
  });

  it("keeps deletion errors for different tasks separate", async () => {
    for (const id of ["task-a", "task-b"]) {
      await render(editor({ ...task, id }));
      actions.deleteTaskAction.mockResolvedValueOnce({ ...failure, error: id });
      await deleteTask();
    }
    expect(messages().sort()).toEqual(["task-a", "task-b"]);
  });

  it("replaces a refused deletion with the archive error only for that client", async () => {
    for (const id of ["client-a", "client-b"]) {
      await render(clientActions({ ...client, id }));
      await press("Mais ações para Loja");
      await press("Excluir cliente");
      actions.deleteClientAction.mockResolvedValueOnce(failure);
      await press("Excluir", currentDialog());
      expect(messages()).toContain(failure.error);
      actions.setClientArchivedAction.mockResolvedValueOnce({ ...failure, error: id });
      await press("Arquivar cliente", currentDialog());
    }
    expect(messages().sort()).toEqual(["client-a", "client-b"]);
    await press("Mais ações para Loja");
    await press("Arquivar cliente");
    expect(buttonLabels(currentDialog())).toContain("Arquivar");
  });

  it("keeps client field errors inside the dialog", async () => {
    await render(clientActions());
    await press("Mais ações para Loja");
    await press("Excluir cliente");
    actions.deleteClientAction.mockResolvedValueOnce({ ...failure, fieldErrors: { id: failure.error } });
    await press("Excluir", currentDialog());
    expect(currentDialog().textContent).toContain(failure.error);
    expect(messages()).toEqual([]);
  });
});

describe.each([
  { name: "delete task", action: actions.deleteTaskAction, label: "Excluir" },
  { name: "delete client", action: actions.deleteClientAction, label: "Excluir" },
  { name: "archive client", action: actions.setClientArchivedAction, label: "Arquivar" },
  { name: "archive after blocked deletion", action: actions.setClientArchivedAction, label: "Arquivar cliente" },
])("$name", ({ name, action, label }) => {
  const onRemoved = vi.fn();

  beforeEach(async () => {
    await render(name === "delete task" ? editor(task, onRemoved) : clientActions(client, onRemoved));
    await openConfirmation();
  });

  async function openConfirmation() {
    if (name === "delete task") {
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
