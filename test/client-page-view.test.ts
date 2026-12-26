// @vitest-environment happy-dom
// The page of a client (#178): its words, what the agent says beside it, the order of the steps and where each leads.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { clientNotice } from "@/app/_components/workspace/agentNotice";
import { accountTotals, alertsSince, clientSentence, lateHeading, taskWhere } from "@/app/_components/workspace/clientPageCopy";
import { ClientPageView, ClientUnavailable } from "@/app/_components/workspace/ClientPageView";
import { Providers } from "@/app/providers";
import type { ActiveClientPage, AgentAlertListItem, CollectionTopic, DirectorAccountRow, DirectorSummaryData } from "@/data/types";
import { lateTask } from "./agenda-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A fixed Friday.
const TODAY = "2026-12-18";
const noon = (day: string) => new Date(`${day}T15:00:00Z`);

const alert = (id: string, day: string): AgentAlertListItem => ({
  id,
  agent: "meta_ads",
  kind: "no_spend_active",
  severity: "critical",
  state: "open",
  title: "Conta ativa sem gasto recente",
  detail: "Sem gasto.",
  metrics: {},
  dataAsOf: "2026-12-17",
  dedupeKey: id,
  clientId: "girassol",
  adAccountId: `conta-${id}`,
  createdTaskId: null,
  acknowledgedBy: null,
  createdAt: noon(day),
  updatedAt: noon(day),
  lastNotifiedAt: noon(day),
  clientName: "Clínica Girassol",
  clientSlug: "clinica-girassol",
  accountName: `Conta ${id}`,
  createdTaskCode: null,
});
const topicOf = (code: string, title: string, taskCount: number, day: string): CollectionTopic => ({
  id: code,
  code,
  title,
  clientId: "girassol",
  clientName: "Clínica Girassol",
  clientSlug: "clinica-girassol",
  taskCount,
  oldestDue: noon(day),
});
const semana = topicOf("IN-20", "Semana da Saúde", 4, "2026-11-12");
const fachada = topicOf("IN-30", "Fachada da recepção", 1, "2025-11-28");
const nextTask = { ...lateTask("IN-10", "Campanha de março", "2026-12-15T15:00:00Z"), assignee: { isViewer: true, name: "Ana" } };

const FULL: ActiveClientPage = {
  state: "active",
  clientId: "girassol",
  name: "Clínica Girassol",
  today: TODAY,
  isAgencyWide: true,
  openTasks: 39,
  overdue: { withAgency: 8, withClient: 18 },
  alerts: [alert("a", "2026-12-01"), alert("b", "2026-12-10")],
  nextTask,
  topic: semana,
  oldestTopic: fachada,
  topicCount: 2,
};
const QUIET: ActiveClientPage = {
  ...FULL,
  overdue: { withAgency: 0, withClient: 0 },
  alerts: [],
  nextTask: null,
  topic: null,
  oldestTopic: null,
  topicCount: 0,
};
const account = (accountId: string, spendCents: number | null, clientId = "girassol"): DirectorAccountRow => ({
  accountId,
  accountName: accountId,
  clientId,
  clientName: "Clínica Girassol",
  clientSlug: "clinica-girassol",
  platform: "meta",
  spendCents,
  asOf: null,
  budgetCents: null,
  expectedCents: null,
  paceTolerancePct: 20,
  paceMinDiffCents: 0,
});
const directorOf = (accounts: DirectorAccountRow[], through: string | null = "2026-12-17"): DirectorSummaryData => ({
  month: "2026-12",
  through,
  elapsedDays: through ? 17 : 0,
  monthDays: 31,
  accounts,
});

describe("words of the page of a client", () => {
  it.each<[string, Partial<ActiveClientPage>, string]>([
    ["most with the client", {}, "A maior parte do que atrasou espera resposta do cliente."],
    ["most with the agency", { overdue: { withAgency: 3, withClient: 1 } }, "A maior parte do que atrasou está com a agência."],
    ["half and half", { overdue: { withAgency: 2, withClient: 2 } }, "Metade do que atrasou está com a agência; a outra metade espera resposta do cliente."],
    ["all with the client", { overdue: { withAgency: 0, withClient: 5 } }, "Tudo o que atrasou espera resposta do cliente."],
    ["all with the agency", { overdue: { withAgency: 5, withClient: 0 } }, "Tudo o que atrasou está com a agência."],
    ["a single one", { overdue: { withAgency: 1, withClient: 0 } }, "A única tarefa atrasada está com a agência."],
    ["nothing late", { overdue: { withAgency: 0, withClient: 0 } }, "Nada está atrasado, nem com a agência nem com o cliente."],
    ["nothing open", { ...QUIET, openTasks: 0 }, "Nenhuma tarefa aberta."],
    ["nothing of theirs", { ...QUIET, openTasks: 0, isAgencyWide: false }, "Nenhuma tarefa deste cliente está com você."],
  ])("says who holds what is late: %s", (_, overrides, sentence) => {
    expect(clientSentence({ ...FULL, ...overrides })).toBe(sentence);
  });

  it("counts what is late in the title of the bar", () => {
    expect(lateHeading({ withAgency: 8, withClient: 18 })).toBe("Com quem estão os 26 atrasos");
    expect(lateHeading({ withAgency: 0, withClient: 1 })).toBe("Com quem está o atraso");
  });

  it("says since when the alerts are open, each day once", () => {
    expect(alertsSince(FULL.alerts, TODAY)).toBe("Desde 1 dez e 10 dez");
    expect(alertsSince([alert("a", "2026-12-10"), alert("b", "2026-12-10")], TODAY)).toBe("Desde 10 dez");
    const many = ["2026-12-04", "2026-12-01", "2026-12-03", "2026-12-02"].map((day) => alert(day, day));
    expect(alertsSince(many, TODAY)).toBe("Desde 1 dez");
  });

  it("says where the task is and who has it", () => {
    expect(taskWhere(nextTask)).toBe("Em A fazer, com você");
    expect(taskWhere({ ...nextTask, assignee: { isViewer: false, name: "Bia" } })).toBe("Em A fazer, com Bia");
    expect(taskWhere({ ...nextTask, assignee: { isViewer: false, name: null } })).toBe("Em A fazer, com outra pessoa");
    expect(taskWhere({ ...nextTask, assignee: null })).toBe("Em A fazer, sem responsável");
  });

  it("never sums a missing day of spend as zero", () => {
    const totals = (...args: Parameters<typeof directorOf>) => accountTotals("girassol", directorOf(...args)).map((text) => text.replaceAll("\u00a0", " "));
    expect(totals([account("a", 210_000), account("b", 100_000), account("c", 5_000_000, "outro")])).toEqual([
      "2 contas de anúncio no Meta",
      "R$ 3,1 mil em dezembro, até ontem",
    ]);
    expect(totals([account("a", 85_050), account("b", null)])).toEqual([
      "2 contas de anúncio no Meta",
      "R$ 850,50 em dezembro, até ontem",
      "1 conta sem dados de gasto",
    ]);
    // Zero that was read is a zero
    expect(totals([account("a", 0)])).toEqual(["1 conta de anúncio no Meta", "R$ 0,00 em dezembro, até ontem"]);
    expect(totals([account("a", null)])).toEqual(["1 conta de anúncio no Meta", "Sem dados de gasto em dezembro"]);
    expect(totals([account("a", null)], null)).toEqual(["1 conta de anúncio no Meta", "Gasto de dezembro a partir de amanhã"]);
    expect(totals([])).toEqual(["Nenhuma conta de anúncio no Meta"]);
  });
});

describe("what the agent says beside a client", () => {
  it("names the topic that has been waiting the longest", () => {
    expect(clientNotice(FULL)).toEqual({
      text: "Fachada da recepção é o assunto parado há mais tempo: espera resposta desde 28 nov 2025.",
    });
    expect(clientNotice({ ...FULL, topicCount: 1, oldestTopic: semana })?.text).toBe(
      "Semana da Saúde é o único assunto parado com o cliente: espera resposta desde 12 nov.",
    );
  });
  it("is quiet when nothing waits, and for a client without a page", () => {
    expect(clientNotice(QUIET)).toBeNull();
    expect(clientNotice({ state: "missing" })).toBeNull();
    expect(clientNotice({ state: "archived", name: "Café", archivedAt: noon("2026-11-03") })).toBeNull();
  });
});

describe("ClientPageView", () => {
  let host: HTMLElement;
  let root: Root;
  const calls = { onOpenLate: vi.fn(), onOpenAlert: vi.fn(), onOpenTask: vi.fn(), onOpenTopic: vi.fn(), onOpenTasks: vi.fn() };
  beforeEach(() => {
    for (const call of Object.values(calls)) call.mockReset();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const show = (page: ActiveClientPage, director = directorOf([])) =>
    act(async () => root.render(createElement(Providers, null, createElement(ClientPageView, { page, director, ...calls }))));
  const nameOf = (item: Element) => item.getAttribute("aria-label") ?? item.textContent!.trim();
  const controls = () => [...host.querySelectorAll<HTMLElement>("button, a")];
  const click = async (name: string) => {
    const found = controls().find((item) => nameOf(item) === name);
    expect(found, name).toBeDefined();
    await act(async () => found!.click());
  };
  const steps = () => [...host.querySelectorAll<HTMLElement>('[aria-label="Próximos passos"] li')];

  it("lists the alert, the task and the topic, in this order, with one main action", async () => {
    await show(FULL);
    expect(steps().map((step) => step.textContent)).toEqual([
      expect.stringContaining("Duas contas sem gastoDesde 1 dez e 10 dez"),
      expect.stringContaining("Campanha de marçoEm A fazer, com você"),
      expect.stringContaining("Semana da Saúde4 tarefas esperam resposta"),
    ]);
    expect(steps()[1].textContent).toContain("era para 15 dez");
    expect(steps()[2].textContent).toContain("desde 12 nov");
    await click("Ver alertas: Duas contas sem gasto");
    expect(calls.onOpenAlert).toHaveBeenCalledExactlyOnceWith(FULL.alerts[0]);
    await act(async () => steps()[1].querySelector("button")!.click());
    expect(calls.onOpenTask).toHaveBeenCalledExactlyOnceWith("IN-10");
    await act(async () => steps()[2].querySelector("button")!.click());
    expect(calls.onOpenTopic).toHaveBeenCalledExactlyOnceWith("IN-20");
    // No chase until #181
    expect(host.textContent).not.toMatch(/cobran/i);
  });

  it("gives the main action to whatever comes first", async () => {
    await show({ ...FULL, alerts: [] });
    await click("Começar: Campanha de março");
    expect(calls.onOpenTask).toHaveBeenCalledExactlyOnceWith("IN-10");
    await show({ ...FULL, alerts: [], nextTask: null });
    await click("Ver tarefas: Semana da Saúde");
    expect(calls.onOpenTopic).toHaveBeenCalledExactlyOnceWith("IN-20");
  });

  it("opens each part of the bar and the whole of it", async () => {
    await show(FULL);
    await click("8 atrasadas com a agência");
    expect(calls.onOpenLate).toHaveBeenLastCalledWith("agency");
    await click("18 atrasadas com o cliente");
    expect(calls.onOpenLate).toHaveBeenLastCalledWith("client");
    await click("Ver as 26 atrasadas");
    expect(calls.onOpenLate).toHaveBeenLastCalledWith();
  });

  it("offers nothing behind a zero, and the whole only when it is not one of the parts", async () => {
    await show({ ...FULL, overdue: { withAgency: 0, withClient: 5 } });
    expect(controls().map(nameOf).filter((name) => /atrasada/.test(name))).toEqual(["5 atrasadas com o cliente"]);
    expect(host.textContent).toContain("0 atrasadas com a agência");
    const parts = () => [...host.querySelectorAll(".inout-overdue-bar-part")].map((part) => part.querySelector("[aria-hidden]")!.textContent);
    expect(parts()).toEqual(["5Com o cliente"]);
    await show({ ...FULL, overdue: { withAgency: 3, withClient: 0 } });
    expect(parts()).toEqual(["3Com a agência"]);
    expect(host.textContent).toContain("0 atrasadas com o cliente");
  });

  it("leaves the bar out without late work and says when nothing asks for action", async () => {
    await show(QUIET);
    expect(host.textContent).not.toContain("Com quem est");
    expect(host.textContent).toContain("Nada pede ação agora.");
    expect(host.textContent).toContain("39 tarefas abertas");
    await click("Ver tarefas");
    expect(calls.onOpenTasks).toHaveBeenCalledOnce();
  });

  it("says why there is no page, and leads to the clients", async () => {
    const onOpenClients = vi.fn();
    const unavailable = (page: Parameters<typeof ClientUnavailable>[0]["page"]) =>
      act(async () => root.render(createElement(Providers, null, createElement(ClientUnavailable, { page, today: TODAY, onOpenClients }))));
    await unavailable({ state: "archived", name: "Café Encerrado", archivedAt: noon("2026-11-03") });
    expect(host.textContent).toContain("Arquivado em 3\u00a0nov");
    await unavailable({ state: "archived", name: "Café Encerrado", archivedAt: noon("2025-11-03") });
    expect(host.textContent).toContain("Arquivado em 3\u00a0nov\u00a02025");
    await unavailable({ state: "missing" });
    expect(host.textContent).toContain("Este endereço não leva a nenhum cliente");
    await click("Ver clientes");
    expect(onOpenClients).toHaveBeenCalledOnce();
  });
});
