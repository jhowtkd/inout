import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskItem, TaskRowToggle } from "@/app/_components/workspace/TaskItem";
import type { TaskWithDetails } from "@/data/types";
import { editorFields } from "./editor-fields";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

vi.mock("next/cache", () => ({ refresh: vi.fn() }));

// Astryx renders a disabled control as aria-disabled="true" (and withholds its handlers, so typing, Enter and
// clicks never reach the caller) instead of the native disabled attribute, which would drop keyboard focus
// mid-action. These tests render the real presentation and read that marker on every locked control.
const DISABLED = 'aria-disabled="true"';

function openingTags(html: string, tag: "input" | "button" | "textarea"): string[] {
  return html.match(new RegExp(`<${tag}[^>]*>`, "g")) ?? [];
}

describe("TaskEditorFields", () => {
  it("leaves every control free, even while one of them is saving", () => {
    const html = renderToStaticMarkup(editorFields({}, { typed: ["title", { title: "Título novo" }] }));
    expect(openingTags(html, "input").length).toBeGreaterThan(5);
    expect(html).toContain('placeholder="Adicionar entrega..."');
    expect(html).not.toContain(DISABLED);
  });

  it("locks only what is not up to the person: the stage of an umbrella and the front of a subtask", () => {
    const umbrella = { id: "type-id", name: "Campanha", area: "creative" as const, skipsInternalReview: false, isUmbrella: true };
    const html = renderToStaticMarkup(
      editorFields({ parentId: "parent-id", activityTypeId: umbrella.id, activityType: umbrella }),
    );
    expect(openingTags(html, "button").filter((tag) => tag.includes(DISABLED))).toHaveLength(2);
    expect(openingTags(html, "input").some((tag) => tag.includes(DISABLED))).toBe(false);
  });
});

export function testTask(): TaskWithDetails {
  return {
    id: "task-id",
    number: 101,
    code: "IN-101",
    clientId: "client-id",
    assigneeId: null,
    parentId: null,
    activityTypeId: null,
    workstreamId: null,
    title: "Linha da tarefa",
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
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    client: { id: "client-id", name: "Loja Vento Sul", slug: "loja-vento-sul", healthStatus: "ok" },
    activityType: null,
    workstream: null,
    children: [],
    derivedStatus: null,
    events: [],
  };
}

function rowCheckbox(html: string): string {
  const checkboxes = openingTags(html, "input").filter((tag) => tag.includes('type="checkbox"'));
  expect(checkboxes).toHaveLength(1);
  return checkboxes[0];
}

describe("TaskItem", () => {
  it("locks the row checkbox while the editor of that task is open", () => {
    const html = renderToStaticMarkup(
      createElement(TaskItem, {
        task: testTask(),
        clientChannel: null,
        today: "2027-01-15",
        isExpanded: true,
        onExpandedChange: () => {},
        activityTypes: [],
        workstreams: [],
        clients: [],
        depth: 0,
      }),
    );
    expect(rowCheckbox(html)).toContain(DISABLED);
  });

  it("leaves the row checkbox free while the editor is closed", () => {
    const html = renderToStaticMarkup(
      createElement(TaskItem, {
        task: testTask(),
        clientChannel: null,
        today: "2027-01-15",
        isExpanded: false,
        onExpandedChange: () => {},
        activityTypes: [],
        workstreams: [],
        clients: [],
        depth: 0,
      }),
    );
    expect(rowCheckbox(html)).not.toContain(DISABLED);
    expect(html).not.toContain(DISABLED);
  });
});

function taskItemHtml(task: TaskWithDetails, isExpanded = false): string {
  return renderToStaticMarkup(
    createElement(TaskItem, {
      task,
      clientChannel: null,
      today: "2027-01-15",
      isExpanded,
      onExpandedChange: () => {},
      activityTypes: [],
      workstreams: [],
      clients: [],
      depth: 0,
    }),
  );
}

// UX-26: a locked row checkbox must carry the confirmed reason (and the next allowed step) in markup a
// screen reader reaches via aria-describedby, not only in a hover tooltip.
describe("TaskItem disabled reason (UX-26)", () => {
  it("explains a Briefing task without an activity type and names the fix", () => {
    const html = taskItemHtml({ ...testTask(), status: "briefing" });
    expect(rowCheckbox(html)).toContain(DISABLED);
    expect(rowCheckbox(html)).toContain("aria-describedby=");
    expect(html).toContain("Briefing sem tipo de atividade não avança para A fazer");
    expect(html).toContain("Defina o tipo no editor");
  });

  it("explains an umbrella task and points to its children", () => {
    const html = taskItemHtml({
      ...testTask(),
      activityTypeId: "type-id",
      activityType: { id: "type-id", name: "Campanha", area: "creative", skipsInternalReview: false, isUmbrella: true },
      children: [{ ...testTask(), id: "child-id", parentId: "task-id", number: 102, code: "IN-102" }],
    });
    expect(rowCheckbox(html)).toContain(DISABLED);
    expect(html).toContain("Tarefa guarda-chuva");
    expect(html).toContain("Avance pelas filhas");
  });

  it("guides a childless umbrella to add a child instead of advancing through none", () => {
    const html = taskItemHtml({
      ...testTask(),
      activityTypeId: "type-id",
      activityType: { id: "type-id", name: "Campanha", area: "creative", skipsInternalReview: false, isUmbrella: true },
    });
    expect(rowCheckbox(html)).toContain(DISABLED);
    expect(html).toContain("guarda-chuva sem filhas");
    expect(html).toContain("adicione uma filha");
    expect(html).not.toContain("Avance pelas filhas");
  });

  it("reports a finished umbrella as done, not as advance-through-children", () => {
    const html = taskItemHtml({
      ...testTask(),
      derivedStatus: "done",
      activityTypeId: "type-id",
      activityType: { id: "type-id", name: "Campanha", area: "creative", skipsInternalReview: false, isUmbrella: true },
      children: [{ ...testTask(), id: "child-id", parentId: "task-id", number: 102, code: "IN-102", status: "done" }],
    });
    expect(rowCheckbox(html)).toContain(DISABLED);
    expect(html).toContain("já concluída");
    expect(html).not.toContain("Avance pelas filhas");
  });

  it("explains a task that is already done", () => {
    const html = taskItemHtml({ ...testTask(), status: "done" });
    expect(rowCheckbox(html)).toContain(DISABLED);
    expect(html).toContain("já concluída");
  });

  it("explains the lock while its editor is open", () => {
    const html = taskItemHtml(testTask(), true);
    expect(rowCheckbox(html)).toContain(DISABLED);
    expect(html).toContain("Editor aberto");
  });

  it("carries no reason on the free path", () => {
    const html = taskItemHtml(testTask());
    expect(rowCheckbox(html)).not.toContain(DISABLED);
    expect(html).not.toContain("guarda-chuva");
    expect(html).not.toContain("Briefing sem tipo");
  });
});

describe("TaskRowToggle", () => {
  it("locks the checkbox only when told to", () => {
    const locked = renderToStaticMarkup(
      createElement(TaskRowToggle, { title: "T", isDone: false, isDisabled: true, onChange: () => {} }),
    );
    expect(rowCheckbox(locked)).toContain(DISABLED);
    const free = renderToStaticMarkup(
      createElement(TaskRowToggle, { title: "T", isDone: false, isDisabled: false, onChange: () => {} }),
    );
    expect(rowCheckbox(free)).not.toContain(DISABLED);
  });
});
