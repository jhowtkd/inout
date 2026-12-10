import { desc, eq, inArray } from "drizzle-orm";
import { getDb, type Database } from "@/db/client";
import { taskEvents, users } from "@/db/schema";
import type { TaskActor, TaskEvent, TaskEventKind, TaskEventWithAuthor } from "./types";
import { parseId } from "./validation";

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

/**
 * Appends one event inside the caller's transaction: the event and the change it describes commit together,
 * so a failure halfway leaves neither an event without a change nor a change without an event.
 */
export async function writeTaskEvent(
  tx: Pick<Database, "insert">,
  event: { taskId: string; actor: TaskActor | undefined; kind: TaskEventKind; from?: unknown; to?: unknown },
): Promise<void> {
  await tx.insert(taskEvents).values({
    taskId: event.taskId,
    ...actorColumns(event.actor),
    kind: event.kind,
    from: event.from ?? null,
    to: event.to ?? null,
  });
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

/** The activity of one task, newest first, with each user author resolved. */
export async function listTaskEvents(taskId: unknown): Promise<TaskEventWithAuthor[]> {
  const id = parseId(taskId, "Tarefa");
  const { db } = getDb();
  const events = await db
    .select()
    .from(taskEvents)
    .where(eq(taskEvents.taskId, id))
    .orderBy(desc(taskEvents.createdAt));
  const authors = await authorsFor(events.map((event) => event.actorUserId).filter((userId) => userId !== null));
  return events.map((event) => withAuthor(event, authors));
}

export { withAuthor as withEventAuthor };
