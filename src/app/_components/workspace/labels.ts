// Interface wording (pt-BR) for the data enums, and how each value is drawn. Presentation only: no logic here.
import {
  CLIENT_CHANNELS,
  CLIENT_HEALTH_STATUSES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type ClientChannel,
  type ClientHealthStatus,
  type TaskPriority,
  type TaskStatus,
} from "@/data/types";

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "A fazer",
  in_progress: "Em andamento",
  review: "Em revisão",
  done: "Concluído",
};

/** Order of the status groups in the work area, as in the approved prototype (work in progress first). */
export const STATUS_GROUP_ORDER: readonly TaskStatus[] = ["in_progress", "todo", "review", "done"];

/** Order of priorities in selectors, most urgent first (prototype). */
export const PRIORITY_ORDER: readonly TaskPriority[] = ["urgent", "high", "normal", "low"];

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: "Baixa",
  normal: "Normal",
  high: "Alta",
  urgent: "Urgente",
};

export const CHANNEL_LABELS: Record<ClientChannel, string> = {
  meta_ads: "Meta Ads",
  google_ads: "Google Ads",
  both: "Meta Ads + Google Ads",
  other: "Outro",
};

export const HEALTH_LABELS: Record<ClientHealthStatus, string> = {
  ok: "Saudável",
  warning: "Atenção",
  critical: "Crítico",
};

/** StatusDot variant for each client health status. */
export const HEALTH_DOT_VARIANT: Record<ClientHealthStatus, "success" | "warning" | "error"> = {
  ok: "success",
  warning: "warning",
  critical: "error",
};

/** StatusDot variant of each status group header (prototype). */
export const STATUS_DOT_VARIANT: Record<TaskStatus, "accent" | "neutral" | "warning" | "success"> = {
  in_progress: "accent",
  todo: "neutral",
  review: "warning",
  done: "success",
};

/** StatusDot variant of each priority in a task row (prototype). */
export const PRIORITY_DOT_VARIANT: Record<TaskPriority, "error" | "warning" | "accent" | "neutral"> = {
  urgent: "error",
  high: "warning",
  normal: "accent",
  low: "neutral",
};

export const STATUS_OPTIONS = STATUS_GROUP_ORDER.map((value) => ({ value, label: STATUS_LABELS[value] }));
export const PRIORITY_OPTIONS = PRIORITY_ORDER.map((value) => ({ value, label: PRIORITY_LABELS[value] }));
export const CHANNEL_OPTIONS = CLIENT_CHANNELS.map((value) => ({ value, label: CHANNEL_LABELS[value] }));
export const HEALTH_OPTIONS = CLIENT_HEALTH_STATUSES.map((value) => ({ value, label: HEALTH_LABELS[value] }));

export function isTaskStatus(value: string | null): value is TaskStatus {
  return value !== null && (TASK_STATUSES as readonly string[]).includes(value);
}

export function isTaskPriority(value: string | null): value is TaskPriority {
  return value !== null && (TASK_PRIORITIES as readonly string[]).includes(value);
}

export function isClientChannel(value: string | null): value is ClientChannel {
  return value !== null && (CLIENT_CHANNELS as readonly string[]).includes(value);
}

export function isClientHealthStatus(value: string | null): value is ClientHealthStatus {
  return value !== null && (CLIENT_HEALTH_STATUSES as readonly string[]).includes(value);
}

/** "1 tarefa" / "3 tarefas" */
export function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** SLA target in minutes as people read it: "45 min", "4 h", "1 h 30 min". */
export function formatSla(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}
