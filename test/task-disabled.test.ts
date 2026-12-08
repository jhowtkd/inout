import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AddSubtaskInput } from "@/app/_components/workspace/SubtaskList";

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
