"use server";

// Server Actions of the work area. Each one is a thin wrapper over the data layer (src/data), which validates
// its untrusted input; these only check the session first, turn errors into ActionResult and refresh the
// current route after writes. Server Actions are public POST endpoints, so the session is verified in every body — never
// delegated to a proxy, a layout or the page that happens to call the action.

import { refresh } from "next/cache";
import { requireAuth, signOutCurrentSession, UnauthenticatedError } from "@/auth/session";
import {
  registerClientChase,
  undoClientChase,
  CHASE_UNDO_WINDOW_MS,
  acknowledgeAlert,
  createActivityType,
  createAdAccount,
  createClient,
  createCorrectiveTask,
  createTask,
  createWorkstream,
  DataError,
  deleteClient,
  deleteTask,
  getLatestAgentRunRequest,
  getTask,
  isDataError,
  listAdAccounts,
  listAgentAlerts,
  listDeadlineWarningsPage,
  listTaskEventsPage,
  listOverdueTasks,
  listTaskGroupLines,
  listTaskGroupPage,
  pgErrorCode,
  reorderActivityTypes,
  requestAgentRun,
  revertLastTransition,
  searchTasksForPalette,
  setTaskStatus,
  updateActivityType,
  updateAdAccount,
  updateClient,
  updateTask,
  updateWorkstream,
  type ActivityType,
  type AdAccountWithBudgets,
  type AgentAlert,
  type AgentAlertListItem,
  type AgentAlertState,
  type AgentRunRequest,
  type AgentRunRequestWithRun,
  type Client,
  type CreateActivityTypeInput,
  type CreateAdAccountInput,
  type CreateClientInput,
  type CreateTaskInput,
  type CreateWorkstreamInput,
  type DeadlineWarningsPage,
  type DeadlineWarningsPageInput,
  type Task,
  type TaskActor,
  type TaskEventsPage,
  type OverdueListFilter,
  type OverduePage,
  type TaskGroupList,
  type TaskGroupListInput,
  type TaskGroupPage,
  type TaskGroupPageInput,
  type TaskSearchHit,
  type TaskStatus,
  type TaskWithDetails,
  type UpdateActivityTypeInput,
  type UpdateAdAccountInput,
  type UpdateClientInput,
  type UpdateTaskInput,
  type UpdateWorkstreamInput,
  type Workstream,
} from "@/data";
import type { ActionResult } from "./action-result";

async function run<T>(
  operation: string,
  action: () => Promise<T>,
  { readOnly = false, refreshOnConflict = false } = {},
): Promise<ActionResult<T>> {
  try {
    const data = await action();
    if (!readOnly) refresh();
    return { ok: true, data };
  } catch (error) {
    if (error instanceof UnauthenticatedError) return { ok: false, error: error.message, fieldErrors: {} };
    if (isDataError(error)) {
      // The screen that asked is behind: the refusal takes the current page along
      if (refreshOnConflict && error.code === "conflict") refresh();
      return { ok: false, error: error.message, fieldErrors: { ...error.fieldErrors } };
    }
    // Only the operation and the Postgres code: the raw message carries the query parameters (title,
    // description), which are client data and do not belong in the logs
    console.error("server action failed:", operation, pgErrorCode(error).code ?? "unknown");
    return {
      ok: false,
      error: readOnly ? "Não foi possível carregar agora. Tente de novo." : "Não foi possível salvar agora. Tente de novo.",
      fieldErrors: {},
    };
  }
}

/** The session first (every action fails closed without one), then the administrator role. */
async function requireAdmin() {
  const session = await requireAuth();
  if (session.user.role !== "admin") {
    throw new DataError("forbidden", "Apenas administradores podem fazer isso.");
  }
  return session;
}

function userActor(userId: string): TaskActor {
  return { type: "user", userId };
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

export async function setClientArchivedAction(id: string, archived: boolean, undoArchiveAt?: Date): Promise<ActionResult<Client>> {
  return run("setClientArchived", async () => {
    await requireAuth();
    return updateClient(id, { archived }, undoArchiveAt);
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
    return createTask({ ...input, assigneeId: user.id }, userActor(user.id));
  });
}

/** `shownStatus`: only for a change that is part of an advance, such as the missing type (see setTaskStatusAction). */
export async function updateTaskAction(
  id: string,
  input: UpdateTaskInput,
  shownStatus?: TaskStatus,
): Promise<ActionResult<Task>> {
  return run(
    "updateTask",
    async () => {
      const { user } = await requireAuth();
      return updateTask(id, input, userActor(user.id), shownStatus);
    },
    { refreshOnConflict: shownStatus !== undefined },
  );
}

/**
 * Advances a task with one click. `shownStatus` is the stage on the screen when the person clicked: an old tab would
 * otherwise take the task back, because its next stage may be a valid return from where the task is now.
 */
export async function setTaskStatusAction(
  id: string,
  status: TaskStatus,
  shownStatus: TaskStatus,
): Promise<ActionResult<Task>> {
  return run(
    "setTaskStatus",
    async () => {
      const { user } = await requireAuth();
      return setTaskStatus(id, status, userActor(user.id), shownStatus);
    },
    { refreshOnConflict: true },
  );
}

/** Undoes the signed-in user's own last status advance, within the server's 10-second window. */
export async function revertTaskStatusAction(id: string): Promise<ActionResult<Task>> {
  return run("revertTaskStatus", async () => {
    const { user } = await requireAuth();
    return revertLastTransition(id, user.id);
  });
}

export async function deleteTaskAction(id: string): Promise<ActionResult<null>> {
  return run("deleteTask", async () => {
    await requireAuth();
    await deleteTask(id);
    return null;
  });
}

/**
 * One page of a task's activity, newest first. The list carries no events, so the editor calls this when
 * it opens the activity and again with the last id for each older page.
 */
export async function listTaskEventsAction(
  taskId: string,
  cursor?: string,
  limit?: number,
): Promise<ActionResult<TaskEventsPage>> {
  return run("listTaskEvents", async () => {
    await requireAuth();
    return listTaskEventsPage(taskId, {
      ...(cursor === undefined ? {} : { cursor }),
      ...(limit === undefined ? {} : { limit }),
    });
  }, { readOnly: true });
}

export async function listTaskGroupAction(input: TaskGroupPageInput): Promise<ActionResult<TaskGroupPage>> {
  return run("listTaskGroup", async () => {
    await requireAuth();
    return listTaskGroupPage(input);
  }, { readOnly: true });
}

/**
 * One group of Tarefas with the counts of all four, for "Mostrar mais" and for the turn of the day; read-only. Whose
 * tasks they are comes from the session, never from the input.
 */
export async function listTaskGroupLinesAction(input: TaskGroupListInput): Promise<ActionResult<TaskGroupList>> {
  return run("listTaskGroupLines", async () => {
    const { user } = await requireAuth();
    return listTaskGroupLines({ userId: user.id, isAdmin: user.role === "admin" }, input);
  }, { readOnly: true });
}

export async function listOverdueTasksAction(input: OverdueListFilter): Promise<ActionResult<OverduePage>> {
  return run("listOverdueTasks", async () => {
    const { user } = await requireAuth();
    return listOverdueTasks({ userId: user.id, isAdmin: user.role === "admin" }, input);
  }, { readOnly: true });
}

/**
 * Read-only command palette search: up to 8 tasks by code or title, children included, same visibility as
 * the task list. The palette waits 200 ms after the last keystroke before calling it.
 */
export async function searchTasksAction(query: string): Promise<ActionResult<TaskSearchHit[]>> {
  return run("searchTasks", async () => {
    await requireAuth();
    return searchTasksForPalette(query);
  }, { readOnly: true });
}

export async function getTaskAction(id: string): Promise<ActionResult<TaskWithDetails>> {
  return run("getTask", async () => {
    await requireAuth();
    return getTask(id);
  }, { readOnly: true });
}

export async function listDeadlineWarningsAction(
  input: DeadlineWarningsPageInput = {},
): Promise<ActionResult<DeadlineWarningsPage>> {
  return run("listDeadlineWarnings", async () => {
    await requireAuth();
    return listDeadlineWarningsPage(input);
  }, { readOnly: true });
}

export async function createActivityTypeAction(input: CreateActivityTypeInput): Promise<ActionResult<ActivityType>> {
  return run("createActivityType", async () => {
    await requireAdmin();
    return createActivityType(input);
  });
}

export async function updateActivityTypeAction(
  id: string,
  input: UpdateActivityTypeInput,
): Promise<ActionResult<ActivityType>> {
  return run("updateActivityType", async () => {
    await requireAdmin();
    return updateActivityType(id, input);
  });
}

export async function reorderActivityTypesAction(ids: string[]): Promise<ActionResult<ActivityType[]>> {
  return run("reorderActivityTypes", async () => {
    await requireAdmin();
    return reorderActivityTypes(ids);
  });
}

export async function createWorkstreamAction(input: CreateWorkstreamInput): Promise<ActionResult<Workstream>> {
  return run("createWorkstream", async () => {
    await requireAdmin();
    return createWorkstream(input);
  });
}

export async function updateWorkstreamAction(
  id: string,
  input: UpdateWorkstreamInput,
): Promise<ActionResult<Workstream>> {
  return run("updateWorkstream", async () => {
    await requireAdmin();
    return updateWorkstream(id, input);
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

/**
 * Ad accounts of one client with their monthly budgets. The workspace loads them only when the
 * client's accounts dialog opens, instead of shipping every account on every home render.
 */
export async function listAdAccountsAction(clientId: string): Promise<ActionResult<AdAccountWithBudgets[]>> {
  return run("listAdAccounts", async () => {
    await requireAuth();
    if (typeof clientId !== "string" || !clientId.trim()) {
      throw new DataError("invalid_input", "Cliente: obrigatório.", { clientId: "Cliente: obrigatório." });
    }
    return listAdAccounts(clientId);
  }, { readOnly: true });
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
    return listAgentAlerts(state === "all" || state === undefined ? {} : { state }, {
      limit: Math.min(limit ?? 50, 100),
      offset,
    });
  }, { readOnly: true });
}

/**
 * "Rodar agora" (D4): only an admin asks, and the action only records the pending request — the
 * worker reads it on its next beat and runs a manual round. The web never touches the Nekt key.
 */
export async function requestAgentRunAction(): Promise<ActionResult<AgentRunRequest>> {
  return run("requestAgentRun", async () => {
    const { user } = await requireAdmin();
    return requestAgentRun(user.id);
  });
}

/** Latest run request with its answering run; read-only, polled while a request is live. */
export async function getAgentRunRequestAction(): Promise<ActionResult<AgentRunRequestWithRun | null>> {
  return run(
    "getAgentRunRequest",
    async () => {
      await requireAuth();
      return getLatestAgentRunRequest("meta_ads");
    },
    { readOnly: true },
  );
}

/** Signs out: deletes the session in the database and expires its cookie. */
export async function logoutAction(): Promise<ActionResult<null>> {
  return run("logout", async () => {
    await requireAuth();
    await signOutCurrentSession();
    return null;
  });
}

export async function registerClientChaseAction(topicIds: string[], channel: string, taskIds: string[]) {
  return run("registerClientChase", async () => {
    const { user } = await requireAuth();
    const viewer = { userId: user.id, isAdmin: user.role === "admin" };
    const recorded = await registerClientChase(viewer, topicIds, channel, new Date(), taskIds ?? null);
    return { eventIds: recorded.eventIds, undoWindow: CHASE_UNDO_WINDOW_MS };
  });
}

export async function undoClientChaseAction(eventIds: string[]) {
  return run("undoClientChase", async () => {
    const { user } = await requireAuth();
    await undoClientChase(user.id, eventIds, new Date(), user.role !== "admin");
    return null;
  });
}
