// Interface wording (pt-BR) for the data enums, and how each value is drawn. Presentation only: no logic here.
import { allowedTransitions, STATUS_ORDER, TASK_STATUS_LABELS } from "@/data/transitions";
import {
  ACTIVITY_AREAS,
  AGENT_ALERT_STATES,
  CLIENT_CHANNELS,
  CLIENT_HEALTH_STATUSES,
  TASK_DUE_GROUPS,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type ActivityArea,
  type AdPlatform,
  type AgentAlertSeverity,
  type AgentAlertState,
  type ClientChannel,
  type ClientHealthStatus,
  type TaskDueGroup,
  type TaskEventWithAuthor,
  type TaskPriority,
  type TaskStatus,
} from "@/data/types";
import { formatDay } from "./dates";

export const STATUS_LABELS: Record<TaskStatus, string> = TASK_STATUS_LABELS;

/** Order of the status groups in the work area: the pipeline order. */
export const STATUS_GROUP_ORDER: readonly TaskStatus[] = STATUS_ORDER;

/** Order of the due groups in the work area: earliest deadline first, completed collapsed at the end. */
export const DUE_GROUP_ORDER: readonly TaskDueGroup[] = TASK_DUE_GROUPS;

export const DUE_GROUP_LABELS: Record<TaskDueGroup, string> = {
  late: "Atrasadas",
  today: "Hoje",
  week: "Esta semana",
  later: "Depois",
  no_due: "Sem prazo",
  done: "Concluídas",
};

/** StatusDot variant of each due group header. */
export const DUE_GROUP_DOT_VARIANT: Record<TaskDueGroup, "accent" | "neutral" | "warning" | "success" | "error"> = {
  late: "error",
  today: "warning",
  week: "accent",
  later: "neutral",
  no_due: "neutral",
  done: "success",
};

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

export const AREA_LABELS: Record<ActivityArea, string> = {
  service: "Atendimento",
  creative: "Criação",
  traffic: "Tráfego",
  automation: "Automação",
  management: "Gestão",
};

/** StatusDot variant for each client health status. */
export const HEALTH_DOT_VARIANT: Record<ClientHealthStatus, "success" | "warning" | "error"> = {
  ok: "success",
  warning: "warning",
  critical: "error",
};

/** StatusDot variant of each status group header (prototype). */
export const STATUS_DOT_VARIANT: Record<TaskStatus, "accent" | "neutral" | "warning" | "success"> = {
  not_started: "neutral",
  briefing: "accent",
  todo: "accent",
  in_progress: "accent",
  internal_review: "warning",
  client_review: "warning",
  awaiting_client: "warning",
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

/**
 * What the task editor offers: the saved status plus only the allowed transitions from it (never from the
 * unsaved draft, which the server would refuse). Briefing offers A fazer only once a type is chosen: the
 * server requires the type for that step.
 */
export function statusOptionsFor(current: TaskStatus, skipsInternalReview: boolean, hasActivityType = true) {
  const offered = [current, ...allowedTransitions(current, { skipsInternalReview })].filter(
    (value) => hasActivityType || value !== "todo" || current !== "briefing",
  );
  return offered.map((value) => ({ value, label: STATUS_LABELS[value] }));
}

export const PRIORITY_OPTIONS = PRIORITY_ORDER.map((value) => ({ value, label: PRIORITY_LABELS[value] }));
export const CHANNEL_OPTIONS = CLIENT_CHANNELS.map((value) => ({ value, label: CHANNEL_LABELS[value] }));
export const HEALTH_OPTIONS = CLIENT_HEALTH_STATUSES.map((value) => ({ value, label: HEALTH_LABELS[value] }));
export const AREA_OPTIONS = ACTIVITY_AREAS.map((value) => ({ value, label: AREA_LABELS[value] }));

/** The four link fields of the task editor, in display order. */
export const LINK_FIELDS = [
  { key: "copyUrl", label: "Link do copy" },
  { key: "kvUrl", label: "Link do KV" },
  { key: "creativeUrl", label: "Link do criativo" },
  { key: "landingPageUrl", label: "Link da LP/site" },
] as const;

export type LinkFieldKey = (typeof LINK_FIELDS)[number]["key"];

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

export const SEVERITY_LABELS: Record<AgentAlertSeverity, string> = {
  critical: "Crítico",
  warning: "Atenção",
  info: "Informativo",
};

/** StatusDot variant of each alert severity (drawn beside Text, never a Badge per row). */
export const SEVERITY_DOT_VARIANT: Record<AgentAlertSeverity, "error" | "warning" | "accent"> = {
  critical: "error",
  warning: "warning",
  info: "accent",
};

/** "Falha na coleta" state copy from the prototype, shared by the alerts view and the Companion. */
export const COLLECTION_FAILED_TITLE = "Falha na coleta";
export const COLLECTION_FAILED_DESCRIPTION =
  "A última rodada falhou e os dados podem estar desatualizados. Confira se o worker está no ar e avise o responsável.";

export const ALERT_STATE_LABELS: Record<AgentAlertState, string> = {
  open: "Aberto",
  acknowledged: "Visto",
  resolved: "Resolvido",
};

export const PLATFORM_LABELS: Record<AdPlatform, string> = {
  meta: "Meta Ads",
  google: "Google Ads",
};

export const ALERT_STATE_OPTIONS = [
  { value: "all", label: "Todos os estados" },
  ...AGENT_ALERT_STATES.map((value) => ({ value, label: ALERT_STATE_LABELS[value] })),
];

export function isAlertState(value: string | null): value is AgentAlertState {
  return value !== null && (AGENT_ALERT_STATES as readonly string[]).includes(value);
}

/** "agora mesmo", "há 5 min", "há 3 h", "há 4 d": coarse on purpose, so server and client agree. */
export function timeAgo(from: Date, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - from.getTime()) / 60000));
  if (minutes < 1) return "agora mesmo";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  return `há ${Math.floor(hours / 24)} d`;
}

export function isActivityArea(value: string | null): value is ActivityArea {
  return value !== null && (ACTIVITY_AREAS as readonly string[]).includes(value);
}

const countFormat = new Intl.NumberFormat("pt-BR");

/** Formats an integer count in pt-BR locale ("3.730"). */
export function formatCount(value: number): string {
  return countFormat.format(value);
}

/** "1 tarefa" / "3 tarefas" */
export function plural(count: number, singular: string, pluralForm: string): string {
  return `${formatCount(count)} ${count === 1 ? singular : pluralForm}`;
}

/** SLA target in minutes as people read it: "45 min", "4 h", "1 h 30 min". */
export function formatSla(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

// ---- Activity history ("Atividade" section of the task editor) ----

const EVENT_FIELD_LABELS: Record<string, string> = {
  title: "Título",
  description: "Descrição",
  priority: "Prioridade",
  source: "Origem",
  activityType: "Tipo de atividade",
  copyUrl: "Link do copy",
  kvUrl: "Link do KV",
  creativeUrl: "Link do criativo",
  landingPageUrl: "Link da LP/site",
};

/** Who did it: the author's name, or the system/agent label. */
export function eventActorLabel(event: Pick<TaskEventWithAuthor, "actorType" | "actorLabel" | "author">): string {
  if (event.actorType === "user") return event.author?.name ?? event.author?.email ?? "Usuário";
  return event.actorLabel ?? (event.actorType === "agent" ? "Agente" : "Sistema");
}

function statusName(value: unknown): string {
  return typeof value === "string" && isTaskStatus(value) ? STATUS_LABELS[value] : String(value);
}

function dueName(value: unknown, today: string): string {
  if (value === null || value === undefined) return "sem prazo";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : formatDay(date, today);
}

/** What happened, in one line: the event kind plus its from/to. Unknown payloads fall back to plain text. */
export function eventDescription(
  event: Pick<TaskEventWithAuthor, "kind" | "from" | "to">,
  today: string,
): string {
  switch (event.kind) {
    case "created":
      return "Tarefa criada";
    case "status_changed":
      return `Status: ${statusName(event.from)} → ${statusName(event.to)}`;
    case "status_reverted":
      return `Status revertido: ${statusName(event.from)} → ${statusName(event.to)}`;
    case "assignee_changed":
      return "Responsável alterado";
    case "due_changed":
      return `Prazo: ${dueName(event.from, today)} → ${dueName(event.to, today)}`;
    case "moved": {
      const from = (event.from ?? {}) as Record<string, unknown>;
      const to = (event.to ?? {}) as Record<string, unknown>;
      const parts: string[] = [];
      if (from.clientId !== to.clientId) parts.push("cliente");
      if (from.workstreamId !== to.workstreamId) parts.push("frente");
      if (from.parentId !== to.parentId) parts.push("tarefa mãe");
      return parts.length > 0 ? `Movida (${parts.join(", ")})` : "Movida";
    }
    case "field_changed": {
      const field = ((event.to ?? {}) as Record<string, unknown>).field;
      const label = typeof field === "string" ? (EVENT_FIELD_LABELS[field] ?? field) : "?";
      return `${label} alterado`;
    }
    case "archived":
      return "Arquivada";
    case "client_chased":
      return "Cobrança registrada";
    case "client_chase_reverted":
      return "Cobrança desfeita";
  }
}
