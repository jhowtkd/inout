import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AddChildInput } from "@/app/_components/workspace/ChildTaskList";
import { TaskEditorFields } from "@/app/_components/workspace/TaskEditor";
import { TaskItem, TaskRowToggle } from "@/app/_components/workspace/TaskItem";
import type { TaskWithDetails } from "@/data/types";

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

describe("AddChildInput", () => {
  it("locks typing and the button while the task save is in flight", () => {
    const html = renderToStaticMarkup(
      createElement(AddChildInput, { parentId: "task-id", placeholder: "Adicionar entrega...", isDisabled: true }),
    );
    const inputs = openingTags(html, "input");
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toContain("Adicionar entrega...");
    expect(inputs[0]).toContain(DISABLED);
    const buttons = openingTags(html, "button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toContain(DISABLED);
  });

  it("leaves typing and the button free otherwise", () => {
    const html = renderToStaticMarkup(
      createElement(AddChildInput, { parentId: "task-id", placeholder: "Adicionar entrega...", isDisabled: false }),
    );
    expect(html).not.toContain(DISABLED);
  });
});

// Visible labels render in document order, each before its control; slicing between two labels isolates one
// control, so removing the lock from any single control fails its own assertion.
const LABELS = [
  "Status",
  "Prioridade",
  "Prazo",
  "Tipo de atividade",
  "Frente",
  "Título",
  "Descrição",
  "Link do copy",
  "Link do KV",
  "Link do criativo",
  "Link da LP/site",
  "Adicionar filha",
] as const;

function controlSlice(html: string, label: (typeof LABELS)[number]): string {
  // A visible label wraps its text in a span, a hidden one holds it directly; both open with ">text<"
  const start = html.indexOf(`>${label}<`);
  if (start < 0) throw new Error(`label ${label} not found`);
  const next = LABELS[LABELS.indexOf(label) + 1];
  const end = next === undefined ? html.length : html.indexOf(`>${next}<`, start);
  if (end < 0) throw new Error(`label after ${label} not found`);
  return html.slice(start, end);
}

function fieldsHtml(isDisabled: boolean): string {
  return renderToStaticMarkup(
    createElement(TaskEditorFields, {
      today: "2026-12-18",
      taskId: "task-id",
      status: "todo",
      savedStatus: "todo",
      priority: "normal",
      dueDay: undefined,
      dueInputRef: { current: null },
      title: "",
      description: "",
      activityTypeId: null,
      workstreamId: null,
      links: { copyUrl: "", kvUrl: "", creativeUrl: "", landingPageUrl: "" },
      activityTypes: [],
      workstreamOptions: [],
      savedLinks: { copyUrl: null, kvUrl: null, creativeUrl: null, landingPageUrl: null },
      fieldErrors: {},
      isDisabled,
      canAddChildren: true,
      addChildPlaceholder: "Adicionar entrega...",
      isWorkstreamLocked: false,
      onStatusChange: () => {},
      onPriorityChange: () => {},
      onDueDayChange: () => {},
      onActivityTypeChange: () => {},
      onWorkstreamChange: () => {},
      onTitleChange: () => {},
      onDescriptionChange: () => {},
      onLinkChange: () => {},
      onSave: () => {},
    }),
  );
}

describe("TaskEditorFields", () => {
  it("locks every field and the child line while a save is in flight", () => {
    const html = fieldsHtml(true);
    for (const label of ["Status", "Prioridade", "Tipo de atividade", "Frente"] as const) {
      const buttons = openingTags(controlSlice(html, label), "button");
      expect(buttons).toHaveLength(1);
      expect(buttons[0]).toContain(DISABLED);
    }
    // The due date renders a calendar button next to its input; both lock
    const due = controlSlice(html, "Prazo");
    for (const tag of [...openingTags(due, "button"), ...openingTags(due, "input")]) {
      expect(tag).toContain(DISABLED);
    }
    expect(openingTags(due, "button")).toHaveLength(1);
    expect(openingTags(due, "input")).toHaveLength(1);
    const title = openingTags(controlSlice(html, "Título"), "input");
    expect(title).toHaveLength(1);
    expect(title[0]).toContain(DISABLED);
    const description = openingTags(controlSlice(html, "Descrição"), "textarea");
    expect(description).toHaveLength(1);
    expect(description[0]).toContain(DISABLED);
    for (const label of ["Link do copy", "Link do KV", "Link do criativo", "Link da LP/site"] as const) {
      const inputs = openingTags(controlSlice(html, label), "input");
      expect(inputs).toHaveLength(1);
      expect(inputs[0]).toContain(DISABLED);
    }
    const child = controlSlice(html, "Adicionar filha");
    const childInputs = openingTags(child, "input");
    expect(childInputs).toHaveLength(1);
    expect(childInputs[0]).toContain(DISABLED);
    const childButtons = openingTags(child, "button");
    expect(childButtons).toHaveLength(1);
    expect(childButtons[0]).toContain(DISABLED);
  });

  it("leaves every control free otherwise", () => {
    expect(fieldsHtml(false)).not.toContain(DISABLED);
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
