// @vitest-environment happy-dom
// Button and field states from Estados.dc.html: buttons in their five states (default, hover, press,
// disabled, loading) and fields empty, focused and with an error message.
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Button } from "@astryxdesign/core/Button";
import { DateInput } from "@astryxdesign/core/DateInput";
import { TextInput } from "@astryxdesign/core/TextInput";
import { errorStatus } from "@/app/_components/workspace/fieldErrors";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function render(element: ReactElement) {
  await act(async () => root.render(element));
}

describe("botões nos cinco estados", () => {
  it("paints hover and press for primary, secondary and ghost from the theme, guarding disabled", async () => {
    const css = await readFile("src/themes/conteudo-martech/conteudo-martech.css", "utf8");
    for (const variant of ["primary", "secondary", "ghost"]) {
      expect(css).toContain(
        `.astryx-button[data-variant="${variant}"]:hover:where(:not(:disabled,[aria-disabled="true"]))`,
      );
      expect(css).toContain(
        `.astryx-button[data-variant="${variant}"]:active:where(:not(:disabled,[aria-disabled="true"]))`,
      );
    }
    // Touch press uses the press attribute instead of :active.
    expect(css).toContain('[data-astryx-press="on"]');
  });

  it("keeps default, disabled and loading distinct on the Button", async () => {
    for (const variant of ["primary", "secondary", "ghost"] as const) {
      await render(createElement(Button, { variant, label: "Salvar" }));
      expect(host.querySelector("button")!.getAttribute("data-variant")).toBe(variant);
    }

    const onClick = vi.fn();
    await render(createElement(Button, { variant: "primary", label: "Salvar", onClick }));
    let button = host.querySelector("button")!;
    expect(button.getAttribute("aria-disabled")).toBeNull();
    expect(button.getAttribute("aria-busy")).toBeNull();
    await act(async () => button.click());
    expect(onClick).toHaveBeenCalledTimes(1);

    await render(createElement(Button, { variant: "primary", label: "Salvar", onClick, isDisabled: true }));
    button = host.querySelector("button")!;
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-busy")).toBeNull();
    await act(async () => button.click());
    expect(onClick).toHaveBeenCalledTimes(1);

    await render(createElement(Button, { variant: "primary", label: "Salvar", isLoading: true }));
    button = host.querySelector("button")!;
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.querySelector('[role="progressbar"]')).not.toBeNull();
  });
});

describe("campos vazios, em foco e com erro", () => {
  it("shows the empty field, its focus and the error state with the message next to it", async () => {
    const onChange = vi.fn();
    await render(
      createElement(TextInput, {
        label: "Fonte na Nekt",
        placeholder: "Fonte na Nekt",
        value: "",
        onChange,
      }),
    );
    const input = host.querySelector<HTMLInputElement>("input")!;
    expect(input.placeholder).toBe("Fonte na Nekt");
    expect(input.value).toBe("");
    expect(input.getAttribute("aria-invalid")).toBeNull();
    await act(async () => input.focus());
    expect(document.activeElement).toBe(input);

    await render(
      createElement(TextInput, {
        label: "Fonte na Nekt",
        placeholder: "Fonte na Nekt",
        value: "meta ads #1",
        onChange,
        status: errorStatus("Use só letras, números, hífen e sublinhado."),
      }),
    );
    const invalid = host.querySelector<HTMLInputElement>("input")!;
    expect(invalid.getAttribute("aria-invalid")).toBe("true");
    expect(invalid.value).toBe("meta ads #1");
    expect(host.textContent).toContain("Use só letras, números, hífen e sublinhado.");
    const describedBy = invalid.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!.split(" ")[0]!)?.textContent).toContain(
      "Use só letras, números, hífen e sublinhado.",
    );
  });

  it("renders the optional due date empty, filled and with an error status", async () => {
    await render(
      createElement(DateInput, {
        label: "Prazo",
        isLabelHidden: true,
        placeholder: "Sem prazo",
        hasClear: true,
      }),
    );
    const empty = host.querySelector<HTMLInputElement>('input[placeholder="Sem prazo"]')!;
    expect(empty).not.toBeNull();
    expect(empty.value).toBe("");
    expect(empty.getAttribute("role")).toBe("combobox");
    expect(empty.getAttribute("aria-invalid")).toBeNull();

    await render(
      createElement(DateInput, {
        label: "Prazo",
        isLabelHidden: true,
        value: "2026-12-20",
        onChange: vi.fn(),
        format: (value) => value,
        hasClear: true,
        placeholder: "Sem prazo",
        status: errorStatus("Prazo inválido."),
      }),
    );
    const filled = host.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    expect(filled.value).toBe("2026-12-20");
    expect(filled.getAttribute("aria-invalid")).toBe("true");
    expect(host.textContent).toContain("Prazo inválido.");
    const clear = [...host.querySelectorAll("button")].find((button) =>
      button.getAttribute("aria-label")?.includes("Prazo"),
    );
    expect(clear).toBeDefined();
  });
});
