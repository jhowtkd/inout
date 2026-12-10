import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  ACTIVITY_AREAS,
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
    createdAt: createdAt(),
  },
  (table) => [index("task_events_task_id_created_at_idx").on(table.taskId, table.createdAt)],
);
