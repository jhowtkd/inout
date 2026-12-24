import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb, type Database } from "@/db/client";
import { activityTypes, taskEvents, tasks, users } from "@/db/schema";
import { taskEditorVersion } from "@/task-editor-version";
import type { TaskActor, TaskEvent, TaskEventKind, TaskEventWithAuthor } from "./types";
import { InputReader, parseId } from "./validation";

type UserRow = typeof users.$inferSelect;

export function actorColumns(actor: TaskActor | undefined): {
  actorType: TaskEvent["actorType"];
  actorUserId: string | null;
  actorLabel: string | null;
} {
  if (!actor || actor.type === "user") {
    return {
      actorType: "user",
      actorUserId: actor?.type === "user" ? actor.userId : null,
      actorLabel: null,
    };
  }
  return { actorType: actor.type, actorUserId: null, actorLabel: actor.label ?? null };
}

export interface NewTaskEvent {
  taskId: string;
  actor: TaskActor | undefined;
  kind: TaskEventKind;
  from?: unknown;
  to?: unknown;
  fromPosition?: number | null;
}

/**
 * Appends events inside the caller's transaction, all with the same instant, and returns their ids: the events
 * and the change they describe commit together, so a failure halfway leaves neither an event without a change
 * nor a change without an event.
 */
export async function writeTaskEvents(
  tx: Pick<Database, "insert">,
  events: readonly NewTaskEvent[],
): Promise<string[]> {
  const rows = await tx
    .insert(taskEvents)
    .values(
      events.map((event) => ({
        taskId: event.taskId,
        // now() would date the event before any time spent waiting for the task lock.
        createdAt: sql`statement_timestamp()`,
        ...actorColumns(event.actor),
        kind: event.kind,
        from: event.from ?? null,
        to: event.to ?? null,
        fromPosition: event.fromPosition ?? null,
      })),
    )
    .returning({ id: taskEvents.id });
  return rows.map((row) => row.id);
}

/** Appends one event inside the caller's transaction (see writeTaskEvents). */
export async function writeTaskEvent(tx: Pick<Database, "insert">, event: NewTaskEvent): Promise<void> {
  await writeTaskEvents(tx, [event]);
}

function withAuthor(
  event: TaskEvent,
  authors: Map<string, Pick<UserRow, "name" | "email">>,
): TaskEventWithAuthor {
  return { ...event, author: event.actorUserId ? (authors.get(event.actorUserId) ?? null) : null };
}

export async function authorsFor(userIds: readonly string[]): Promise<Map<string, Pick<UserRow, "name" | "email">>> {
  const authors = new Map<string, Pick<UserRow, "name" | "email">>();
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return authors;
  const { db } = getDb();
  const rows = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(inArray(users.id, unique));
  for (const row of rows) authors.set(row.id, { name: row.name, email: row.email });
  return authors;
}

const EVENT_PAGE_DEFAULT = 20;
const EVENT_PAGE_MAX = 100;

export interface ListTaskEventsOptions {
  /** How many events a page holds (20 by default, at most 100). */
  limit?: number;
  /** The id of the last event of the previous page: the next page holds what is older than it. */
  cursor?: string;
}

/**
 * The activity of one task, newest first, with each user author resolved. Paginated by cursor: pass the
 * last id of one page to read the older page that follows it. The task reads never include events (the
 * list would load the whole history), so the editor calls this when it opens the activity.
 */
export async function listTaskEvents(
  taskId: unknown,
  options: ListTaskEventsOptions = {},
): Promise<TaskEventWithAuthor[]> {
  const id = parseId(taskId, "Tarefa");
  const reader = new InputReader(options, ["limit", "cursor"]);
  const limit = reader.has("limit")
    ? reader.int("limit", { min: 1, max: EVENT_PAGE_MAX, label: "Limite" })
    : EVENT_PAGE_DEFAULT;
  const cursor = reader.has("cursor") ? reader.uuid("cursor", "Cursor") : undefined;
  reader.done();

  const { db } = getDb();
  const conditions = [eq(taskEvents.taskId, id)];
  if (cursor) {
    // The anchor comparison stays in the database: reading its timestamp into JavaScript would
    // truncate microseconds to milliseconds, and a page ending among events with the
    // same timestamp would skip the group's unseen rest. A cursor that no longer resolves (its
    // event went away with its task) matches no row, which simply ends the pages.
    conditions.push(
      sql`(${taskEvents.createdAt}, ${taskEvents.id}) < (select ${taskEvents.createdAt}, ${taskEvents.id} from ${taskEvents} where ${taskEvents.id} = ${cursor} and ${taskEvents.taskId} = ${id})`,
    );
  }
  const events = await db
    .select()
    .from(taskEvents)
    .where(and(...conditions))
    .orderBy(desc(taskEvents.createdAt), desc(taskEvents.id))
    .limit(limit!);
  const authors = await authorsFor(events.map((event) => event.actorUserId).filter((userId) => userId !== null));
  return events.map((event) => withAuthor(event, authors));
}

export interface TaskEventsPage {
  events: TaskEventWithAuthor[];
  /** Only on the first page; null means the task no longer exists. */
  version?: string | null;
}

/** Read the version after the events so it cannot predate a change already visible in the activity. */
export async function listTaskEventsPage(
  taskId: string,
  options: ListTaskEventsOptions,
): Promise<TaskEventsPage> {
  const events = await listTaskEvents(taskId, options);
  if (options.cursor !== undefined) return { events };

  const { db } = getDb();
  const [task] = await db
    .select({
      updatedAt: tasks.updatedAt,
      type: {
        isUmbrella: activityTypes.isUmbrella,
        skipsInternalReview: activityTypes.skipsInternalReview,
      },
      archivedAt: activityTypes.archivedAt,
      childIds: sql<string[]>`array(select child.id from ${tasks} as child where child.parent_id = ${tasks.id})`,
    })
    .from(tasks)
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
    .where(eq(tasks.id, taskId));
  if (!task) return { events, version: null };
  return {
    events,
    version: taskEditorVersion(task.updatedAt, task.type, task.archivedAt !== null, task.childIds),
  };
}
