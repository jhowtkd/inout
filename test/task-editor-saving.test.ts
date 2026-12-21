// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

// The save never settles: the editor stays in the saving state for as long as the test looks at it.
vi.mock("@/app/actions", () => ({
  updateTaskAction: () => new Promise(() => {}),
  deleteTaskAction: () => new Promise(() => {}),
  createTaskAction: () => new Promise(() => {}),
  listTaskEventsAction: () => new Promise(() => {}),
}));

import { TaskEditor } from "@/app/_components/workspace/TaskEditor";
import type { TaskWithDetails } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Astryx renders a disabled control as aria-disabled="true" (and withholds its handlers) instead of the
// native disabled attribute. This test drives the real editor: it types, clicks the real "Salvar" and
// then reads that marker on the fields the editor locked — it never passes the saving signal in by hand.
const DISABLED = 'aria-disabled="true"';

function task(): TaskWithDetails {
  return {
    id: "task-id",
    number: 101,
    code: "IN-101",
    clientId: "client-id",
    assigneeId: null,
    parentId: null,
    activityTypeId: null,
    workstreamId: null,
    title: "Título antigo",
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

function openingTags(html: string, tag: "input" | "button" | "textarea"): string[] {
  return html.match(new RegExp(`<${tag}[^>]*>`, "g")) ?? [];
}

// Same label slicing as the static field test: each visible label sits right before its control.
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
  const start = html.indexOf(`>${label}<`);
  if (start < 0) throw new Error(`label ${label} not found`);
  const next = LABELS[LABELS.indexOf(label) + 1];
  const end = next === undefined ? html.length : html.indexOf(`>${next}<`, start);
  if (end < 0) throw new Error(`label after ${label} not found`);
  return html.slice(start, end);
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    if (setter) setter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

describe("TaskEditor while saving (real path)", () => {
  it("locks every field while its own save is in flight", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      root = createRoot(container);
      const editorRoot = root;
      await act(async () => {
        editorRoot.render(createElement(TaskEditor, { today: "2026-12-18", task: task(), activityTypes: [], workstreams: [], clients: [], depth: 0, onClose: () => {} }));
      });

      // Before any edit the fields are free.
      expect(controlSlice(container.innerHTML, "Título")).not.toContain(DISABLED);
      const titleInput = [...container.querySelectorAll("input")].find(
        (input) => input.value === "Título antigo",
      );
      if (!titleInput) throw new Error("title input not found");
      await typeInto(titleInput, "Título novo");

      const saveButton = [...container.querySelectorAll("button")].find((button) => button.textContent === "Salvar");
      if (!saveButton) throw new Error("save button not found");
      expect(saveButton.getAttribute("aria-disabled")).not.toBe("true");

      await act(async () => {
        saveButton.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      await act(async () => {});

      // The editor's own saving state now locks the real fields: changing the TaskEditor line that
      // hands the saving state to the fields (instead of a hard-coded free state) is what this catches.
      const html = container.innerHTML;
      for (const label of ["Status", "Prioridade", "Tipo de atividade", "Frente"] as const) {
        const buttons = openingTags(controlSlice(html, label), "button");
        expect(buttons).toHaveLength(1);
        expect(buttons[0]).toContain(DISABLED);
      }
      const due = controlSlice(html, "Prazo");
      const dueInputs = openingTags(due, "input");
      expect(dueInputs).toHaveLength(1);
      expect(dueInputs[0]).toContain(DISABLED);
      // The calendar layer adds hidden buttons of its own; the field's trigger is the disabled one.
      expect(openingTags(due, "button").some((tag) => tag.includes(DISABLED))).toBe(true);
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
      // The slice runs to the end of the editor, so the child's own button is the first one in it.
      const childButtons = openingTags(child, "button");
      expect(childButtons.length).toBeGreaterThan(0);
      expect(childButtons[0]).toContain(DISABLED);
    } finally {
      if (root) {
        const editorRoot = root;
        await act(async () => editorRoot.unmount());
      }
      container.remove();
    }
  });
});
