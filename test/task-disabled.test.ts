import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AddSubtaskInput } from "@/app/_components/workspace/SubtaskList";
import { TaskEditorFields } from "@/app/_components/workspace/TaskEditor";
import { TaskItem, TaskRowToggle } from "@/app/_components/workspace/TaskItem";
import type { TaskWithDetails } from "@/data/types";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));

// Astryx renders a disabled control as aria-disabled="true" (and withholds its handlers, so typing, Enter and
// clicks never reach the caller) instead of the native disabled attribute, which would drop keyboard focus
// mid-action. These tests render the real presentation and read that marker on every locked control.
const DISABLED = 'aria-disabled="true"';

function openingTags(html: string, tag: "input" | "button" | "textarea"): string[] {
  return html.match(new RegExp(`<${tag}[^>]*>`, "g")) ?? [];
}

describe("AddSubtaskInput", () => {
  it("locks typing and the button while the task save is in flight", () => {
    const html = renderToStaticMarkup(
      createElement(AddSubtaskInput, { taskId: "task-id", isDisabled: true }),
    );
    const inputs = openingTags(html, "input");
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toContain("Adicionar subtarefa manual...");
    expect(inputs[0]).toContain(DISABLED);
    const buttons = openingTags(html, "button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toContain(DISABLED);
  });

  it("leaves typing and the button free otherwise", () => {
    const html = renderToStaticMarkup(
      createElement(AddSubtaskInput, { taskId: "task-id", isDisabled: false }),
    );
    expect(html).not.toContain(DISABLED);
  });
});

// Visible labels render in document order, each before its control; slicing between two labels isolates one
// control, so removing the lock from any single control fails its own assertion.
const LABELS = ["Status", "Prioridade", "Prazo", "Título", "Descrição", "Adicionar subtarefa"] as const;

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
      taskId: "task-id",
      status: "todo",
      priority: "normal",
      dueDay: undefined,
      title: "",
      description: "",
      fieldErrors: {},
      isDisabled,
      onStatusChange: () => {},
      onPriorityChange: () => {},
      onDueDayChange: () => {},
      onTitleChange: () => {},
      onDescriptionChange: () => {},
      onSave: () => {},
    }),
  );
}

describe("TaskEditorFields", () => {
  it("locks every field and the subtask line while a save is in flight", () => {
    const html = fieldsHtml(true);
    for (const label of ["Status", "Prioridade"] as const) {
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
    const subtask = controlSlice(html, "Adicionar subtarefa");
    const subtaskInputs = openingTags(subtask, "input");
    expect(subtaskInputs).toHaveLength(1);
    expect(subtaskInputs[0]).toContain(DISABLED);
    const subtaskButtons = openingTags(subtask, "button");
    expect(subtaskButtons).toHaveLength(1);
    expect(subtaskButtons[0]).toContain(DISABLED);
  });

  it("leaves every control free otherwise", () => {
    expect(fieldsHtml(false)).not.toContain(DISABLED);
  });
});

function rowTask(): TaskWithDetails {
  return {
    id: "task-id",
    number: 101,
    code: "IN-101",
    clientId: "client-id",
    assigneeId: null,
    title: "Linha da tarefa",
    description: null,
    status: "todo",
    priority: "normal",
    dueAt: null,
    position: 0,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    client: { id: "client-id", name: "Loja Vento Sul", slug: "loja-vento-sul", healthStatus: "ok" },
    subtasks: [],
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
        task: rowTask(),
        clientChannel: null,
        today: "2027-01-15",
        isExpanded: true,
        onToggleExpanded: () => {},
      }),
    );
    expect(rowCheckbox(html)).toContain(DISABLED);
  });

  it("leaves the row checkbox free while the editor is closed", () => {
    const html = renderToStaticMarkup(
      createElement(TaskItem, {
        task: rowTask(),
        clientChannel: null,
        today: "2027-01-15",
        isExpanded: false,
        onToggleExpanded: () => {},
      }),
    );
    expect(rowCheckbox(html)).not.toContain(DISABLED);
    expect(html).not.toContain(DISABLED);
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
