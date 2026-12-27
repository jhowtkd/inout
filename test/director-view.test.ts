// @vitest-environment happy-dom
// The words of "Diretoria" (#179), what the agent says beside it and the split of the spend, without a database.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { directorNotice } from "@/app/_components/workspace/agentNotice";
import { DirectorSpend } from "@/app/_components/workspace/DirectorBrief";
import {
  directorDecisions,
  directorSentence,
  directorTitle,
  roundMoney,
} from "@/app/_components/workspace/directorCopy";
import { showSection } from "@/app/_components/workspace/showSection";
import type { DirectorAccountRow, DirectorSummaryData, OverdueClient } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const plain = (value: string | null | undefined) => (value ?? "").replaceAll("\u00a0", " ");

let sequence = 0;
const account = (client: string, spendCents: number | null, budgetCents: number | null = 100_000): DirectorAccountRow => ({
  accountId: `conta-${++sequence}`,
  accountName: `Conta ${sequence}`,
  clientId: `id-${client}`,
  clientName: client,
  clientSlug: client.toLowerCase().replaceAll(" ", "-"),
  platform: "meta",
  spendCents,
  asOf: spendCents === null ? null : "2026-12-17",
  budgetCents,
  expectedCents: null,
  paceTolerancePct: 10,
  paceMinDiffCents: 20_000,
});
const december = (accounts: DirectorAccountRow[]): DirectorSummaryData => ({
  month: "2026-12",
  through: "2026-12-17",
  elapsedDays: 17,
  monthDays: 31,
  accounts,
});
/** The first day of a month has no yesterday in it. */
const january = (accounts: DirectorAccountRow[]): DirectorSummaryData => ({
  month: "2027-01",
  through: null,
  elapsedDays: 0,
  monthDays: 31,
  accounts,
});
const late = (clientName: string, withAgency: number, withClient: number): OverdueClient => ({
  clientId: `id-${clientName}`,
  clientName,
  clientSlug: "cliente",
  withAgency,
  withClient,
});

describe("the title and its sentence", () => {
  it.each([
    [december([account("A", 6_000_000), account("B", 412_300)]), "Dezembro até aqui", "R$ 64 mil em anúncios no Meta, em 2 clientes."],
    [december([account("A", 95_000), account("A", null)]), "Dezembro até aqui", "R$ 950 em anúncios no Meta, em 1 cliente."],
    [december([account("A", 0), account("B", null)]), "Dezembro até aqui", "Nenhum gasto em anúncios no Meta até 17 de dezembro."],
    [december([account("A", null)]), "Dezembro até aqui", "Sem dados de gasto no Meta neste mês."],
    [december([]), "Dezembro até aqui", "Nenhuma conta de anúncio ativa no Meta."],
    [january([account("A", null)]), "Janeiro começa hoje", "O primeiro gasto do mês aparece amanhã."],
  ])("tell a month with spend, without spend, without data and on its first day apart (%#)", (data, title, sentence) => {
    expect(directorTitle(data)).toBe(title);
    expect(plain(directorSentence(data))).toBe(sentence);
  });

  it.each([
    [1_250, "R$ 12,50"],
    [640_000, "R$ 6,4 mil"],
    [1_800_000, "R$ 18 mil"],
    [125_000_000, "R$ 1,3 mi"],
  ])("rounds %i cents to words of a sentence", (cents, words) => {
    expect(plain(roundMoney(cents))).toBe(words);
  });
});

describe("Para decidir", () => {
  const words = (data: DirectorSummaryData, waitingClient: OverdueClient | null, longOverdueClient: OverdueClient | null) =>
    directorDecisions(data, { waitingClient, longOverdueClient }).map((item) => [
      item.kind === "budgets" ? item.title : item.client.clientName,
      item.description,
    ]);

  it("has the budgets first, then who owes answers and who let everything grow old", () => {
    const data = december([account("A", 1, null), account("B", null, null), account("C", 1)]);
    expect(words(data, late("Clínica Girassol", 8, 18), late("Móveis Jatobá", 4, 0))).toEqual([
      ["2 contas sem verba", "Sem ela, não dá para ver o ritmo do mês"],
      ["Clínica Girassol", "18 dos 26 atrasos esperam o cliente"],
      ["Móveis Jatobá", "Tudo venceu há mais de 30 dias"],
    ]);
  });

  it("agrees in number and leaves out what does not apply", () => {
    expect(words(december([account("A", 1, null)]), late("B", 0, 1), late("C", 1, 0))).toEqual([
      ["1 conta sem verba", "Sem ela, não dá para ver o ritmo do mês"],
      ["B", "O único atraso espera o cliente"],
      ["C", "Venceu há mais de 30 dias"],
    ]);
    expect(words(december([account("A", 1)]), late("B", 1, 1), null)).toEqual([["B", "1 dos 2 atrasos espera o cliente"]]);
    expect(words(december([]), late("B", 0, 4), null)).toEqual([["B", "Os 4 atrasos esperam o cliente"]]);
    expect(directorDecisions(december([account("A", 1)]), null)).toEqual([]);
  });
});

describe("what the agent says", () => {
  const says = (data: DirectorSummaryData) => plain(directorNotice(data)?.text);

  it("names the client that spends most when it has no budget, and leads to the budgets", () => {
    const data = december([account("Livraria Capivara", 1_800_000, null), account("Ótica Farol", 900_000)]);
    expect(says(data)).toBe("Livraria Capivara tem o maior gasto de dezembro, R$ 18 mil, e está sem verba definida.");
    expect(directorNotice(data)?.action).toEqual({ label: "Definir verbas", view: "director" });
  });

  it("does not say a client has no budget when only one of its accounts lacks it", () => {
    expect(says(december([account("Livraria Capivara", 900_000, null), account("Livraria Capivara", 900_000)]))).toBe(
      "Livraria Capivara tem o maior gasto de dezembro, R$ 18 mil, e tem conta sem verba definida.",
    );
  });

  it("looks among the ones without a budget when the largest spender has one", () => {
    expect(says(december([account("Ótica Farol", 1_800_000), account("Pet Shop Focinho", 640_000, null)]))).toBe(
      "Entre os clientes com conta sem verba, Pet Shop Focinho é o que mais gastou em dezembro: R$ 6,4 mil.",
    );
  });

  it("says nothing without a missing budget, or without spend known behind it", () => {
    expect(directorNotice(december([account("A", 1_000)]))).toBeNull();
    expect(directorNotice(december([account("A", 1_000), account("B", null, null), account("C", 0, null)]))).toBeNull();
    expect(directorNotice(january([account("A", null, null)]))).toBeNull();
  });
});

describe("the split of the spend", () => {
  let host: HTMLElement;
  let root: Root;
  beforeEach(() => {
    window.matchMedia = (() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })) as never;
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const show = (director: DirectorSummaryData) =>
    act(async () => root.render(createElement(DirectorSpend, { director, onSeeAccounts: vi.fn() })));
  /** What a screen reader hears of each part: the name and its share. */
  const parts = () =>
    [...host.querySelectorAll("li")].map((item) => {
      const copy = item.cloneNode(true) as HTMLElement;
      for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
      return copy.textContent;
    });

  it("says each name with its share, the largest first, and adds up to 100%", async () => {
    await show(december([28, 21, 18, 16, 9, 5, 3].map((share, index) => account(`Cliente ${index + 1}`, share * 1_000))));
    expect(host.querySelector("h2")?.textContent).toBe("Como o gasto se divide, até 17 de dezembro");
    expect(parts()).toEqual(["Cliente 1 28%", "Cliente 2 21%", "Cliente 3 18%", "Cliente 4 16%", "Outros 3 17%"]);
    expect([...host.querySelectorAll("li")].map((item) => item.hasAttribute("data-largest"))).toEqual([true, false, false, false, false]);
    expect([...host.querySelectorAll("li")].map((item) => item.getAttribute("data-spend"))).toEqual([
      "0",
      "1",
      "2",
      "3",
      "others",
    ]);
  });

  it("has no others with four clients or fewer, and says a small share without calling it zero", async () => {
    await show(december([account("Cliente 1", 100_000), account("Cliente 2", 100), account("Cliente 3", 0)]));
    expect(parts()).toEqual(["Cliente 1 100%", "Cliente 2 menos de 1%"]);
    await show(december([5, 4, 3, 2, 1].map((share) => account(`Cliente ${share}`, share))));
    expect(parts().at(-1)).toBe("1 outro 7%");
  });

  it("says how many accounts have no data instead of counting them as zero", async () => {
    await show(december([account("Cliente 1", 500), account("Cliente 2", null), account("Cliente 3", null)]));
    expect(parts()).toEqual(["Cliente 1 100%"]);
    expect(host.textContent).toContain("2 contas sem dados ficaram fora desta divisão.");
  });

  it.each([
    [december([account("A", null)]), "Sem dados. Nenhuma conta tem gasto registrado neste mês."],
    [december([account("A", 0), account("B", null)]), "Nenhuma conta gastou neste período."],
    [december([]), "Nenhuma conta de anúncio ativa para acompanhar neste mês."],
    [january([account("A", null)]), "O dia de hoje chega parcial e só entra na conta amanhã."],
  ])("explains the month without a split, and draws none (%#)", async (data, text) => {
    await show(data);
    expect(host.textContent).toContain(text);
    expect(host.querySelector("li")).toBeNull();
    expect(host.textContent).not.toContain("0%");
  });
});

describe("going to a part of the screen from the agent's sheet", () => {
  afterEach(() => document.body.replaceChildren());

  it("waits for the sheet to close and give the focus back before it takes it", async () => {
    document.body.innerHTML =
      '<button id="dock"></button><section tabindex="-1"></section><dialog open><button id="define"></button></dialog>';
    const [dock, define] = ["dock", "define"].map((id) => document.getElementById(id)!);
    const section = document.querySelector("section")!;
    const sheet = document.querySelector("dialog")!;
    define.focus();
    // The sheet closes while the screen changes, and only then returns the focus
    showSection(section, () => sheet.removeAttribute("open"));
    expect(document.activeElement).toBe(define);
    sheet.dispatchEvent(new Event("close"));
    dock.focus();
    await vi.waitFor(() => expect(document.activeElement).toBe(section));
  });

  it("goes at once when there is no sheet, after what changes the part", () => {
    document.body.innerHTML = '<section tabindex="-1"></section>';
    const section = document.querySelector("section")!;
    const prepare = vi.fn(() => expect(document.activeElement).not.toBe(section));
    showSection(section, prepare);
    expect(prepare).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(section);
  });
});
