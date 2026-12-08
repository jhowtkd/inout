import { describe, expect, it } from "vitest";
import {
  buildTaskChanges,
  snapshotTask,
  type TaskEditorField,
  type TaskEditorValues,
} from "@/app/_components/workspace/taskEditorState";

const ORIGINAL: TaskEditorValues = { title: "Título antigo", description: "Descrição", dueDay: "2027-01-15" };

function touched(...fields: TaskEditorField[]): ReadonlySet<TaskEditorField> {
  return new Set(fields);
}

describe("buildTaskChanges", () => {
  it("sends only the fields touched in this editing session", () => {
    // Another person renamed the task to "Título novo" while I typed the description; my local title is stale
    // ("Título antigo") and untouched, so saving sends my description without clobbering their title
    const changes = buildTaskChanges(
      ORIGINAL,
      { title: "Título antigo", description: "Minha descrição", dueDay: "2027-01-15" },
      touched("description"),
    );
    expect(changes).toEqual({ description: "Minha descrição" });
  });

  it("sends every touched field that differs from the session start", () => {
    const changes = buildTaskChanges(
      ORIGINAL,
      { title: "  Título novo  ", description: "Descrição", dueDay: undefined },
      touched("title", "description", "dueAt"),
    );
    expect(changes).toEqual({ title: "  Título novo  ", dueAt: null });
  });

  it("sends nothing when no field was touched", () => {
    expect(buildTaskChanges(ORIGINAL, { ...ORIGINAL }, touched())).toEqual({});
  });

  it("skips a touched field reverted to its original value", () => {
    const changes = buildTaskChanges(
      ORIGINAL,
      { title: "Título antigo ", description: "Descrição", dueDay: "2027-01-15" },
      touched("title"),
    );
    expect(changes).toEqual({});
  });

  it("converts a picked day to noon UTC", () => {
    const changes = buildTaskChanges(
      { title: "T", description: "", dueDay: undefined },
      { title: "T", description: "", dueDay: "2027-03-01" },
      touched("dueAt"),
    );
    expect(changes).toEqual({ dueAt: "2027-03-01T12:00:00.000Z" });
  });
});

describe("snapshotTask", () => {
  it("reads the session baseline from a task", () => {
    expect(snapshotTask({ title: "T", description: null, dueAt: null })).toEqual({
      title: "T",
      description: "",
      dueDay: undefined,
    });
    // 09:00 UTC is 06:00 in São Paulo: still the same calendar day there
    expect(
      snapshotTask({ title: "T", description: "D", dueAt: new Date("2027-01-15T09:00:00.000Z") }),
    ).toEqual({ title: "T", description: "D", dueDay: "2027-01-15" });
  });
});
