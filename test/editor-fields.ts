import { createElement } from "react";
import { TaskEditorFields } from "@/app/_components/workspace/TaskEditor";
import {
  EditorSession,
  keepSession,
  type FieldNote,
  type TaskEditorField,
  type TaskEditorValues,
} from "@/app/_components/workspace/taskEditorState";
import type { ActivityType, TaskWithDetails } from "@/data/types";

/** A task with nothing filled in, for tests that only look at its fields. */
export function plainTask(override: Partial<TaskWithDetails> = {}): TaskWithDetails {
  const now = new Date("2027-01-10T12:00:00.000Z");
  return {
    id: "task-id",
    number: 101,
    code: "IN-101",
    clientId: "client-id",
    assigneeId: null,
    parentId: null,
    activityTypeId: null,
    workstreamId: null,
    title: "",
    description: null,
    status: "todo",
    priority: "normal",
    source: "manual",
    dueAt: null,
    copyUrl: null,
    kvUrl: null,
    creativeUrl: null,
    landingPageUrl: null,
    position: 0,
    externalRef: null,
    externalSyncedAt: null,
    createdAt: now,
    updatedAt: now,
    client: { id: "client-id", name: "Loja Vento Sul", slug: "loja-vento-sul", healthStatus: "ok" },
    activityType: null,
    workstream: null,
    children: [],
    derivedStatus: null,
    events: [],
    ...override,
  };
}

/** The fields on their own: `task` is what is saved, `typed` what the person did to a field, `note` what came of it. */
export function editorFields(
  task: Partial<TaskWithDetails>,
  { activityTypes = [], typed, note }: {
    activityTypes?: ActivityType[];
    typed?: [TaskEditorField, Partial<TaskEditorValues>];
    note?: [TaskEditorField, FieldNote];
  } = {},
) {
  const saved = plainTask(task);
  const session = new EditorSession(saved);
  if (typed) session.edit(...typed);
  if (note) session.note(...note);
  return createElement(TaskEditorFields, {
    session,
    task: saved,
    today: "2026-12-18",
    activityTypes,
    workstreams: [],
    workstreamOptions: [],
    canAddChildren: true,
    addChildPlaceholder: "Adicionar entrega...",
    onStatusChange: () => {},
    onActivityTypeChange: () => {},
  });
}

/** Text typed in an editor that was closed before it could be saved. */
export function keepTyped(task: TaskWithDetails, key: string, title: string) {
  const session = new EditorSession(task);
  session.edit("title", { title });
  session.note("title", { kind: "failed", message: "Não foi possível falar com o servidor." });
  keepSession(key, session);
}
