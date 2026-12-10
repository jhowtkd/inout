// Which fields of the task editor the person actually edited in this editing session, and what "Salvar"
// sends for them. Only touched fields are sent: a field the server refreshed while the person typed in another
// one keeps the server value instead of being overwritten with a stale local copy.
import type { TaskPriority, TaskStatus, TaskWithDetails, UpdateTaskInput } from "@/data/types";
import { dayKeyToDueAt, toDayKey } from "./dates";
import type { LinkFieldKey } from "./labels";

export type TaskEditorField =
  | "title"
  | "description"
  | "dueAt"
  | "status"
  | "priority"
  | "activityType"
  | "workstream"
  | LinkFieldKey;

/** The editable values of the task editor: title and description as typed, the due date as a day key. */
export interface TaskEditorValues {
  title: string;
  description: string;
  dueDay: string | undefined;
  status: TaskStatus;
  priority: TaskPriority;
  activityTypeId: string | null;
  workstreamId: string | null;
  copyUrl: string;
  kvUrl: string;
  creativeUrl: string;
  landingPageUrl: string;
}

/** A task as the editor session started (or last saved): title trimmed, description "" when absent. */
export function snapshotTask(
  task: Pick<
    TaskWithDetails,
    | "title"
    | "description"
    | "dueAt"
    | "status"
    | "priority"
    | "activityTypeId"
    | "workstreamId"
    | "copyUrl"
    | "kvUrl"
    | "creativeUrl"
    | "landingPageUrl"
  >,
): TaskEditorValues {
  return {
    title: task.title,
    description: task.description ?? "",
    dueDay: task.dueAt ? toDayKey(task.dueAt) : undefined,
    status: task.status,
    priority: task.priority,
    activityTypeId: task.activityTypeId,
    workstreamId: task.workstreamId,
    copyUrl: task.copyUrl ?? "",
    kvUrl: task.kvUrl ?? "",
    creativeUrl: task.creativeUrl ?? "",
    landingPageUrl: task.landingPageUrl ?? "",
  };
}

const LINK_KEYS: readonly LinkFieldKey[] = ["copyUrl", "kvUrl", "creativeUrl", "landingPageUrl"];

/** A link draft as the server reads it: blank means cleared. */
function normalizedLink(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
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
  if (touched.has("activityType") && draft.activityTypeId !== original.activityTypeId) {
    changes.activityTypeId = draft.activityTypeId;
  }
  if (touched.has("workstream") && draft.workstreamId !== original.workstreamId) {
    changes.workstreamId = draft.workstreamId;
  }
  for (const key of LINK_KEYS) {
    if (touched.has(key) && normalizedLink(draft[key]) !== normalizedLink(original[key])) {
      changes[key] = draft[key];
    }
  }
  return changes;
}
