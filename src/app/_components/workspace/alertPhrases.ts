// Interface wording (pt-BR) of "Alertas": the title and the sentence made from the open alerts, and the names of its rows.
import type { AgentAlertKind, AgentAlertListItem, AgentAlertSeverity, ResolvedAlertLine } from "@/data/types";
import { presentAlert } from "./alertCopy";
import { plural } from "./labels";
import type { QuietState } from "./quietState";

/** The kind, except that an account nobody configured is not one that failed. */
type AlertTopic = AgentAlertKind | "source_missing";

const TOPIC_WORDS: Record<AlertTopic, readonly [one: string, many: string]> = {
  no_spend_active: ["conta sem gasto", "contas sem gasto"],
  overspend_month: ["conta acima da verba do mês", "contas acima da verba do mês"],
  pace_above: ["conta gastando acima do planejado", "contas gastando acima do planejado"],
  pace_below: ["conta gastando abaixo do planejado", "contas gastando abaixo do planejado"],
  low_balance: ["conta com pouco saldo", "contas com pouco saldo"],
  balance_unknown: ["conta com saldo não conferido", "contas com saldo não conferido"],
  source_stale: ["conta com dados atrasados", "contas com dados atrasados"],
  source_failed: ["conta com falha na fonte", "contas com falha na fonte"],
  collection_failed: ["conta com falha na coleta", "contas com falha na coleta"],
  source_missing: ["conta sem origem de dados", "contas sem origem de dados"],
  unsupported_currency: ["conta em outra moeda", "contas em outra moeda"],
  run_missed: ["atraso ou falha na rodada", "atraso ou falha na rodada"],
};

const NUMBER_WORDS = ["Nenhum", "Um", "Dois", "Três", "Quatro", "Cinco", "Seis", "Sete", "Oito", "Nove", "Dez"];
const SEVERITY_ORDER: readonly AgentAlertSeverity[] = ["critical", "warning", "info"];

export function alertTopic({ kind, dedupeKey }: Pick<AgentAlertListItem, "kind" | "dedupeKey">): AlertTopic {
  return kind === "collection_failed" && dedupeKey.endsWith(":source_missing") ? "source_missing" : kind;
}

/** What went wrong is the reading itself, not the account: the only alerts drawn as an error. */
export function isFailure(alert: AgentAlertListItem): boolean {
  return ["source_failed", "collection_failed", "run_missed"].includes(alertTopic(alert));
}

/** Each alert is the same problem of an account of its own, so the accounts can be counted. */
function sharesTopic(alerts: readonly AgentAlertListItem[]): boolean {
  const accounts = new Set(alerts.map((alert) => alert.adAccountId));
  return !accounts.has(null) && accounts.size === alerts.length && new Set(alerts.map(alertTopic)).size === 1;
}

export function alertsTitle(alerts: readonly AgentAlertListItem[]): string {
  const [first] = alerts;
  if (!first) return "Nenhum alerta aberto";
  const word = NUMBER_WORDS[alerts.length] ?? String(alerts.length);
  if (sharesTopic(alerts)) {
    const [one, many] = TOPIC_WORDS[alertTopic(first)];
    return `${{ Um: "Uma", Dois: "Duas" }[word] ?? word} ${alerts.length === 1 ? one : many}`;
  }
  return alerts.length === 1 ? presentAlert(first).title : `${word} alertas abertos`;
}

const listFormat = new Intl.ListFormat("pt-BR");

/** "A e B", or how many clients when there are too many to name. */
export function clientNames(names: readonly string[]): string {
  return names.length > 3 ? plural(names.length, "cliente", "clientes") : listFormat.format(names);
}

/** The line under the title: whose alerts they are or, without any, how far the calm can be trusted. */
export function alertsSentence(alerts: readonly AgentAlertListItem[], quiet: QuietState): string {
  const [first] = alerts;
  if (!first) {
    if (quiet === "ok") return "Nada pede atenção nas contas de anúncio.";
    if (quiet === "unknown") return "Não foi possível carregar quando as contas foram verificadas.";
    if (quiet === "never") return "As contas ainda não foram verificadas.";
    return quiet === "running" ? "Uma verificação está em andamento." : "Os dados podem estar desatualizados.";
  }
  const names = [...new Set(alerts.flatMap(({ clientName }) => clientName ?? []))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  if (names.length === 0) return `${alerts.length === 1 ? "Vale" : "Valem"} para todas as contas.`;
  // The name of a client does not say if it takes "do" or "da".
  const whose =
    alerts.length === 1
      ? `${names[0]}${first.accountName ? `, conta ${first.accountName}` : ""}.`
      : names.length === 1
        ? `Do mesmo cliente: ${names[0]}.`
        : `De ${clientNames(names)}.`;
  if (sharesTopic(alerts)) return `${whose} Não há outro alerta aberto.`;
  return alerts.some(({ clientName }) => clientName === null) ? `${whose} Parte vale para todas as contas.` : whose;
}

/** Severity first and, inside it, what has been waiting the longest. */
export function byUrgency(alerts: readonly AgentAlertListItem[]): AgentAlertListItem[] {
  return [...alerts].sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || a.createdAt.getTime() - b.createdAt.getTime(),
  );
}

/** Title of a row. The account at the end of some titles leaves: the line under it already names it. */
export function rowTitle(alert: AgentAlertListItem): string {
  const { title } = presentAlert(alert);
  const suffix = ` — ${alert.accountName}`;
  return title.endsWith(suffix) ? title.slice(0, -suffix.length) : title;
}

/** Several alerts of one kind resolved on the same day. */
export function resolvedTitle({ kind, count, accounts }: Pick<ResolvedAlertLine, "count" | "accounts"> & { kind: AgentAlertKind }): string {
  const many = TOPIC_WORDS[kind][1];
  return accounts === count ? `${count} ${many}` : `${count} alertas: ${many}`;
}
