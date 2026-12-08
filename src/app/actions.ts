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
  setTaskPriority,
  setTaskStatus,
  toggleSubtask,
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

async function run<T>(mutation: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    const data = await mutation();
    refresh();
    return { ok: true, data };
  } catch (error) {
    if (isDataError(error)) return { ok: false, error: error.message, fieldErrors: { ...error.fieldErrors } };
    console.error("server action failed:", error instanceof Error ? error.message : "unknown error");
    return { ok: false, error: "Não foi possível salvar agora. Tente de novo.", fieldErrors: {} };
  }
}

export async function createClientAction(input: CreateClientInput): Promise<ActionResult<Client>> {
  return run(() => createClient(input));
}

export async function updateClientAction(id: string, input: UpdateClientInput): Promise<ActionResult<Client>> {
  return run(() => updateClient(id, input));
}

export async function setClientArchivedAction(id: string, archived: boolean): Promise<ActionResult<Client>> {
  return run(() => updateClient(id, { archived }));
}

export async function deleteClientAction(id: string): Promise<ActionResult<null>> {
  return run(async () => {
    await deleteClient(id);
    return null;
  });
}

export async function createTaskAction(input: CreateTaskInput): Promise<ActionResult<Task>> {
  return run(() => createTask(input));
}

export async function updateTaskAction(id: string, input: UpdateTaskInput): Promise<ActionResult<Task>> {
  return run(() => updateTask(id, input));
}

export async function setTaskStatusAction(id: string, status: TaskStatus): Promise<ActionResult<Task>> {
  return run(() => setTaskStatus(id, status));
}

export async function setTaskPriorityAction(id: string, priority: TaskPriority): Promise<ActionResult<Task>> {
  return run(() => setTaskPriority(id, priority));
}

export async function deleteTaskAction(id: string): Promise<ActionResult<null>> {
  return run(async () => {
    await deleteTask(id);
    return null;
  });
}

export async function createSubtaskAction(input: CreateSubtaskInput): Promise<ActionResult<Subtask>> {
  return run(() => createSubtask(input));
}

export async function updateSubtaskAction(id: string, input: UpdateSubtaskInput): Promise<ActionResult<Subtask>> {
  return run(() => updateSubtask(id, input));
}

export async function toggleSubtaskAction(id: string): Promise<ActionResult<Subtask>> {
  return run(() => toggleSubtask(id));
}

export async function deleteSubtaskAction(id: string): Promise<ActionResult<null>> {
  return run(async () => {
    await deleteSubtask(id);
    return null;
  });
}
