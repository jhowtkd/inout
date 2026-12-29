// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const actions = vi.hoisted(() => ({
  createAdAccountAction: vi.fn(),
  updateAdAccountAction: vi.fn(),
  setAdAccountActiveAction: vi.fn(),
}));
vi.mock("@/app/actions", () => actions);

import { monthKeyOf, nextMonthKey, toAgentDayKey } from "@/agent";
import { AdAccountsDialog } from "@/app/_components/workspace/AdAccountsDialog";
import { Providers } from "@/app/providers";
import type { AdAccountWithBudgets, ClientSummary } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MONEY = "Use só números, com vírgula para os centavos (ex.: 3500,00).";
const NOT_POSITIVE = "Use um valor maior que zero ou deixe em branco.";
const PERCENT = "Use um número inteiro de 0 a 100 (ex.: 10).";
const NEGATIVE = "Use zero ou um valor maior.";

const client = { id: "cliente-1", name: "Padaria Aurora", slug: "padaria-aurora" } as ClientSummary;
const month = monthKeyOf(toAgentDayKey(new Date()));
const account: AdAccountWithBudgets = {
  id: "conta-1",
  clientId: client.id,
  platform: "meta",
  externalAccountId: "123456789012345",
  name: "Conta principal",
  nektSourceSlug: "facebook-ads-AbC1",
  monthlyBudgetCents: 362423,
  paceTolerancePct: 10,
  paceMinDiffCents: 20000,
  isPrepaid: false,
  active: true,
  createdAt: new Date("2026-12-01T12:00:00.000Z"),
  updatedAt: new Date("2026-12-01T12:00:00.000Z"),
  budgets: [
    { adAccountId: "conta-1", month, budgetCents: 362423 },
    { adAccountId: "conta-1", month: nextMonthKey(month), budgetCents: 50000 },
  ],
};

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  actions.createAdAccountAction.mockResolvedValue({ ok: true, data: account });
  actions.updateAdAccountAction.mockResolvedValue({ ok: true, data: account });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function button(label: string) {
  const found = [...container.querySelectorAll<HTMLElement>("button")].find((item) => item.textContent?.trim() === label);
  if (!found) throw new Error(`Button not found: ${label}`);
  return found;
}

function field(label: string) {
  const found = [...container.querySelectorAll<HTMLInputElement>("input")].find((input) =>
    [...(input.labels ?? [])].some((item) => item.textContent?.startsWith(label)),
  );
  if (!found) throw new Error(`Field not found: ${label}`);
  return found;
}

/** A mouse press as the browser does it: the button takes the focus unless the press is cancelled, then the click. */
async function press(label: string) {
  const target = button(label);
  await act(async () => {
    if (target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))) target.focus();
  });
  await act(async () => target.click());
}

async function type(label: string, value: string) {
  const input = field(label);
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const MODES = [
  { mode: "edição", open: "Editar", save: "Salvar alterações", title: "Editar conta de anúncio", action: actions.updateAdAccountAction },
  { mode: "cadastro", open: "Nova conta", save: "Cadastrar conta", title: "Nova conta de anúncio", action: actions.createAdAccountAction },
];

async function openForm(open: string) {
  await act(async () =>
    root.render(
      createElement(Providers, null, createElement(AdAccountsDialog, { client, accounts: [account], onClose: vi.fn() })),
    ),
  );
  await press(open);
}

/** The refusal is on the field itself: the text stays, the message describes it and the focus is there. */
function expectRefused(label: string, text: string, message: string) {
  const input = field(label);
  expect(input.value).toBe(text);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  const description = (input.getAttribute("aria-describedby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent);
  expect(description).toContain(message);
  expect(document.activeElement).toBe(input);
}

describe.each(MODES)("AdAccountsDialog: valor recusado ($mode)", ({ open, save, title, action }) => {
  it.each([
    ["Verba deste mês", "R$ 3.500,00", MONEY],
    ["Verba deste mês", "3500 reais", MONEY],
    ["Verba deste mês", "0", NOT_POSITIVE],
    ["Verba deste mês", "-50", NOT_POSITIVE],
    ["Verba do próximo mês", "R$ 3.500,00", MONEY],
    ["Verba do próximo mês", "0", NOT_POSITIVE],
    ["Tolerância do ritmo", "10%", PERCENT],
    ["Tolerância do ritmo", "1,5", PERCENT],
    ["Tolerância do ritmo", "150", PERCENT],
    ["Tolerância do ritmo", "-5", PERCENT],
    ["Diferença mínima", "R$ 200,00", MONEY],
    ["Diferença mínima", "-5", NEGATIVE],
  ])("%s com %j não grava nada e explica no campo", async (label, text, message) => {
    await openForm(open);
    await type("Nome", "Conta renomeada");
    await type(label, text);

    await press(save);

    expect(action).not.toHaveBeenCalled();
    expect(container.textContent).toContain(title);
    expect(field("Nome").value).toBe("Conta renomeada");
    expectRefused(label, text, message);
  });

  it("leva o foco ao primeiro dos campos recusados, e também com Enter em outro campo", async () => {
    await openForm(open);
    await type("Diferença mínima", "duzentos");
    await type("Verba do próximo mês", "0");
    await type("Verba deste mês", "3500 reais");
    await press(save);
    expectRefused("Verba deste mês", "3500 reais", MONEY);

    await type("Verba deste mês", "3500");
    await type("Nome", "Conta");
    await act(async () => {
      field("Nome").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(action).not.toHaveBeenCalled();
    expectRefused("Verba do próximo mês", "0", NOT_POSITIVE);
  });

  it("explica em português já ao sair do campo e deixa gravar depois de corrigido", async () => {
    await openForm(open);
    await type("Verba deste mês", "3500 reais");
    await act(async () => field("Verba deste mês").blur());
    expect(container.textContent).toContain(MONEY);

    await type("Verba deste mês", "3.500,00");
    expect(container.textContent).not.toContain(MONEY);
    await press(save);
    expect(action).toHaveBeenCalledTimes(1);
    expect(action.mock.lastCall!.at(-1)).toMatchObject({ monthlyBudgetCents: 350000 });
  });

  it.each([
    ["3500", 350000],
    ["3.500,00", 350000],
    ["4.750,90", 475090],
    ["", null],
  ])("verba com %j continua gravando", async (text, cents) => {
    await openForm(open);
    // Something to erase first: an empty field that was never filled proves nothing.
    await type("Verba deste mês", "10");
    await act(async () => field("Verba deste mês").blur());
    await type("Verba deste mês", text);
    await press(save);
    expect(action).toHaveBeenCalledTimes(1);
    expect(action.mock.lastCall!.at(-1)).toMatchObject({ monthlyBudgetCents: cents });
  });

  it("tolerância e diferença mínima válidas continuam gravando, inclusive nos limites", async () => {
    await openForm(open);
    await type("Tolerância do ritmo", "100");
    await type("Diferença mínima", "0");
    await press(save);
    expect(action.mock.lastCall!.at(-1)).toMatchObject({ paceTolerancePct: 100, paceMinDiffCents: 0 });
  });
});

it("explica a indisponibilidade do saldo sem prometer o aviso de saldo baixo", async () => {
  await openForm("Nova conta");
  expect(container.textContent).toContain("O saldo pré-pago está indisponível.");
  expect(container.textContent).toContain("o agente não avisa quando o saldo está baixo");
});

it("deixa a roda rolar o formulário sem alterar os valores enviados", async () => {
  await openForm("Editar");
  for (const [label, value] of [
    ["Verba deste mês", "5000"],
    ["Verba do próximo mês", "4500,50"],
    ["Tolerância do ritmo", "15"],
    ["Diferença mínima", "100"],
  ]) {
    await type(label, value);
    const input = field(label);
    expect(document.activeElement).toBe(input);
    const wheel = new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true });
    await act(async () => { input.dispatchEvent(wheel); });
    expect(input.value).toBe(value);
    expect(wheel.defaultPrevented).toBe(false);
  }
  await press("Salvar alterações");
  expect(actions.updateAdAccountAction).toHaveBeenCalledWith(account.id, expect.objectContaining({
    monthlyBudgetCents: 500000, nextMonthBudgetCents: 450050, paceTolerancePct: 15, paceMinDiffCents: 10000,
  }));
});

it("voltar ao valor que já estava gravado tira a recusa e não manda a verba de novo", async () => {
  await openForm("Editar");
  await type("Verba deste mês", "R$ 3.500,00");
  await press("Salvar alterações");
  expectRefused("Verba deste mês", "R$ 3.500,00", MONEY);

  await type("Verba deste mês", "3624,23");
  expect(field("Verba deste mês").getAttribute("aria-invalid")).toBeNull();
  await press("Salvar alterações");
  expect(actions.updateAdAccountAction).toHaveBeenCalledWith("conta-1", {});
});
