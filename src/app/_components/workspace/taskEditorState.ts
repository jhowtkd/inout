// What an open task editor holds (#174): the values on screen, the last ones the server confirmed, and what each field
// is waiting for. It lives outside the components, so closing the task or moving its row never drops what was typed.
// Saving is in taskAutosave.ts; nothing here talks to the server.
import type { TaskPriority, TaskStatus, TaskWithDetails, UpdateTaskInput } from "@/data/types";
import { dayKeyToDueAt, toDayKey } from "./dates";
import type { LinkFieldKey } from "./labels";

export type TaskEditorField =
  | "title"
  | "description"
  | "dueAt"
  | "status"
  | "priority"
  | "assignee"
  | "activityType"
  | "workstream"
  | LinkFieldKey;

/** The editable values of the task editor: title and description as typed, the due date as a day key. */
export interface TaskEditorValues {
  title: string;
  description: string;
  dueDay: string | undefined;
  /** Text in the due date field that is not a date: there is no day, and nothing is sent. */
  rejectedDue?: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  activityTypeId: string | null;
  workstreamId: string | null;
  copyUrl: string;
  kvUrl: string;
  creativeUrl: string;
  landingPageUrl: string;
}

type EditedTask = Pick<
  TaskWithDetails,
  | "title"
  | "description"
  | "dueAt"
  | "status"
  | "priority"
  | "assigneeId"
  | "activityTypeId"
  | "workstreamId"
  | "copyUrl"
  | "kvUrl"
  | "creativeUrl"
  | "landingPageUrl"
>;

/** A task as the server has it: description and links "" when absent. */
export function snapshotTask(task: EditedTask): TaskEditorValues {
  return {
    title: task.title,
    description: task.description ?? "",
    dueDay: task.dueAt ? toDayKey(task.dueAt) : undefined,
    status: task.status,
    priority: task.priority,
    assigneeId: task.assigneeId,
    activityTypeId: task.activityTypeId,
    workstreamId: task.workstreamId,
    copyUrl: task.copyUrl ?? "",
    kvUrl: task.kvUrl ?? "",
    creativeUrl: task.creativeUrl ?? "",
    landingPageUrl: task.landingPageUrl ?? "",
  };
}

/** Where each field keeps its value. */
const VALUE_KEYS = {
  title: "title",
  description: "description",
  dueAt: "dueDay",
  status: "status",
  priority: "priority",
  assignee: "assigneeId",
  activityType: "activityTypeId",
  workstream: "workstreamId",
  copyUrl: "copyUrl",
  kvUrl: "kvUrl",
  creativeUrl: "creativeUrl",
  landingPageUrl: "landingPageUrl",
} as const satisfies Record<TaskEditorField, keyof TaskEditorValues>;

export const EDITOR_FIELDS = Object.keys(VALUE_KEYS) as TaskEditorField[];

/** The field as it would be stored: text without the spaces around it, null when empty. */
export function storedValue(values: TaskEditorValues, field: TaskEditorField): string | null {
  return values[VALUE_KEYS[field]]?.trim() || null;
}

/** `values` with this field taken from `source`. */
export function withField(values: TaskEditorValues, field: TaskEditorField, source: TaskEditorValues): TaskEditorValues {
  const next = { ...values, [VALUE_KEYS[field]]: source[VALUE_KEYS[field]] };
  if (field === "dueAt") next.rejectedDue = source.rejectedDue;
  return next;
}

/** The update of one field: each one is sent alone, so it never carries an old copy of another. */
export function fieldChange(values: TaskEditorValues, field: TaskEditorField): UpdateTaskInput {
  if (field === "dueAt") return { dueAt: values.dueDay ? dayKeyToDueAt(values.dueDay) : null };
  return { [VALUE_KEYS[field]]: values[VALUE_KEYS[field]] };
}

/** Why what is on screen is not saved. */
export type FieldNote =
  /** The server refused this value: only another one goes through. */
  | { kind: "invalid"; message: string }
  /** It did not get there: the same value may be sent again. */
  | { kind: "failed"; message: string }
  /** The field was changed elsewhere meanwhile, to `current`: nothing was written over it. */
  | { kind: "conflict"; current: TaskEditorValues };

export interface EditorState {
  values: TaskEditorValues;
  /** The last values the server confirmed. */
  saved: TaskEditorValues;
  /** Fields whose value on screen the server has not confirmed: a refresh leaves them alone. */
  touched: ReadonlySet<TaskEditorField>;
  /** Fields waiting for their turn or for the answer. */
  pending: ReadonlySet<TaskEditorField>;
  notes: Partial<Record<TaskEditorField, FieldNote>>;
  /** The field that says "Salvo": the last one the server confirmed. */
  lastSaved: TaskEditorField | null;
  /** Grows when "Salvo" is to be read aloud. */
  announcements: number;
}

// The same child can be open in the campaign row and in its editor at the same time.
export type DraftOrigin = "row" | "editor" | "panel";

export function editorDraftKey(taskId: string, origin?: DraftOrigin): string {
  return origin ? `${origin}:${taskId}` : taskId;
}

function without<T>(set: ReadonlySet<T>, item: T): ReadonlySet<T> {
  return new Set([...set].filter((other) => other !== item));
}

/** What the saving has to say to whoever shows the task. */
export interface SessionListener {
  stageSaved: (from: TaskStatus, to: TaskStatus) => void;
  conflict: () => void;
  /** The task was closed with these fields still not on the server. */
  leftUnsaved: (fields: TaskEditorField[]) => void;
}

/** One open editor of one task. React reads `state`, replaced on every change; the rest belongs to the saving. */
export class EditorSession {
  readonly taskId: string;
  readonly code: string;
  state: EditorState;
  /** Editors showing it now: with none, what goes wrong is said in a toast. */
  mounts = 0;
  /** The task was deleted. */
  isDiscarded = false;
  /** The text field being typed in: its text is not tidied up under the caret. */
  typing: TaskEditorField | null = null;
  /** When the server last wrote it for us: an older copy of the task that arrives late is ignored. */
  savedAt = 0;
  /** Fields in the queue whose turn has not come: it will read the newest value. */
  readonly queued = new Set<TaskEditorField>();
  readonly pauses = new Map<TaskEditorField, ReturnType<typeof setTimeout>>();
  /** When a pause last saved each field. */
  readonly pausedAt = new Map<TaskEditorField, number>();
  /** Saved in a pause and not read aloud yet: leaving the field does it. */
  quiet: TaskEditorField | null = null;
  /** Set by the editor on screen, and still good after it closes. */
  tell: SessionListener = { stageSaved: () => {}, conflict: () => {}, leftUnsaved: () => {} };

  constructor(task: EditedTask & Pick<TaskWithDetails, "id" | "code">) {
    this.taskId = task.id;
    this.code = task.code;
    const values = snapshotTask(task);
    this.state = { values, saved: values, touched: new Set(), pending: new Set(), notes: {}, lastSaved: null, announcements: 0 };
  }

  readonly getState = () => this.state;

  listen(listener: SessionListener) {
    this.tell = listener;
  }

  /** An editor shows it from here on, until the returned function is called. */
  mount(): () => void {
    this.mounts += 1;
    return () => {
      this.mounts -= 1;
    };
  }

  set(patch: Partial<EditorState>) {
    this.state = { ...this.state, ...patch };
    emit();
  }

  /** What the person did to a field: it is theirs until the server confirms it. */
  edit(field: TaskEditorField, values: Partial<TaskEditorValues>) {
    this.set({
      values: { ...this.state.values, ...values },
      touched: new Set(this.state.touched).add(field),
      notes: { ...this.state.notes, [field]: undefined },
    });
  }

  /** In a conflict, what the field has on the server. */
  currentOf(field: TaskEditorField): string | null {
    const note = this.state.notes[field];
    return storedValue(note?.kind === "conflict" ? note.current : this.state.saved, field);
  }

  note(field: TaskEditorField, note: FieldNote) {
    this.set({ notes: { ...this.state.notes, [field]: note } });
  }

  wait(field: TaskEditorField, isPending: boolean) {
    const { pending } = this.state;
    this.set({ pending: isPending ? new Set(pending).add(field) : without(pending, field) });
  }

  /** The field is as the server has it: `source` is what it has. */
  settle(field: TaskEditorField, source: TaskEditorValues = this.state.saved) {
    const { values, touched, notes } = this.state;
    this.set({
      values: this.typing === field ? values : withField(values, field, source),
      touched: without(touched, field),
      notes: { ...notes, [field]: undefined },
    });
  }

  /** The task as the page now has it: a field the person is changing keeps what they typed and what it started from. */
  sync(task: EditedTask & Pick<TaskWithDetails, "updatedAt">) {
    if (task.updatedAt.getTime() < this.savedAt) return;
    const fresh = snapshotTask(task);
    let { values, saved } = this.state;
    for (const field of EDITOR_FIELDS) {
      if (this.state.touched.has(field)) continue;
      const isNews = storedValue(fresh, field) !== storedValue(saved, field);
      saved = withField(saved, field, fresh);
      if (isNews || this.typing !== field) values = withField(values, field, fresh);
    }
    const isSame = (one: TaskEditorValues, other: TaskEditorValues) =>
      EDITOR_FIELDS.every((field) => one[VALUE_KEYS[field]] === other[VALUE_KEYS[field]]);
    if (!isSame(values, this.state.values) || !isSame(saved, this.state.saved)) this.set({ values, saved });
  }
}

/** The one line that sums the task up. "editing": typed, and not sent yet. */
export type SaveSummary = "saved" | "saving" | "editing" | "unsaved";

export function saveSummary({ values, touched, pending, notes }: EditorState): SaveSummary {
  if (values.rejectedDue !== undefined || Object.values(notes).some(Boolean)) return "unsaved";
  if (pending.size > 0) return "saving";
  return touched.size > 0 ? "editing" : "saved";
}

// ---- The sessions by editor key, outside the components ----
//
// Only effects and events write here, never a render: on the server this stays empty, so nothing typed by one person
// can reach another. A session leaves when its editor closes with everything saved.

const sessions = new Map<string, EditorSession>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of [...listeners]) listener();
}

export function subscribeSessions(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function findSession(key: string): EditorSession | undefined {
  return sessions.get(key);
}

export function allSessions(): EditorSession[] {
  return [...sessions.values()];
}

export function keepSession(key: string, session: EditorSession) {
  sessions.set(key, session);
  emit();
}

/** Lets go of the sessions no editor shows and with nothing left to save. */
export function releaseSessions() {
  for (const [key, { mounts, state }] of sessions) {
    if (mounts === 0 && state.touched.size === 0 && state.pending.size === 0) sessions.delete(key);
  }
}

/** The task is gone, and with it whatever was typed in any of its editors. */
export function discardSessions(taskId: string) {
  for (const [key, session] of sessions) {
    if (session.taskId !== taskId) continue;
    session.isDiscarded = true;
    for (const pause of session.pauses.values()) clearTimeout(pause);
    sessions.delete(key);
  }
  emit();
}

/** Empties the store. Tests only: every suite starts with nothing typed. */
export function clearAllEditorDrafts(): void {
  for (const { taskId } of allSessions()) discardSessions(taskId);
}
