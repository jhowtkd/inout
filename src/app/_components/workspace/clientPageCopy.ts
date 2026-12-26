// Interface wording (pt-BR) of the page of a client (#178). Presentation only: the numbers come from getClientPage and,
// for the ad accounts, from the same summary Diretoria shows.
import { formatMonthKey } from "@/agent/format";
import type { ActiveClientPage, AgentAlertListItem, DirectorSummaryData, OverdueSplit } from "@/data/types";
import { formatDayKeyPlain, toDayKey } from "./dates";
import { STATUS_LABELS, formatCount, plural } from "./labels";

const listFormat = new Intl.ListFormat("pt-BR");

export const lateTotal = ({ withAgency, withClient }: OverdueSplit) => withAgency + withClient;

/** The line under the name: who holds most of what is late or, without any, that nothing is. */
export function clientSentence({ openTasks, overdue, isAgencyWide }: ActiveClientPage): string {
  const { withAgency, withClient } = overdue;
  const late = lateTotal(overdue);
  if (openTasks === 0) return isAgencyWide ? "Nenhuma tarefa aberta." : "Nenhuma tarefa deste cliente está com você.";
  if (late === 0) return "Nada está atrasado, nem com a agência nem com o cliente.";
  if (withAgency === withClient) return "Metade do que atrasou está com a agência; a outra metade espera resposta do cliente.";
  const where = withClient > withAgency ? "espera resposta do cliente" : "está com a agência";
  if (late === 1) return `A única tarefa atrasada ${where}.`;
  return `${withAgency === 0 || withClient === 0 ? "Tudo o que atrasou" : "A maior parte do que atrasou"} ${where}.`;
}

/** Title of the bar with the two parts. */
export function lateHeading(overdue: OverdueSplit): string {
  const late = lateTotal(overdue);
  return late === 1 ? "Com quem está o atraso" : `Com quem estão os ${formatCount(late)} atrasos`;
}

/** "Desde 1 dez e 18 dez": the days the alerts were opened or, when they are many, the first one. */
export function alertsSince(alerts: readonly AgentAlertListItem[], today: string): string {
  const days = [...new Set(alerts.map(({ createdAt }) => toDayKey(new Date(createdAt))))].sort();
  return `Desde ${listFormat.format((days.length > 3 ? days.slice(0, 1) : days).map((day) => formatDayKeyPlain(day, today)))}`;
}

/** Where the task is and who has it: "Em Fazendo, com você". */
export function taskWhere({ task, assignee }: NonNullable<ActiveClientPage["nextTask"]>): string {
  const who = !assignee ? "sem responsável" : assignee.isViewer ? "com você" : `com ${assignee.name ?? "outra pessoa"}`;
  return `Em ${STATUS_LABELS[task.status]}, ${who}`;
}

const compactBRL = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  notation: "compact",
  maximumFractionDigits: 1,
});
const wholeBRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/**
 * The ad accounts and what they spent this month, by the rule of Diretoria: active Meta accounts, through yesterday. An
 * account without stored days has no data, which is said and never summed as zero.
 */
export function accountTotals(clientId: string, { accounts, month, through }: DirectorSummaryData): string[] {
  const own = accounts.filter((account) => account.clientId === clientId);
  if (own.length === 0) return ["Nenhuma conta de anúncio no Meta"];
  const count = plural(own.length, "conta de anúncio no Meta", "contas de anúncio no Meta");
  const [monthName] = formatMonthKey(month).split(" ");
  if (!through) return [count, `Gasto de ${monthName} a partir de amanhã`];
  const known = own.flatMap(({ spendCents }) => spendCents ?? []);
  if (known.length === 0) return [count, `Sem dados de gasto em ${monthName}`];
  const spent = known.reduce((sum, cents) => sum + cents, 0) / 100;
  const missing = own.length - known.length;
  return [
    count,
    `${(spent < 1000 ? wholeBRL : compactBRL).format(spent)} em ${monthName}, até ontem`,
    ...(missing > 0 ? [plural(missing, "conta sem dados de gasto", "contas sem dados de gasto")] : []),
  ];
}
