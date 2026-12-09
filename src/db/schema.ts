import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

// The value lists live here so the database enums, the validation and the interface share one source
export const CLIENT_CHANNELS = ["meta_ads", "google_ads", "both", "other"] as const;
export const CLIENT_HEALTH_STATUSES = ["ok", "warning", "critical"] as const;
export const TASK_STATUSES = ["todo", "in_progress", "review", "done"] as const;
export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const SUBTASK_SOURCES = ["manual", "agent"] as const;

export const clientChannel = pgEnum("client_channel", CLIENT_CHANNELS);
export const clientHealthStatus = pgEnum("client_health_status", CLIENT_HEALTH_STATUSES);
export const taskStatus = pgEnum("task_status", TASK_STATUSES);
export const taskPriority = pgEnum("task_priority", TASK_PRIORITIES);
export const subtaskSource = pgEnum("subtask_source", SUBTASK_SOURCES);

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
    title: text("title").notNull(),
    description: text("description"),
    status: taskStatus("status").notNull().default("todo"),
    priority: taskPriority("priority").notNull().default("normal"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("tasks_client_id_idx").on(table.clientId),
    index("tasks_assignee_id_idx").on(table.assigneeId),
    index("tasks_status_position_idx").on(table.status, table.position),
  ],
);

export const subtasks = pgTable(
  "subtasks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    done: boolean("done").notNull().default(false),
    source: subtaskSource("source").notNull().default("manual"),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (table) => [index("subtasks_task_id_position_idx").on(table.taskId, table.position)],
);
