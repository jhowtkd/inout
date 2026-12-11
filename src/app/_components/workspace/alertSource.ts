import { formatDayKey, formatSyncStamp } from "@/agent/format";
import type { AgentAlertKind, AgentAlertListItem } from "@/data/types";

/** Kinds that exist only because of the Nekt source: they are about its sync, so they name it even without a time. */
const SOURCE_KINDS: ReadonlySet<AgentAlertKind> = new Set(["source_stale", "source_failed"]);

/** When the Nekt source finished the sync the alert came from (`metrics.syncedAt`), or null when it did not say. */
export function alertSyncedAt(alert: Pick<AgentAlertListItem, "metrics">): Date | null {
  const raw = alert.metrics.syncedAt;
  if (typeof raw !== "string") return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The "Fonte e dados" cell of an alert: where its data came from, the hour of the sync when the source told it
 * and the day the data covers. Alerts raised before the Nekt reading carry no sync time and keep their old text
 * ("Meta Ads · 9 de dez."); those with one read "Nekt, sincronizado em 11/12 às 06:05 · dados até 9 de dez.".
 */
export function describeAlertSource(alert: Pick<AgentAlertListItem, "agent" | "kind" | "metrics" | "dataAsOf">): string {
  const syncedAt = alertSyncedAt(alert);
  if (syncedAt === null && !SOURCE_KINDS.has(alert.kind)) {
    const source = alert.agent === "meta_ads" ? "Meta Ads" : alert.agent;
    return alert.dataAsOf ? `${source} · ${formatDayKey(alert.dataAsOf)}` : "Sem dados";
  }
  const head = syncedAt ? `Nekt, sincronizado em ${formatSyncStamp(syncedAt)}` : "Nekt";
  if (alert.dataAsOf) return `${head} · dados até ${formatDayKey(alert.dataAsOf)}`;
  return syncedAt ? head : "Nekt · sem dados";
}
