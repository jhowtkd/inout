import { formatCentsBRL } from "@/agent/format";
import type { AgentAlertListItem, DirectorAccountRow, DirectorSummaryData } from "@/data/types";
import { formatDayKeyShort, toDayKey } from "./dates";
import { plural } from "./labels";

export const BUDGET_NOT_INFORMED = "Orçamento não informado";

export type DirectorSituationVariant = "error" | "warning" | "accent" | "success" | "neutral";

export interface DirectorSituation {
  label: string;
  variant: DirectorSituationVariant;
  /** When the alert behind the reading was raised and the last day its data covers; absent without an alert. */
  note?: string;
}

const SEVERITY_RANK = { critical: 0, warning: 1, info: 2 } as const;

function severityVariant(severity: AgentAlertListItem["severity"]): DirectorSituationVariant {
  return severity === "critical" ? "error" : severity === "warning" ? "warning" : "accent";
}

/** Open alert of the account with the worst severity (the list already comes critical first). */
export function worstAccountAlert(accountId: string, alerts: readonly AgentAlertListItem[]): AgentAlertListItem | null {
  let worst: AgentAlertListItem | null = null;
  for (const alert of alerts) {
    if (alert.state !== "open" || alert.adAccountId !== accountId) continue;
    if (!worst || SEVERITY_RANK[alert.severity] < SEVERITY_RANK[worst.severity]) worst = alert;
  }
  return worst;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function alertNote(alert: AgentAlertListItem): string {
  const opened = `Aviso aberto em ${formatDayKeyShort(toDayKey(alert.createdAt))}`;
  return alert.dataAsOf ? `${opened} · dados até ${formatDayKeyShort(alert.dataAsOf)}` : opened;
}

function alertSituation(alert: AgentAlertListItem, row: DirectorAccountRow): DirectorSituation {
  const metrics = alert.metrics ?? {};
  switch (alert.kind) {
    case "overspend_month": {
      const over =
        numberOrNull(metrics.overCents) ??
        (numberOrNull(metrics.monthTotalCents) !== null && numberOrNull(metrics.monthlyBudgetCents) !== null
          ? numberOrNull(metrics.monthTotalCents)! - numberOrNull(metrics.monthlyBudgetCents)!
          : row.spendCents !== null && row.budgetCents !== null
            ? row.spendCents - row.budgetCents
            : null);
      return {
        label: over !== null ? `${formatCentsBRL(Math.max(0, over))} acima` : "Acima da verba",
        variant: "error",
      };
    }
    case "pace_above": {
      const diff =
        numberOrNull(metrics.diffCents) ??
        (row.spendCents !== null && row.expectedCents !== null ? row.spendCents - row.expectedCents : null);
      return {
        label: diff !== null ? `${formatCentsBRL(Math.abs(diff))} acima` : "Ritmo acima",
        variant: "warning",
      };
    }
    case "pace_below": {
      const diff =
        numberOrNull(metrics.diffCents) ??
        (row.spendCents !== null && row.expectedCents !== null ? row.spendCents - row.expectedCents : null);
      return {
        label: diff !== null ? `${formatCentsBRL(Math.abs(diff))} abaixo` : "Ritmo abaixo",
        variant: "accent",
      };
    }
    case "no_spend_active": {
      const days = numberOrNull(metrics.daysWithoutSpend);
      return {
        label: days !== null ? `Sem gasto há ${plural(days, "dia", "dias")}` : "Sem gasto recente",
        variant: "warning",
      };
    }
    case "low_balance":
      return { label: "Saldo pode não cobrir o mês", variant: "warning" };
    case "balance_unknown":
      return { label: "Saldo não conferido", variant: "warning" };
    case "collection_failed":
      return alert.dedupeKey.endsWith(":source_missing") || alert.title.includes("sem fonte")
        ? { label: "Sem fonte na Nekt", variant: "warning" }
        : { label: "Falha na coleta", variant: "error" };
    case "source_stale":
      return { label: "Dados atrasados", variant: "warning" };
    case "source_failed":
      return { label: "Falha na atualização", variant: "warning" };
    case "unsupported_currency":
      return { label: "Moeda não suportada", variant: "warning" };
    case "run_missed":
      return { label: "Rodada atrasada", variant: "warning" };
    default:
      return { label: alert.title, variant: severityVariant(alert.severity) };
  }
}

/**
 * Situation of one account row: an open alert of the account wins over the plain pace reading;
 * without one, the row mirrors the agent's budget rules (overspend first, then the budget spent to the
 * cent, then pace past both the tolerance and the absolute floor). A row without stored spend is "Sem dados", never zero.
 */
export function directorAccountSituation(
  row: DirectorAccountRow,
  /** Null when they could not be read: "No plano" beside an alert nobody sees would be a wrong answer. */
  alerts: readonly AgentAlertListItem[] | null,
  timing: Pick<DirectorSummaryData, "elapsedDays" | "monthDays">,
): DirectorSituation {
  if (!alerts) return { label: "Alertas não carregados", variant: "neutral" };
  const open = worstAccountAlert(row.accountId, alerts);
  if (open) return { ...alertSituation(open, row), note: alertNote(open) };
  if (row.spendCents === null) return { label: "Sem dados", variant: "neutral" };
  if (row.budgetCents === null) return { label: BUDGET_NOT_INFORMED, variant: "neutral" };
  if (row.expectedCents === null || timing.elapsedDays < 1 || timing.monthDays < 1) {
    return { label: "Sem dados", variant: "neutral" };
  }
  const spend = row.spendCents;
  const budget = row.budgetCents;
  if (spend > budget) return { label: `${formatCentsBRL(spend - budget)} acima`, variant: "error" };
  if (budget === 0) return { label: "Orçamento zero", variant: "neutral" };
  if (spend === budget) return { label: "Limite atingido", variant: "warning" };
  const expectedExact = (budget * timing.elapsedDays) / timing.monthDays;
  const diffExact = spend - expectedExact;
  const toleranceExact = (expectedExact * row.paceTolerancePct) / 100;
  const diff = Math.round(diffExact);
  if (Math.abs(diffExact) > toleranceExact && Math.abs(diffExact) > row.paceMinDiffCents && diff !== 0) {
    return diffExact > 0
      ? { label: `${formatCentsBRL(diff)} acima`, variant: "warning" }
      : { label: `${formatCentsBRL(Math.abs(diff))} abaixo`, variant: "accent" };
  }
  return { label: "No plano", variant: "success" };
}

export interface DirectorTotals {
  spendCents: number | null;
  budgetCents: number | null;
  expectedCents: number | null;
  spendSharePct: number | null;
  monthSharePct: number;
  label: string;
}

/** Total row of the table: sums only observed values; missing spend or budget never become zero. */
export function directorTotals(
  data: Pick<DirectorSummaryData, "accounts" | "elapsedDays" | "monthDays">,
): DirectorTotals {
  let spendCents: number | null = null;
  let budgetCents: number | null = null;
  let expectedCents: number | null = null;
  for (const account of data.accounts) {
    if (account.spendCents !== null) spendCents = (spendCents ?? 0) + account.spendCents;
    if (account.budgetCents !== null) budgetCents = (budgetCents ?? 0) + account.budgetCents;
    if (account.expectedCents !== null) expectedCents = (expectedCents ?? 0) + account.expectedCents;
  }
  const monthSharePct = data.monthDays > 0 ? Math.round((data.elapsedDays / data.monthDays) * 100) : 0;
  const spendSharePct =
    spendCents !== null && budgetCents !== null && budgetCents > 0 ? Math.round((spendCents / budgetCents) * 100) : null;
  const withoutBudget = data.accounts.filter((account) => account.budgetCents === null).length;
  const parts: string[] = [];
  if (spendCents === null) parts.push("Sem dados");
  else if (budgetCents !== null && spendSharePct === null) parts.push("Orçamento zero");
  else if (budgetCents !== null) {
    // The spend of an account without a budget is in the sum, so it cannot say where the limit stands.
    const over = withoutBudget === 0 ? spendCents - budgetCents : -1;
    const limit = over > 0 ? ` (${formatCentsBRL(over)} acima)` : over === 0 ? " (limite atingido)" : "";
    parts.push(`${spendSharePct}% da verba${limit}, ${monthSharePct}% do mês`);
  }
  if (withoutBudget > 0) parts.push(`${plural(withoutBudget, "conta", "contas")} com orçamento não informado`);
  const label = parts.join(" · ");
  return { spendCents, budgetCents, expectedCents, spendSharePct, monthSharePct, label };
}
