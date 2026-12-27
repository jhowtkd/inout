// One line on purpose: the enum-sharing test rejects any other line mentioning @/db/.
import type { activityTypes, adAccountBalance, adAccountBudgets, adAccountDaily, adAccounts, agentAlerts, agentRunRequests, agentRuns, clients, taskEvents, tasks, users, workstreams } from "@/db/schema";
import { isOpenStatus } from "./transitions";
import {
  ACTIVITY_AREAS,
  AD_PLATFORMS,
  AGENT_ALERT_KINDS,
  AGENT_ALERT_SEVERITIES,
  AGENT_ALERT_STATES,
  AGENT_NAMES,
  AGENT_RUN_REQUEST_STATUSES,
  AGENT_RUN_STATUSES,
  AGENT_RUN_TRIGGERS,
  CLIENT_CHANNELS,
  CLIENT_HEALTH_STATUSES,
  TASK_EVENT_ACTORS,
  TASK_EVENT_KINDS,
  TASK_PRIORITIES,
  TASK_SOURCES,
  TASK_STATUSES,
  USER_ROLES,
} from "./enums";

export {
  ACTIVITY_AREAS,
  AD_PLATFORMS,
  AGENT_ALERT_KINDS,
  AGENT_ALERT_SEVERITIES,
  AGENT_ALERT_STATES,
  AGENT_NAMES,
  AGENT_RUN_REQUEST_STATUSES,
  AGENT_RUN_STATUSES,
  AGENT_RUN_TRIGGERS,
  CLIENT_CHANNELS,
  CLIENT_HEALTH_STATUSES,
  TASK_EVENT_ACTORS,
  TASK_EVENT_KINDS,
  TASK_PRIORITIES,
  TASK_SOURCES,
  TASK_STATUSES,
  USER_ROLES,
};

export type ClientChannel = (typeof CLIENT_CHANNELS)[number];
export type ClientHealthStatus = (typeof CLIENT_HEALTH_STATUSES)[number];
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export type TaskSource = (typeof TASK_SOURCES)[number];
export type UserRole = (typeof USER_ROLES)[number];
export type ActivityArea = (typeof ACTIVITY_AREAS)[number];
export type TaskEventActor = (typeof TASK_EVENT_ACTORS)[number];
export type TaskEventKind = (typeof TASK_EVENT_KINDS)[number];
export type AdPlatform = (typeof AD_PLATFORMS)[number];
export type AgentName = (typeof AGENT_NAMES)[number];
export type AgentRunStatus = (typeof AGENT_RUN_STATUSES)[number];
export type AgentRunTrigger = (typeof AGENT_RUN_TRIGGERS)[number];
export type AgentRunRequestStatus = (typeof AGENT_RUN_REQUEST_STATUSES)[number];
export type AgentAlertKind = (typeof AGENT_ALERT_KINDS)[number];
export type AgentAlertSeverity = (typeof AGENT_ALERT_SEVERITIES)[number];
export type AgentAlertState = (typeof AGENT_ALERT_STATES)[number];

export type Client = typeof clients.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type ActivityType = typeof activityTypes.$inferSelect;
export type Workstream = typeof workstreams.$inferSelect;
export type TaskEvent = typeof taskEvents.$inferSelect;
export type User = typeof users.$inferSelect;
export type AdAccount = typeof adAccounts.$inferSelect;
export type AdAccountBudget = typeof adAccountBudgets.$inferSelect;

/** An ad account with its planned budgets by month ("YYYY-MM"), oldest first. */
export interface AdAccountWithBudgets extends AdAccount {
  budgets: AdAccountBudget[];
}

/** One account row of the director summary: month spend through yesterday, budget and expected pace. */
export interface DirectorAccountRow {
  accountId: string;
  accountName: string;
  clientId: string;
  clientName: string;
  clientSlug: string;
  platform: AdPlatform;
  /** Spend in cents from the month start through yesterday; null when there is no stored data. */
  spendCents: number | null;
  /** Last day with stored data in the month, YYYY-MM-DD; null when there is none. */
  asOf: string | null;
  /** Planned budget of the month in cents; null when the budget is to be defined. */
  budgetCents: number | null;
  /** Expected spend through yesterday (budget × elapsed days ÷ month days); null when not computable. */
  expectedCents: number | null;
  paceTolerancePct: number;
  paceMinDiffCents: number;
}

/** Snapshot the director summary table shows, built from the accounts and daily spend. */
export interface DirectorSummaryData {
  /** "YYYY-MM" of the month shown. */
  month: string;
  /** Last day of data, "yesterday"; null on the first day of the month. */
  through: string | null;
  /** Fully elapsed days before today (0 on the first day of the month). */
  elapsedDays: number;
  monthDays: number;
  accounts: DirectorAccountRow[];
}

export type AdAccountDaily = typeof adAccountDaily.$inferSelect;
export type AdAccountBalance = typeof adAccountBalance.$inferSelect;
export type AgentRun = typeof agentRuns.$inferSelect;
export type AgentAlert = typeof agentAlerts.$inferSelect;
export type AgentRunRequest = typeof agentRunRequests.$inferSelect;

/** A run request with the round that answered it, when there is one. */
export interface AgentRunRequestWithRun extends AgentRunRequest {
  run: AgentRun | null;
}

/** A client with the counters shown in the workspace. */
export interface ClientSummary extends Client {
  openTaskCount: number;
  /** Open top-level tasks only; matches the task list groups. */
  openRootTaskCount?: number;
  totalTaskCount: number;
  connectedAdAccountCount: number;
}

/** Somebody a task may belong to, as the browser gets them (listPeople). */
export interface Person {
  id: string;
  name: string | null;
  /** Only where the name is missing or repeated. */
  email?: string;
}

/**
 * An event with its author resolved: null for system and agent actors, which carry a label instead.
 */
export interface TaskEventWithAuthor extends TaskEvent {
  author: Pick<User, "name" | "email"> | null;
}

/**
 * A task as the work area shows it: its client, type and front, its children (two levels at most) and
 * the derived status for umbrella tasks. Reads leave `events` empty on purpose (the list would otherwise
 * load the whole history); the editor loads one task's activity on demand with listTaskEvents.
 */
export interface TaskWithDetails extends Task {
  lastChase?: { at: Date; by: string } | null;
  client: Pick<Client, "id" | "name" | "slug" | "healthStatus">;
  activityType: Pick<ActivityType, "id" | "name" | "area" | "skipsInternalReview" | "isUmbrella"> | null;
  workstream: Pick<Workstream, "id" | "name"> | null;
  children: TaskWithDetails[];
  /**
   * The status the interface shows for an umbrella task, derived from its children at read time and never
   * stored: done when every child is done, otherwise the least advanced child status. Null for other tasks.
   */
  derivedStatus: TaskStatus | null;
  events: TaskEventWithAuthor[];
  /**
   * The top-level task this one sits under (itself excluded): set by the read projections so a subtask
   * opened on its own can link back to its principal. Null or absent on a top-level task.
   */
  rootTask?: { id: string; code: string; title: string } | null;
}

/** Editor-only fields omitted from the workspace list projection and loaded on demand via getTask. */
export type TaskEditorOnlyField =
  | "description"
  | "copyUrl"
  | "kvUrl"
  | "creativeUrl"
  | "landingPageUrl"
  | "externalRef"
  | "externalSyncedAt";

/** Lean task row shipped to the workspace list (two child levels, no description, links, or events). */
export interface TaskListItem extends Omit<TaskWithDetails, TaskEditorOnlyField | "children" | "events"> {
  children: TaskListItem[];
  detailsLoaded: false;
  /** With a list search on: this task itself matches, and not only something below it. */
  isSearchMatch?: boolean;
}

/** Task accepted by the workspace list: lean rows from the page, or full TaskWithDetails (e.g. in tests). */
export type WorkspaceTask = TaskWithDetails | TaskListItem;

export type TaskStatusCounts = Record<TaskStatus, number>;

export interface WorkspaceTaskGroups {
  tasks: TaskListItem[];
  statusCounts: TaskStatusCounts;
}

export interface TaskGroupPage {
  tasks: TaskListItem[];
  hasMore: boolean;
}

/** Due buckets of the workspace list, in display order. "done" is the collapsed group at the end. */
export const TASK_DUE_GROUPS = ["late", "today", "week", "later", "no_due", "done"] as const;
export type TaskDueGroup = (typeof TASK_DUE_GROUPS)[number];
export type TaskDueCounts = Record<TaskDueGroup, number>;

export interface WorkspaceTaskDueGroups {
  tasks: TaskListItem[];
  dueCounts: TaskDueCounts;
  /** Same filtered totals as the status grouping, so the header subtitle stays accurate in either view. */
  statusCounts: TaskStatusCounts;
}

export interface TaskDueGroupPageInput {
  clientId?: string;
  workstreamId?: string;
  search?: string;
  status?: TaskStatus;
  group: TaskDueGroup;
  limit?: number;
  offset?: number;
}

/** One task row of the command palette search: code or title, children included, read-only. */
export interface TaskSearchHit {
  id: string;
  code: string;
  title: string;
  clientName: string;
  status: TaskStatus;
}

export const TASK_GROUP_PAGE_SIZE = 50;

export interface TaskGroupPageInput {
  clientId?: string;
  workstreamId?: string;
  search?: string;
  status: TaskStatus;
  limit?: number;
  offset?: number;
}

export function hasTaskDetails(task: WorkspaceTask): task is TaskWithDetails {
  return !("detailsLoaded" in task) || task.detailsLoaded !== false;
}

/** Statuses counted as open (not finished) everywhere: side navigation counters and the Companion panel. */
export const OPEN_TASK_STATUSES: readonly TaskStatus[] = TASK_STATUSES.filter(isOpenStatus);

/** Stages where the next move is the client's. The only definition of "com o cliente": every other open stage is with the agency. */
export const CLIENT_WAITING_STATUSES: readonly TaskStatus[] = ["client_review", "awaiting_client"];

/** Stages of a task somebody already started and that is not done yet: from "Fazendo" on. */
export const UNDERWAY_STATUSES: readonly TaskStatus[] = TASK_STATUSES.slice(TASK_STATUSES.indexOf("in_progress")).filter(isOpenStatus);

/** Whether a task is with the client, by the status it shows (an umbrella task shows a derived one). */
export function isWithClient(status: TaskStatus): boolean {
  return CLIENT_WAITING_STATUSES.includes(status);
}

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
  /** Open top-level tasks across active clients. */
  openRootTaskCount?: number;
  warnings: CompanionDeadlineWarning[];
  warningCount: number;
}

export const DEADLINE_WARNINGS_PAGE_SIZE = 20;
export const DEADLINE_WARNING_FILTERS = ["all", "overdue", "today"] as const;
export type DeadlineWarningFilter = (typeof DEADLINE_WARNING_FILTERS)[number];

export interface DeadlineWarningsPage {
  warnings: CompanionDeadlineWarning[];
  total: number;
  hasMore: boolean;
}

export interface DeadlineWarningsPageInput {
  filter?: DeadlineWarningFilter;
  limit?: number;
  offset?: number;
}

/** Who a task change is attributed to in the activity history. */
export type TaskActor =
  | { type: "user"; userId: string }
  | { type: "system"; label?: string }
  | { type: "agent"; label?: string };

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
  clientId?: string;
  title: string;
  description?: string | null;
  /** Creation validates this but never honors it (always not_started); update moves the task through it. */
  status?: TaskStatus;
  priority?: TaskPriority;
  source?: TaskSource;
  dueAt?: Date | string | null;
  assigneeId?: string | null;
  activityTypeId?: string | null;
  workstreamId?: string | null;
  /** When given, the client and the front are inherited from the parent. */
  parentId?: string | null;
  copyUrl?: string | null;
  kvUrl?: string | null;
  creativeUrl?: string | null;
  landingPageUrl?: string | null;
}

export type UpdateTaskInput = Partial<CreateTaskInput>;

export interface TaskFilter {
  clientId?: string;
  /** One status or several; omitted means every status. */
  status?: TaskStatus | TaskStatus[];
  /** Case-insensitive substring over title, description and code (IN-101). */
  search?: string;
  workstreamId?: string;
  /**
   * Children of one parent. Omitted (and null) means top-level tasks only: the main list never shows
   * children; each task carries its own in `children`.
   */
  parentId?: string | null;
  /** Tasks of archived clients are hidden unless this is true. */
  includeArchivedClients?: boolean;
}

export interface CreateAdAccountInput {
  clientId: string;
  platform: AdPlatform;
  /** The account id on the platform (digits only). */
  externalAccountId: string;
  name: string;
  /** Slug of the Nekt source the account is read from; null or omitted leaves the account without one. */
  nektSourceSlug?: string | null;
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
  /** Slug of the Nekt source; null clears it (an active account without a source is not collected). */
  nektSourceSlug?: string | null;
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
  /** Code of the corrective task already linked to the alert, when it still exists. */
  createdTaskCode?: string | null;
}

export interface AgentAlertFilter {
  state?: AgentAlertState | AgentAlertState[];
}

/** Who is looking at the priority queue: the scope depends on it, like the daily overview. */
export interface PriorityViewer {
  userId: string;
  isAdmin: boolean;
}

/** Why an item is in the priority queue. The interface turns each one into a short phrase. */
export const PRIORITY_REASONS = [
  "overdue",
  "due_today",
  "urgent",
  "high",
  "client_critical_alert",
  "client_warning_alert",
  "from_agent",
  "awaiting_client",
  "alert_without_task",
] as const;
export type PriorityReason = (typeof PRIORITY_REASONS)[number];

export interface PriorityTaskItem {
  kind: "task";
  score: number;
  reasons: PriorityReason[];
  task: {
    id: string;
    code: string;
    title: string;
    status: TaskStatus;
    priority: TaskPriority;
    dueAt: Date | null;
    clientName: string;
    clientSlug: string;
    /** Code and title of the top-level task a child sits under; null when the task is top-level itself. */
    rootCode: string | null;
    rootTitle: string | null;
  };
}

export interface PriorityAlertItem {
  kind: "alert";
  score: number;
  reasons: PriorityReason[];
  alert: {
    id: string;
    title: string;
    severity: AgentAlertSeverity;
    /** Null for an alert that belongs to no client (a missed round, a missing key). */
    clientId: string | null;
    clientName: string | null;
    clientSlug: string | null;
  };
}

export type PriorityItem = PriorityTaskItem | PriorityAlertItem;

export interface CreateActivityTypeInput {
  name: string;
  area: ActivityArea;
  skipsInternalReview?: boolean;
  isUmbrella?: boolean;
}

export interface UpdateActivityTypeInput {
  name?: string;
  area?: ActivityArea;
  skipsInternalReview?: boolean;
  isUmbrella?: boolean;
  position?: number;
  archived?: boolean;
}

export interface ListActivityTypesOptions {
  includeArchived?: boolean;
}

export interface CreateWorkstreamInput {
  clientId: string;
  name: string;
}

export interface UpdateWorkstreamInput {
  name?: string;
  archived?: boolean;
}

export interface ListWorkstreamsOptions {
  includeArchived?: boolean;
}

/** Age slices of the overdue tasks, as they travel in the address (?atraso=). */
export const OVERDUE_SLICES = ["todas", "ate7", "8a30", "mais30"] as const;
export type OverdueSlice = (typeof OVERDUE_SLICES)[number];

/** Forgotten: with the agency, never started, and late by more than this many days. */
export const STALLED_AFTER_DAYS = 180;
/** How late a task is, as a filter of Tarefas (?faixa=): the age slices, and the forgotten ones ("Paradas há muito tempo"). */
export const LATE_BANDS = ["ate7", "8a30", "mais30", "paradas"] as const;
export type LateBand = (typeof LATE_BANDS)[number];

/** Who an overdue task waits on: the agency, or the client (CLIENT_WAITING_STATUSES). */
export const OVERDUE_HOLDERS = ["agency", "client"] as const;
export type OverdueHolder = (typeof OVERDUE_HOLDERS)[number];

/** One line of the list behind a number: a task or subtask, with the task it sits under. */
export interface TaskLine {
  id: string;
  code: string;
  title: string;
  status: TaskStatus;
  clientName: string;
  dueAt: Date | null;
  parentTitle: string | null;
  /** The top-level task, when it is not the one right above. */
  rootTitle: string | null;
}

/** A line of the overdue list (?atraso=): it always has a deadline. */
export interface OverdueTask extends TaskLine {
  dueAt: Date;
}

/** Counts of the "Hoje" view. Overdue tasks split by how many calendar days (São Paulo) they are late. */
export interface TodayCounts {
  /** Late by 1 to 7 days. */
  upToWeek: number;
  /** Late by 8 to 30 days. */
  upToMonth: number;
  /** Late by more than 30 days. */
  older: number;
  /** Every overdue task: the sum of the three ages. */
  overdue: number;
  /** Open tasks due from today through the coming Sunday. */
  dueByWeekEnd: number;
  /** Open agent alerts, and how many of them are critical. */
  alerts: number;
  criticalAlerts: number;
}

export interface TodayClientRow extends TodayCounts {
  clientId: string;
  clientName: string;
  clientSlug: string;
}

export interface TodayRecentTask {
  id: string;
  code: string;
  title: string;
  clientName: string;
  dueAt: Date;
}

export interface TodayOverview {
  /** The day the numbers refer to, in São Paulo (YYYY-MM-DD). */
  today: string;
  /** True for an admin (every active client); false when the numbers are the viewer's own. */
  isAgencyWide: boolean;
  totals: TodayCounts;
  /** The clients with most overdue tasks, at most TODAY_TOP_CLIENTS. */
  clients: TodayClientRow[];
  /** Everything from the remaining clients added up; null when the list above holds them all. */
  others: (TodayCounts & { clientCount: number }) | null;
  /** Open alerts that belong to no client (admin only); they are part of the totals. */
  withoutClient: TodayCounts | null;
  /** The latest misses (late by up to 7 days), newest first. */
  recent: TodayRecentTask[];
}

/**
 * The groups every open task falls in, exactly one each: with the client (any deadline) or, with the agency,
 * late, due from today on, or without a deadline.
 */
export const TASK_COUNT_GROUPS = ["overdue", "upcoming", "undated", "with_client"] as const;
export type TaskCountGroup = (typeof TASK_COUNT_GROUPS)[number];

/** From this many deadlines on, "Hoje" is a full day and suggests only what is due today. */
export const FULL_DAY_DEADLINES = 4;

/** Whether a text is a day that exists, as "YYYY-MM-DD". */
export function isDayKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
}

/** What the list behind a number of "Hoje" shows: a group, or a day of the week. */
export interface TaskListSlice {
  group?: TaskCountGroup;
  /** Tasks with the agency due on this day (YYYY-MM-DD, São Paulo). */
  day?: string;
  /** Codes left out: the tasks "Hoje" already shows. */
  except?: readonly string[];
}

/** The day of whoever is looking. Deadlines count only what is with the agency. */
export interface TodayAgenda {
  /** The day the numbers refer to, in São Paulo (YYYY-MM-DD). */
  today: string;
  /** True for an admin (every active client); false when it is the viewer's own work. */
  isAgencyWide: boolean;
  /** Monday to Sunday of the week of `today`, with the open deadlines of each day. */
  week: { day: string; count: number }[];
  /** The first deadline after today. */
  next: { day: string; title: string; clientName: string } | null;
  /** What to start by: at most three, from the priority queue without the alerts. */
  tasks: PriorityTaskItem[];
  /** What is left in each group, and due today, once `tasks` are taken out. */
  rest: Record<TaskCountGroup | "today", number>;
  /** Every open task in scope, `tasks` included. */
  total: number;
}

/** The open alert that matters most to whoever is looking. */
export interface WorstAlert {
  id: string;
  title: string;
  severity: AgentAlertSeverity;
  /** Null for an alert that belongs to no client. */
  clientName: string | null;
}

/** Alerts of one kind resolved on the same day, as one line of the alerts view. */
export interface ResolvedAlertLine {
  /** The last one resolved, which stands for the line when it is alone. */
  alert: AgentAlertListItem;
  count: number;
  /** Distinct accounts among them; an alert of no account counts in none. */
  accounts: number;
  /** Every client in the line, by name. */
  clientNames: string[];
}

/** The last resolved alerts, and how many there are in all. */
export interface ResolvedAlerts {
  total: number;
  lines: ResolvedAlertLine[];
}

/** Overdue tasks by who holds them: the two add up to `overdue` of the "Hoje" view. */
export interface OverdueSplit {
  withAgency: number;
  withClient: number;
}

export interface TaskGroupCounts {
  groups: Record<TaskCountGroup, number>;
  /** Every open task in scope: the sum of the groups. */
  total: number;
  overdue: OverdueSplit;
}

/** Lines of a group before "Mostrar mais", which then adds TASK_GROUP_PAGE_SIZE at a time. */
export const TASK_GROUP_FIRST_SIZE = 6;
/** Late urgent tasks kept on top of the late group. */
export const URGENT_ON_TOP = 3;

export interface TaskGroupListInput {
  /** The group asked for; without one, the first that has tasks. */
  group?: TaskCountGroup;
  clientId?: string;
  workstreamId?: string;
  status?: TaskStatus;
  search?: string | null;
  /** Only what is this late, whoever holds it; "paradas" is only ever with the agency. */
  late?: LateBand;
  /** How many lines to bring, always from the first one. */
  shown?: number;
}

/** One group of Tarefas with the count of all four, read together: they always speak of the same day and data. */
export interface TaskGroupList {
  /** The day the counts and the lines refer to, in São Paulo (YYYY-MM-DD). */
  today: string;
  counts: Record<TaskCountGroup, number>;
  group: TaskCountGroup;
  lines: TaskLine[];
  /** How many of the first lines are the urgent ones kept on top; zero outside the late group. */
  urgentOnTop: number;
  /** How many tasks the "paradas" band would leave, with the other filters as they are. */
  stalled: number;
}

export interface ClientOverdueSplit extends OverdueSplit {
  clientId: string;
  clientName: string;
  clientSlug: string;
  /** The ones late by more than 30 days, whoever holds them. */
  older: number;
  /** Oldest deadline among the overdue tasks that are with the client; null when there is none. */
  oldestDueWithClient: Date | null;
}

/** How far ahead a deadline puts a client in "Por onde começar", counting from today. */
export const CLIENT_DEADLINE_DAYS = 7;
/** How many clients each block of "Clientes" names. */
export const CLIENT_BLOCK_SIZE = 3;

/** Why a client is in "Por onde começar": its open alerts, worst first, or one task and its deadline. */
export type ClientReason =
  | { kind: "alert"; alerts: AgentAlertListItem[] }
  | { kind: "due_soon" | "urgent_late"; title: string; dueAt: Date };

export interface ClientToStart {
  clientId: string;
  clientName: string;
  clientSlug: string;
  reason: ClientReason;
}

/** A client with late tasks that wait on its answer. */
export interface ClientWaiting {
  clientId: string;
  clientName: string;
  clientSlug: string;
  taskCount: number;
  oldestDue: Date;
}

export interface ClientListRow {
  id: string;
  name: string;
  slug: string;
  /** Open tasks in the scope of the viewer; null for an archived client, whose tasks are not counted. */
  openTasks: number | null;
  archivedAt: Date | null;
}

/** The screen "Clientes" for whoever is looking. */
export interface ClientsOverview {
  /** The day the rules refer to, in São Paulo (YYYY-MM-DD). */
  today: string;
  /** True for an admin; false when the blocks and the numbers are the viewer's own. */
  isAgencyWide: boolean;
  start: ClientToStart[];
  /** The ones that hold most late tasks, without the ones in `start`. */
  waiting: ClientWaiting[];
  /** The same ranking with everyone in it, for what the agent says. */
  mostWaiting: ClientWaiting[];
  /** Every late task with a client, of all of them. */
  waitingTasks: number;
  /** Every client whoever is looking, by name: the active ones, then the archived ones. */
  clients: ClientListRow[];
}

export type OverdueClient = OverdueSplit & Pick<TodayClientRow, "clientId" | "clientName" | "clientSlug">;

/** The page of a client that is active. The tasks and alerts are those of whoever is looking. */
export interface ActiveClientPage {
  state: "active";
  clientId: string;
  name: string;
  /** The day the numbers refer to, in São Paulo (YYYY-MM-DD). */
  today: string;
  /** True for an admin; false when the numbers are the viewer's own. */
  isAgencyWide: boolean;
  openTasks: number;
  /** Its two parts add up to every late task of the client. */
  overdue: OverdueSplit;
  /** Open alerts of the client, worst first and then the oldest. */
  alerts: AgentAlertListItem[];
  /** The first task of the priority queue that is with the agency, and who has it (null: nobody). */
  nextTask: (PriorityTaskItem & { assignee: { isViewer: boolean; name: string | null } | null }) | null;
  /** The topic with most tasks waiting on the client; on a tie, the oldest. */
  topic: CollectionTopic | null;
  /** The topic waiting for the longest, which may be the same one. */
  oldestTopic: CollectionTopic | null;
  topicCount: number;
}

/** What the address of a client opens: its page or, without an active client, why there is none. */
export type ClientPage = ActiveClientPage | { state: "archived"; name: string; archivedAt: Date } | { state: "missing" };

/** The overdue block of Diretoria: how long, with whom and of which client. Each part adds up to the total of "Hoje". */
export interface DirectorOverdue {
  /** True for an admin (every active client); false when the numbers are the viewer's own. */
  isAgencyWide: boolean;
  /** Every open task in the same scope, late or not. */
  openTasks: number;
  ages: Pick<TodayCounts, "upToWeek" | "upToMonth" | "older">;
  totals: OverdueSplit;
  /** The clients the table of "Hoje" names, without the ones that have nothing late. */
  clients: OverdueClient[];
  /** The remaining clients with late tasks added up; null when there are none. */
  others: (OverdueSplit & { clientCount: number }) | null;
  /** Among the clients where at least half of the late tasks wait on them, the one with most late tasks. */
  waitingClient: OverdueClient | null;
  /** Among the clients where everything late is over 30 days late, the one with most; never `waitingClient` again. */
  longOverdueClient: OverdueClient | null;
}

/** How the topics can be sorted: more tasks first (the initial suggestion is its first three) or oldest first. */
export const TOPIC_ORDERS = ["most_tasks", "oldest"] as const;
export type TopicOrder = (typeof TOPIC_ORDERS)[number];

/** A top-level task that has, in itself or below it, at least one task that is overdue and with the client. */
export interface CollectionTopic {
  /** Only requested by the message screen. Up to three distinct activity types or untyped task titles. */
  items?: string[];
  taskIds?: string[];
  chasedByToday?: string;
  /** The top-level task. */
  id: string;
  code: string;
  title: string;
  clientId: string;
  clientName: string;
  clientSlug: string;
  /** The overdue tasks with the client: the top-level task itself, its children and its grandchildren. */
  taskCount: number;
  /** Oldest deadline among those tasks. */
  oldestDue: Date;
}

/** Where a chase was prepared to be sent. The app never sends it. */
export const CHASE_CHANNELS = ["whatsapp", "email"] as const;
export type ChaseChannel = (typeof CHASE_CHANNELS)[number];

/** Whether a topic or a task was already chased today, and its latest chase that was not undone. */
export interface ChaseStatus {
  /** The topic (top-level task) or the task asked about. */
  id: string;
  /** The latest chase is of today in America/Sao_Paulo. */
  chasedToday: boolean;
  /** `author` is null when the account of who chased no longer exists. */
  last: { at: Date; channel: ChaseChannel; author: Pick<User, "name" | "email"> | null } | null;
}

/** What a recorded chase answers. `eventIds` is what undoing it takes. */
export interface RegisteredChase {
  eventIds: string[];
  topics: ChaseStatus[];
}
