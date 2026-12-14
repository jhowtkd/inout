import type { AgentAlertKind, AgentAlertSeverity } from "@/data/types";
import type { AgentAlertMetrics } from "@/db/schema";
import { daysInMonth, lastDayKeyOfMonth, monthKeyOf, parseDayKey, previousDayKey, toAgentDayKey } from "./calendar";
import { formatCentsBRL, formatDayKey, formatMonthKey, formatSyncStamp } from "./format";

export interface EvaluateAccountInput {
  id: string;
  name: string;
  monthlyBudgetCents: number | null;
  paceTolerancePct: number;
  paceMinDiffCents: number;
  isPrepaid: boolean;
}

export interface EvaluateDayInput {
  day: string;
  spendCents: number;
}

export interface EvaluateBalanceInput {
  balanceCents: number;
  /** Day the balance was collected, as YYYY-MM-DD. */
  collectedDay: string;
}

/**
 * What the Nekt source says about the sync the numbers come from. The alerts name it in their source line
 * ("Nekt, sincronizado em 11/12 às 06:05"); absent for a client without a data pipeline (fake, tests).
 */
export interface EvaluateSourceInput {
  /** When the source finished the sync the rows come from. */
  syncedAt: Date;
  /** The sync ended as a partial success: some tables may be incomplete, and the alert says so. */
  partial: boolean;
  currencyAssumed?: boolean;
}

export interface AlertDraft {
  kind: AgentAlertKind;
  severity: AgentAlertSeverity;
  title: string;
  detail: string;
  metrics: AgentAlertMetrics;
  /** Last day the data covers (yesterday), as YYYY-MM-DD; null when the draft has no data. */
  dataAsOf: string | null;
  dedupeKey: string;
}

const KIND_SEVERITY: Record<string, AgentAlertSeverity> = {
  overspend_month: "critical",
  pace_above: "warning",
  pace_below: "warning",
  low_balance: "warning",
  no_spend_active: "info",
};

export function currencyNote(assumed: boolean | undefined): string {
  return assumed ? " Moeda presumida: BRL, porque a fonte não sincroniza a tabela de contas (adaccounts)." : "";
}

function sourceMetrics(source: EvaluateSourceInput | null): AgentAlertMetrics {
  return source ? { syncedAt: source.syncedAt.toISOString(), currencyAssumed: source.currencyAssumed ?? false } : {};
}

const PARTIAL_SYNC_NOTE =
  "Observação: a última sincronização da Nekt foi parcial, então os números podem estar incompletos.";

/**
 * The source line every alert carries (the rule of PR #14): where the numbers come from and up to which day.
 * Through Nekt it also says when the source finished its sync; a partial sync is noted, never hidden.
 */
function sourceLine(dataLabel: string, source: EvaluateSourceInput | null, closedMonth = false): string {
  const covered = closedMonth ? "mês fechado com dados até" : "dados até";
  if (!source) return `Fonte: Meta Ads, ${covered} ${dataLabel} (1 dia de atraso).`;
  const note = source.partial ? ` ${PARTIAL_SYNC_NOTE}` : "";
  return `Fonte: Nekt, sincronizado em ${formatSyncStamp(source.syncedAt)}; ${closedMonth ? "mês fechado do" : "dados do"} Meta Ads até ${dataLabel} (1 dia de atraso).${note}${currencyNote(source.currencyAssumed)}`;
}

/**
 * The month rules of the Meta Ads agent, as a pure function: given one active account, its
 * month-to-date days, its last known balance and now, it drafts every alert the month deserves.
 * No database, no network, no clock besides `today` — the caller persists the drafts.
 *
 * The platform reports with a 1-day delay, so everything is read "as of yesterday": the month
 * total, the expected pace (budget × elapsed days ÷ month days) and the recent no-spend window.
 * An undefined budget ("to be defined") disables the spend rules but never the no-spend one.
 */
export function evaluateAccount(
  account: EvaluateAccountInput,
  days: readonly EvaluateDayInput[],
  balance: EvaluateBalanceInput | null,
  today: Date,
  source: EvaluateSourceInput | null = null,
): AlertDraft[] {
  const todayKey = toAgentDayKey(today);
  const { year, month, day } = parseDayKey(todayKey);
  const monthKey = monthKeyOf(todayKey);
  const monthDays = daysInMonth(year, month);
  // Fully elapsed days: data as of yesterday, so today never counts.
  const elapsed = day - 1;
  const dataAsOf = previousDayKey(todayKey);

  const monthSpend = new Map<string, number>();
  for (const row of days) {
    if (row.day.startsWith(monthKey) && row.day <= dataAsOf) monthSpend.set(row.day, row.spendCents);
  }
  const monthTotal = [...monthSpend.values()].reduce((sum, spend) => sum + spend, 0);
  const budget = account.monthlyBudgetCents;

  const drafts: AlertDraft[] = [];
  const draft = (
    kind: AgentAlertKind,
    title: string,
    detail: string,
    metrics: AgentAlertMetrics,
  ): AlertDraft => ({
    kind,
    severity: KIND_SEVERITY[kind]!,
    title,
    detail,
    metrics: { ...metrics, ...sourceMetrics(source) },
    dataAsOf,
    dedupeKey: `${account.id}:${kind}:${monthKey}`,
  });

  const monthLabel = formatMonthKey(monthKey);
  const dataLabel = formatDayKey(dataAsOf);
  const sourceText = sourceLine(dataLabel, source);

  // Overspend of the month total is the most serious warning, ahead of any tolerance.
  const overspent = budget !== null && monthTotal > budget;
  if (overspent && budget !== null) {
    const over = monthTotal - budget;
    drafts.push(
      draft(
        "overspend_month",
        `Gasto de ${monthLabel} acima da verba`,
        `A conta ${account.name} gastou ${formatCentsBRL(monthTotal)} até ${dataLabel}, ` +
          `${formatCentsBRL(over)} acima da verba planejada de ${formatCentsBRL(budget)} para ${monthLabel}. ` +
          `${sourceText} Confira as campanhas com maior gasto e fale com o responsável antes de mudar a verba.`,
        { monthTotalCents: monthTotal, monthlyBudgetCents: budget, overCents: over, daysElapsed: elapsed },
      ),
    );
  }

  // Pace: expected by yesterday = budget × elapsed ÷ month days; fires past both the share of the
  // expected and the absolute floor. Skipped on the first day (nothing elapsed) and above the
  // budget the month verdict already covers the "above" side. The comparison runs on exact values
  // (a boundary fraction of a cent still fires); only the displayed numbers are rounded, and a
  // sub-cent rounding to zero never fires.
  if (budget !== null && elapsed >= 1 && !overspent) {
    const expectedExact = (budget * elapsed) / monthDays;
    const diffExact = monthTotal - expectedExact;
    const toleranceExact = (expectedExact * account.paceTolerancePct) / 100;
    const expected = Math.round(expectedExact);
    const diff = Math.round(diffExact);
    if (Math.abs(diffExact) > toleranceExact && Math.abs(diffExact) > account.paceMinDiffCents && diff !== 0) {
      if (diffExact > 0) {
        drafts.push(
          draft(
            "pace_above",
            "Ritmo de gasto acima do planejado",
            `A conta ${account.name} gastou ${formatCentsBRL(monthTotal)} até ${dataLabel}, ` +
              `${formatCentsBRL(diff)} acima do esperado (${formatCentsBRL(expected)}) para ${elapsed} dias corridos ` +
              `de ${monthLabel} (verba ${formatCentsBRL(budget)}). ` +
              `${sourceText} Confira o ritmo das campanhas e veja com o responsável se o mês comporta esse gasto.`,
            {
              monthTotalCents: monthTotal,
              monthlyBudgetCents: budget,
              expectedCents: expected,
              diffCents: diff,
              daysElapsed: elapsed,
            },
          ),
        );
      } else {
        drafts.push(
          draft(
            "pace_below",
            "Ritmo de gasto abaixo do planejado",
            `A conta ${account.name} gastou ${formatCentsBRL(monthTotal)} até ${dataLabel}, ` +
              `${formatCentsBRL(-diff)} abaixo do esperado (${formatCentsBRL(expected)}) para ${elapsed} dias corridos ` +
              `de ${monthLabel} (verba ${formatCentsBRL(budget)}). ` +
              `${sourceText} Confira se as campanhas estão entregando e se o orçamento não está limitado.`,
            {
              monthTotalCents: monthTotal,
              monthlyBudgetCents: budget,
              expectedCents: expected,
              diffCents: diff,
              daysElapsed: elapsed,
            },
          ),
        );
      }
    }
  }

  // Prepaid balance: warns when it no longer covers the remaining days at the planned daily rate.
  // The balance is collected fresh (unlike spend), so it also applies on the first day of the month.
  if (account.isPrepaid && budget !== null && balance !== null) {
    const remaining = monthDays - elapsed;
    const needed = Math.ceil((budget * remaining) / monthDays);
    if (balance.balanceCents < needed) {
      drafts.push(
        draft(
          "low_balance",
          "Saldo pode não cobrir o mês",
          `O saldo da conta ${account.name} é ${formatCentsBRL(balance.balanceCents)}, abaixo dos ` +
            `${formatCentsBRL(needed)} estimados para os ${remaining} dias restantes de ${monthLabel} no ritmo ` +
            `planejado (verba ${formatCentsBRL(budget)}). ` +
            `Fonte: Meta Ads, saldo de ${formatDayKey(balance.collectedDay)}.${currencyNote(source?.currencyAssumed)} ` +
            `Confira o saldo no Meta Ads e programe a recarga antes que a entrega pare.`,
          {
            balanceCents: balance.balanceCents,
            neededCents: needed,
            remainingDays: remaining,
            monthlyBudgetCents: budget,
          },
        ),
      );
    }
  }

  // Active account with no spend in the recent window (up to 3 elapsed days): worth a look, not an alarm.
  if (elapsed >= 1) {
    let daysWithoutSpend = 0;
    for (let back = 0; back < elapsed; back += 1) {
      const key = addDaysSafe(dataAsOf, -back);
      if ((monthSpend.get(key) ?? 0) > 0) break;
      daysWithoutSpend += 1;
    }
    const window = Math.min(3, elapsed);
    if (daysWithoutSpend >= window) {
      drafts.push(
        draft(
          "no_spend_active",
          "Conta ativa sem gasto recente",
          `A conta ${account.name} não registrou gasto nos últimos ${daysWithoutSpend} dias (até ${dataLabel}). ` +
            `${sourceText} Confira se as campanhas estão ativas e se a conta não está pausada ou sem saldo.`,
          { daysWithoutSpend, monthTotalCents: monthTotal },
        ),
      );
    }
  }

  return drafts;
}

export interface ClosedMonthAccountInput {
  id: string;
  name: string;
  monthlyBudgetCents: number | null;
}

/**
 * The closing verdict of a finished month, judged when its last days arrive late (the 31st landing
 * on the 1st): the month total against the applicable budget. Pace and no-spend are in-month
 * signals and expire at the close, so only the overspend verdict carries the previous month key.
 */
export function evaluateClosedMonth(
  account: ClosedMonthAccountInput,
  days: readonly EvaluateDayInput[],
  monthKey: string,
  source: EvaluateSourceInput | null = null,
): AlertDraft[] {
  const budget = account.monthlyBudgetCents;
  if (budget === null) return [];
  const dataAsOf = lastDayKeyOfMonth(monthKey);
  const monthTotal = days
    .filter((row) => row.day.startsWith(monthKey) && row.day <= dataAsOf)
    .reduce((sum, row) => sum + row.spendCents, 0);
  if (monthTotal <= budget) return [];
  const over = monthTotal - budget;
  const monthLabel = formatMonthKey(monthKey);
  return [
    {
      kind: "overspend_month",
      severity: KIND_SEVERITY.overspend_month!,
      title: `Gasto de ${monthLabel} acima da verba`,
      detail:
        `A conta ${account.name} gastou ${formatCentsBRL(monthTotal)} em ${monthLabel}, ` +
        `${formatCentsBRL(over)} acima da verba planejada de ${formatCentsBRL(budget)}. ` +
        `${sourceLine(formatDayKey(dataAsOf), source, true)} ` +
        `Confira as campanhas com maior gasto e fale com o responsável antes de mudar a verba.`,
      metrics: {
        monthTotalCents: monthTotal,
        monthlyBudgetCents: budget,
        overCents: over,
        daysElapsed: daysInMonth(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5, 7))),
        ...sourceMetrics(source),
      },
      dataAsOf,
      dedupeKey: `${account.id}:overspend_month:${monthKey}`,
    },
  ];
}

// addDaysKey on keys already known valid (derived from today), avoiding a re-parse per step.
function addDaysSafe(dayKey: string, days: number): string {
  const [year, month, day] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days, 12)).toISOString().slice(0, 10);
}
