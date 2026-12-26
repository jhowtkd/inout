// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearAllEditorDrafts,
  discardSessions,
  editorDraftKey,
  EditorSession,
  fieldChange,
  findSession,
  keepSession,
  releaseSessions,
  saveSummary,
  snapshotTask,
  storedValue,
  type TaskEditorValues,
} from "@/app/_components/workspace/taskEditorState";
import { plainTask } from "./editor-fields";

afterEach(() => clearAllEditorDrafts());

const ORIGINAL: TaskEditorValues = {
  title: "Título antigo",
  description: "Descrição",
  dueDay: "2027-01-15",
  status: "todo",
  priority: "normal",
  assigneeId: null,
  activityTypeId: null,
  workstreamId: null,
  copyUrl: "",
  kvUrl: "",
  creativeUrl: "",
  landingPageUrl: "",
};

describe("fieldChange", () => {
  it("sends one field and never an old copy of another", () => {
    const values = { ...ORIGINAL, title: "Título novo", status: "in_progress" as const, activityTypeId: "type-id" };
    expect(fieldChange(values, "title")).toEqual({ title: "Título novo" });
    expect(fieldChange(values, "status")).toEqual({ status: "in_progress" });
    expect(fieldChange(values, "activityType")).toEqual({ activityTypeId: "type-id" });
    expect(fieldChange(values, "workstream")).toEqual({ workstreamId: null });
    expect(fieldChange(values, "assignee")).toEqual({ assigneeId: null });
  });

  it("sends the day at noon, and null for an emptied one", () => {
    expect(fieldChange({ ...ORIGINAL, dueDay: "2027-03-01" }, "dueAt")).toEqual({ dueAt: "2027-03-01T12:00:00.000Z" });
    expect(fieldChange({ ...ORIGINAL, dueDay: undefined }, "dueAt")).toEqual({ dueAt: null });
  });
});

describe("storedValue", () => {
  it("does not see a change in spaces around the text, nor between blank and empty", () => {
    expect(storedValue({ ...ORIGINAL, title: " Título antigo " }, "title")).toBe(storedValue(ORIGINAL, "title"));
    expect(storedValue({ ...ORIGINAL, kvUrl: "   " }, "kvUrl")).toBeNull();
  });
});

describe("EditorSession", () => {
  const at = (minute: number) => new Date(Date.UTC(2027, 0, 10, 12, minute));

  it("follows the server in the fields the person is not changing", () => {
    const session = new EditorSession(plainTask({ title: "Antes", priority: "low", updatedAt: at(0) }));
    session.edit("title", { title: "Digitando" });
    session.sync(plainTask({ title: "De outra pessoa", priority: "high", updatedAt: at(1) }));
    expect(session.state.values).toMatchObject({ title: "Digitando", priority: "high" });
    // What the typing started from stays, so the save can tell that somebody else changed the title.
    expect(session.state.saved).toMatchObject({ title: "Antes", priority: "high" });
  });

  it("ignores a copy of the task older than its own last save", () => {
    const session = new EditorSession(plainTask({ title: "Depois", updatedAt: at(5) }));
    session.savedAt = at(5).getTime();
    session.sync(plainTask({ title: "Antes", updatedAt: at(4) }));
    expect(session.state.values.title).toBe("Depois");
  });

  it("does not tidy the text under the caret", () => {
    const session = new EditorSession(plainTask({ title: "Título" }));
    session.typing = "title";
    session.edit("title", { title: "Título " });
    session.settle("title");
    expect(session.state.values.title).toBe("Título ");
    session.typing = null;
    session.settle("title");
    expect(session.state.values.title).toBe("Título");
  });

  it("never sums up as saved what the server has not confirmed", () => {
    const session = new EditorSession(plainTask());
    expect(saveSummary(session.state)).toBe("saved");
    session.edit("title", { title: "Novo" });
    expect(saveSummary(session.state)).toBe("editing");
    session.wait("title", true);
    expect(saveSummary(session.state)).toBe("saving");
    session.wait("title", false);
    session.note("title", { kind: "failed", message: "Falhou." });
    expect(saveSummary(session.state)).toBe("unsaved");
    session.settle("title");
    expect(saveSummary(session.state)).toBe("saved");
    session.edit("dueAt", { dueDay: undefined, rejectedDue: "31/02" });
    expect(saveSummary(session.state)).toBe("unsaved");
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
        assigneeId: null,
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
      assigneeId: null,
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
        assigneeId: "person-id",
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
      assigneeId: "person-id",
      activityTypeId: "type-id",
      workstreamId: "front-id",
      copyUrl: "https://exemplo.test/copy",
      kvUrl: "",
      creativeUrl: "",
      landingPageUrl: "",
    });
  });
});

describe("the sessions outside the screen", () => {
  function kept(id: string, origin?: "row" | "editor" | "panel") {
    const session = new EditorSession(plainTask({ id }));
    session.edit("title", { title: "Digitado" });
    keepSession(editorDraftKey(id, origin), session);
    return session;
  }

  it("drops every editor of a deleted task and no other", () => {
    vi.useFakeTimers();
    const pause = vi.fn();
    kept("task-a").pauses.set("title", setTimeout(pause, 10) as never);
    kept("task-a", "row");
    kept("task-a", "editor");
    kept("task-a", "panel");
    kept("task-b", "row");
    discardSessions("task-a");
    for (const key of ["task-a", "row:task-a", "editor:task-a", "panel:task-a"]) expect(findSession(key)).toBeUndefined();
    expect(findSession("row:task-b")).toBeDefined();
    vi.runAllTimers();
    expect(pause).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("keeps a closed editor only while something in it is not saved", () => {
    const session = kept("task-a");
    releaseSessions();
    expect(findSession("task-a")).toBe(session);
    session.settle("title");
    const unmount = session.mount();
    releaseSessions();
    expect(findSession("task-a")).toBe(session);
    unmount();
    releaseSessions();
    expect(findSession("task-a")).toBeUndefined();
  });
});
