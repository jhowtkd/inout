// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ToastViewport } from "@astryxdesign/core/Toast";
import { AdAccountsDialog } from "@/app/_components/workspace/AdAccountsDialog";
import { AlertActions } from "@/app/_components/workspace/AlertActions";
import { AddChildInput } from "@/app/_components/workspace/ChildTaskList";
import { ClientActions } from "@/app/_components/workspace/ClientActions";
import { ClientFormDialog } from "@/app/_components/workspace/ClientFormDialog";
import { TaskItem } from "@/app/_components/workspace/TaskItem";
import { WorkstreamDialog } from "@/app/_components/workspace/WorkstreamDialog";
import { ActivityTypesManager } from "@/app/configuracoes/tipos-de-atividade/ActivityTypesManager";
import { TaskActivity, TASK_ACTIVITY_PAGE_SIZE, TaskEditor } from "@/app/_components/workspace/TaskEditor";
import { useActionFeedback } from "@/app/_components/workspace/useActionFeedback";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import { buttonLabels, client, currentDialog, failure, press, task } from "./workspace-helpers";
import { QuickCreateHarness } from "./quick-create-harness";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const actions = vi.hoisted(() => ({
  deleteTaskAction: vi.fn(),
  deleteClientAction: vi.fn(),
  setClientArchivedAction: vi.fn(),
  listTaskEventsAction: vi.fn().mockResolvedValue({ ok: true, data: { events: [] } }),
  updateTaskAction: vi.fn(),
  createTaskAction: vi.fn(),
  setTaskStatusAction: vi.fn(),
  revertTaskStatusAction: vi.fn(),
  createClientAction: vi.fn(),
  updateClientAction: vi.fn(),
  createAdAccountAction: vi.fn(),
  updateAdAccountAction: vi.fn(),
  setAdAccountActiveAction: vi.fn(),
  acknowledgeAlertAction: vi.fn(),
  createCorrectiveTaskAction: vi.fn(),
  createWorkstreamAction: vi.fn(),
  updateWorkstreamAction: vi.fn(),
  createActivityTypeAction: vi.fn(),
  updateActivityTypeAction: vi.fn(),
  reorderActivityTypesAction: vi.fn(),
  listTaskGroupAction: vi.fn(async () => ({ ok: true, data: { tasks: [], hasMore: false } })),
  getTaskAction: vi.fn(async () => ({ ok: true, data: null })),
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

async function render(element: ReactElement | null) {
  await act(async () => root.render(createElement(ToastViewport, { isTopLayer: false }, element)));
}

function editor(item = task) {
  return createElement(TaskEditor, {
    today: "2026-12-18",
    key: item.id, task: item, activityTypes: [], workstreams: [], clients: [client], depth: 0, onClose: vi.fn(),
  });
}

function clientActions(item = client) {
  return createElement(ClientActions, {
    client: item, workstreams: [], isAdmin: false, onRemoved: vi.fn(), onEdit: vi.fn(), onManageAccounts: vi.fn(),
  });
}

function toastRows() {
  return [...document.querySelectorAll<HTMLElement>("[data-toast-id]")];
}

function messages() {
  // happy-dom runs no CSS transitions. Let Astryx finish exits; open rows just settle.
  act(() => {
    for (const row of toastRows()) {
      const event = new Event("transitionend", { bubbles: true });
      row.dispatchEvent(Object.assign(event, { propertyName: "grid-template-rows" }));
    }
  });
  return toastRows().map((row) => row.textContent.trim());
}

async function closeVisibleErrors() {
  await act(async () => {
    for (const row of toastRows()) row.querySelector("button")!.click();
  });
}

function activity(taskId: string, key = taskId) {
  return createElement(TaskActivity, { key, taskId, today: "2026-12-18", onVersion: vi.fn() });
}

async function failActivity(id: string, error = id) {
  actions.listTaskEventsAction.mockResolvedValueOnce({ ...failure, error });
  await render(activity(id));
}

async function pushOutFirstError() {
  for (const id of ["B", "C", "D", "E", "F"]) await failActivity(id);
  expect(messages()).toEqual(["B", "C", "D", "E", "F"]);
}

function quickCreate() {
  return createElement(QuickCreateHarness, {
    clients: [client], selectedClient: client, pageClientSlug: client.slug, workstreams: [],
  });
}

async function failHiddenClient(error: string) {
  await render(quickCreate());
  actions.createTaskAction.mockResolvedValueOnce({ ...failure, fieldErrors: { clientId: error } });
  await press("Adicionar");
}

describe("action feedback", () => {
  it("does not group errors without an ID", async () => {
    const action = vi.fn().mockResolvedValue(failure);
    function UnkeyedAction() {
      const run = useActionFeedback();
      return createElement("button", { onClick: () => run(action()) }, "Tentar");
    }
    await render(createElement(UnkeyedAction));
    await press("Tentar");
    await press("Tentar");
    action.mockResolvedValueOnce({ ok: true, data: null });
    await press("Tentar");
    expect(messages()).toEqual([failure.error, failure.error]);
  });

  it("updates a visible error on the same row without moving focus", async () => {
    await failHiddenClient("Primeiro");
    const [row] = toastRows();
    expect(row.querySelector("span[hidden]")?.textContent).toBe("");
    const close = row.querySelector("button")!;
    const retry = Promise.withResolvers<unknown>();
    actions.createTaskAction.mockReturnValueOnce(retry.promise);
    await press("Adicionar");
    close.focus();
    expect(document.activeElement).toBe(close);
    await act(async () => retry.resolve({ ...failure, fieldErrors: { clientId: "Segundo" } }));
    const rows = toastRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toBe("Segundo");
    expect(rows[0]).toBe(row);
    expect(document.activeElement).toBe(close);
  });

  it("announces each failure once, even when the same text replaces itself", async () => {
    const nextFrame = () => new Promise(requestAnimationFrame);
    await nextFrame();
    const announcements: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.target instanceof Element && record.target.matches('[aria-live="assertive"]')) {
          for (const node of record.addedNodes) announcements.push(node.textContent!);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    async function expectAnnouncement(id: string, message = id) {
      await failActivity(id, message);
      await nextFrame();
      await nextFrame();
      expect(announcements.splice(0)).toEqual([message]);
    }
    try {
      await expectAnnouncement("A", "Falhou");
      await expectAnnouncement("A", "Falhou");
      for (const id of ["A", "B", "C", "D", "E", "F", "A"]) await expectAnnouncement(id);
      expect(messages()).toEqual(["C", "D", "E", "F", "A"]);
      await closeVisibleErrors();
      expect(messages()).toEqual(["B"]);
      await nextFrame();
      await nextFrame();
      expect(announcements).toEqual([]);
    } finally {
      observer.disconnect();
    }
  });

  it.each([true, false])("only skips the exit transition inside a dialog (dialog: %s)", async (inside) => {
    if (inside) {
      const dialog = document.body.appendChild(document.createElement("dialog"));
      dialog.appendChild(container);
      dialog.showModal();
    }
    try {
      await failActivity("transition");
      const [row] = toastRows();
      const getAnimations = vi.fn(() =>
        row.style.transition === "none" ? [] : [{ transitionProperty: "grid-template-rows" }],
      );
      Object.assign(row, { getAnimations });
      await render(activity("transition", "success"));
      expect(getAnimations).toHaveBeenCalled();
      expect(row.isConnected).toBe(!inside);
      expect(messages()).toEqual([]);
    } finally {
      if (inside) {
        const dialog = container.parentElement!;
        document.body.appendChild(container);
        dialog.remove();
      }
    }
  });

  it("brings a repeated hidden error back into view exactly once", async () => {
    await failActivity("A");
    expect(messages()).toEqual(["A"]);
    await pushOutFirstError();
    await failActivity("A", "A2");
    expect(messages()).toEqual(["C", "D", "E", "F", "A2"]);
    await closeVisibleErrors();
    expect(messages()).toEqual(["B"]);
  });

  it.each([
    ["failure", { ...failure, error: "F" }, { errorToastId: "F" }],
    ["success", { ok: true as const, data: null }, { success: "F" }],
  ])("keeps a repeated error in view when another %s lands before React renders", async (_, other, options) => {
    for (const id of ["A", "B", "C", "D", "E"]) await failActivity(id);
    expect(messages()).toEqual(["A", "B", "C", "D", "E"]);
    function TwoAnswers() {
      const run = useActionFeedback();
      const answer = () => {
        void run(Promise.resolve(other), options);
        void run(Promise.resolve({ ...failure, error: "A2" }), { errorToastId: "task:activity:A" });
      };
      return createElement("button", { onClick: answer }, "Responder");
    }
    await render(createElement(TwoAnswers));
    await press("Responder");
    expect(messages()).toEqual(["C", "D", "E", "F", "A2"]);
    await closeVisibleErrors();
    expect(messages()).toEqual(["B"]);
  });

  it.each([
    ["cut off above the screen", -24, ["B", "C", "D", "E", "A2"]],
    ["whole on the screen", 0, ["A2", "B", "C", "D", "E"]],
  ])("repeats an error whose row is %s", async (_, top, expected) => {
    for (const id of ["A", "B", "C", "D", "E"]) await failActivity(id);
    expect(messages()).toEqual(["A", "B", "C", "D", "E"]);
    // happy-dom has no layout: give the first row the place the browser measures on a short phone.
    const [row] = toastRows();
    Object.assign(row, {
      getBoundingClientRect: () => new DOMRect(0, top, 328, 112),
      getAnimations: () => (row.style.transition === "none" ? [] : [{ transitionProperty: "grid-template-rows" }]),
    });
    await failActivity("A", "A2");
    expect(toastRows().map((item) => item.textContent)).toEqual(expected);
    expect(row.isConnected).toBe(top === 0);
  });

  it.each([true, false])("finishes a manual dismissal before a pending retry answers (success: %s)", async (ok) => {
    const dialog = document.body.appendChild(document.createElement("dialog"));
    dialog.appendChild(container);
    dialog.showModal();
    try {
      await failActivity("A");
      expect(messages()).toEqual(["A"]);
      const [row] = toastRows();
      Object.assign(row, {
        getAnimations: () => row.style.transition === "none" ? [] : [{ transitionProperty: "grid-template-rows" }],
      });
      const retry = Promise.withResolvers<unknown>();
      actions.listTaskEventsAction.mockReturnValueOnce(retry.promise);
      await render(activity("A", "retry"));
      const close = row.querySelector("button")!;
      close.focus();
      await closeVisibleErrors();
      // A dialog can move the viewport before transitionend, and a new error can replace the exiting row.
      expect(row.isConnected).toBe(false);
      expect(document.activeElement).not.toBe(close);
      await act(async () => retry.resolve(ok ? { ok, data: { events: [] } } : { ...failure, error: "A2" }));
      expect(messages()).toEqual(ok ? [] : ["A2"]);
    } finally {
      document.body.appendChild(container);
      dialog.remove();
    }
  });

  async function deleteTask() {
    await press("Mais ações para IN-1");
    await press("Excluir tarefa");
    await press("Excluir", currentDialog());
  }

  it("replaces repeated deletion errors and leaves only the success", async () => {
    await render(editor());
    for (const error of ["Primeiro", "Segundo", "Último"]) {
      actions.deleteTaskAction.mockResolvedValueOnce({ ...failure, error });
      await deleteTask();
      expect(messages()).toEqual([error]);
    }
    actions.deleteTaskAction.mockResolvedValueOnce({ ok: true, data: null });
    await deleteTask();
    expect(messages()).toEqual(["IN-1 excluída."]);
  });

  it("clears the deletion error after reopening the editor", async () => {
    await render(editor());
    // Deletion has no inline fields, so even field errors need a toast.
    actions.deleteTaskAction.mockResolvedValueOnce({ ...failure, fieldErrors: { id: failure.error } });
    await deleteTask();
    expect(messages()).toEqual([failure.error]);
    await render(null);
    expect(messages()).toEqual([failure.error]);
    await render(editor());
    actions.deleteTaskAction.mockResolvedValueOnce({ ok: true, data: null });
    await deleteTask();
    expect(messages()).toEqual(["IN-1 excluída."]);
  });

  it("keeps deletion errors for different tasks separate", async () => {
    for (const id of ["task-a", "task-b"]) {
      await render(editor({ ...task, id }));
      actions.deleteTaskAction.mockResolvedValueOnce({ ...failure, error: id });
      await deleteTask();
    }
    expect(messages().sort()).toEqual(["task-a", "task-b"]);
    actions.deleteTaskAction.mockResolvedValueOnce({ ok: true, data: null });
    await deleteTask();
    expect(messages().sort()).toEqual(["IN-1 excluída.", "task-a"]);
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

  it("clears a refused deletion when archiving the client succeeds", async () => {
    await render(clientActions());
    await press("Mais ações para Loja");
    await press("Excluir cliente");
    actions.deleteClientAction.mockResolvedValueOnce(failure);
    await press("Excluir", currentDialog());
    expect(messages()).toEqual([failure.error]);
    actions.setClientArchivedAction.mockResolvedValueOnce({ ok: true, data: client });
    await press("Arquivar cliente", currentDialog());
    expect(messages()).toEqual(["Loja foi arquivado.Desfazer"]);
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

async function changeInput(from: string, to: string) {
  const input = [...document.querySelectorAll("input")].find((item) => item.value === from);
  if (!input) throw new Error(`Input not found: ${from}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, to);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

// Each retry must replace only its own row, without hiding errors from previous actions.
async function retry(action: ReturnType<typeof vi.fn>, label: string, inlineField?: string) {
  const previous = messages();
  if (inlineField) {
    action.mockResolvedValueOnce({ ...failure, fieldErrors: { [inlineField]: "Inválido" } });
    await press(label);
    expect(messages()).toEqual(previous);
  }
  for (const error of [failure.error, label]) {
    action.mockResolvedValueOnce({ ...failure, error });
    await press(label);
    expect(messages().sort()).toEqual([...previous, error].sort());
  }
}

describe("other action feedback", () => {
  it("says a save error beside its field and only a delete error in a toast", async () => {
    await render(editor());
    actions.updateTaskAction.mockResolvedValueOnce(failure);
    await changeInput(task.title, "Outro título");
    const title = [...document.querySelectorAll("input")].find((item) => item.value === "Outro título")!;
    await act(async () => title.focus());
    await act(async () => title.blur());
    expect(document.querySelector('[data-task-field="title"]')!.textContent).toContain(failure.error);
    expect(messages()).toEqual([]);
    actions.deleteTaskAction.mockRejectedValueOnce(new Error());
    await press("Mais ações para IN-1");
    await press("Excluir tarefa");
    await press("Excluir", currentDialog());
    expect(messages()).toEqual(["Não foi possível falar com o servidor. Tente de novo."]);
    actions.deleteTaskAction.mockResolvedValueOnce({ ok: true, data: null });
    await press("Mais ações para IN-1");
    await press("Excluir tarefa");
    await press("Excluir", currentDialog());
    expect(messages()).toEqual(["IN-1 excluída."]);
  });

  it("clears a loading error without a success toast and reports a later paging error", async () => {
    actions.listTaskEventsAction.mockResolvedValueOnce(failure);
    await render(activity(task.id, "1"));
    expect(messages()).toEqual([failure.error]);
    const events = Array.from({ length: TASK_ACTIVITY_PAGE_SIZE }, (_, id) => ({
      id, kind: "created", actorType: "system", createdAt: new Date(),
    }));
    actions.listTaskEventsAction.mockResolvedValueOnce({ ok: true, data: { events } });
    await render(activity(task.id, "2"));
    expect(messages()).toEqual([]);
    actions.listTaskEventsAction.mockResolvedValueOnce({ ...failure, error: "Mais" });
    await press("Mostrar mais");
    expect(messages()).toEqual(["Mais"]);
  });

  it("removes a hidden error on success before the other rows close", async () => {
    await failActivity("A");
    expect(messages()).toEqual(["A"]);
    await pushOutFirstError();
    await render(activity("A"));
    expect(messages()).toEqual(["B", "C", "D", "E", "F"]);
    await closeVisibleErrors();
    expect(messages()).toEqual([]);
  });

  async function pendingActivity(key: string) {
    const pending = Promise.withResolvers<unknown>();
    actions.listTaskEventsAction.mockReturnValueOnce(pending.promise);
    await render(activity("race", key));
    return pending;
  }

  it("keeps the third error when the first fails and the second succeeds", async () => {
    const first = await pendingActivity("first");
    const second = await pendingActivity("second");
    await failActivity("race", "Terceira");
    await act(async () => first.resolve({ ...failure, error: "Primeira" }));
    expect(messages()).toEqual(["Terceira"]);
    await act(async () => second.resolve({ ok: true, data: { events: [] } }));
    expect(messages()).toEqual(["Terceira"]);
  });

  it("shows a late failure after manual dismissal of a newer error", async () => {
    const first = await pendingActivity("first");
    await failActivity("race", "Segunda");
    expect(messages()).toEqual(["Segunda"]);
    await closeVisibleErrors();
    expect(messages()).toEqual([]);
    await act(async () => first.resolve(failure));
    expect(messages()).toEqual([failure.error]);
  });

  it("shows a late failure after a newer activity request succeeds", async () => {
    const first = await pendingActivity("first");
    await render(activity("race", "second"));
    expect(messages()).toEqual([]);
    await act(async () => first.resolve(failure));
    expect(messages()).toEqual([failure.error]);
  });

  it("keeps a newer activity error when an older request succeeds last", async () => {
    const slow = Promise.withResolvers<unknown>();
    actions.listTaskEventsAction.mockReturnValueOnce(slow.promise);
    await render(activity("A", "first"));
    await failActivity("A");
    expect(messages()).toEqual(["A"]);
    await act(async () => slow.resolve({ ok: true, data: { events: [] } }));
    expect(messages()).toEqual(["A"]);
  });

  it("replaces status errors after the optimistic advance rolls back", async () => {
    await render(createElement(TaskItem, {
      task, today: "2026-01-01", clientChannel: null, isExpanded: false, onExpandedChange: vi.fn(),
      activityTypes: [], workstreams: [], clients: [client], depth: 0,
    }));
    const advance = () => act(async () => {
      document.querySelector<HTMLElement>('[role="checkbox"], input[type="checkbox"]')!.click();
    });
    for (const error of ["Um", "Dois"]) {
      actions.setTaskStatusAction.mockResolvedValueOnce({ ...failure, error });
      await advance();
      expect(messages()).toEqual([error]);
    }
    actions.setTaskStatusAction.mockResolvedValueOnce({ ok: true });
    await advance();
    const afterAdvance = messages();
    expect(afterAdvance.some((message) => message.includes("IN-1 → Fazendo"))).toBe(true);
    expect(afterAdvance.some((message) => message.includes("Desfazer"))).toBe(true);
  });

  it("replaces child creation errors", async () => {
    await render(createElement(AddChildInput, { parentId: task.id, placeholder: "Filha" }));
    await retry(actions.createTaskAction, "Adicionar", "title");
  });

  it("replaces quick creation errors including an error for the hidden client selector", async () => {
    await render(quickCreate());
    await retry(actions.createTaskAction, "Adicionar", "title");
    await failHiddenClient("Cliente indisponível");
    expect(messages()).toEqual(["Cliente indisponível"]);
  });

  it("brings a repeated hidden client notice back into view exactly once", async () => {
    await failHiddenClient("Cliente");
    expect(messages()).toEqual(["Cliente"]);
    await pushOutFirstError();
    await failHiddenClient("Cliente indisponível");
    expect(messages()).toEqual(["C", "D", "E", "F", "Cliente indisponível"]);
    await closeVisibleErrors();
    expect(messages()).toEqual(["B"]);
  });

  it("keeps a hidden client notice on inline failure and clears it on success", async () => {
    await failHiddenClient("Cliente indisponível");
    expect(messages()).toEqual(["Cliente indisponível"]);
    actions.createTaskAction.mockResolvedValueOnce({ ...failure, fieldErrors: { title: "Inválido" } });
    await press("Adicionar");
    expect(messages()).toEqual(["Cliente indisponível"]);
    actions.createTaskAction.mockResolvedValueOnce({ ok: true, data: task });
    await press("Adicionar");
    // This test never types a title, so the notice ends at the colon
    expect(messages()).toEqual(["Tarefa criada:"]);
  });

  it("replaces client creation and edit errors independently", async () => {
    const props = { onClose: vi.fn(), onSaved: vi.fn() };
    await render(createElement(ClientFormDialog, props));
    await retry(actions.createClientAction, "Cadastrar cliente", "name");
    await render(createElement(ClientFormDialog, { ...props, key: client.id, client }));
    await retry(actions.updateClientAction, "Salvar alterações", "name");
  });

  it("replaces errors on repeated attempts to undo archiving", async () => {
    await render(clientActions());
    for (const error of ["Um", "Dois"]) {
      await press("Mais ações para Loja");
      await press("Arquivar cliente");
      const archivedAt = new Date();
      actions.setClientArchivedAction.mockResolvedValueOnce({ ok: true, data: { ...client, archivedAt } });
      await press("Arquivar", currentDialog());
      actions.setClientArchivedAction.mockResolvedValueOnce({ ...failure, error });
      await press("Desfazer");
      expect(actions.setClientArchivedAction).toHaveBeenLastCalledWith(client.id, false, archivedAt);
    }
    expect(messages()).toContain("Dois");
    expect(messages()).not.toContain("Um");
  });

  it("keeps corrective task and acknowledgement errors separate", async () => {
    await render(createElement(AlertActions, {
      alert: {
        id: "alert", agent: "meta_ads", clientId: client.id, clientName: client.name, clientSlug: client.slug,
        adAccountId: null, accountName: null, kind: "collection_failed", severity: "warning", state: "open",
        title: "Alerta", detail: "", metrics: {}, dataAsOf: null, dedupeKey: "test", lastNotifiedAt: new Date(),
        createdTaskId: null, acknowledgedBy: null, createdAt: new Date(), updatedAt: new Date(),
      },
      onOpenClient: vi.fn(),
      onOpenAccount: vi.fn(),
    }));
    await retry(actions.createCorrectiveTaskAction, "Criar tarefa corretiva");
    await retry(actions.acknowledgeAlertAction, "Marcar como visto");
  });

  it("replaces account errors by operation", async () => {
    await render(createElement(AdAccountsDialog, {
      client, onClose: vi.fn(), accounts: [{
        id: "account", clientId: client.id, name: "Conta", platform: "meta", externalAccountId: "1",
        nektSourceSlug: null, monthlyBudgetCents: null, paceTolerancePct: 10, paceMinDiffCents: 0,
        isPrepaid: false, active: true, budgets: [], createdAt: new Date(), updatedAt: new Date(),
      }],
    }));
    await retry(actions.setAdAccountActiveAction, "Desativar");
    await press("Editar");
    await retry(actions.updateAdAccountAction, "Salvar alterações", "name");
    await press("Voltar");
    await press("Nova conta");
    await retry(actions.createAdAccountAction, "Cadastrar conta", "name");
  });

  it("replaces workstream errors by operation", async () => {
    const front = {
      id: "front", clientId: client.id, name: "Frente", position: 0,
      archivedAt: null, createdAt: new Date(), updatedAt: new Date(),
    };
    await render(createElement(WorkstreamDialog, {
      client, onClose: vi.fn(), workstreams: [front, { ...front, id: "old", archivedAt: new Date() }],
    }));
    await retry(actions.createWorkstreamAction, "Criar", "name");
    await retry(actions.updateWorkstreamAction, "Arquivar");
    await retry(actions.updateWorkstreamAction, "Desarquivar");
    await press("Renomear");
    await changeInput(front.name, "Outra");
    await retry(actions.updateWorkstreamAction, "Salvar", "name");
  });

  const type = {
    id: "type", name: "Tipo", area: "service" as const, skipsInternalReview: false, isUmbrella: false,
    position: 0, archivedAt: null, createdAt: new Date(), updatedAt: new Date(),
  };

  it("preserves activity type success messages", async () => {
    await render(createElement(ActivityTypesManager, { types: [type, { ...type, id: "other" }] }));
    await changeInput("", "Novo");
    actions.createActivityTypeAction.mockResolvedValueOnce({ ok: true });
    await press("Criar tipo");
    await press("Descer");
    actions.reorderActivityTypesAction.mockResolvedValueOnce({ ok: true });
    await press("Salvar ordem");
    await press("Editar");
    actions.updateActivityTypeAction.mockResolvedValueOnce({ ok: true });
    await press("Salvar alterações");
    expect(messages().sort()).toEqual(["Ordem salva.", "Tipo Novo criado.", "Tipo Tipo atualizado."]);
  });

  it("replaces activity type errors by operation", async () => {
    await render(createElement(ActivityTypesManager, { types: [type, { ...type, id: "other" }] }));
    await changeInput("", "Novo");
    await retry(actions.createActivityTypeAction, "Criar tipo", "name");
    await retry(actions.updateActivityTypeAction, "Arquivar");
    await press("Descer");
    await retry(actions.reorderActivityTypesAction, "Salvar ordem");
    await press("Editar");
    await retry(actions.updateActivityTypeAction, "Salvar alterações", "name");
  });
});
