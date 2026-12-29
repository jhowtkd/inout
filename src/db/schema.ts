import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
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
} from "@/data/enums";

export const clientChannel = pgEnum("client_channel", CLIENT_CHANNELS);
export const clientHealthStatus = pgEnum("client_health_status", CLIENT_HEALTH_STATUSES);
export const taskStatus = pgEnum("task_status", TASK_STATUSES);
export const taskPriority = pgEnum("task_priority", TASK_PRIORITIES);
export const taskSource = pgEnum("task_source", TASK_SOURCES);
export const userRole = pgEnum("user_role", USER_ROLES);
export const activityArea = pgEnum("activity_area", ACTIVITY_AREAS);
export const taskEventActor = pgEnum("task_event_actor", TASK_EVENT_ACTORS);
export const taskEventKind = pgEnum("task_event_kind", TASK_EVENT_KINDS);
export const adPlatform = pgEnum("ad_platform", AD_PLATFORMS);
export const agentName = pgEnum("agent_name", AGENT_NAMES);
export const agentRunStatus = pgEnum("agent_run_status", AGENT_RUN_STATUSES);
export const agentRunTrigger = pgEnum("agent_run_trigger", AGENT_RUN_TRIGGERS);
export const agentRunRequestStatus = pgEnum("agent_run_request_status", AGENT_RUN_REQUEST_STATUSES);
export const agentAlertKind = pgEnum("agent_alert_kind", AGENT_ALERT_KINDS);
export const agentAlertSeverity = pgEnum("agent_alert_severity", AGENT_ALERT_SEVERITIES);
export const agentAlertState = pgEnum("agent_alert_state", AGENT_ALERT_STATES);

/**
 * A timestamptz read back exactly, including years below 0100. Drizzle hands this column the raw text
 * from Postgres ("0099-12-01 12:00:00+00"), and the plain timestamp mapping would run `new Date` on that
 * text, which reads year 0099 as 1999. Turning the text into ISO first keeps the four-digit year, so the
 * deadline written is the deadline returned. Only the user-entered deadline needs this: every other
 * timestamp is generated now, far above year 0100.
 */
export function dateFromDbText(value: string): Date {
  const trimmed = value.trim();
  // Postgres can write the offset with seconds (historical zones, e.g. "-03:06:28"). JavaScript
  // accepts only HH:MM, so those seconds are captured here and applied after parsing instead of
  // being dropped: dropping them would shift the instant by that many seconds.
  const offset = trimmed.match(/([+-])\d{2}(?::\d{2}(?::(\d{2}))?)?$/);
  const offsetSeconds = offset?.[2] === undefined ? 0 : Number(offset[2]) * (offset?.[1] === "-" ? -1 : 1);
  const iso = trimmed
    .replace(" ", "T")
    .replace(/([+-]\d{2})$/, "$1:00")
    .replace(/([+-]\d{2}):(\d{2}):(\d{2})$/, "$1:$2");
  const parsed = new Date(iso);
  if (offsetSeconds === 0 || Number.isNaN(parsed.getTime())) return parsed;
  return new Date(parsed.getTime() - offsetSeconds * 1000);
}

const exactTimestamptz = customType<{ data: Date; driverData: string }>({
  dataType: () => "timestamp with time zone",
  toDriver: (value) => value.toISOString(),
  fromDriver: (value) => dateFromDbText(value),
});

const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date());

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  // Not unique: Workspace administrators recycle addresses, so the same e-mail may belong to a new
  // Google identity over time; google_sub below is the stable unique key
  email: text("email").notNull(),
  // Google identity, filled on the first Google sign-in; nullable so rows created before sign-in keep working
  googleSub: text("google_sub").unique(),
  name: text("name"),
  avatarUrl: text("avatar_url"),
  role: userRole("role").notNull().default("member"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// Server-side sessions: the cookie holds a high-entropy random token and the database keeps only its hash
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    // Workspace domain confirmed by Google (`hd`) when this session was created; a session only stays valid
    // while it matches the currently configured domain
    domain: text("domain").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const clients = pgTable("clients", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  channel: clientChannel("channel").notNull().default("other"),
  healthStatus: clientHealthStatus("health_status").notNull().default("ok"),
  slaTargetMinutes: integer("sla_target_minutes"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Activity types (Briefing, Design, Copy...): the agency's catalogue of what a task can be. Archived rows
 * leave the selectors but keep the history; rows are never deleted.
 */
export const activityTypes = pgTable(
  "activity_types",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    area: activityArea("area").notNull(),
    skipsInternalReview: boolean("skips_internal_review").notNull().default(false),
    isUmbrella: boolean("is_umbrella").notNull().default(false),
    position: integer("position").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // Names stay unique among the active rows; an archived name may be reused by a new row
    uniqueIndex("activity_types_name_active_unique").on(table.name).where(sql`${table.archivedAt} is null`),
  ],
);

/** Work fronts inside a client (Graduação, Pós-graduação, Institucional...): a task's client comes from its front. */
export const workstreams = pgTable(
  "workstreams",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("workstreams_client_id_idx").on(table.clientId),
    uniqueIndex("workstreams_client_name_active_unique")
      .on(table.clientId, table.name)
      .where(sql`${table.archivedAt} is null`),
  ],
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    // Friendly sequence shown as IN-101, IN-102...; the code is derived by the database so it never drifts
    number: integer("number").generatedAlwaysAsIdentity({ startWith: 101 }).notNull().unique(),
    code: text("code")
      .generatedAlwaysAs(sql`'IN-' || "number"`)
      .notNull(),
    // A client with tasks cannot be deleted: archive it instead (archived_at)
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    // Nullable until sign-in (PR 3) links tasks to the authenticated user
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    // A child inherits the client and the front of its parent; at most two levels below the top task
    parentId: uuid("parent_id").references((): AnyPgColumn => tasks.id, { onDelete: "cascade" }),
    activityTypeId: uuid("activity_type_id").references(() => activityTypes.id, { onDelete: "restrict" }),
    workstreamId: uuid("workstream_id").references(() => workstreams.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    description: text("description"),
    status: taskStatus("status").notNull().default("not_started"),
    priority: taskPriority("priority").notNull().default("normal"),
    source: taskSource("source").notNull().default("manual"),
    dueAt: exactTimestamptz("due_at"),
    copyUrl: text("copy_url"),
    kvUrl: text("kv_url"),
    creativeUrl: text("creative_url"),
    landingPageUrl: text("landing_page_url"),
    position: integer("position").notNull().default(0),
    // The id of the task in the system it was imported from (today only the ClickUp Task ID); null for a task made
    // in the Hub. Unique when filled: it is what lets the same export be imported again without duplicates.
    externalRef: text("external_ref"),
    // When the import last wrote this task. updated_at later than this, or an event by anyone but the import, means
    // the task was edited in the Hub since, and the import leaves it alone (src/import/clickup).
    externalSyncedAt: timestamp("external_synced_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("tasks_client_id_idx").on(table.clientId),
    index("tasks_assignee_id_idx").on(table.assigneeId),
    index("tasks_status_position_idx").on(table.status, table.position),
    index("tasks_parent_id_idx").on(table.parentId),
    index("tasks_workstream_id_idx").on(table.workstreamId),
    index("tasks_activity_type_id_idx").on(table.activityTypeId),
    uniqueIndex("tasks_external_ref_unique")
      .on(table.externalRef)
      .where(sql`${table.externalRef} is not null`),
    // Opening the home lists root tasks due before today / up to Sunday; a partial index keeps
    // undated tasks out of the scan.
    index("tasks_due_at_id_idx").on(table.dueAt, table.id).where(sql`${table.dueAt} is not null`),
  ],
);

/**
 * One row per change to a task: who did it, what changed, and when. Status changes always carry from and
 * to, so a later delivery can report the time between creation and closing and the time in each status.
 * Written in the same transaction as the change itself, never on its own.
 */
export const taskEvents = pgTable(
  "task_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    actorType: taskEventActor("actor_type").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    actorLabel: text("actor_label"),
    kind: taskEventKind("kind").notNull(),
    from: jsonb("from").$type<unknown>(),
    to: jsonb("to").$type<unknown>(),
    // The position the task had in the status group before a status change moved it to the end of the new
    // group (top-level tasks only; null for children and older rows). Undoing the advance restores it.
    fromPosition: integer("from_position"),
    createdAt: createdAt(),
  },
  (table) => [index("task_events_task_id_created_at_idx").on(table.taskId, table.createdAt)],
);

// Ad accounts of a client (Meta Ads today, Google Ads later through the same tables). Never deleted:
// deactivating keeps the history while the worker skips the account.
export const adAccounts = pgTable(
  "ad_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    // A client with ad accounts cannot be deleted: archive it instead (archived_at)
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    platform: adPlatform("platform").notNull(),
    // The account id on the platform (Meta act_<id> without the prefix), unique per platform
    externalAccountId: text("external_account_id").notNull(),
    name: text("name").notNull(),
    // Slug of the Nekt source this account is read from (Nekt syncs the Meta account into a lakehouse;
    // the agent never calls Meta directly). Null until someone registers it: an active account without
    // one is not collected and raises a configuration warning. Several accounts may share a source.
    nektSourceSlug: text("nekt_source_slug"),
    // Monthly planned spend in cents; null means "to be defined" and disables the pace alerts
    monthlyBudgetCents: integer("monthly_budget_cents"),
    // Pace alert fires past both: |actual - expected| above this share of the expected...
    paceTolerancePct: integer("pace_tolerance_pct").notNull().default(10),
    // ...and above this absolute difference in cents
    paceMinDiffCents: integer("pace_min_diff_cents").notNull().default(20000),
    isPrepaid: boolean("is_prepaid").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("ad_accounts_platform_external_uniq").on(table.platform, table.externalAccountId),
    index("ad_accounts_client_id_idx").on(table.clientId),
  ],
);

// Planned budget per account and month ("YYYY-MM"): the month closing judges a month against its
// own budget, so registering next month's budget early never rewrites this month's verdict. A
// missing row means "to be defined" for that month. ad_accounts.monthly_budget_cents mirrors the
// current month for display.
export const adAccountBudgets = pgTable(
  "ad_account_budgets",
  {
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    budgetCents: integer("budget_cents").notNull(),
  },
  (table) => [primaryKey({ columns: [table.adAccountId, table.month] })],
);

// One row per account and day with the collected spend. Reimporting the same day overwrites it
// (ON CONFLICT DO UPDATE); a day without spend leaves no row.
export const adAccountDaily = pgTable(
  "ad_account_daily",
  {
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    spendCents: integer("spend_cents").notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    leads: integer("leads"),
    collectedAt: timestamp("collected_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.adAccountId, table.day] })],
);

// Days successfully collected per account, even when the platform reported no rows for them. The
// round backfills from the first of the month on first collection and later fetches everything past
// the last collected day, so outages leave no permanent gap.
export const adAccountCollectedDays = pgTable(
  "ad_account_collected_days",
  {
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    collectedAt: timestamp("collected_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.adAccountId, table.day] })],
);

// Only the latest confirmed count travels from the Nekt worker to the assistant.
export const adAccountActiveAds = pgTable("ad_account_active_ads", {
  adAccountId: uuid("ad_account_id")
    .primaryKey()
    .references(() => adAccounts.id, { onDelete: "cascade" }),
  count: integer("count").notNull(),
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull(),
});

// Last known balance per account (prepaid Meta accounts); overwritten on every collection.
export const adAccountBalance = pgTable("ad_account_balance", {
  adAccountId: uuid("ad_account_id")
    .primaryKey()
    .references(() => adAccounts.id, { onDelete: "cascade" }),
  balanceCents: integer("balance_cents").notNull(),
  collectedAt: timestamp("collected_at", { withTimezone: true }).notNull(),
});

// One row per agent run (the Meta Ads round): when it started and finished, what it read and opened.
export const agentRuns = pgTable(
  "agent_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    agent: agentName("agent").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: agentRunStatus("status").notNull().default("running"),
    // Who started the round: the worker schedule, or a manual CLI run. Manual rounds neither hold
    // the schedule off nor satisfy the watchdog — only the scheduled round of the slot does.
    trigger: agentRunTrigger("trigger").notNull().default("scheduled"),
    accountsRead: integer("accounts_read").notNull().default(0),
    alertsOpened: integer("alerts_opened").notNull().default(0),
    // Short failure note (never a token or a payload)
    error: text("error"),
  },
  (table) => [index("agent_runs_agent_started_idx").on(table.agent, table.startedAt)],
);

// "Rodar agora": an admin asks the worker to run the round as soon as it can. The web only records
// the request; the worker reads pending requests, runs a manual round and links the resulting run.
// At most one live request per agent: two clicks or two admins never queue two rounds.
export const agentRunRequests = pgTable(
  "agent_run_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    agent: agentName("agent").notNull(),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
    status: agentRunRequestStatus("status").notNull().default("pending"),
    // The round that answered the request; null while pending or if the round row is removed
    runId: uuid("run_id").references(() => agentRuns.id, { onDelete: "set null" }),
  },
  (table) => [
    uniqueIndex("agent_run_requests_live_uniq")
      .on(table.agent)
      .where(sql`${table.status} in ('pending', 'running')`),
    index("agent_run_requests_requested_idx").on(table.agent, table.requestedAt),
  ],
);

export interface AgentAlertMetrics {
  monthTotalCents?: number;
  monthlyBudgetCents?: number | null;
  overCents?: number;
  expectedCents?: number;
  diffCents?: number;
  balanceCents?: number;
  neededCents?: number;
  daysWithoutSpend?: number;
  daysElapsed?: number;
  remainingDays?: number;
  collectedAt?: string;
  /** ISO instant the Nekt source finished the sync the alert was drafted from (display only). */
  syncedAt?: string;
  currency?: string;
  currencyAssumed?: boolean;
  failureReason?: string;
  failureDetail?: string;
  /** Only when a silent correction shows a better reading than the last notification. */
  lastNotifiedMetrics?: AgentAlertMetrics;
  [key: string]: unknown;
}

// Preventive alerts opened by the agents. The open alert is unique per dedupe key (account + kind +
// month), so a repeated round updates the same row instead of opening another; acknowledged and
// resolved rows keep their history outside that uniqueness.
export const agentAlerts = pgTable(
  "agent_alerts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    agent: agentName("agent").notNull(),
    // Null for alerts that belong to no client (a missed run, a missing token)
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "restrict" }),
    // Null for alerts that belong to no account (a missed run, a missing token)
    adAccountId: uuid("ad_account_id").references(() => adAccounts.id, { onDelete: "set null" }),
    kind: agentAlertKind("kind").notNull(),
    severity: agentAlertSeverity("severity").notNull(),
    state: agentAlertState("state").notNull().default("open"),
    stateBeforeArchive: agentAlertState("state_before_archive"),
    title: text("title").notNull(),
    // Portuguese text with the numbers, the data source and date, and what to check
    detail: text("detail").notNull(),
    metrics: jsonb("metrics").$type<AgentAlertMetrics>().notNull(),
    // Last day the underlying data covers (usually yesterday); null when there are no data
    dataAsOf: date("data_as_of", { mode: "string" }),
    dedupeKey: text("dedupe_key").notNull(),
    lastNotifiedAt: timestamp("last_notified_at", { withTimezone: true }).defaultNow().notNull(),
    createdTaskId: uuid("created_task_id").references(() => tasks.id, { onDelete: "set null" }),
    acknowledgedBy: uuid("acknowledged_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // A live alert is either open or acknowledged: a second row with the same dedupe key may only
    // exist after the first one was resolved.
    uniqueIndex("agent_alerts_open_dedupe_uniq")
      .on(table.dedupeKey)
      .where(sql`${table.state} <> 'resolved'`),
    index("agent_alerts_client_state_idx").on(table.clientId, table.state),
    // The alerts view pages one state at a time; the open-only workspace query uses it too.
    index("agent_alerts_state_notified_idx").on(table.state, table.lastNotifiedAt),
    index("agent_alerts_ad_account_live_idx").on(table.adAccountId).where(sql`${table.state} <> 'resolved'`),
  ],
);

export const assistantConversations = pgTable(
  "assistant_conversations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (table) => [index("assistant_owner_idx").on(table.userId, table.createdAt)],
);

// One user message and its reply per row. Reserving the question before HTTP also
// counts in-flight and failed requests toward the owner's hourly allowance.
export const assistantMessages = pgTable(
  "assistant_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    conversationId: uuid("conversation_id").notNull().references(() => assistantConversations.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    answer: text("answer"),
    tools: jsonb("tools").$type<{ name: string; arguments: string }[]>().notNull().default([]),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    model: text("model").notNull(),
    durationMs: integer("duration_ms"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (table) => [index("assistant_history_idx").on(table.conversationId, table.createdAt)],
);

export const assistantOverviews = pgTable(
  "assistant_overviews",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    admin: boolean("admin").notNull(),
    scopeHash: text("scope_hash"),
    packet: jsonb("packet").notNull(),
    answer: text("answer").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    model: text("model"),
    durationMs: integer("duration_ms").notNull(),
    error: text("error"),
    generatedAt: timestamp("generated_at", { withTimezone: true }).notNull(),
  },
  table => [primaryKey({ columns: [table.userId, table.day] })],
);

// Refreshes replace the daily snapshot but each reservation counts independently.
export const assistantRefreshes = pgTable(
  "assistant_refreshes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  table => [index("assistant_refresh_owner_idx").on(table.userId, table.createdAt)],
);

export const assistantOverviewLeases = pgTable(
  "assistant_overview_leases",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    token: uuid("token").defaultRandom().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  table => [primaryKey({ columns: [table.userId, table.day] })],
);
