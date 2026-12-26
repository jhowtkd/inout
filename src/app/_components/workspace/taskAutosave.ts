// How a task saves by itself (#174): each field alone, one save at a time per task, in the order they were made.
// Choices go at once; text goes when the person leaves the field, presses Enter or stops typing for a moment.
import { getTaskAction, updateTaskAction } from "@/app/actions";
import type { ActionResult } from "@/app/action-result";
import type { Task, TaskStatus } from "@/data/types";
import {
  allSessions,
  fieldChange,
  releaseSessions,
  snapshotTask,
  storedValue,
  subscribeSessions,
  withField,
  type EditorSession,
  type FieldNote,
  type TaskEditorField,
  type TaskEditorValues,
} from "./taskEditorState";

/** How long without typing counts as a pause. */
export const TYPING_PAUSE_MS = 1500;
/** Pauses of one field save at most this often: each save is a line of the history. */
export const PAUSE_SAVE_GAP_MS = 10_000;

/** The name of the field in the errors of the server, where it is not our own. */
const SERVER_NAMES: Partial<Record<TaskEditorField, string>> = {
  assignee: "assigneeId",
  activityType: "activityTypeId",
  workstream: "workstreamId",
};

const queues = new Map<string, Promise<void>>();

/** Runs a job after everything already asked of this task, whichever editor asked. */
export function inTaskOrder(taskId: string, job: () => Promise<void>): Promise<void> {
  const last = (queues.get(taskId) ?? Promise.resolve()).then(job).catch((error: unknown) => console.error(error));
  queues.set(taskId, last);
  void last.then(() => {
    if (queues.get(taskId) === last) queues.delete(taskId);
  });
  return last;
}

async function answerOf<T>(action: Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await action;
  } catch {
    return { ok: false, error: "Não foi possível falar com o servidor.", fieldErrors: {} };
  }
}

/** A choice, a date or a text: it is on screen at once, and saved when `saveField` or a pause says so. */
export function editField(
  session: EditorSession,
  field: TaskEditorField,
  values: Partial<TaskEditorValues>,
  { savesOnPause = false } = {},
) {
  session.edit(field, values);
  clearTimeout(session.pauses.get(field));
  if (!savesOnPause) return;
  const wait = Math.max(TYPING_PAUSE_MS, (session.pausedAt.get(field) ?? -Infinity) + PAUSE_SAVE_GAP_MS - Date.now());
  session.pauses.set(
    field,
    setTimeout(() => {
      if (!isWhole(session.state.values, field)) return;
      session.pausedAt.set(field, Date.now());
      saveField(session, field, { isQuiet: true });
    }, wait),
  );
}

/** Half-typed text waits for the person to leave the field, instead of being refused under their fingers. */
function isWhole(values: TaskEditorValues, field: TaskEditorField): boolean {
  const text = storedValue(values, field);
  if (field === "description") return true;
  if (field === "title") return text !== null;
  // The browser's own date field counts every digit of the year as a date.
  if (field === "dueAt") return values.rejectedDue === undefined && (text === null || text >= "2000");
  return text === null || /^https?:\/\/[^\s/]+\.[^\s/]{2,}/i.test(text);
}

/** Puts the field in the queue of its task. What is already there reads the newest value when its turn comes. */
export function saveField(session: EditorSession, field: TaskEditorField, { isQuiet = false } = {}) {
  clearTimeout(session.pauses.get(field));
  const { touched, values, notes } = session.state;
  // What was refused only goes again when the person changes it or asks for it.
  if (!touched.has(field) || notes[field] || (field === "dueAt" && values.rejectedDue !== undefined)) return;
  if (session.queued.has(field)) return;
  if (!session.state.pending.has(field) && storedValue(values, field) === storedValue(session.state.saved, field)) {
    session.settle(field);
    return;
  }
  // The type a briefing asks for before it may advance is part of the advance: it says which stage the screen shows now,
  // not the one it may have learned of by the time its turn comes.
  const { saved } = session.state;
  const asksType = field === "activityType" && saved.status === "briefing" && saved.activityTypeId === null;
  const shownStatus = asksType ? saved.status : undefined;
  session.queued.add(field);
  session.wait(field, true);
  void inTaskOrder(session.taskId, async () => {
    session.queued.delete(field);
    try {
      if (!session.isDiscarded) await send(session, field, isQuiet, shownStatus);
    } finally {
      if (!session.queued.has(field)) session.wait(field, false);
      if (session.mounts === 0) sayLeftUnsaved(session);
      releaseSessions();
    }
  });
}

/** Everything typed and not sent yet: the person is closing the task, or leaving the page. */
export function saveAll(session: EditorSession) {
  for (const field of session.state.touched) saveField(session, field);
}

/** "Tentar de novo": the same value, once more. */
export function retryField(session: EditorSession, field: TaskEditorField) {
  session.set({ notes: { ...session.state.notes, [field]: undefined } });
  saveField(session, field);
}

/** Out of a conflict, knowing what is there now: write over it, or keep it. */
export function resolveConflict(session: EditorSession, field: TaskEditorField, keep: "mine" | "current") {
  const note = session.state.notes[field];
  if (note?.kind !== "conflict") return;
  session.set({ saved: withField(session.state.saved, field, note.current) });
  if (keep === "mine") retryField(session, field);
  else {
    session.typing = null;
    session.settle(field);
  }
}

async function send(session: EditorSession, field: TaskEditorField, isQuiet: boolean, shownStatus?: TaskStatus) {
  const { taskId, state } = session;
  const sent = state.values;
  const mine = storedValue(sent, field);
  // Refused or turned into text that is no date while it waited.
  if (state.notes[field] || (field === "dueAt" && sent.rejectedDue !== undefined)) return;
  const isMine = () => storedValue(session.state.values, field) === mine && session.state.values.rejectedDue === sent.rejectedDue;
  if (mine === storedValue(state.saved, field)) {
    session.settle(field);
    return;
  }
  // Typed over meanwhile: the answer is about a value that is no longer on screen, and the new one has its own turn.
  const refuse = (note: FieldNote) => {
    if (isMine() && !session.isDiscarded) session.note(field, note);
  };

  // The server writes whatever it gets, so who looks for a change made elsewhere is this read, right before writing.
  const now = await answerOf(getTaskAction(taskId));
  if (!now.ok) return refuse({ kind: "failed", message: now.error });
  if (now.data) {
    const current = snapshotTask(now.data);
    const theirs = storedValue(current, field);
    if (theirs !== storedValue(state.saved, field) && theirs !== mine) {
      refuse({ kind: "conflict", current });
      session.tell.conflict();
      return;
    }
  }

  const change = fieldChange(sent, field);
  const result = await answerOf(
    shownStatus ? updateTaskAction(taskId, change, shownStatus) : updateTaskAction(taskId, change),
  );
  if (!result.ok) {
    const message = result.fieldErrors[SERVER_NAMES[field] ?? field] ?? Object.values(result.fieldErrors)[0];
    return refuse(message ? { kind: "invalid", message } : { kind: "failed", message: result.error });
  }
  if (session.isDiscarded) return;
  confirmField(session, field, sent, result.data);
  if (field === "status") session.tell.stageSaved(state.saved.status, sent.status);
  if (!isMine()) return;
  if (isQuiet) session.quiet = field;
  else sayField(session, field);
}

/** The server wrote the field: from here on that is what is saved, whatever was typed since. */
export function confirmField(session: EditorSession, field: TaskEditorField, sent: TaskEditorValues, task: Task | null) {
  const isOnScreen = storedValue(session.state.values, field) === storedValue(sent, field);
  if (task?.updatedAt) session.savedAt = task.updatedAt.getTime();
  session.set({ saved: withField(session.state.saved, field, task?.updatedAt ? snapshotTask(task) : sent) });
  if (!isOnScreen || (field === "dueAt" && session.state.values.rejectedDue !== undefined)) return;
  session.settle(field);
  session.set({ lastSaved: field });
}

/** Reads "Salvo" aloud: once per save, and not while the person is still typing in the field. */
function sayField(session: EditorSession, field: TaskEditorField) {
  if (session.quiet === field) session.quiet = null;
  session.set({ lastSaved: field, announcements: session.state.announcements + 1 });
}

export function startTyping(session: EditorSession, field: TaskEditorField) {
  session.typing = field;
}

/** The person left a text field: what is there is saved, and what a pause had saved is said. */
export function stopTyping(session: EditorSession, field: TaskEditorField) {
  session.typing = null;
  if (session.state.touched.has(field)) return saveField(session, field);
  session.settle(field);
  if (session.quiet === field) sayField(session, field);
}

/** With the task closed there is no field to say it in. */
export function sayLeftUnsaved(session: EditorSession) {
  const { touched, pending } = session.state;
  if (!session.isDiscarded && pending.size === 0 && touched.size > 0) session.tell.leftUnsaved([...touched]);
}

// ---- Leaving the page ----

const hasUnsaved = () => allSessions().some(({ state }) => state.touched.size > 0 || state.pending.size > 0);
const saveEverything = () => allSessions().forEach(saveAll);

function onBeforeUnload(event: BeforeUnloadEvent) {
  saveEverything();
  // The browser asks before leaving: what is on the way, or was refused, only exists in this page.
  if (hasUnsaved()) event.preventDefault();
}

function onHidden() {
  if (document.visibilityState === "hidden") saveEverything();
}

let isGuarded = false;
subscribeSessions(() => {
  if (hasUnsaved() === isGuarded) return;
  isGuarded = !isGuarded;
  // Only while there is something to lose: a page with this listener is slower to go back to.
  if (isGuarded) {
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onHidden);
  } else {
    window.removeEventListener("beforeunload", onBeforeUnload);
    document.removeEventListener("visibilitychange", onHidden);
  }
});
