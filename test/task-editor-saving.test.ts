// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

// The save never settles: the editor stays in the saving state for as long as the test looks at it.
const update = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock("@/app/actions", () => ({
  getTaskAction: async () => ({ ok: true, data: null }),
  updateTaskAction: update,
  deleteTaskAction: () => new Promise(() => {}),
  createTaskAction: () => new Promise(() => {}),
  setTaskStatusAction: () => new Promise(() => {}),
  revertTaskStatusAction: () => new Promise(() => {}),
  listTaskEventsAction: () => new Promise(() => {}),
}));

import { TaskEditor } from "@/app/_components/workspace/TaskEditor";
import { plainTask } from "./editor-fields";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TaskEditor while saving (real path)", () => {
  it("locks no field, so the person goes on while a save is in flight (#174)", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () =>
        root.render(
          createElement(TaskEditor, {
            today: "2026-12-18", task: plainTask({ title: "Título antigo" }), activityTypes: [], workstreams: [], clients: [], depth: 0, onClose: () => {},
          }),
        ),
      );
      const title = [...container.querySelectorAll("input")].find((input) => input.value === "Título antigo")!;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      await act(async () => title.focus());
      await act(async () => {
        setter.call(title, "Título novo");
        title.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      await act(async () => title.blur());

      // Really on the way, and not said to be saved.
      expect(update).toHaveBeenCalledWith("task-id", { title: "Título novo" });
      expect(container.textContent).toContain("Salvando…");
      expect(container.textContent).not.toContain("Salvo");
      const controls = [...container.querySelectorAll('input, textarea, [role="combobox"]')];
      expect(controls.length).toBeGreaterThanOrEqual(12);
      expect(controls.filter((item) => item.getAttribute("aria-disabled") === "true" || (item as HTMLInputElement).disabled)).toEqual([]);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
