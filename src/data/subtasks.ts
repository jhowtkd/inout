import { asc, eq, not, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { getDb } from "@/db/client";
import { subtasks, tasks } from "@/db/schema";
import { DataError } from "./errors";
import { SUBTASK_SOURCES, type Subtask } from "./types";
import { InputReader, parseId } from "./validation";

const LABEL_MAX = 200;

export async function listSubtasks(taskId: unknown): Promise<Subtask[]> {
  const id = parseId(taskId, "Tarefa");
  const { db } = getDb();
  return db
    .select()
    .from(subtasks)
    .where(eq(subtasks.taskId, id))
    .orderBy(asc(subtasks.position), asc(subtasks.createdAt));
}

/** Adds a subtask at the end of its task. */
export async function createSubtask(input: unknown): Promise<Subtask> {
  const reader = new InputReader(input, ["taskId", "label", "source"]);
  const taskId = reader.uuid("taskId", "Tarefa");
  const label = reader.string("label", { max: LABEL_MAX, label: "Subtarefa" });
  const source = reader.has("source") ? reader.oneOf("source", SUBTASK_SOURCES, "Origem") : undefined;
  reader.done();

  const { db } = getDb();
  const [task] = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, taskId!));
  if (!task) throw new DataError("not_found", "Tarefa não encontrada.");
  // Same serialization as task positions: one lock per task while the next position is read and written
  const [subtask] = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`inout:subtasks:position:${taskId!}`}))`);
    return tx
      .insert(subtasks)
      .values({
        taskId: taskId!,
        label: label!,
        source: source ?? "manual",
        position: sql`(select coalesce(max(${subtasks.position}), -1) + 1 from ${subtasks} where ${subtasks.taskId} = ${taskId!})`,
      })
      .returning();
  });
  return subtask;
}

export async function updateSubtask(id: unknown, input: unknown): Promise<Subtask> {
  const subtaskId = parseId(id, "Subtarefa");
  const reader = new InputReader(input, ["label", "done"]);
  const label = reader.has("label") ? reader.string("label", { max: LABEL_MAX, label: "Subtarefa" }) : undefined;
  const done = reader.has("done") ? reader.boolean("done", "Concluída") : undefined;
  reader.done();

  const changes: PgUpdateSetSource<typeof subtasks> = {};
  if (label !== undefined) changes.label = label;
  if (done !== undefined) changes.done = done;
  const { db } = getDb();
  const [subtask] =
    Object.keys(changes).length > 0
      ? await db.update(subtasks).set(changes).where(eq(subtasks.id, subtaskId)).returning()
      : await db.select().from(subtasks).where(eq(subtasks.id, subtaskId));
  if (!subtask) throw new DataError("not_found", "Subtarefa não encontrada.");
  return subtask;
}

/** Flips done in one statement, so two quick clicks never read a stale value. */
export async function toggleSubtask(id: unknown): Promise<Subtask> {
  const subtaskId = parseId(id, "Subtarefa");
  const { db } = getDb();
  const [subtask] = await db
    .update(subtasks)
    .set({ done: not(subtasks.done) })
    .where(eq(subtasks.id, subtaskId))
    .returning();
  if (!subtask) throw new DataError("not_found", "Subtarefa não encontrada.");
  return subtask;
}

export async function deleteSubtask(id: unknown): Promise<void> {
  const subtaskId = parseId(id, "Subtarefa");
  const { db } = getDb();
  const deleted = await db.delete(subtasks).where(eq(subtasks.id, subtaskId)).returning({ id: subtasks.id });
  if (deleted.length === 0) throw new DataError("not_found", "Subtarefa não encontrada.");
}
