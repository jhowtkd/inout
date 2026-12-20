// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const actions = vi.hoisted(() => ({
  createClientAction: vi.fn(),
  updateClientAction: vi.fn(),
}));
vi.mock("@/app/actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { ClientFormDialog } from "@/app/_components/workspace/ClientFormDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render() {
  await act(async () => root.render(createElement(ClientFormDialog, { onClose: vi.fn(), onSaved: vi.fn() })));
}

function labelText(input: HTMLInputElement) {
  const ids = (input.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
  const labelledBy = ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
  const labels = [...(input.labels ?? [])].map((label) => label.textContent ?? "").join(" ");
  return `${labelledBy} ${labels}`;
}

function field(label: string) {
  const input = [...document.querySelectorAll<HTMLInputElement>("input")].find((item) =>
    labelText(item).includes(label),
  );
  if (!input) throw new Error(`Field not found: ${label}`);
  return input;
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function blur(input: HTMLInputElement) {
  await act(async () => {
    input.blur();
  });
}

async function clickSave() {
  const button = [...document.querySelectorAll<HTMLElement>("button")].find(
    (item) => item.textContent?.trim() === "Cadastrar cliente",
  );
  if (!button) throw new Error("Save button not found");
  await act(async () => button.click());
}

describe("ClientFormDialog validation", () => {
  it("preserva -3, 0, 1 e o campo opcional vazio sem ajustar o valor em silêncio", async () => {
    await render();
    const sla = field("Meta de SLA");
    const descriptionId = (sla.getAttribute("aria-describedby") ?? "").split(/\s+/)[0];
    expect(document.getElementById(descriptionId)?.textContent).toContain("Mínimo de 1 minuto");

    await type(sla, "-3");
    await blur(sla);
    expect(sla.value).toBe("-3");

    await type(sla, "0");
    await blur(sla);
    expect(sla.value).toBe("0");

    await type(sla, "1");
    await blur(sla);
    expect(sla.value).toBe("1");

    await type(sla, "");
    await blur(sla);
    expect(sla.value).toBe("");
  });

  it("mostra os erros no campo, mantém o texto inválido e foca o primeiro campo inválido no clique e no teclado", async () => {
    const fieldErrors = {
      name: "Nome: obrigatório.",
      slug: "Identificador na URL: use letras minúsculas, números e hífens (ex.: cliente-exemplo).",
      slaTargetMinutes: "Meta de SLA: entre 1 e 43200.",
    };
    const failure = { ok: false as const, error: fieldErrors.name, fieldErrors };
    actions.createClientAction.mockResolvedValue(failure);
    await render();

    const name = field("Nome");
    const slug = field("Identificador na URL");
    const sla = field("Meta de SLA");
    await type(slug, "Texto com espaços!");
    await type(sla, "-3");
    await blur(sla);

    await clickSave();
    expect(actions.createClientAction).toHaveBeenCalledTimes(1);
    expect(actions.createClientAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "", slug: "texto com espaços!", slaTargetMinutes: -3 }),
    );
    expect(document.body.textContent).toContain(fieldErrors.slug);
    expect(document.body.textContent).toContain(fieldErrors.slaTargetMinutes);
    expect(slug.value).toBe("texto com espaços!");
    expect(sla.value).toBe("-3");
    expect(document.activeElement).toBe(name);

    await act(async () => {
      name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(actions.createClientAction).toHaveBeenCalledTimes(2);
    expect(actions.createClientAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ slaTargetMinutes: -3 }),
    );
    expect(document.body.textContent).toContain(fieldErrors.slug);
    expect(document.activeElement).toBe(name);
  });

  it("envia 1 minuto e o campo opcional vazio sem erro local", async () => {
    actions.createClientAction.mockResolvedValue({ ok: true, data: {} });
    await render();
    const name = field("Nome");
    const sla = field("Meta de SLA");
    await type(name, "Cliente Teste");
    await type(sla, "1");
    await blur(sla);
    await clickSave();
    expect(actions.createClientAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "Cliente Teste", slaTargetMinutes: 1 }),
    );

    actions.createClientAction.mockClear();
    await type(sla, "");
    await blur(sla);
    await clickSave();
    expect(actions.createClientAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "Cliente Teste", slaTargetMinutes: null }),
    );
  });
});
