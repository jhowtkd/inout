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
] as const;
export const AD_PLATFORMS = ["meta", "google"] as const;
export const AGENT_NAMES = ["meta_ads"] as const;
export const AGENT_RUN_STATUSES = ["running", "ok", "failed"] as const;
export const AGENT_RUN_TRIGGERS = ["scheduled", "manual"] as const;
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
] as const;
export const AGENT_ALERT_SEVERITIES = ["critical", "warning", "info"] as const;
export const AGENT_ALERT_STATES = ["open", "acknowledged", "resolved"] as const;
