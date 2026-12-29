// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const actions = vi.hoisted(() => ({
  createClientAction: vi.fn(),
  updateClientAction: vi.fn(),
}));
vi.mock("@/app/actions", () => actions);

import { ClientFormDialog } from "@/app/_components/workspace/ClientFormDialog";
import { Providers } from "@/app/providers";
import type { Client } from "@/data/types";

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

async function pressEnter(input: HTMLInputElement) {
  await act(async () => {
    input.focus();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
}

function refusal(fieldErrors: Record<string, string>) {
  return { ok: false as const, error: Object.values(fieldErrors)[0], fieldErrors };
}

async function clickSave() {
  const button = [...document.querySelectorAll<HTMLElement>("button")].find(
    (item) => item.textContent?.trim() === "Cadastrar cliente",
  );
  if (!button) throw new Error("Save button not found");
  await act(async () => button.click());
}

describe("ClientFormDialog validation", () => {
  it("altera a meta de SLA com as setas e deixa a roda rolar o formulário", async () => {
    await render();
    const sla = field("Meta de SLA");
    await type(sla, "60");
    const wheel = new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true });
    await act(async () => { sla.dispatchEvent(wheel); });
    expect(sla.value).toBe("60");
    expect(wheel.defaultPrevented).toBe(false);
    await act(async () => { sla.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })); });
    expect(sla.value).toBe("61");
  });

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

  it("mostra os erros no campo, mantém o texto inválido e foca o primeiro campo inválido", async () => {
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
  });

  it.each([
    ["Identificador na URL", "slug", "Identificador na URL: use letras minúsculas."],
    ["Meta de SLA", "slaTargetMinutes", "Meta de SLA: entre 1 e 43200."],
  ])("com Enter em Nome, leva o foco para %s quando só esse campo foi recusado", async (label, key, message) => {
    actions.createClientAction.mockResolvedValue(refusal({ [key]: message }));
    await render();
    const name = field("Nome");
    await type(name, "Cliente Teste");

    await pressEnter(name);

    expect(actions.createClientAction).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(field(label));
  });

  it("não tira o cursor de quem continuou digitando antes de a recusa chegar", async () => {
    type Refusal = ReturnType<typeof refusal>;
    const late = Promise.withResolvers<Refusal>();
    const nameError = refusal({ name: "Nome: obrigatório." });
    actions.createClientAction.mockReturnValueOnce(late.promise).mockResolvedValue(nameError);
    await render();
    const name = field("Nome");
    const slug = field("Identificador na URL");

    await clickSave();
    await type(name, "Loja");
    await type(slug, "lo");
    await act(async () => late.resolve(nameError));

    expect(document.body.textContent).toContain("Nome: obrigatório.");
    expect(document.activeElement).toBe(slug);

    // The next submit starts over: with no typing after it, the focus moves again.
    await clickSave();
    expect(document.activeElement).toBe(name);
  });

  it.each([
    ["corrigir para 60", "60"],
    ["apagar o valor", ""],
  ])("tira o erro da meta ao %s", async (_title, corrected) => {
    const message = "Meta de SLA: entre 1 e 43200.";
    actions.createClientAction.mockResolvedValue(refusal({ slaTargetMinutes: message }));
    await render();
    const sla = field("Meta de SLA");
    await type(sla, "-3");
    await blur(sla);
    await clickSave();
    expect(sla.getAttribute("aria-invalid")).toBe("true");
    expect(container.textContent).toContain(message);

    await type(sla, corrected);

    // Gone while the field still has focus: clearing it on blur would move the save button mid-click.
    expect(document.activeElement).toBe(sla);
    expect(sla.getAttribute("aria-invalid")).toBeNull();
    // Not document.body: Astryx keeps the last announcement in a live region appended to it.
    expect(container.textContent).not.toContain(message);

    await blur(sla);
    expect(sla.value).toBe(corrected);
    expect(sla.getAttribute("aria-invalid")).toBeNull();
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

describe.each([
  { mode: "edição", save: "Salvar alterações", action: actions.updateClientAction, isNew: false },
  { mode: "cadastro", save: "Cadastrar cliente", action: actions.createClientAction, isNew: true },
])("ClientFormDialog: meta de SLA recusada ($mode)", ({ save, action, isNew }) => {
  const message = "Use minutos inteiros (ex.: 120).";
  const onSaved = vi.fn();

  async function open() {
    const client = { id: "cliente-1", name: "Loja", slug: "loja", channel: "other", healthStatus: "ok", slaTargetMinutes: null } as Client;
    action.mockResolvedValue({ ok: true, data: client });
    await act(async () =>
      root.render(
        createElement(Providers, null, createElement(ClientFormDialog, { client: isNew ? undefined : client, onClose: vi.fn(), onSaved })),
      ),
    );
    await type(field("Nome"), "Loja Vento Sul");
  }

  /** A mouse press as the browser does it: the button takes the focus unless the press is cancelled, then the click. */
  async function press() {
    const target = [...container.querySelectorAll<HTMLElement>("button")].find((item) => item.textContent?.trim() === save)!;
    await act(async () => {
      if (target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))) target.focus();
    });
    await act(async () => target.click());
  }

  it.each(["2h", "1h30", "90 min", "1,5"])("%j não grava nada, explica no campo e fica no campo", async (text) => {
    await open();
    const sla = field("Meta de SLA");
    await type(sla, text);

    await press();

    expect(action).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(sla.value).toBe(text);
    expect(sla.getAttribute("aria-invalid")).toBe("true");
    const description = (sla.getAttribute("aria-describedby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent);
    expect(description).toContain(message);
    expect(document.activeElement).toBe(sla);
  });

  it("com Enter em Nome também não grava, e corrigida grava", async () => {
    await open();
    const sla = field("Meta de SLA");
    await type(sla, "2h");
    await blur(sla);
    expect(container.textContent).toContain(message);
    await pressEnter(field("Nome"));
    expect(action).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(sla);

    await type(sla, "120");
    expect(container.textContent).not.toContain(message);
    await press();
    expect(action.mock.lastCall!.at(-1)).toMatchObject({ slaTargetMinutes: 120 });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});
