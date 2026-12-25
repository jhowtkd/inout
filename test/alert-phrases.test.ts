import { describe, expect, it } from "vitest";
import { alertsNotice } from "@/app/_components/workspace/agentNotice";
import { alertsSentence, alertsTitle, byUrgency, resolvedTitle, rowTitle } from "@/app/_components/workspace/alertPhrases";
import { AGENT_ALERT_KINDS, type AgentAlertKind, type AgentAlertListItem } from "@/data/types";

const TODAY = "2026-12-15";
let count = 0;

/** An open alert of an account of its own; `overrides` says what matters to the test. */
function alert(overrides: Partial<AgentAlertListItem> = {}): AgentAlertListItem {
  count += 1;
  return {
    id: `alerta-${count}`,
    agent: "meta_ads",
    kind: "no_spend_active",
    severity: "critical",
    state: "open",
    title: "Conta ativa sem gasto recente",
    detail: "A conta está sem gasto.",
    metrics: { daysWithoutSpend: 4 },
    dataAsOf: "2026-12-14",
    dedupeKey: `conta-${count}:no_spend_active`,
    clientId: "girassol",
    adAccountId: `conta-${count}`,
    createdTaskId: null,
    acknowledgedBy: null,
    createdAt: new Date("2026-12-10T12:00:00Z"),
    updatedAt: new Date("2026-12-10T12:00:00Z"),
    lastNotifiedAt: new Date("2026-12-10T12:00:00Z"),
    clientName: "Clínica Girassol",
    clientSlug: "clinica-girassol",
    accountName: `Girassol ${count}`,
    createdTaskCode: null,
    ...overrides,
  };
}
const of = (kind: AgentAlertKind, overrides: Partial<AgentAlertListItem> = {}) => alert({ kind, ...overrides });
const farol = { clientId: "farol", clientName: "Ótica Farol" };
const missedRound = { clientId: null, clientName: null, adAccountId: null, accountName: null, title: "A rotina do agente não rodou" };

describe("title and sentence of the open alerts", () => {
  it.each<[AgentAlertKind, string, string]>([
    ["no_spend_active", "Uma conta sem gasto", "Duas contas sem gasto"],
    ["overspend_month", "Uma conta acima da verba do mês", "Duas contas acima da verba do mês"],
    ["pace_above", "Uma conta gastando acima do planejado", "Duas contas gastando acima do planejado"],
    ["pace_below", "Uma conta gastando abaixo do planejado", "Duas contas gastando abaixo do planejado"],
    ["low_balance", "Uma conta com pouco saldo", "Duas contas com pouco saldo"],
    ["balance_unknown", "Uma conta com saldo não conferido", "Duas contas com saldo não conferido"],
    ["source_stale", "Uma conta com dados atrasados", "Duas contas com dados atrasados"],
    ["source_failed", "Uma conta com falha na fonte", "Duas contas com falha na fonte"],
    ["collection_failed", "Uma conta com falha na coleta", "Duas contas com falha na coleta"],
    ["unsupported_currency", "Uma conta em outra moeda", "Duas contas em outra moeda"],
  ])("names the problem of %s", (kind, one, two) => {
    expect(alertsTitle([of(kind)])).toBe(one);
    expect(alertsTitle([of(kind), of(kind)])).toBe(two);
  });

  it("has words for every kind", () => {
    for (const kind of AGENT_ALERT_KINDS) expect(resolvedTitle({ kind, count: 3, accounts: 3 }), kind).not.toContain("undefined");
  });

  it("tells an account without a source from one that failed", () => {
    const unsourced = of("collection_failed", { dedupeKey: "conta:collection_failed:source_missing" });
    expect(alertsTitle([unsourced])).toBe("Uma conta sem origem de dados");
    expect(alertsTitle([unsourced, of("collection_failed")])).toBe("Dois alertas abertos");
  });

  it("counts the alerts when the kinds differ, an account repeats or one belongs to no account", () => {
    expect(alertsTitle([of("no_spend_active"), of("pace_above"), of("low_balance")])).toBe("Três alertas abertos");
    expect(alertsTitle([alert({ adAccountId: "a" }), alert({ adAccountId: "a" })])).toBe("Dois alertas abertos");
    expect(alertsTitle([of("run_missed", missedRound), of("run_missed", missedRound)])).toBe("Dois alertas abertos");
    expect(alertsTitle(Array.from({ length: 12 }, () => alert()))).toBe("12 contas sem gasto");
    expect(alertsTitle([of("run_missed", missedRound)])).toBe("A rotina do agente não rodou");
  });

  it("names the clients, and says there is nothing else when the title already tells the problem", () => {
    expect(alertsSentence([alert({ accountName: "Girassol Norte" })], "ok")).toBe("Clínica Girassol, conta Girassol Norte. Não há outro alerta aberto.");
    expect(alertsSentence([alert(), alert()], "ok")).toBe("Do mesmo cliente: Clínica Girassol. Não há outro alerta aberto.");
    expect(alertsSentence([alert(), of("pace_above", farol)], "ok")).toBe("De Clínica Girassol e Ótica Farol.");
    const many = ["A", "B", "C", "D"].map((name) => of(name === "A" ? "pace_above" : "no_spend_active", { clientId: name, clientName: name }));
    expect(alertsSentence(many, "ok")).toBe("De 4 clientes.");
    expect(alertsSentence([alert(), of("run_missed", missedRound)], "ok")).toBe("Do mesmo cliente: Clínica Girassol. Parte vale para todas as contas.");
    expect(alertsSentence([of("run_missed", missedRound)], "stale")).toBe("Vale para todas as contas.");
  });

  it("without open alerts is calm only after a good round", () => {
    expect(alertsTitle([])).toBe("Nenhum alerta aberto");
    expect(alertsSentence([], "ok")).toBe("Nada pede atenção nas contas de anúncio.");
    expect(alertsSentence([], "never")).toBe("As contas ainda não foram verificadas.");
    expect(alertsSentence([], "running")).toBe("Uma verificação está em andamento.");
    for (const state of ["failed", "stale"] as const) expect(alertsSentence([], state)).toBe("Os dados podem estar desatualizados.");
  });
});

describe("rows", () => {
  it("puts the most severe first and, in the same severity, the oldest", () => {
    const at = (id: string, severity: AgentAlertListItem["severity"], day: string) =>
      alert({ id, severity, createdAt: new Date(`${day}T12:00:00Z`) });
    const rows = [at("novo", "critical", "2026-12-12"), at("info", "info", "2026-12-01"), at("velho", "critical", "2026-12-02"), at("atencao", "warning", "2026-12-03")];
    expect(byUrgency(rows).map(({ id }) => id)).toEqual(["velho", "novo", "atencao", "info"]);
  });

  it("leaves the account out of the title, because the line under it names it", () => {
    expect(rowTitle(of("source_stale", { title: "Dados atrasados — Girassol Norte", accountName: "Girassol Norte" }))).toBe("Dados atrasados");
    expect(rowTitle(of("source_stale", { title: "Dados atrasados — Antiga", accountName: null }))).toBe("Dados atrasados — Antiga");
    expect(rowTitle(alert({ metrics: { daysWithoutSpend: 4 } }))).toBe("Conta sem gasto há 4 dias");
  });

  it("joins resolved alerts of the same kind and day in one line", () => {
    expect(resolvedTitle({ kind: "source_stale", count: 4, accounts: 4 })).toBe("4 contas com dados atrasados");
    // An account twice, or alerts of no account: the number is of alerts.
    expect(resolvedTitle({ kind: "source_stale", count: 4, accounts: 3 })).toBe("4 alertas: contas com dados atrasados");
    expect(resolvedTitle({ kind: "run_missed", count: 2, accounts: 0 })).toBe("2 alertas: atraso ou falha na rodada");
  });
});

describe("what the agent says in Alertas", () => {
  it("points to the client in common, then to the day in common", () => {
    expect(alertsNotice([alert(), alert()], TODAY)).toEqual({
      text: "Os dois alertas abertos são do mesmo cliente, Clínica Girassol. Vale conferir se a causa é a mesma.",
    });
    const other = of("pace_above", { clientId: "x", clientName: "Escola Azul", createdAt: new Date("2026-12-03T12:00:00Z") });
    expect(alertsNotice([other, alert(), alert()], TODAY)?.text).toContain("2 dos 3 alertas abertos são do mesmo cliente, Clínica Girassol.");
    // 23:30 of the 9th in São Paulo is already the 10th in UTC.
    const late = alert({ createdAt: new Date("2026-12-10T02:30:00Z") });
    const sameDay = of("low_balance", { ...farol, createdAt: new Date("2026-12-09T12:00:00Z") });
    expect(alertsNotice([late, sameDay, other], TODAY)?.text).toBe(
      "2 dos 3 alertas abertos começaram no mesmo dia, 9 dez. Vale conferir se a causa é a mesma.",
    );
  });

  it("says nothing without something in common, and never groups alerts of no client as one", () => {
    expect(alertsNotice([], TODAY)).toBeNull();
    expect(alertsNotice([alert()], TODAY)).toBeNull();
    const apart = [of("run_missed", { ...missedRound, createdAt: new Date("2026-12-01T12:00:00Z") }), of("run_missed", missedRound)];
    expect(alertsNotice(apart, TODAY)).toBeNull();
  });
});
