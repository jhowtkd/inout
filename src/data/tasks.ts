import { and, asc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { getDb, type Database, type DbTransaction } from "@/db/client";
import { clients, subtasks, tasks } from "@/db/schema";
import { assertActiveClient } from "./clients";
import { DataError, pgErrorCode } from "./errors";
import {
  OPEN_TASK_STATUSES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type CompanionSummary,
  type Subtask,
  type Task,
  type TaskStatus,
  type TaskWithDetails,
} from "./types";
import { InputReader, parseId } from "./validation";

const TASK_KEYS = ["clientId", "title", "description", "status", "priority", "dueAt", "assigneeId"] as const;
const FILTER_KEYS = ["clientId", "status", "search", "includeArchivedClients"] as const;
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 5_000;
const SEARCH_MAX = 200;

function readTaskFields(reader: InputReader, mode: "create" | "update") {
  const clientId = mode === "create" || reader.has("clientId") ? reader.uuid("clientId", "Cliente") : undefined;
  const title =
    mode === "create" || reader.has("title") ? reader.string("title", { max: TITLE_MAX, label: "Título" }) : undefined;
  const description = reader.has("description")
    ? reader.nullableText("description", { max: DESCRIPTION_MAX, label: "Descrição" })
    : undefined;
  const status = reader.has("status") ? reader.oneOf("status", TASK_STATUSES, "Status") : undefined;
  const priority = reader.has("priority") ? reader.oneOf("priority", TASK_PRIORITIES, "Prioridade") : undefined;
  const dueAt = reader.has("dueAt") ? reader.nullableDate("dueAt", "Prazo") : undefined;
  const assigneeId = reader.has("assigneeId") ? reader.nullableUuid("assigneeId", "Responsável") : undefined;
  return { clientId, title, description, status, priority, dueAt, assigneeId };
}

function rethrowAssignee(error: unknown): never {
  const { code, constraint } = pgErrorCode(error);
  if (code === "23503" && constraint === "tasks_assignee_id_users_id_fk") {
    throw new DataError("invalid_input", "Responsável não encontrado.", { assigneeId: "Responsável não encontrado." });
  }
  throw error;
}

/**
 * Serializes writers of one status group until the end of the transaction, so two tasks created (or moved) at
 * the same time never read the same max(position). Under READ COMMITTED the subquery alone is not enough.
 */
async function lockStatusGroup(tx: Pick<Database, "execute">, status: TaskStatus) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`inout:tasks:position:${status}`}))`);
}

/** Next position at the end of a status group, computed in the same statement that writes it. */
function endOfStatus(status: TaskStatus): SQL {
  return sql`(select coalesce(max(${tasks.position}), -1) + 1 from ${tasks} where ${tasks.status} = ${status})`;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

function parseFilter(filter: unknown) {
  const reader = new InputReader(filter ?? {}, FILTER_KEYS);
  const clientId = reader.has("clientId") ? reader.uuid("clientId", "Cliente") : undefined;
  let statuses: TaskStatus[] | undefined;
  if (reader.has("status")) {
    const raw = (filter as { status: unknown }).status;
    const list = Array.isArray(raw) ? raw : [raw];
    const valid = list.every((value) => typeof value === "string" && (TASK_STATUSES as readonly string[]).includes(value));
    if (valid && list.length > 0) statuses = list as TaskStatus[];
    else reader.oneOf("status", [] as const, "Status");
  }
  const search = reader.has("search") ? reader.nullableText("search", { max: SEARCH_MAX, label: "Busca" }) : undefined;
  const includeArchivedClients = reader.has("includeArchivedClients")
    ? reader.boolean("includeArchivedClients", "Incluir arquivados")
    : undefined;
  reader.done();
  return { clientId, statuses, search: search ?? undefined, includeArchivedClients: includeArchivedClients ?? false };
}

async function attachDetails(rows: { task: Task; client: TaskWithDetails["client"] }[]): Promise<TaskWithDetails[]> {
  if (rows.length === 0) return [];
  const { db } = getDb();
  const ids = rows.map((row) => row.task.id);
  const children = await db
    .select()
    .from(subtasks)
    .where(inArray(subtasks.taskId, ids))
    .orderBy(asc(subtasks.position), asc(subtasks.createdAt));
  const byTask = new Map<string, Subtask[]>();
  for (const subtask of children) {
    const list = byTask.get(subtask.taskId) ?? [];
    list.push(subtask);
    byTask.set(subtask.taskId, list);
  }
  return rows.map((row) => ({ ...row.task, client: row.client, subtasks: byTask.get(row.task.id) ?? [] }));
}

const clientColumns = {
  id: clients.id,
  name: clients.name,
  slug: clients.slug,
  healthStatus: clients.healthStatus,
};

/**
 * Tasks with their client and subtasks, ordered by status (todo, in_progress, review, done), then position.
 * The filter is validated strictly; an unknown key or status is an invalid_input error.
 */
export async function listTasks(filter: unknown = {}): Promise<TaskWithDetails[]> {
  const { clientId, statuses, search, includeArchivedClients } = parseFilter(filter);
  const conditions: SQL[] = [];
  if (clientId) conditions.push(eq(tasks.clientId, clientId));
  if (statuses) conditions.push(inArray(tasks.status, statuses));
  if (!includeArchivedClients) conditions.push(isNull(clients.archivedAt));
  if (search) {
    const pattern = `%${escapeLike(search)}%`;
    conditions.push(or(ilike(tasks.title, pattern), ilike(tasks.description, pattern), ilike(tasks.code, pattern))!);
  }

  const { db } = getDb();
  const rows = await db
    .select({ task: tasks, client: clientColumns })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(tasks.status), asc(tasks.position), asc(tasks.createdAt));
  return attachDetails(rows);
}

export async function getTask(id: unknown): Promise<TaskWithDetails> {
  const taskId = parseId(id, "Tarefa");
  const { db } = getDb();
  const rows = await db
    .select({ task: tasks, client: clientColumns })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .where(eq(tasks.id, taskId));
  if (rows.length === 0) throw new DataError("not_found", "Tarefa não encontrada.");
  const [task] = await attachDetails(rows);
  return task;
}

/**
 * Quick create: a client and a title are enough; the task goes to the end of its status group.
 * With a transaction, the task joins it instead of opening its own (the corrective-task link needs
 * task and link in one unit of work).
 */
export async function createTask(input: unknown, tx?: DbTransaction): Promise<Task> {
  const reader = new InputReader(input, TASK_KEYS);
  const fields = readTaskFields(reader, "create");
  reader.done();

  const status = fields.status ?? "todo";
  const write = async (executor: Database | DbTransaction) => {
    // Client row first, status group second: every writer takes locks in this order, so none wait in a circle
    await assertActiveClient(fields.clientId!, executor);
    await lockStatusGroup(executor, status);
    return executor
      .insert(tasks)
      .values({
        clientId: fields.clientId!,
        title: fields.title!,
        description: fields.description ?? null,
        status,
        priority: fields.priority ?? "normal",
        dueAt: fields.dueAt ?? null,
        assigneeId: fields.assigneeId ?? null,
        position: endOfStatus(status),
      })
      .returning();
  };
  const { db } = getDb();
  try {
    const [task] = tx ? await write(tx) : await db.transaction(write);
    return task;
  } catch (error) {
    rethrowAssignee(error);
  }
}

/** Partial update. A status change moves the task to the end of the new status group. */
export async function updateTask(id: unknown, input: unknown): Promise<Task> {
  const taskId = parseId(id, "Tarefa");
  const reader = new InputReader(input, TASK_KEYS);
  const fields = readTaskFields(reader, "update");
  reader.done();

  const { db } = getDb();
  try {
    const [task] = await db.transaction(async (tx) => {
      // Lock order, same direction as createTask plus the task row last: the destination client row first, then
      // the destination status group, then the task row itself. The group lock is taken whenever a status was
      // requested (even one that turns out unchanged) so the lock order never inverts; the status decision below
      // reads the row locked here, so a concurrent update that lands first is seen instead of overwritten.
      if (fields.clientId !== undefined) await assertActiveClient(fields.clientId, tx);
      if (fields.status !== undefined) await lockStatusGroup(tx, fields.status);
      const [current] = await tx.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, taskId)).for("update");
      if (!current) throw new DataError("not_found", "Tarefa não encontrada.");

      const changes: PgUpdateSetSource<typeof tasks> = {};
      if (fields.clientId !== undefined) changes.clientId = fields.clientId;
      if (fields.title !== undefined) changes.title = fields.title;
      if (fields.description !== undefined) changes.description = fields.description;
      if (fields.priority !== undefined) changes.priority = fields.priority;
      if (fields.dueAt !== undefined) changes.dueAt = fields.dueAt;
      if (fields.assigneeId !== undefined) changes.assigneeId = fields.assigneeId;
      if (fields.status !== undefined && fields.status !== current.status) {
        changes.status = fields.status;
        changes.position = endOfStatus(fields.status);
      }
      if (Object.keys(changes).length === 0) {
        const [unchanged] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
        return [unchanged];
      }
      return tx.update(tasks).set(changes).where(eq(tasks.id, taskId)).returning();
    });
    if (!task) throw new DataError("not_found", "Tarefa não encontrada.");
    return task;
  } catch (error) {
    rethrowAssignee(error);
  }
}

export function setTaskStatus(id: unknown, status: unknown): Promise<Task> {
  return updateTask(id, { status });
}

export function setTaskPriority(id: unknown, priority: unknown): Promise<Task> {
  return updateTask(id, { priority });
}

// Same zone as the interface (APP_TIME_ZONE in the workspace dates module): the server and the browser
// must agree on what "today" means. Kept as a literal because the data layer cannot import from the interface.
const COMPANION_TIME_ZONE = "America/Sao_Paulo";
const COMPANION_WARNING_LIMIT = 3;

/**
 * What the Companion panel shows, without sending the open tasks themselves: the open count plus the first
 * deadline warnings (overdue open tasks, and urgent ones due today), oldest first, with the total warning
 * count for the "+ N" line. Days are compared in São Paulo time; `now` is a parameter so tests can fix it.
 */
export async function getCompanionSummary(now: Date = new Date(), limit = COMPANION_WARNING_LIMIT): Promise<CompanionSummary> {
  const { db } = getDb();
  const dueDay = sql`(${tasks.dueAt} at time zone ${COMPANION_TIME_ZONE})::date`;
  const today = sql`(${now.toISOString()}::timestamptz at time zone ${COMPANION_TIME_ZONE})::date`;
  const open = inArray(tasks.status, [...OPEN_TASK_STATUSES]);
  const activeClient = isNull(clients.archivedAt);
  const warning = or(sql`${dueDay} < ${today}`, and(sql`${dueDay} = ${today}`, eq(tasks.priority, "urgent")))!;

  const [openRow] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .where(and(open, activeClient));
  const [warningRow] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .where(and(open, activeClient, warning));
  const warnings = await db
    .select({
      id: tasks.id,
      code: tasks.code,
      title: tasks.title,
      clientName: clients.name,
      dueAt: tasks.dueAt,
      state: sql<"overdue" | "today">`case when ${dueDay} < ${today} then 'overdue' else 'today' end`,
    })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .where(and(open, activeClient, warning))
    .orderBy(asc(tasks.dueAt))
    .limit(limit);
  return {
    openTaskCount: openRow.value,
    warningCount: warningRow.value,
    warnings: warnings.map((row) => ({ ...row, dueAt: row.dueAt! })),
  };
}

/** Deletes a task; its subtasks go with it (ON DELETE CASCADE). */
export async function deleteTask(id: unknown): Promise<void> {
  const taskId = parseId(id, "Tarefa");
  const { db } = getDb();
  const deleted = await db.delete(tasks).where(eq(tasks.id, taskId)).returning({ id: tasks.id });
  if (deleted.length === 0) throw new DataError("not_found", "Tarefa não encontrada.");
}
