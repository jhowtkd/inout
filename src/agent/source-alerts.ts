import { AGENT_ALERT_KIND_LABELS } from "@/data/enums";
import type { AgentAlertMetrics } from "@/db/schema";
import { toAgentDayKey } from "./calendar";
import type { AlertDraft } from "./evaluate";
import { formatDayKey, formatSyncStamp } from "./format";
import type { FreshnessDecision } from "./freshness";

/**
 * The dedupe key of the warning about an active account that has no Nekt source registered. It is a
 * `collection_failed` of its own (a configuration warning, not a failed read), keyed apart from the failures of
 * the month so that closing one never closes the other.
 */
export function missingSourceDedupeKey(accountId: string): string {
  return `${accountId}:collection_failed:source_missing`;
}

/** A decision that stops the account: its source is late or broken, so it is not evaluated today. */
export type BlockedFreshness = Extract<FreshnessDecision, { state: "stale" | "failed" }>;

/** Every source alert carries this tail: the account was left out, and what that leaves untouched. */
function leftOut(day: string): string {
  return (
    `A conta não foi avaliada na rodada de ${formatDayKey(day)}, para não julgar o mês com dados velhos; ` +
    `os avisos de verba e ritmo ficam como estavam.`
  );
}

function stampOf(at: Date | null): string | null {
  return at ? formatSyncStamp(at) : null;
}

/** The sentence about the source: what is wrong with it, with the hour of the sync or run it points to. */
function problemOf(decision: BlockedFreshness, accountName: string): string {
  const stamp = stampOf(decision.at);
  if (decision.state === "stale") {
    switch (decision.reason) {
      case "before_today":
        return `Os dados da conta ${accountName} na Nekt estão atrasados: a última sincronização foi em ${stamp}, antes de hoje.`;
      case "never_synced":
        return `A fonte da conta ${accountName} na Nekt ainda não tem nenhuma sincronização registrada.`;
      case "still_running":
        return stamp
          ? `A sincronização da fonte da conta ${accountName} na Nekt ainda não tinha terminado (começou em ${stamp}), mesmo depois de uma segunda olhada.`
          : `A sincronização da fonte da conta ${accountName} na Nekt ainda não tinha terminado, mesmo depois de uma segunda olhada.`;
      case "not_completed":
        return stamp
          ? `A última execução da fonte da conta ${accountName} na Nekt não foi concluída (${stamp}), então não há sincronização de hoje.`
          : `A última execução da fonte da conta ${accountName} na Nekt não foi concluída, então não há sincronização de hoje.`;
    }
  }
  if (decision.reason === "inactive") {
    return stamp
      ? `A fonte da conta ${accountName} na Nekt está desativada (a última execução foi em ${stamp}).`
      : `A fonte da conta ${accountName} na Nekt está desativada.`;
  }
  return stamp
    ? `A última execução da fonte da conta ${accountName} na Nekt falhou (${stamp}).`
    : `A última execução da fonte da conta ${accountName} na Nekt falhou.`;
}

/** The "Fonte: ..." sentence: the source and when its data last arrived, when that is known. */
function sourceOf(decision: BlockedFreshness): string {
  if (decision.state === "stale" && decision.reason === "before_today" && decision.at) {
    return `Fonte: Nekt, sincronizado em ${formatSyncStamp(decision.at)}.`;
  }
  if (decision.state === "stale" && decision.reason === "never_synced") return "Fonte: Nekt, sem sincronização registrada.";
  if (decision.at) return `Fonte: Nekt, última execução em ${formatSyncStamp(decision.at)}.`;
  return "Fonte: Nekt, sem sincronização de hoje.";
}

/**
 * The alert of an account left out because its source is late (`source_stale`, atenção) or broken
 * (`source_failed`, crítico). Pure: the text says when the last sync was, that the account was not judged
 * with old data and that its spend and pace alerts stay as they were. One dedupe key per account, kind and
 * day, so a second round on the same day stays silent and the next day speaks again.
 */
export function sourceAlertDraft(account: { id: string; name: string }, decision: BlockedFreshness, now: Date): AlertDraft {
  const day = toAgentDayKey(now);
  const kind = decision.state === "stale" ? "source_stale" : "source_failed";
  const check =
    decision.state === "stale"
      ? "Confira a sincronização da fonte na Nekt e avise o responsável se o atraso continuar."
      : "Confira a fonte na Nekt (a conexão com o Meta Ads e as permissões) e avise o responsável.";
  // Only a sync that ended is a "synchronised at": the other instants are runs that did not complete.
  const metrics: AgentAlertMetrics =
    decision.state === "stale" && decision.reason === "before_today" && decision.at ? { syncedAt: decision.at.toISOString() } : {};
  return {
    kind,
    severity: decision.state === "stale" ? "warning" : "critical",
    title: `${AGENT_ALERT_KIND_LABELS[kind]} — ${account.name}`,
    detail: `${problemOf(decision, account.name)} ${leftOut(day)} ${sourceOf(decision)} ${check}`,
    metrics,
    dataAsOf: null,
    dedupeKey: `${account.id}:${kind}:${day}`,
  };
}
