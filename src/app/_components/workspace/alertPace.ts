import { formatCentsBRL } from "@/agent/format";
import type { AgentAlertListItem } from "@/data/types";
import { formatDayKeyShort } from "./dates";

export type AlertPaceVariant = "error" | "warning" | "accent";

/** Everything the pace bar of a budget alert shows, already formatted for the screen. */
export interface AlertPace {
  spentCents: number;
  budgetCents: number;
  expectedCents: number;
  /** "R$ 14.756,00 de R$ 21.000,00" */
  spentLabel: string;
  /** "esperado até 17/12: R$ 11.516,00" (or "esperado: ..." with no data day) */
  expectedLabel: string;
  /** Tooltip and accessible name of the expected mark: "Esperado até 17/12: R$ 11.516,00". */
  markLabel: string;
  /** Accessible name of the bar: "Gasto R$ 14.756,00 de R$ 21.000,00, esperado até 17/12: R$ 11.516,00". */
  label: string;
  variant: AlertPaceVariant;
}

const SEVERITY_VARIANT: Record<AgentAlertListItem["severity"], AlertPaceVariant> = {
  critical: "error",
  warning: "warning",
  info: "accent",
};

/**
 * The pace bar of a budget alert ("aviso de verba"), built only from the numbers already stored in
 * agent_alerts.metrics: month spend, monthly budget and the expected spend up to the data day. Alerts
 * without the expected figure (or without a usable budget) keep just the text summary.
 */
export function alertPace(
  alert: Pick<AgentAlertListItem, "metrics" | "dataAsOf" | "severity">,
): AlertPace | null {
  const { monthTotalCents, monthlyBudgetCents, expectedCents } = alert.metrics ?? {};
  if (
    typeof monthTotalCents !== "number" ||
    typeof monthlyBudgetCents !== "number" ||
    typeof expectedCents !== "number" ||
    monthlyBudgetCents <= 0
  ) {
    return null;
  }
  const spentLabel = `${formatCentsBRL(monthTotalCents)} de ${formatCentsBRL(monthlyBudgetCents)}`;
  const day = alert.dataAsOf ? formatDayKeyShort(alert.dataAsOf) : null;
  const expectedLabel = day
    ? `esperado até ${day}: ${formatCentsBRL(expectedCents)}`
    : `esperado: ${formatCentsBRL(expectedCents)}`;
  const markLabel = expectedLabel.charAt(0).toUpperCase() + expectedLabel.slice(1);
  return {
    spentCents: monthTotalCents,
    budgetCents: monthlyBudgetCents,
    expectedCents,
    spentLabel,
    expectedLabel,
    markLabel,
    label: `Gasto ${spentLabel}, ${expectedLabel}`,
    variant: SEVERITY_VARIANT[alert.severity],
  };
}
