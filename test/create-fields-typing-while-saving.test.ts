// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ToastViewport } from "@astryxdesign/core/Toast";
import { AddChildInput } from "@/app/_components/workspace/ChildTaskList";
import { WorkstreamDialog } from "@/app/_components/workspace/WorkstreamDialog";
import { client, failure, task } from "./workspace-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions = vi.hoisted(() => ({ createTaskAction: vi.fn(), createWorkstreamAction: vi.fn() }));
vi.mock("@/app/actions", () => actions);
vi.mock("@astryxdesign/core/TextInput", { spy: true });
vi.mock("react-dom", { spy: true });

describe.each([
  {
    label: "Adicionar filha", field: "title", action: actions.createTaskAction,
    element: createElement(AddChildInput, { parentId: task.id, placeholder: "Filha" }),
  },
  {
    label: "Nova frente", field: "name", action: actions.createWorkstreamAction,
    element: createElement(WorkstreamDialog, { client, workstreams: [], onClose: vi.fn() }),
  },
])("$label", ({ action, element, field }) => {
  let root: Root;
  let container: HTMLElement;
  let input: HTMLInputElement;
  let finish: (result: unknown) => void;

  function type(value: string) {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function enter() {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  }

  beforeEach(async () => {
    action.mockReset();
    const pending = Promise.withResolvers<unknown>();
    finish = pending.resolve;
    action.mockReturnValue(pending.promise);
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await act(async () => root.render(createElement(ToastViewport, { isTopLayer: false }, element)));
    input = document.querySelector("input")!;
    input.focus();
    type("Etapa A");
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("clears the submitted text on success", async () => {
    act(enter);
    await act(async () => finish({ ok: true }));
    expect(input.value).toBe("");
  });

  it("keeps the next text, focus and caret on success", async () => {
    act(enter);
    type("Etapa B");
    input.setSelectionRange(2, 2);
    await act(async () => finish({ ok: true }));
    expect(input.value).toBe("Etapa B");
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(2);
    expect(action).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ [field]: "Etapa A" }));
  });

  const refused = { ...failure, fieldErrors: { [field]: "Valor recusado" } };

  it("shows the refusal inline and lets the user retry", async () => {
    act(enter);
    await act(async () => finish(refused));
    expect(input.value).toBe("Etapa A");
    expect(document.body.textContent).toContain("Valor recusado");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.querySelector("[data-toast-id]")).toBeNull();
    action.mockResolvedValueOnce({ ok: true });
    await act(async () => enter());
    expect(action).toHaveBeenCalledTimes(2);
    expect(input.value).toBe("");
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
  });

  it("reports the refused text in a toast without marking the next text", async () => {
    act(enter);
    type("Etapa B");
    await act(async () => finish(refused));
    expect(input.value).toBe("Etapa B");
    expect(document.querySelector("[data-toast-id]")?.textContent).toMatch(/Etapa A.*Valor recusado/);
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
  });

  it("releases the send even if displaying the error throws", async () => {
    // Await the handler directly: the keyboard listener discards its rejected promise.
    const submit = vi.mocked(TextInput).mock.calls.at(-1)![0].onEnter!;
    const toast = vi.mocked(flushSync).mockImplementationOnce(() => {
      throw new Error("Toast failed");
    });
    try {
      action.mockResolvedValueOnce(failure);
      await act(async () => {
        await expect(submit()).rejects.toThrow("Toast failed");
      });
    } finally {
      toast.mockRestore();
    }
    expect(input.value).toBe("Etapa A");
    action.mockResolvedValueOnce({ ok: true });
    await act(async () => enter());
    expect(action).toHaveBeenCalledTimes(2);
    expect(input.value).toBe("");
  });

  it("ignores a second Enter before render and while waiting", async () => {
    act(() => { enter(); enter(); });
    type("Etapa B");
    act(enter);
    await act(async () => finish({ ok: true }));
    expect(action).toHaveBeenCalledTimes(1);
    await act(async () => enter());
    expect(action).toHaveBeenCalledTimes(2);
    expect(action).toHaveBeenLastCalledWith(expect.objectContaining({ [field]: "Etapa B" }));
  });
});
