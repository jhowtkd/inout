// The value lists shared by the database enums, the validation and the interface. This module imports
// nothing, so the interface can use the lists without pulling the Drizzle table definitions into the browser
// bundle; the tables import the lists from here.
export const CLIENT_CHANNELS = ["meta_ads", "google_ads", "both", "other"] as const;
export const CLIENT_HEALTH_STATUSES = ["ok", "warning", "critical"] as const;
/** The agency pipeline, in order: every task starts at not_started and ends at done. */
export const TASK_STATUSES = [
  "not_started",
  "briefing",
  "todo",
  "in_progress",
  "internal_review",
  "client_review",
  "awaiting_client",
  "done",
] as const;
export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const TASK_SOURCES = ["manual", "agent"] as const;
export const USER_ROLES = ["admin", "manager", "member"] as const;
export const ACTIVITY_AREAS = ["service", "creative", "traffic", "automation", "management"] as const;
export const TASK_EVENT_ACTORS = ["user", "system", "agent"] as const;
export const TASK_EVENT_KINDS = [
  "created",
  "status_changed",
  "assignee_changed",
  "due_changed",
  "moved",
  "field_changed",
  "archived",
  "status_reverted",
  "client_chased",
  "client_chase_reverted",
] as const;
export const AD_PLATFORMS = ["meta", "google"] as const;
export const AGENT_NAMES = ["meta_ads"] as const;
export const AGENT_RUN_STATUSES = ["running", "ok", "failed"] as const;
export const AGENT_RUN_TRIGGERS = ["scheduled", "manual"] as const;
export const AGENT_RUN_REQUEST_STATUSES = ["pending", "running", "done", "failed"] as const;
export const AGENT_ALERT_KINDS = [
  "overspend_month",
  "pace_above",
  "pace_below",
  "low_balance",
  "no_spend_active",
  "collection_failed",
  "run_missed",
  "balance_unknown",
  "unsupported_currency",
  "source_stale",
  "source_failed",
] as const;
/**
 * Interface wording (pt-BR) of each alert kind, one entry per kind so a new kind cannot ship without a label.
 * The agent also uses it as the lead of the titles it writes, so the title and the label never drift apart.
 */
export const AGENT_ALERT_KIND_LABELS: Record<(typeof AGENT_ALERT_KINDS)[number], string> = {
  overspend_month: "Gasto do mês acima da verba",
  pace_above: "Ritmo de gasto acima do planejado",
  pace_below: "Ritmo de gasto abaixo do planejado",
  low_balance: "Saldo pode não cobrir o mês",
  no_spend_active: "Conta ativa sem gasto recente",
  collection_failed: "Falha na coleta",
  run_missed: "Rotina do agente não rodou",
  balance_unknown: "Saldo não conferido",
  unsupported_currency: "Conta em outra moeda",
  source_stale: "Dados atrasados",
  source_failed: "Fonte com falha",
};
export const AGENT_ALERT_SEVERITIES = ["critical", "warning", "info"] as const;
export const AGENT_ALERT_STATES = ["open", "acknowledged", "resolved"] as const;
