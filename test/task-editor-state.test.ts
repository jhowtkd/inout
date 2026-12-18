import { describe, expect, it } from "vitest";
import {
  buildTaskChanges,
  clearAllEditorDrafts,
  clearTaskEditorDrafts,
  editorDraftKey,
  loadEditorDraft,
  saveEditorDraft,
  snapshotTask,
  type TaskEditorField,
  type TaskEditorValues,
} from "@/app/_components/workspace/taskEditorState";

const ORIGINAL: TaskEditorValues = {
  title: "Título antigo",
  description: "Descrição",
  dueDay: "2027-01-15",
  status: "todo",
  priority: "normal",
  activityTypeId: null,
  workstreamId: null,
  copyUrl: "",
  kvUrl: "",
  creativeUrl: "",
  landingPageUrl: "",
};

function touched(...fields: TaskEditorField[]): ReadonlySet<TaskEditorField> {
  return new Set(fields);
}

describe("buildTaskChanges", () => {
  it("sends only the fields touched in this editing session", () => {
    // Another person renamed the task to "Título novo" while I typed the description; my local title is stale
    // ("Título antigo") and untouched, so saving sends my description without clobbering their title
    const changes = buildTaskChanges(
      ORIGINAL,
      { ...ORIGINAL, description: "Minha descrição" },
      touched("description"),
    );
    expect(changes).toEqual({ description: "Minha descrição" });
  });

  it("saves a typed title together with a changed status in one update", () => {
    // The reported draft loss: a new title plus "Fazendo" reach "Salvar" as a single update, so the status
    // change never reopens the editor with the old title
    const changes = buildTaskChanges(
      ORIGINAL,
      { ...ORIGINAL, title: "Título novo", status: "in_progress" },
      touched("title", "status"),
    );
    expect(changes).toEqual({ title: "Título novo", status: "in_progress" });
  });

  it("sends priority only when touched and changed", () => {
    expect(
      buildTaskChanges(ORIGINAL, { ...ORIGINAL, priority: "urgent" }, touched("priority")),
    ).toEqual({ priority: "urgent" });
    expect(buildTaskChanges(ORIGINAL, { ...ORIGINAL, priority: "urgent" }, touched())).toEqual({});
    expect(buildTaskChanges(ORIGINAL, { ...ORIGINAL }, touched("status", "priority"))).toEqual({});
  });

  it("sends the type, the front and the links only when touched and changed", () => {
    const draft: TaskEditorValues = {
      ...ORIGINAL,
      activityTypeId: "type-id",
      workstreamId: "front-id",
      copyUrl: "https://exemplo.test/copy",
      kvUrl: "  ",
    };
    expect(buildTaskChanges(ORIGINAL, draft, touched("activityType", "workstream", "copyUrl", "kvUrl"))).toEqual({
      activityTypeId: "type-id",
      workstreamId: "front-id",
      copyUrl: "https://exemplo.test/copy",
    });
    // Untouched selections are never sent, even when they differ
    expect(buildTaskChanges(ORIGINAL, draft, touched())).toEqual({});
  });

  it("clears the type, the front and a link with null", () => {
    const filled: TaskEditorValues = {
      ...ORIGINAL,
      activityTypeId: "type-id",
      workstreamId: "front-id",
      copyUrl: "https://exemplo.test/copy",
    };
    const cleared: TaskEditorValues = { ...filled, activityTypeId: null, workstreamId: null, copyUrl: "  " };
    expect(
      buildTaskChanges(filled, cleared, touched("activityType", "workstream", "copyUrl")),
    ).toEqual({ activityTypeId: null, workstreamId: null, copyUrl: "  " });
  });

  it("sends every touched field that differs from the session start", () => {
    const changes = buildTaskChanges(
      ORIGINAL,
      { ...ORIGINAL, title: "  Título novo  ", dueDay: undefined },
      touched("title", "description", "dueAt"),
    );
    expect(changes).toEqual({ title: "  Título novo  ", dueAt: null });
  });

  it("sends nothing when no field was touched", () => {
    expect(buildTaskChanges(ORIGINAL, { ...ORIGINAL }, touched())).toEqual({});
  });

  it("skips a touched field reverted to its original value", () => {
    const changes = buildTaskChanges(ORIGINAL, { ...ORIGINAL, title: "Título antigo " }, touched("title"));
    expect(changes).toEqual({});
  });

  it("skips a link reverted to blank when it started blank", () => {
    const changes = buildTaskChanges(ORIGINAL, { ...ORIGINAL, kvUrl: "   " }, touched("kvUrl"));
    expect(changes).toEqual({});
  });

  it("converts a picked day to noon UTC", () => {
    const original: TaskEditorValues = {
      title: "T",
      description: "",
      dueDay: undefined,
      status: "todo",
      priority: "low",
      activityTypeId: null,
      workstreamId: null,
      copyUrl: "",
      kvUrl: "",
      creativeUrl: "",
      landingPageUrl: "",
    };
    const changes = buildTaskChanges(original, { ...original, dueDay: "2027-03-01" }, touched("dueAt"));
    expect(changes).toEqual({ dueAt: "2027-03-01T12:00:00.000Z" });
  });
});

describe("snapshotTask", () => {
  it("reads the session baseline from a task", () => {
    expect(
      snapshotTask({
        title: "T",
        description: null,
        dueAt: null,
        status: "todo",
        priority: "low",
        activityTypeId: null,
        workstreamId: null,
        copyUrl: null,
        kvUrl: null,
        creativeUrl: null,
        landingPageUrl: null,
      }),
    ).toEqual({
      title: "T",
      description: "",
      dueDay: undefined,
      status: "todo",
      priority: "low",
      activityTypeId: null,
      workstreamId: null,
      copyUrl: "",
      kvUrl: "",
      creativeUrl: "",
      landingPageUrl: "",
    });
    // 09:00 UTC is 06:00 in São Paulo: still the same calendar day there
    expect(
      snapshotTask({
        title: "T",
        description: "D",
        dueAt: new Date("2027-01-15T09:00:00.000Z"),
        status: "internal_review",
        priority: "urgent",
        activityTypeId: "type-id",
        workstreamId: "front-id",
        copyUrl: "https://exemplo.test/copy",
        kvUrl: null,
        creativeUrl: null,
        landingPageUrl: null,
      }),
    ).toEqual({
      title: "T",
      description: "D",
      dueDay: "2027-01-15",
      status: "internal_review",
      priority: "urgent",
      activityTypeId: "type-id",
      workstreamId: "front-id",
      copyUrl: "https://exemplo.test/copy",
      kvUrl: "",
      creativeUrl: "",
      landingPageUrl: "",
    });
  });
});

describe("clearTaskEditorDrafts", () => {
  it("clears standalone, row, editor and panel draft keys for a task without affecting other tasks", () => {
    clearAllEditorDrafts();
    saveEditorDraft(editorDraftKey("task-a"), ORIGINAL, touched("title"));
    saveEditorDraft(editorDraftKey("task-a", "row"), ORIGINAL, touched("title"));
    saveEditorDraft(editorDraftKey("task-a", "editor"), ORIGINAL, touched("title"));
    saveEditorDraft(editorDraftKey("task-a", "panel"), ORIGINAL, touched("title"));
    saveEditorDraft(editorDraftKey("task-b", "row"), ORIGINAL, touched("title"));

    clearTaskEditorDrafts("task-a");

    expect(loadEditorDraft("task-a")).toBeNull();
    expect(loadEditorDraft("row:task-a")).toBeNull();
    expect(loadEditorDraft("editor:task-a")).toBeNull();
    expect(loadEditorDraft("panel:task-a")).toBeNull();
    expect(loadEditorDraft("row:task-b")).not.toBeNull();
    clearAllEditorDrafts();
  });
});
