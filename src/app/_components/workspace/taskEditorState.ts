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
  /** Text in the due date field that is not a date: there is no day, and "Salvar" sends nothing. */
  rejectedDue?: string;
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

// ---- Drafts kept by editor key, outside the group tree ----
//
// When a task moves groups (an umbrella whose derived status changed), React unmounts its row and mounts
// another one, which would drop whatever the person had typed. Every editor session writes its draft here
// on each change, so a remount restores the typed fields; saving, deleting or explicitly closing the
// editor clears it.

export type DraftOrigin = "row" | "editor" | "panel";

// The same child can be open in the campaign row and in its editor at the same time.
export function editorDraftKey(taskId: string, origin?: DraftOrigin): string {
  return origin ? `${origin}:${taskId}` : taskId;
}

export interface StoredEditorDraft {
  values: TaskEditorValues;
  touched: TaskEditorField[];
}

const editorDrafts = new Map<string, StoredEditorDraft>();

export function saveEditorDraft(key: string, values: TaskEditorValues, touched: ReadonlySet<TaskEditorField>): void {
  editorDrafts.set(key, { values: { ...values }, touched: [...touched] });
}

export function loadEditorDraft(key: string): { values: TaskEditorValues; touched: Set<TaskEditorField> } | null {
  const draft = editorDrafts.get(key);
  if (!draft) return null;
  return { values: { ...draft.values }, touched: new Set(draft.touched) };
}

export function clearEditorDraft(key: string): void {
  editorDrafts.delete(key);
}

/** Clears every draft slot a task may hold (standalone, row list and parent editor list). */
export function clearTaskEditorDrafts(taskId: string): void {
  editorDrafts.delete(editorDraftKey(taskId));
  editorDrafts.delete(editorDraftKey(taskId, "row"));
  editorDrafts.delete(editorDraftKey(taskId, "editor"));
  editorDrafts.delete(editorDraftKey(taskId, "panel"));
}

/** Empties the draft store. Tests only: every suite starts with no drafts. */
export function clearAllEditorDrafts(): void {
  editorDrafts.clear();
}

/**
 * A remount starts from the fresh server values, with the previously typed fields overlaid: untouched
 * fields always show what the server just sent, typed ones keep the draft. The returned `touched` marks
 * exactly the overlaid fields, so saving still sends only what the person edited.
 */
export function applyStoredDraft(
  fresh: TaskEditorValues,
  draft: { values: TaskEditorValues; touched: ReadonlySet<TaskEditorField> },
): { values: TaskEditorValues; touched: Set<TaskEditorField> } {
  const values: TaskEditorValues = { ...fresh };
  const touched = new Set<TaskEditorField>();
  for (const field of draft.touched) {
    touched.add(field);
    if (field === "title") values.title = draft.values.title;
    else if (field === "description") values.description = draft.values.description;
    else if (field === "dueAt") {
      values.dueDay = draft.values.dueDay;
      values.rejectedDue = draft.values.rejectedDue;
    } else if (field === "status") values.status = draft.values.status;
    else if (field === "priority") values.priority = draft.values.priority;
    else if (field === "activityType") values.activityTypeId = draft.values.activityTypeId;
    else if (field === "workstream") values.workstreamId = draft.values.workstreamId;
    else values[field] = draft.values[field];
  }
  return { values, touched };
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
