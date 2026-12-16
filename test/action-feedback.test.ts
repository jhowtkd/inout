// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ToastViewport } from "@astryxdesign/core/Toast";
import { ClientActions } from "@/app/_components/workspace/ClientActions";
import { TaskEditor } from "@/app/_components/workspace/TaskEditor";
import { useActionFeedback } from "@/app/_components/workspace/useActionFeedback";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import { buttonLabels, client, currentDialog, failure, press, task } from "./workspace-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions = vi.hoisted(() => ({
  deleteTaskAction: vi.fn(),
  deleteClientAction: vi.fn(),
  setClientArchivedAction: vi.fn(),
  listTaskEventsAction: vi.fn().mockResolvedValue({ ok: true, data: { events: [] } }),
}));
vi.mock("@/app/actions", () => actions);
const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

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

function editor(item = task) {
  return createElement(TaskEditor, {
    key: item.id, task: item, activityTypes: [], workstreams: [], clients: [client], depth: 0, onClose: vi.fn(),
  });
}

function clientActions(item = client) {
  return createElement(ClientActions, {
    client: item, workstreams: [], isAdmin: false, onRemoved: vi.fn(), onEdit: vi.fn(), onManageAccounts: vi.fn(),
  });
}

function messages() {
  return [...document.querySelectorAll("[data-toast-id]")].map((row) => row.textContent.trim());
}

describe("action feedback", () => {
  it("does not group errors without an ID", async () => {
    function UnkeyedAction() {
      const run = useActionFeedback();
      return createElement("button", { onClick: () => run(Promise.resolve(failure)) }, "Tentar");
    }
    await render(createElement(UnkeyedAction));
    await press("Tentar");
    await press("Tentar");
    expect(messages()).toEqual([failure.error, failure.error]);
  });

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

  it("replaces errors when archiving directly from the menu", async () => {
    await render(clientActions());
    for (const error of ["Um", "Dois"]) {
      await press("Mais ações para Loja");
      await press("Arquivar cliente");
      actions.setClientArchivedAction.mockResolvedValueOnce({ ...failure, error });
      await press("Arquivar", currentDialog());
      expect(actions.setClientArchivedAction).toHaveBeenLastCalledWith(client.id, true);
      expect(messages()).toEqual([error]);
    }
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
