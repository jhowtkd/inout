// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { InternationalizationProvider, type InternationalizationProviderProps } from "@astryxdesign/core/i18n";
import ptBR from "@astryxdesign/core/locales/pt-BR.generated.js";
import { ToastViewport } from "@astryxdesign/core/Toast";
import { ActivityTypesManager } from "@/app/configuracoes/tipos-de-atividade/ActivityTypesManager";
import { failure, press } from "./workspace-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions = vi.hoisted(() => ({
  createActivityTypeAction: vi.fn(),
  updateActivityTypeAction: vi.fn(),
  reorderActivityTypesAction: vi.fn(),
}));
vi.mock("@/app/actions", () => actions);

const REQUIRED_MESSAGE = "Informe o nome do tipo.";

let container: HTMLElement;
let root: Root;

beforeEach(async () => {
  // Also drops queued answers, so a regression in one test cannot leak into the next
  actions.createActivityTypeAction.mockReset().mockResolvedValue(failure);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  // Same locale as the app (src/app/providers.tsx), so the required marker reads in Portuguese
  const manager = createElement(ActivityTypesManager, { types: [] });
  const props: InternationalizationProviderProps = {
    locale: "pt-BR",
    messages: { "pt-BR": ptBR },
    children: createElement(ToastViewport, { isTopLayer: false }, manager),
  };
  await act(async () => root.render(createElement(InternationalizationProvider, props)));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function nameInput() {
  return container.querySelector<HTMLInputElement>('input[placeholder="Ex.: Revisão final"]')!;
}

function nameError() {
  const ids = nameInput().getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
}

async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(nameInput(), value);
    nameInput().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function pressEnter() {
  await act(async () => {
    nameInput().focus();
    nameInput().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
}

const submits = [
  ["the button", () => press("Criar tipo")],
  ["Enter", pressEnter],
] as const;

describe("new activity type name", () => {
  it("is marked as required, on screen and for assistive technology", () => {
    expect(nameInput().getAttribute("aria-required")).toBe("true");
    const label = container.querySelector(`label[for="${nameInput().id}"]`)!;
    expect(label.textContent).toMatch(/Nome do tipo.*Obrigatório/);
    expect(nameInput().getAttribute("aria-invalid")).toBeNull();
  });

  for (const [how, submit] of submits) {
    for (const [what, value] of [["an empty", ""], ["a blank", "   "]] as const) {
      it(`blocks ${what} name with ${how} and never calls the server`, async () => {
        if (value) await type(value);
        await submit();
        expect(actions.createActivityTypeAction).not.toHaveBeenCalled();
        expect(nameInput().getAttribute("aria-invalid")).toBe("true");
        expect(nameError()).toContain(REQUIRED_MESSAGE);
        // The keyboard user can fix it right away
        expect(document.activeElement).toBe(nameInput());
        expect(document.querySelectorAll("[data-toast-id]")).toHaveLength(0);
      });
    }

    it(`creates after the name is fixed with ${how}`, async () => {
      await submit();
      await type("Revisão final");
      expect(nameInput().getAttribute("aria-invalid")).toBeNull();
      expect(nameError()).not.toContain(REQUIRED_MESSAGE);

      actions.createActivityTypeAction.mockResolvedValueOnce({ ok: true, data: null });
      await submit();
      expect(actions.createActivityTypeAction).toHaveBeenCalledExactlyOnceWith({
        name: "Revisão final", area: "service", skipsInternalReview: false, isUmbrella: false,
      });
      // The cleared form starts over without an error
      expect(nameInput().value).toBe("");
      expect(nameInput().getAttribute("aria-invalid")).toBeNull();
    });
  }

  it("keeps the name and shows the error when the server refuses it", async () => {
    await type("Revisão final");
    actions.createActivityTypeAction.mockResolvedValueOnce({ ...failure, fieldErrors: { name: "Nome já existe." } });
    await press("Criar tipo");
    expect(nameInput().value).toBe("Revisão final");
    expect(nameError()).toContain("Nome já existe.");
  });
});
