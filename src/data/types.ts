// One line on purpose: the enum-sharing test rejects any other line mentioning @/db/.
import type { adAccountBalance, adAccountBudgets, adAccountDaily, adAccounts, agentAlerts, agentRuns, clients, subtasks, tasks } from "@/db/schema";
import {
  AD_PLATFORMS,
  AGENT_ALERT_KINDS,
  AGENT_ALERT_SEVERITIES,
  AGENT_ALERT_STATES,
  AGENT_NAMES,
  AGENT_RUN_STATUSES,
  AGENT_RUN_TRIGGERS,
  CLIENT_CHANNELS,
  CLIENT_HEALTH_STATUSES,
  SUBTASK_SOURCES,
  TASK_PRIORITIES,
  TASK_STATUSES,
} from "./enums";

export {
  AD_PLATFORMS,
  AGENT_ALERT_KINDS,
  AGENT_ALERT_SEVERITIES,
  AGENT_ALERT_STATES,
  AGENT_NAMES,
  AGENT_RUN_STATUSES,
  AGENT_RUN_TRIGGERS,
  CLIENT_CHANNELS,
  CLIENT_HEALTH_STATUSES,
  SUBTASK_SOURCES,
  TASK_PRIORITIES,
  TASK_STATUSES,
};

export type ClientChannel = (typeof CLIENT_CHANNELS)[number];
export type ClientHealthStatus = (typeof CLIENT_HEALTH_STATUSES)[number];
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export type SubtaskSource = (typeof SUBTASK_SOURCES)[number];
export type AdPlatform = (typeof AD_PLATFORMS)[number];
export type AgentName = (typeof AGENT_NAMES)[number];
export type AgentRunStatus = (typeof AGENT_RUN_STATUSES)[number];
export type AgentRunTrigger = (typeof AGENT_RUN_TRIGGERS)[number];
export type AgentAlertKind = (typeof AGENT_ALERT_KINDS)[number];
export type AgentAlertSeverity = (typeof AGENT_ALERT_SEVERITIES)[number];
export type AgentAlertState = (typeof AGENT_ALERT_STATES)[number];

export type Client = typeof clients.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type Subtask = typeof subtasks.$inferSelect;
export type AdAccount = typeof adAccounts.$inferSelect;
export type AdAccountBudget = typeof adAccountBudgets.$inferSelect;

/** An ad account with its planned budgets by month ("YYYY-MM"), oldest first. */
export interface AdAccountWithBudgets extends AdAccount {
  budgets: AdAccountBudget[];
}
export type AdAccountDaily = typeof adAccountDaily.$inferSelect;
export type AdAccountBalance = typeof adAccountBalance.$inferSelect;
export type AgentRun = typeof agentRuns.$inferSelect;
export type AgentAlert = typeof agentAlerts.$inferSelect;

/** A client with the counters shown in the side navigation. */
export interface ClientSummary extends Client {
  openTaskCount: number;
  totalTaskCount: number;
}

/** A task as the work area shows it: its client and its subtasks in position order. */
export interface TaskWithDetails extends Task {
  client: Pick<Client, "id" | "name" | "slug" | "healthStatus">;
  subtasks: Subtask[];
}

/** Statuses counted as open (not finished) everywhere: side navigation counters and the Companion panel. */
export const OPEN_TASK_STATUSES: readonly TaskStatus[] = ["todo", "in_progress", "review"];

/** One deadline banner of the Companion panel: an overdue open task, or an urgent one due today. */
export interface CompanionDeadlineWarning {
  id: string;
  code: string;
  title: string;
  clientName: string;
  dueAt: Date;
  state: "overdue" | "today";
}

/** Everything the Companion panel shows: the open count, the first warnings and how many warnings exist. */
export interface CompanionSummary {
  openTaskCount: number;
  warnings: CompanionDeadlineWarning[];
  warningCount: number;
}

// ---- Inputs (what the data layer accepts; everything arrives as unknown and is validated) ----

export interface CreateClientInput {
  name: string;
  /** Derived from the name when omitted. */
  slug?: string;
  channel?: ClientChannel;
  healthStatus?: ClientHealthStatus;
  slaTargetMinutes?: number | null;
}

export type UpdateClientInput = Partial<CreateClientInput> & { archived?: boolean };

export interface ListClientsOptions {
  includeArchived?: boolean;
}

export interface CreateTaskInput {
  clientId: string;
  title: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueAt?: Date | string | null;
  assigneeId?: string | null;
}

export type UpdateTaskInput = Partial<CreateTaskInput>;

export interface TaskFilter {
  clientId?: string;
  /** One status or several; omitted means every status. */
  status?: TaskStatus | TaskStatus[];
  /** Case-insensitive substring over title, description and code (IN-101). */
  search?: string;
  /** Tasks of archived clients are hidden unless this is true. */
  includeArchivedClients?: boolean;
}

export interface CreateAdAccountInput {
  clientId: string;
  platform: AdPlatform;
  /** The account id on the platform (digits only). */
  externalAccountId: string;
  name: string;
  /** Planned spend of the current month in cents; null means "to be defined" (no pace alerts). */
  monthlyBudgetCents?: number | null;
  /** Planned spend of next month in cents, registered ahead of the turn; null clears it. */
  nextMonthBudgetCents?: number | null;
  /**
   * The "YYYY-MM" the budget fields refer to (the month on screen when the form opened). When it
   * no longer matches the server's current month, the save is refused instead of landing the old
   * numbers on the new months.
   */
  budgetMonth?: string;
  paceTolerancePct?: number;
  paceMinDiffCents?: number;
  isPrepaid?: boolean;
}

export interface UpdateAdAccountInput {
  name?: string;
  monthlyBudgetCents?: number | null;
  nextMonthBudgetCents?: number | null;
  /** Same month reference as on create: a stale form's budget save is refused, writing nothing. */
  budgetMonth?: string;
  paceTolerancePct?: number;
  paceMinDiffCents?: number;
  isPrepaid?: boolean;
  /** Deactivating keeps the history while the worker skips the account; accounts are never deleted. */
  active?: boolean;
}

/** An alert as the interface lists it: with the client and account names for display. */
export interface AgentAlertListItem extends AgentAlert {
  clientName: string | null;
  clientSlug: string | null;
  accountName: string | null;
}

export interface AgentAlertFilter {
  state?: AgentAlertState | AgentAlertState[];
}

export interface CreateSubtaskInput {
  taskId: string;
  label: string;
  source?: SubtaskSource;
}

export interface UpdateSubtaskInput {
  label?: string;
  done?: boolean;
}
