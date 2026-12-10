"use server";

// Server Actions of the work area. Each one is a thin wrapper over the data layer (src/data), which validates
// its untrusted input; these only check the session first, turn errors into ActionResult and refresh the
// current route. Server Actions are public POST endpoints, so the session is verified in every body — never
// delegated to a proxy, a layout or the page that happens to call the action.

import { refresh } from "next/cache";
import { requireAuth, signOutCurrentSession, UnauthenticatedError } from "@/auth/session";
import {
  DataError,
  acknowledgeAlert,
  createAdAccount,
  createClient,
  createCorrectiveTask,
  createSubtask,
  createTask,
  deleteClient,
  deleteSubtask,
  deleteTask,
  isDataError,
  listAgentAlerts,
  pgErrorCode,
  setTaskPriority,
  setTaskStatus,
  updateAdAccount,
  updateClient,
  updateSubtask,
  updateTask,
  type AdAccountWithBudgets,
  type AgentAlert,
  type AgentAlertListItem,
  type AgentAlertState,
  type Client,
  type CreateAdAccountInput,
  type CreateClientInput,
  type CreateSubtaskInput,
  type CreateTaskInput,
  type Subtask,
  type Task,
  type TaskPriority,
  type TaskStatus,
  type UpdateAdAccountInput,
  type UpdateClientInput,
  type UpdateSubtaskInput,
  type UpdateTaskInput,
} from "@/data";
import type { ActionResult } from "./action-result";

async function run<T>(operation: string, mutation: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    const data = await mutation();
    refresh();
    return { ok: true, data };
  } catch (error) {
    if (error instanceof UnauthenticatedError) return { ok: false, error: error.message, fieldErrors: {} };
    if (isDataError(error)) return { ok: false, error: error.message, fieldErrors: { ...error.fieldErrors } };
    // Only the operation and the Postgres code: the raw message carries the query parameters (title,
    // description), which are client data and do not belong in the logs
    console.error("server action failed:", operation, pgErrorCode(error).code ?? "unknown");
    return { ok: false, error: "Não foi possível salvar agora. Tente de novo.", fieldErrors: {} };
  }
}

export async function createClientAction(input: CreateClientInput): Promise<ActionResult<Client>> {
  return run("createClient", async () => {
    await requireAuth();
    return createClient(input);
  });
}

export async function updateClientAction(id: string, input: UpdateClientInput): Promise<ActionResult<Client>> {
  return run("updateClient", async () => {
    await requireAuth();
    return updateClient(id, input);
  });
}

export async function setClientArchivedAction(id: string, archived: boolean): Promise<ActionResult<Client>> {
  return run("setClientArchived", async () => {
    await requireAuth();
    return updateClient(id, { archived });
  });
}

export async function deleteClientAction(id: string): Promise<ActionResult<null>> {
  return run("deleteClient", async () => {
    await requireAuth();
    await deleteClient(id);
    return null;
  });
}

export async function createTaskAction(input: CreateTaskInput): Promise<ActionResult<Task>> {
  return run("createTask", async () => {
    const { user } = await requireAuth();
    // Tasks are born assigned to whoever creates them; a caller-supplied assignee is never trusted
    return createTask({ ...input, assigneeId: user.id });
  });
}

export async function updateTaskAction(id: string, input: UpdateTaskInput): Promise<ActionResult<Task>> {
  return run("updateTask", async () => {
    await requireAuth();
    return updateTask(id, input);
  });
}

export async function setTaskStatusAction(id: string, status: TaskStatus): Promise<ActionResult<Task>> {
  return run("setTaskStatus", async () => {
    await requireAuth();
    return setTaskStatus(id, status);
  });
}

export async function setTaskPriorityAction(id: string, priority: TaskPriority): Promise<ActionResult<Task>> {
  return run("setTaskPriority", async () => {
    await requireAuth();
    return setTaskPriority(id, priority);
  });
}

export async function deleteTaskAction(id: string): Promise<ActionResult<null>> {
  return run("deleteTask", async () => {
    await requireAuth();
    await deleteTask(id);
    return null;
  });
}

export async function createSubtaskAction(input: CreateSubtaskInput): Promise<ActionResult<Subtask>> {
  return run("createSubtask", async () => {
    await requireAuth();
    return createSubtask(input);
  });
}

export async function updateSubtaskAction(id: string, input: UpdateSubtaskInput): Promise<ActionResult<Subtask>> {
  return run("updateSubtask", async () => {
    await requireAuth();
    return updateSubtask(id, input);
  });
}

export async function deleteSubtaskAction(id: string): Promise<ActionResult<null>> {
  return run("deleteSubtask", async () => {
    await requireAuth();
    await deleteSubtask(id);
    return null;
  });
}

export async function createAdAccountAction(input: CreateAdAccountInput): Promise<ActionResult<AdAccountWithBudgets>> {
  return run("createAdAccount", async () => {
    await requireAuth();
    // Only Meta is supported for now; the schema keeps Google for the future integration.
    if (input.platform !== "meta") {
      throw new DataError("invalid_input", "Por enquanto, só contas Meta Ads. A integração com Google Ads vem em breve.");
    }
    return createAdAccount(input);
  });
}

export async function updateAdAccountAction(id: string, input: UpdateAdAccountInput): Promise<ActionResult<AdAccountWithBudgets>> {
  return run("updateAdAccount", async () => {
    await requireAuth();
    return updateAdAccount(id, input);
  });
}

export async function setAdAccountActiveAction(id: string, active: boolean): Promise<ActionResult<AdAccountWithBudgets>> {
  return run("setAdAccountActive", async () => {
    await requireAuth();
    return updateAdAccount(id, { active });
  });
}

export async function acknowledgeAlertAction(id: string): Promise<ActionResult<AgentAlert>> {
  return run("acknowledgeAlert", async () => {
    const { user } = await requireAuth();
    return acknowledgeAlert(id, user.id);
  });
}

export async function createCorrectiveTaskAction(id: string): Promise<ActionResult<{ alert: AgentAlert; task: Task }>> {
  return run("createCorrectiveTask", async () => {
    const { user } = await requireAuth();
    return createCorrectiveTask(id, user.id);
  });
}

/**
 * One page of agent alerts in the requested state ("all" for every state). The workspace ships
 * open alerts only; the alerts view pages the rest through here instead of loading the history.
 */
export async function listAgentAlertsAction(input: {
  state?: AgentAlertState | "all";
  limit?: number;
  offset?: number;
}): Promise<ActionResult<AgentAlertListItem[]>> {
  return run("listAgentAlerts", async () => {
    await requireAuth();
    const { state, limit, offset } = input ?? {};
    return listAgentAlerts(state === "all" || state === undefined ? {} : { state }, { limit, offset });
  });
}

/** Signs out: deletes the session in the database and expires its cookie. */
export async function logoutAction(): Promise<ActionResult<null>> {
  return run("logout", async () => {
    await requireAuth();
    await signOutCurrentSession();
    return null;
  });
}
