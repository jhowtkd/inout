"use server";

// Server Actions of the work area. Each one is a thin wrapper over the data layer (src/data), which validates
// its untrusted input; these only turn errors into ActionResult and refresh the current route.
// There is no sign-in yet (PR 3): when it arrives, every action here must check the session first.

import { refresh } from "next/cache";
import {
  createClient,
  createSubtask,
  createTask,
  deleteClient,
  deleteSubtask,
  deleteTask,
  isDataError,
  pgErrorCode,
  setTaskPriority,
  setTaskStatus,
  updateClient,
  updateSubtask,
  updateTask,
  type Client,
  type CreateClientInput,
  type CreateSubtaskInput,
  type CreateTaskInput,
  type Subtask,
  type Task,
  type TaskPriority,
  type TaskStatus,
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
    if (isDataError(error)) return { ok: false, error: error.message, fieldErrors: { ...error.fieldErrors } };
    // Only the operation and the Postgres code: the raw message carries the query parameters (title,
    // description), which are client data and do not belong in the logs
    console.error("server action failed:", operation, pgErrorCode(error).code ?? "unknown");
    return { ok: false, error: "Não foi possível salvar agora. Tente de novo.", fieldErrors: {} };
  }
}

export async function createClientAction(input: CreateClientInput): Promise<ActionResult<Client>> {
  return run("createClient", () => createClient(input));
}

export async function updateClientAction(id: string, input: UpdateClientInput): Promise<ActionResult<Client>> {
  return run("updateClient", () => updateClient(id, input));
}

export async function setClientArchivedAction(id: string, archived: boolean): Promise<ActionResult<Client>> {
  return run("setClientArchived", () => updateClient(id, { archived }));
}

export async function deleteClientAction(id: string): Promise<ActionResult<null>> {
  return run("deleteClient", async () => {
    await deleteClient(id);
    return null;
  });
}

export async function createTaskAction(input: CreateTaskInput): Promise<ActionResult<Task>> {
  return run("createTask", () => createTask(input));
}

export async function updateTaskAction(id: string, input: UpdateTaskInput): Promise<ActionResult<Task>> {
  return run("updateTask", () => updateTask(id, input));
}

export async function setTaskStatusAction(id: string, status: TaskStatus): Promise<ActionResult<Task>> {
  return run("setTaskStatus", () => setTaskStatus(id, status));
}

export async function setTaskPriorityAction(id: string, priority: TaskPriority): Promise<ActionResult<Task>> {
  return run("setTaskPriority", () => setTaskPriority(id, priority));
}

export async function deleteTaskAction(id: string): Promise<ActionResult<null>> {
  return run("deleteTask", async () => {
    await deleteTask(id);
    return null;
  });
}

export async function createSubtaskAction(input: CreateSubtaskInput): Promise<ActionResult<Subtask>> {
  return run("createSubtask", () => createSubtask(input));
}

export async function updateSubtaskAction(id: string, input: UpdateSubtaskInput): Promise<ActionResult<Subtask>> {
  return run("updateSubtask", () => updateSubtask(id, input));
}

export async function deleteSubtaskAction(id: string): Promise<ActionResult<null>> {
  return run("deleteSubtask", async () => {
    await deleteSubtask(id);
    return null;
  });
}
