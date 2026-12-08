// Which fields of the task editor the person actually edited in this editing session, and what "Salvar"
// sends for them. Only touched fields are sent: a field the server refreshed while the person typed in another
// one keeps the server value instead of being overwritten with a stale local copy.
import type { TaskPriority, TaskStatus, TaskWithDetails, UpdateTaskInput } from "@/data/types";
import { dayKeyToDueAt, toDayKey } from "./dates";

export type TaskEditorField = "title" | "description" | "dueAt" | "status" | "priority";

/** The editable values of the task editor: title and description as typed, the due date as a day key. */
export interface TaskEditorValues {
  title: string;
  description: string;
  dueDay: string | undefined;
  status: TaskStatus;
  priority: TaskPriority;
}

/**
 * Whether the editor fields are disabled: while a save is in flight the fields lock, because text typed during
 * the wait would be discarded when the response rebaselines the session.
 */
export function editorFieldsDisabled(isSaving: boolean): boolean {
  return isSaving;
}

/** A task as the editor session started (or last saved): title trimmed, description "" when absent. */
export function snapshotTask(
  task: Pick<TaskWithDetails, "title" | "description" | "dueAt" | "status" | "priority">,
): TaskEditorValues {
  return {
    title: task.title,
    description: task.description ?? "",
    dueDay: task.dueAt ? toDayKey(task.dueAt) : undefined,
    status: task.status,
    priority: task.priority,
  };
}

/**
 * The update "Salvar" sends: only touched fields, and only when they differ from the session start, so a
 * field the person touched and reverted back disables the button instead of writing the same value.
 */
export function buildTaskChanges(
  original: TaskEditorValues,
  draft: TaskEditorValues,
  touched: ReadonlySet<TaskEditorField>,
): UpdateTaskInput {
  const changes: UpdateTaskInput = {};
  if (touched.has("title") && draft.title.trim() !== original.title) changes.title = draft.title;
  if (touched.has("description") && draft.description.trim() !== original.description) {
    changes.description = draft.description;
  }
  if (touched.has("dueAt") && draft.dueDay !== original.dueDay) {
    changes.dueAt = draft.dueDay ? dayKeyToDueAt(draft.dueDay) : null;
  }
  if (touched.has("status") && draft.status !== original.status) changes.status = draft.status;
  if (touched.has("priority") && draft.priority !== original.priority) changes.priority = draft.priority;
  return changes;
}
