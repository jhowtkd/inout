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
import { QuickCreateBar } from "@/app/_components/workspace/QuickCreateBar";
import { TaskItem } from "@/app/_components/workspace/TaskItem";
import { WorkstreamDialog } from "@/app/_components/workspace/WorkstreamDialog";
import { ActivityTypesManager } from "@/app/configuracoes/tipos-de-atividade/ActivityTypesManager";
import { TaskActivity, TASK_ACTIVITY_PAGE_SIZE, TaskEditor } from "@/app/_components/workspace/TaskEditor";
import { useActionFeedback } from "@/app/_components/workspace/useActionFeedback";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import { buttonLabels, client, currentDialog, failure, press, task } from "./workspace-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions = vi.hoisted(() => ({
  deleteTaskAction: vi.fn(),
  deleteClientAction: vi.fn(),
  setClientArchivedAction: vi.fn(),
  listTaskEventsAction: vi.fn().mockResolvedValue({ ok: true, data: { events: [] } }),
  updateTaskAction: vi.fn(),
  createTaskAction: vi.fn(),
  setTaskStatusAction: vi.fn(),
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
  it("keeps save and delete errors separate in the same editor", async () => {
    await render(editor());
    await changeInput(task.title, "Outro título");
    await retry(actions.updateTaskAction, "Salvar", "title");
    actions.deleteTaskAction.mockRejectedValueOnce(new Error());
    await press("Excluir tarefa");
    await press("Excluir", currentDialog());
    expect(messages().sort()).toEqual(["Não foi possível falar com o servidor. Tente de novo.", "Salvar"]);
  });

  it("replaces errors from loading and paging the same task activity", async () => {
    const activity = (key: number) => createElement(TaskActivity, { key, taskId: task.id, onVersion: vi.fn() });
    actions.listTaskEventsAction.mockResolvedValueOnce(failure);
    await render(activity(1));
    expect(messages()).toEqual([failure.error]);
    const events = Array.from({ length: TASK_ACTIVITY_PAGE_SIZE }, (_, id) => ({
      id, kind: "created", actorType: "system", createdAt: new Date(),
    }));
    actions.listTaskEventsAction.mockResolvedValueOnce({ ok: true, data: { events } });
    await render(activity(2));
    actions.listTaskEventsAction.mockResolvedValueOnce({ ...failure, error: "Mais" });
    await press("Mostrar mais");
    expect(messages()).toEqual(["Mais"]);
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
    expect(messages()).toContain("IN-1 → Fazendo");
  });

  it("replaces child creation errors", async () => {
    await render(createElement(AddChildInput, { parentId: task.id, placeholder: "Filha", isDisabled: false }));
    await retry(actions.createTaskAction, "Adicionar", "title");
  });

  it("replaces quick creation errors including an error for the hidden client selector", async () => {
    await render(createElement(QuickCreateBar, {
      clients: [client], selectedClient: client, pageClientSlug: client.slug, workstreams: [],
    }));
    await retry(actions.createTaskAction, "Adicionar", "title");
    actions.createTaskAction.mockResolvedValueOnce({ ...failure, fieldErrors: { clientId: "Cliente indisponível" } });
    await press("Adicionar");
    expect(messages()).toEqual(["Cliente indisponível"]);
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
      actions.setClientArchivedAction.mockResolvedValueOnce({ ok: true, data: client });
      await press("Arquivar", currentDialog());
      actions.setClientArchivedAction.mockResolvedValueOnce({ ...failure, error });
      await press("Desfazer");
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
    await retry(actions.createActivityTypeAction, "Criar tipo", "name");
    await retry(actions.updateActivityTypeAction, "Arquivar");
    await press("Descer");
    await retry(actions.reorderActivityTypesAction, "Salvar ordem");
    await press("Editar");
    await retry(actions.updateActivityTypeAction, "Salvar alterações", "name");
  });
});
