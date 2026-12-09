// The value lists shared by the database enums, the validation and the interface. This module imports
// nothing, so the interface can use the lists without pulling the Drizzle table definitions into the browser
// bundle; the tables import the lists from here.
export const CLIENT_CHANNELS = ["meta_ads", "google_ads", "both", "other"] as const;
export const CLIENT_HEALTH_STATUSES = ["ok", "warning", "critical"] as const;
export const TASK_STATUSES = ["todo", "in_progress", "review", "done"] as const;
export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const SUBTASK_SOURCES = ["manual", "agent"] as const;
