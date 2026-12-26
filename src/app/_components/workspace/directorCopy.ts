// Interface wording (pt-BR) of "Diretoria" (#179). Presentation only: the spend comes from getDirectorSummary and the
// late work from getOverdueOverview.
import { formatCentsBRL, formatMonthKey } from "@/agent/format";
import { splitMonthSpend, type SpendPart } from "@/data/director-spend";
import type { DirectorOverdue, DirectorSummaryData, OverdueClient } from "@/data/types";
import { formatCount, plural } from "./labels";

const compactBRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact" });

/** 6412345 -> "R$ 64 mil": an amount inside a sentence. Under R$ 100 the cents still matter. */
export function roundMoney(cents: number): string {
  return cents < 100_00 ? formatCentsBRL(cents) : compactBRL.format(cents / 100);
}

/** "2026-12" or "2026-12-17" -> "dezembro". */
export function monthName(key: string): string {
  return formatMonthKey(key.slice(0, 7)).split(" ")[0];
}

/** "2026-12-17" -> "17 de dezembro". */
export function dayInWords(dayKey: string): string {
  return `${Number(dayKey.slice(8, 10))} de ${monthName(dayKey)}`;
}

/** The month so far. On the first day there is no yesterday in it yet. */
export function directorTitle({ month, through }: DirectorSummaryData): string {
  const name = monthName(month);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${through ? "até aqui" : "começa hoje"}`;
}

/** The line under the title: what the ads spent. No data and no spend are different things. */
export function directorSentence({ accounts, through }: DirectorSummaryData): string {
  if (accounts.length === 0) return "Nenhuma conta de anúncio ativa no Meta.";
  if (!through) return "O primeiro gasto do mês aparece amanhã.";
  const { totalCents, clientCount } = splitMonthSpend(accounts);
  if (totalCents === null) return "Sem dados de gasto no Meta neste mês.";
  if (totalCents === 0) return `Nenhum gasto em anúncios no Meta até ${dayInWords(through)}.`;
  return `${roundMoney(totalCents)} em anúncios no Meta, em ${plural(clientCount, "cliente", "clientes")}.`;
}

export function shareLabel({ percent }: SpendPart): string {
  return percent === 0 ? "menos de 1%" : `${percent}%`;
}

export function othersLabel(clientCount: number): string {
  return clientCount === 1 ? "1 outro" : `Outros ${formatCount(clientCount)}`;
}

/** One line of "Para decidir". */
export type DirectorDecision =
  | { kind: "budgets"; title: string; description: string }
  | { kind: "client"; client: OverdueClient; description: string };

export const lateTasks = ({ withAgency, withClient }: OverdueClient) => withAgency + withClient;

function waitingWords(client: OverdueClient): string {
  const { withClient } = client;
  const overdue = lateTasks(client);
  if (overdue === 1) return "O único atraso espera o cliente";
  if (withClient === overdue) return `Os ${formatCount(overdue)} atrasos esperam o cliente`;
  return `${formatCount(withClient)} dos ${formatCount(overdue)} atrasos ${withClient === 1 ? "espera" : "esperam"} o cliente`;
}

/** At most three: the budgets that are missing, who holds most late work and who let all of it grow old. */
export function directorDecisions(
  { accounts }: Pick<DirectorSummaryData, "accounts">,
  overdue: Pick<DirectorOverdue, "waitingClient" | "longOverdueClient"> | null,
): DirectorDecision[] {
  const withoutBudget = accounts.filter(({ budgetCents }) => budgetCents === null).length;
  const { waitingClient = null, longOverdueClient = null } = overdue ?? {};
  return [
    ...(withoutBudget > 0
      ? [
          {
            kind: "budgets" as const,
            title: `${plural(withoutBudget, "conta", "contas")} sem verba`,
            description: "Sem ela, não dá para ver o ritmo do mês",
          },
        ]
      : []),
    ...(waitingClient ? [{ kind: "client" as const, client: waitingClient, description: waitingWords(waitingClient) }] : []),
    ...(longOverdueClient
      ? [
          {
            kind: "client" as const,
            client: longOverdueClient,
            description: `${lateTasks(longOverdueClient) === 1 ? "Venceu" : "Tudo venceu"} há mais de 30 dias`,
          },
        ]
      : []),
  ];
}
