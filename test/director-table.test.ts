import { describe, expect, it } from "vitest";
import {
  directorAccountSituation as rawSituation,
  directorTotals,
  worstAccountAlert,
} from "@/app/_components/workspace/directorTable";
import type { AgentAlertListItem, DirectorAccountRow } from "@/data/types";

const plain = (value: string) => value.replaceAll("\u00a0", " ");

const TIMING = { elapsedDays: 16, monthDays: 31 };

function situation(row: DirectorAccountRow, alerts: AgentAlertListItem[], timing: { elapsedDays: number; monthDays: number }) {
  const result = rawSituation(row, alerts, timing);
  return { label: plain(result.label), variant: result.variant };
}

function row(overrides: Partial<DirectorAccountRow> = {}): DirectorAccountRow {
  return {
    accountId: "conta-1",
    accountName: "Aurora · Meta Principal",
    clientId: "cliente-1",
    clientName: "Padaria Aurora",
    clientSlug: "padaria-aurora",
    platform: "meta",
    spendCents: 160_000,
    asOf: "2026-12-16",
    budgetCents: 310_000,
    expectedCents: 160_000,
    paceTolerancePct: 10,
    paceMinDiffCents: 20_000,
    ...overrides,
  };
}

function alert(overrides: Partial<AgentAlertListItem> = {}): AgentAlertListItem {
  return {
    id: "alerta-1",
    agent: "meta_ads",
    clientId: "cliente-1",
    adAccountId: "conta-1",
    kind: "overspend_month",
    severity: "critical",
    state: "open",
    title: "Gasto do mês acima da verba",
    detail: "Detalhe sintético do alerta.",
    metrics: {},
    dataAsOf: "2026-12-16",
    dedupeKey: "conta-1:overspend_month:2026-12",
    lastNotifiedAt: new Date("2026-12-17T12:00:00.000Z"),
    createdTaskId: null,
    acknowledgedBy: null,
    createdAt: new Date("2026-12-17T12:00:00.000Z"),
    updatedAt: new Date("2026-12-17T12:00:00.000Z"),
    clientName: "Padaria Aurora",
    clientSlug: "padaria-aurora",
    accountName: "Aurora · Meta Principal",
    ...overrides,
  };
}

describe("directorAccountSituation", () => {
  it("reads missing spend as no data, never zero, and keeps an observed zero as zero", () => {
    expect(situation(row({ spendCents: null, asOf: null }), [], TIMING)).toEqual({
      label: "Sem dados",
      variant: "neutral",
    });
    const zero = situation(
      row({ spendCents: 0, asOf: "2026-12-01", budgetCents: 310_000, expectedCents: 160_000 }),
      [],
      TIMING,
    );
    expect(zero).toEqual({ label: plain("R$ 1.600,00 abaixo"), variant: "accent" });
  });

  it("reads missing budget or missing expected pace as no data / no budget instead of zero", () => {
    expect(situation(row({ budgetCents: null, expectedCents: null }), [], TIMING)).toEqual({
      label: "Orçamento não informado",
      variant: "neutral",
    });
    expect(situation(row({ expectedCents: null }), [], TIMING)).toEqual({
      label: "Sem dados",
      variant: "neutral",
    });
    expect(
      situation(row({ expectedCents: null }), [], { elapsedDays: 0, monthDays: 31 }),
    ).toEqual({ label: "Sem dados", variant: "neutral" });
    expect(
      situation(row(), [], { elapsedDays: 16, monthDays: 0 }),
    ).toEqual({ label: "Sem dados", variant: "neutral" });
  });

  it("stays on plan while the difference is inside the tolerance or the absolute floor", () => {
    expect(situation(row({ spendCents: 160_000 }), [], TIMING)).toEqual({
      label: "No plano",
      variant: "success",
    });
    // Floor: tolerance is 10% of 160,000 (16,000), but the minimum difference is 20,000.
    expect(situation(row({ spendCents: 180_000 }), [], TIMING)).toEqual({
      label: "No plano",
      variant: "success",
    });
    expect(situation(row({ spendCents: 140_000 }), [], TIMING)).toEqual({
      label: "No plano",
      variant: "success",
    });
    // Tolerance: expected 516,129, 10% is 51,613; diff 33,871 is inside the tolerance even above the floor.
    expect(
      situation(
        row({
          spendCents: 550_000,
          budgetCents: 1_000_000,
          expectedCents: 516_129,
          paceMinDiffCents: 20_000,
        }),
        [],
        TIMING,
      ),
    ).toEqual({ label: "No plano", variant: "success" });
  });

  it("flags above and below pace only past both the tolerance and the absolute floor", () => {
    expect(situation(row({ spendCents: 180_001 }), [], TIMING)).toEqual({
      label: plain("R$ 200,01 acima"),
      variant: "warning",
    });
    expect(situation(row({ spendCents: 139_999 }), [], TIMING)).toEqual({
      label: plain("R$ 200,01 abaixo"),
      variant: "accent",
    });
  });

  it("flags over-budget as an error even without an alert, and uses exact expected math", () => {
    // 1,000,000 × 16 ÷ 31 = 516,129.03..., not the rounded 516,129 exactly.
    expect(
      situation(
        row({
          spendCents: 516_129,
          budgetCents: 1_000_000,
          expectedCents: 516_129,
          paceTolerancePct: 0,
          paceMinDiffCents: 0,
        }),
        [],
        TIMING,
      ),
    ).toEqual({ label: "No plano", variant: "success" });
    expect(situation(row({ spendCents: 400_000, budgetCents: 310_000 }), [], TIMING)).toEqual({
      label: plain("R$ 900,00 acima"),
      variant: "error",
    });
  });

  it("tells a budget not informed from a zero budget and from a reached limit (UX-13)", () => {
    const read = (spendCents: number, budgetCents: number | null) =>
      situation(row({ spendCents, budgetCents, expectedCents: budgetCents }), [], TIMING);
    expect(read(160_000, null)).toEqual({ label: "Orçamento não informado", variant: "neutral" });
    expect(read(0, 0)).toEqual({ label: "Orçamento zero", variant: "neutral" });
    expect(read(310_000, 310_000)).toEqual({ label: "Limite atingido", variant: "warning" });
    expect(read(310_001, 310_000)).toEqual({ label: plain("R$ 0,01 acima"), variant: "error" });
  });

  it("dates the open alert of the row and leaves the plain reading without a note (UX-14)", () => {
    const noSpend = alert({
      kind: "no_spend_active",
      severity: "info",
      metrics: { daysWithoutSpend: 17 },
      dataAsOf: "2026-12-17",
      // 01:30 UTC is still the day before in São Paulo.
      createdAt: new Date("2026-12-19T01:30:00.000Z"),
    });
    expect(rawSituation(row({ spendCents: null, asOf: null }), [noSpend], TIMING)).toEqual({
      label: "Sem gasto há 17 dias",
      variant: "warning",
      note: "Aviso aberto em 18/12 · dados até 17/12",
    });
    expect(rawSituation(row(), [alert({ kind: "collection_failed", dataAsOf: null })], TIMING).note).toBe(
      "Aviso aberto em 17/12",
    );
    expect(rawSituation(row(), [{ ...noSpend, state: "resolved" }], TIMING).note).toBeUndefined();
  });

  it("gives an open alert priority over the pace reading, worst severity first, ignoring closed and other accounts", () => {
    const openWarning = alert({
      id: "aviso",
      kind: "pace_above",
      severity: "warning",
      metrics: { diffCents: 12_345 },
    });
    const openCritical = alert({
      id: "critico",
      kind: "overspend_month",
      severity: "critical",
      metrics: { overCents: 324_000 },
    });
    const resolved = alert({ id: "fechado", state: "resolved", kind: "overspend_month", metrics: { overCents: 99_999 } });
    const otherAccount = alert({ id: "outra", adAccountId: "conta-2", severity: "critical", metrics: { overCents: 1 } });

    expect(worstAccountAlert("conta-1", [openWarning, resolved, otherAccount, openCritical])?.id).toBe("critico");
    expect(situation(row(), [openWarning, resolved, otherAccount, openCritical], TIMING)).toEqual({
      label: plain("R$ 3.240,00 acima"),
      variant: "error",
    });
    expect(situation(row(), [resolved, otherAccount], TIMING)).toEqual({
      label: "No plano",
      variant: "success",
    });
    expect(situation(row(), [openWarning], TIMING)).toEqual({
      label: plain("R$ 123,45 acima"),
      variant: "warning",
    });
  });

  it("translates each alert kind into a short situation, with row fallbacks for missing metrics", () => {
    const alertCase = (kind: AgentAlertListItem["kind"], overrides: Partial<AgentAlertListItem> = {}, r = row()) => {
      const result = rawSituation(r, [alert({ kind, ...overrides })], TIMING);
      return { label: plain(result.label), variant: result.variant };
    };

    expect(alertCase("overspend_month", { metrics: { overCents: 50_000 } })).toEqual({
      label: plain("R$ 500,00 acima"),
      variant: "error",
    });
    expect(alertCase("overspend_month", { metrics: {}, adAccountId: "conta-1" }, row({ spendCents: 400_000, budgetCents: 310_000 }))).toEqual({
      label: plain("R$ 900,00 acima"),
      variant: "error",
    });
    expect(alertCase("overspend_month", {}, row({ spendCents: null, asOf: null, budgetCents: null }))).toEqual({
      label: "Acima da verba",
      variant: "error",
    });
    expect(alertCase("pace_above", { metrics: { diffCents: 23_456 }, severity: "warning" })).toEqual({
      label: plain("R$ 234,56 acima"),
      variant: "warning",
    });
    expect(
      alertCase("pace_above", { metrics: {}, severity: "warning" }, row({ spendCents: null, asOf: null })),
    ).toEqual({ label: "Ritmo acima", variant: "warning" });
    expect(alertCase("pace_above", { metrics: {}, severity: "warning" }, row({ spendCents: 200_000, expectedCents: 160_000 }))).toEqual({
      label: plain("R$ 400,00 acima"),
      variant: "warning",
    });
    expect(alertCase("pace_below", { metrics: { diffCents: -15_000 }, severity: "warning" })).toEqual({
      label: plain("R$ 150,00 abaixo"),
      variant: "accent",
    });
    expect(
      alertCase("pace_below", { metrics: {}, severity: "warning" }, row({ spendCents: null, asOf: null })),
    ).toEqual({ label: "Ritmo abaixo", variant: "accent" });
    expect(alertCase("no_spend_active", { metrics: { daysWithoutSpend: 1 }, severity: "warning" })).toEqual({
      label: "Sem gasto há 1 dia",
      variant: "warning",
    });
    expect(alertCase("no_spend_active", { metrics: { daysWithoutSpend: 4 }, severity: "warning" })).toEqual({
      label: "Sem gasto há 4 dias",
      variant: "warning",
    });
    expect(alertCase("no_spend_active", { metrics: {}, severity: "warning" })).toEqual({
      label: "Sem gasto recente",
      variant: "warning",
    });
    expect(alertCase("low_balance", { severity: "warning" })).toEqual({
      label: "Saldo pode não cobrir o mês",
      variant: "warning",
    });
    expect(alertCase("balance_unknown", { severity: "info" })).toEqual({
      label: "Saldo não conferido",
      variant: "warning",
    });
    expect(
      alertCase("collection_failed", { dedupeKey: "conta-1:collection_failed:source_missing", title: "Sem fonte" }),
    ).toEqual({ label: "Sem fonte na Nekt", variant: "warning" });
    expect(
      alertCase("collection_failed", { dedupeKey: "conta-1:collection_failed", title: "Conta sem fonte cadastrada" }),
    ).toEqual({ label: "Sem fonte na Nekt", variant: "warning" });
    expect(alertCase("collection_failed", { dedupeKey: "conta-1:collection_failed", title: "Coleta falhou" })).toEqual({
      label: "Falha na coleta",
      variant: "error",
    });
    expect(alertCase("source_stale", { severity: "warning" })).toEqual({
      label: "Dados atrasados",
      variant: "warning",
    });
    expect(alertCase("source_failed", { severity: "warning" })).toEqual({
      label: "Falha na atualização",
      variant: "warning",
    });
    expect(alertCase("unsupported_currency", { severity: "warning" })).toEqual({
      label: "Moeda não suportada",
      variant: "warning",
    });
    expect(alertCase("run_missed", { severity: "warning" })).toEqual({
      label: "Rodada atrasada",
      variant: "warning",
    });
    expect(
      alertCase("unknown_kind" as AgentAlertListItem["kind"], {
        title: "Título do alerta",
        severity: "critical",
      }),
    ).toEqual({ label: "Título do alerta", variant: "error" });
    expect(
      alertCase("unknown_kind" as AgentAlertListItem["kind"], {
        title: "Título informativo",
        severity: "info",
      }),
    ).toEqual({ label: "Título informativo", variant: "accent" });
  });
});

describe("directorTotals", () => {
  it("sums only observed values and rounds the shares of budget and month", () => {
    const totals = directorTotals({
      accounts: [
        row({ spendCents: 500_000, budgetCents: 1_000_000, expectedCents: 516_129 }),
        row({ spendCents: null, budgetCents: null, expectedCents: null }),
        row({ spendCents: 0, budgetCents: 200_000, expectedCents: null }),
      ],
      elapsedDays: 17,
      monthDays: 31,
    });
    expect(totals).toEqual({
      spendCents: 500_000,
      budgetCents: 1_200_000,
      expectedCents: 516_129,
      spendSharePct: 42,
      monthSharePct: 55,
      label: "42% da verba, 55% do mês · 1 conta com orçamento não informado",
    });
  });

  it("never turns missing spend or budget into zero in the total row", () => {
    const missingSpend = directorTotals({
      accounts: [row({ spendCents: null, budgetCents: null, expectedCents: null })],
      elapsedDays: 16,
      monthDays: 31,
    });
    expect(missingSpend).toMatchObject({
      spendCents: null,
      budgetCents: null,
      expectedCents: null,
      spendSharePct: null,
      label: "Sem dados · 1 conta com orçamento não informado",
    });

    const missingBudget = directorTotals({
      accounts: [row({ spendCents: 160_000, budgetCents: null, expectedCents: null })],
      elapsedDays: 16,
      monthDays: 31,
    });
    expect(missingBudget).toMatchObject({
      spendCents: 160_000,
      budgetCents: null,
      spendSharePct: null,
      label: "1 conta com orçamento não informado",
    });

    const zeroBudget = directorTotals({
      accounts: [row({ spendCents: 160_000, budgetCents: 0, expectedCents: 0 })],
      elapsedDays: 16,
      monthDays: 31,
    });
    expect(zeroBudget).toMatchObject({ spendSharePct: null, label: "Orçamento zero" });
  });

  it("tells the total's limit reached from an excess, only when every account has a budget (UX-13)", () => {
    const label = (...accounts: DirectorAccountRow[]) => plain(directorTotals({ accounts, ...TIMING }).label);
    expect(label(row({ spendCents: 310_000 }))).toBe("100% da verba (limite atingido), 52% do mês");
    expect(label(row({ spendCents: 620_000 }))).toBe("200% da verba (R$ 3.100,00 acima), 52% do mês");
    // R$ 15,00 over also rounds to 100%, but it is past the limit, not at it.
    expect(label(row({ spendCents: 805_124, budgetCents: 803_624 }))).toBe(
      "100% da verba (R$ 15,00 acima), 52% do mês",
    );
    // 99.9% rounds to 100%, but the limit was not reached.
    expect(label(row({ spendCents: 309_999 }))).toBe("100% da verba, 52% do mês");
    expect(label(row({ spendCents: 310_000 }), row({ budgetCents: null }), row({ budgetCents: null }))).toBe(
      "203% da verba, 52% do mês · 2 contas com orçamento não informado",
    );
  });

  it("counts the accounts without a budget even when there is no share to show (UX-13)", () => {
    const label = (...accounts: DirectorAccountRow[]) => directorTotals({ accounts, ...TIMING }).label;
    const unread = { spendCents: null, asOf: null };
    expect(label(row(unread), row({ ...unread, budgetCents: null }))).toBe(
      "Sem dados · 1 conta com orçamento não informado",
    );
    expect(label(row({ budgetCents: null }), row({ ...unread, budgetCents: null }))).toBe(
      "2 contas com orçamento não informado",
    );
    expect(label(row(unread))).toBe("Sem dados");
  });

  it("handles an empty list and a zero-day month", () => {
    expect(directorTotals({ accounts: [], elapsedDays: 0, monthDays: 0 })).toEqual({
      spendCents: null,
      budgetCents: null,
      expectedCents: null,
      spendSharePct: null,
      monthSharePct: 0,
      label: "Sem dados",
    });
    expect(
      directorTotals({
        accounts: [row({ spendCents: 100_000, budgetCents: 400_000, expectedCents: null })],
        elapsedDays: 0,
        monthDays: 31,
      }),
    ).toMatchObject({ spendSharePct: 25, monthSharePct: 0, label: "25% da verba, 0% do mês" });
  });
});
