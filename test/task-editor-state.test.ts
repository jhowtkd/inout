import { describe, expect, it } from "vitest";
import {
  buildTaskChanges,
  editorFieldsDisabled,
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
    // The reported draft loss: a new title plus "Em revisão" reach "Salvar" as a single update, so the status
    // change never reopens the editor with the old title
    const changes = buildTaskChanges(
      ORIGINAL,
      { ...ORIGINAL, title: "Título novo", status: "review" },
      touched("title", "status"),
    );
    expect(changes).toEqual({ title: "Título novo", status: "review" });
  });

  it("sends priority only when touched and changed", () => {
    expect(
      buildTaskChanges(ORIGINAL, { ...ORIGINAL, priority: "urgent" }, touched("priority")),
    ).toEqual({ priority: "urgent" });
    expect(buildTaskChanges(ORIGINAL, { ...ORIGINAL, priority: "urgent" }, touched())).toEqual({});
    expect(buildTaskChanges(ORIGINAL, { ...ORIGINAL }, touched("status", "priority"))).toEqual({});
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

  it("converts a picked day to noon UTC", () => {
    const original: TaskEditorValues = { title: "T", description: "", dueDay: undefined, status: "todo", priority: "low" };
    const changes = buildTaskChanges(original, { ...original, dueDay: "2027-03-01" }, touched("dueAt"));
    expect(changes).toEqual({ dueAt: "2027-03-01T12:00:00.000Z" });
  });
});

describe("editorFieldsDisabled", () => {
  it("locks the fields while a save is in flight so typed text cannot be discarded", () => {
    expect(editorFieldsDisabled(true)).toBe(true);
    expect(editorFieldsDisabled(false)).toBe(false);
  });
});

describe("snapshotTask", () => {
  it("reads the session baseline from a task", () => {
    expect(snapshotTask({ title: "T", description: null, dueAt: null, status: "todo", priority: "low" })).toEqual({
      title: "T",
      description: "",
      dueDay: undefined,
      status: "todo",
      priority: "low",
    });
    // 09:00 UTC is 06:00 in São Paulo: still the same calendar day there
    expect(
      snapshotTask({
        title: "T",
        description: "D",
        dueAt: new Date("2027-01-15T09:00:00.000Z"),
        status: "review",
        priority: "urgent",
      }),
    ).toEqual({ title: "T", description: "D", dueDay: "2027-01-15", status: "review", priority: "urgent" });
  });
});
