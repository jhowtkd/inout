import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { getDb, type Database } from "@/db/client";
import { activityTypes, clients, taskEvents, tasks, workstreams } from "@/db/schema";
import { assertActiveClient } from "./clients";
import { DataError, pgErrorCode } from "./errors";
import { authorsFor, withEventAuthor, writeTaskEvent } from "./task-events";
import { STATUS_ORDER, canTransition, transitionErrorMessage } from "./transitions";
import {
  TASK_PRIORITIES,
  TASK_SOURCES,
  TASK_STATUSES,
  type ActivityType,
  type CompanionSummary,
  type Task,
  type TaskActor,
  type TaskEventKind,
  type TaskStatus,
  type TaskWithDetails,
  type Workstream,
} from "./types";
import { InputReader, parseId } from "./validation";

const TASK_KEYS = [
  "clientId",
  "title",
  "description",
  "status",
  "priority",
  "source",
  "dueAt",
  "assigneeId",
  "activityTypeId",
  "workstreamId",
  "parentId",
  "copyUrl",
  "kvUrl",
  "creativeUrl",
  "landingPageUrl",
] as const;
const FILTER_KEYS = ["clientId", "status", "search", "workstreamId", "parentId", "includeArchivedClients"] as const;
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 5_000;
const SEARCH_MAX = 200;
/** How deep a task may sit: a top task (0), a delivery (1) or a step (2). */
const MAX_TASK_DEPTH = 2;

type TaskRow = typeof tasks.$inferSelect;

function readTaskFields(reader: InputReader, mode: "create" | "update") {
  // On creation the client is required unless a mother is given (a child inherits it); createTask enforces
  // the "one of the two" rule after the strict read, so a missing client alone is not a reader issue here.
  const needsClient = mode === "create" && !reader.has("parentId");
  const clientId = needsClient || reader.has("clientId") ? reader.uuid("clientId", "Cliente") : undefined;
  const title =
    mode === "create" || reader.has("title") ? reader.string("title", { max: TITLE_MAX, label: "Título" }) : undefined;
  const description = reader.has("description")
    ? reader.nullableText("description", { max: DESCRIPTION_MAX, label: "Descrição" })
    : undefined;
  const status = reader.has("status") ? reader.oneOf("status", TASK_STATUSES, "Status") : undefined;
  const priority = reader.has("priority") ? reader.oneOf("priority", TASK_PRIORITIES, "Prioridade") : undefined;
  const source = reader.has("source") ? reader.oneOf("source", TASK_SOURCES, "Origem") : undefined;
  const dueAt = reader.has("dueAt") ? reader.nullableDate("dueAt", "Prazo") : undefined;
  const assigneeId = reader.has("assigneeId") ? reader.nullableUuid("assigneeId", "Responsável") : undefined;
  const activityTypeId = reader.has("activityTypeId")
    ? reader.nullableUuid("activityTypeId", "Tipo de atividade")
    : undefined;
  const workstreamId = reader.has("workstreamId") ? reader.nullableUuid("workstreamId", "Frente") : undefined;
  const parentId = reader.has("parentId") ? reader.nullableUuid("parentId", "Tarefa mãe") : undefined;
  const copyUrl = reader.has("copyUrl") ? reader.nullableUrl("copyUrl", { label: "Link do copy" }) : undefined;
  const kvUrl = reader.has("kvUrl") ? reader.nullableUrl("kvUrl", { label: "Link do KV" }) : undefined;
  const creativeUrl = reader.has("creativeUrl")
    ? reader.nullableUrl("creativeUrl", { label: "Link do criativo" })
    : undefined;
  const landingPageUrl = reader.has("landingPageUrl")
    ? reader.nullableUrl("landingPageUrl", { label: "Link da LP/site" })
    : undefined;
  return {
    clientId,
    title,
    description,
    status,
    priority,
    source,
    dueAt,
    assigneeId,
    activityTypeId,
    workstreamId,
    parentId,
    copyUrl,
    kvUrl,
    creativeUrl,
    landingPageUrl,
  };
}

type TaskFields = ReturnType<typeof readTaskFields>;

function rethrowReference(error: unknown): never {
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
  const workstreamId = reader.has("workstreamId") ? reader.uuid("workstreamId", "Frente") : undefined;
  // Omitted and null both mean top-level tasks only; a uuid lists the children of one parent
  const parentId = reader.has("parentId") ? reader.nullableUuid("parentId", "Tarefa mãe") : undefined;
  const includeArchivedClients = reader.has("includeArchivedClients")
    ? reader.boolean("includeArchivedClients", "Incluir arquivados")
    : undefined;
  reader.done();
  return {
    clientId,
    statuses,
    search: search ?? undefined,
    workstreamId,
    parentId: parentId === undefined ? null : parentId,
    includeArchivedClients: includeArchivedClients ?? false,
  };
}

// ---- Hierarchy helpers (recursive queries; the tree is at most two levels below the top task) ----

type Queryable = Pick<Database, "execute">;

/** Every descendant id of a task, not including the task itself. */
async function descendantIds(db: Queryable, taskId: string): Promise<string[]> {
  const result = await db.execute<{ id: string }>(sql`
    with recursive subtree(id) as (
      select ${tasks.id} from ${tasks} where ${tasks.parentId} = ${taskId}
      union all
      select ${tasks.id} from ${tasks} join subtree on ${tasks.parentId} = subtree.id
    ) select id from subtree`);
  return result.rows.map((row) => row.id);
}

/** How many levels below the task its deepest descendant sits (0 when it has no children). */
async function subtreeHeight(db: Queryable, taskId: string): Promise<number> {
  const result = await db.execute<{ height: number }>(sql`
    with recursive levels(id, depth) as (
      select ${tasks.id}, 0 from ${tasks} where ${tasks.id} = ${taskId}
      union all
      select ${tasks.id}, levels.depth + 1 from ${tasks} join levels on ${tasks.parentId} = levels.id
    ) select coalesce(max(depth), 0)::int as height from levels`);
  return result.rows[0]?.height ?? 0;
}

/** The ancestor chain of a task, nearest first (empty for a top-level task). */
async function ancestorIds(db: Queryable, taskId: string): Promise<string[]> {
  const result = await db.execute<{ id: string }>(sql`
    with recursive chain(id, parent_id, depth) as (
      select ${tasks.id}, ${tasks.parentId}, 0 from ${tasks} where ${tasks.id} = ${taskId}
      union all
      select ${tasks.id}, ${tasks.parentId}, chain.depth + 1
      from ${tasks} join chain on ${tasks.id} = chain.parent_id
    ) select id from chain where depth > 0 order by depth`);
  return result.rows.map((row) => row.id);
}

/** Umbrella display status: done when every child is done, otherwise the least advanced child status. */
function deriveUmbrellaStatus(stored: TaskStatus, childStatuses: readonly TaskStatus[]): TaskStatus {
  if (childStatuses.length === 0) return stored;
  if (childStatuses.every((status) => status === "done")) return "done";
  return childStatuses.reduce((least, status) =>
    STATUS_ORDER.indexOf(status) < STATUS_ORDER.indexOf(least) ? status : least,
  );
}

/**
 * Whether a task counts as open, for SQL queries that already join the activity type: anything but done,
 * except umbrellas, which are open while any child is open (a childless umbrella falls back to its stored
 * status, like the read-time derivation).
 */
export function taskOpenCondition(): SQL {
  return sql`(
    (${activityTypes.isUmbrella} is distinct from true and ${tasks.status} <> 'done')
    or (
      ${activityTypes.isUmbrella} is true
      and (
        exists(
          select 1 from ${tasks} as open_child
          where open_child.parent_id = ${tasks.id} and open_child.status <> 'done'
        )
        or (
          not exists(select 1 from ${tasks} as any_child where any_child.parent_id = ${tasks.id})
          and ${tasks.status} <> 'done'
        )
      )
    )
  )`;
}

interface JoinedTaskRow {
  task: TaskRow;
  client: typeof clients.$inferSelect;
  activityType: typeof activityTypes.$inferSelect | null;
  workstream: typeof workstreams.$inferSelect | null;
}

function joinedTaskQuery(db: Database) {
  return db
    .select({ task: tasks, client: clients, activityType: activityTypes, workstream: workstreams })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
    .leftJoin(workstreams, eq(tasks.workstreamId, workstreams.id));
}

const CHILD_ORDER = [asc(tasks.status), asc(tasks.position), asc(tasks.createdAt)] as const;

async function attachDetails(rows: JoinedTaskRow[]): Promise<TaskWithDetails[]> {
  if (rows.length === 0) return [];
  const { db } = getDb();
  const ids = rows.map((row) => row.task.id);
  const childRows = (await joinedTaskQuery(db)
    .where(inArray(tasks.parentId, ids))
    .orderBy(...CHILD_ORDER)) as JoinedTaskRow[];
  const childIds = childRows.map((row) => row.task.id);
  const grandchildRows = (
    childIds.length > 0
      ? await joinedTaskQuery(db)
          .where(inArray(tasks.parentId, childIds))
          .orderBy(...CHILD_ORDER)
      : []
  ) as JoinedTaskRow[];

  const events = await db
    .select()
    .from(taskEvents)
    .where(
      inArray(
        taskEvents.taskId,
        [...ids, ...childIds, ...grandchildRows.map((row) => row.task.id)],
      ),
    )
    .orderBy(desc(taskEvents.createdAt), asc(taskEvents.kind));
  const authors = await authorsFor(
    events.map((event) => event.actorUserId).filter((userId): userId is string => userId !== null),
  );

  const childrenByParent = new Map<string, JoinedTaskRow[]>();
  for (const row of [...childRows, ...grandchildRows]) {
    const list = childrenByParent.get(row.task.parentId!) ?? [];
    list.push(row);
    childrenByParent.set(row.task.parentId!, list);
  }
  const eventsByTask = new Map<string, typeof events>();
  for (const event of events) {
    const list = eventsByTask.get(event.taskId) ?? [];
    list.push(event);
    eventsByTask.set(event.taskId, list);
  }

  const toDetails = (row: JoinedTaskRow): TaskWithDetails => {
    const children = (childrenByParent.get(row.task.id) ?? []).map(toDetails);
    const isUmbrella = row.activityType?.isUmbrella ?? false;
    return {
      ...row.task,
      client: {
        id: row.client.id,
        name: row.client.name,
        slug: row.client.slug,
        healthStatus: row.client.healthStatus,
      },
      activityType: row.activityType
        ? {
            id: row.activityType.id,
            name: row.activityType.name,
            area: row.activityType.area,
            skipsInternalReview: row.activityType.skipsInternalReview,
            isUmbrella: row.activityType.isUmbrella,
          }
        : null,
      workstream: row.workstream ? { id: row.workstream.id, name: row.workstream.name } : null,
      children,
      derivedStatus: isUmbrella
        ? deriveUmbrellaStatus(
            row.task.status,
            children.map((child) => child.derivedStatus ?? child.status),
          )
        : null,
      events: (eventsByTask.get(row.task.id) ?? []).map((event) => withEventAuthor(event, authors)),
    };
  };
  return rows.map(toDetails);
}

/**
 * Top-level tasks with their client, type, front, children and activity, ordered by status (pipeline order),
 * then position. A parentId filter lists the children of one parent instead. The filter is validated
 * strictly; an unknown key or status is an invalid_input error.
 */
export async function listTasks(filter: unknown = {}): Promise<TaskWithDetails[]> {
  const { clientId, statuses, search, workstreamId, parentId, includeArchivedClients } = parseFilter(filter);
  const conditions: SQL[] = [];
  if (clientId) conditions.push(eq(tasks.clientId, clientId));
  if (statuses) conditions.push(inArray(tasks.status, statuses));
  if (workstreamId) conditions.push(eq(tasks.workstreamId, workstreamId));
  conditions.push(parentId === null ? isNull(tasks.parentId) : eq(tasks.parentId, parentId));
  if (!includeArchivedClients) conditions.push(isNull(clients.archivedAt));
  if (search) {
    const pattern = `%${escapeLike(search)}%`;
    conditions.push(or(ilike(tasks.title, pattern), ilike(tasks.description, pattern), ilike(tasks.code, pattern))!);
  }

  const { db } = getDb();
  const rows = (await joinedTaskQuery(db)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(tasks.status), asc(tasks.position), asc(tasks.createdAt))) as JoinedTaskRow[];
  return attachDetails(rows);
}

export async function getTask(id: unknown): Promise<TaskWithDetails> {
  const taskId = parseId(id, "Tarefa");
  const { db } = getDb();
  const rows = (await joinedTaskQuery(db).where(eq(tasks.id, taskId))) as JoinedTaskRow[];
  if (rows.length === 0) throw new DataError("not_found", "Tarefa não encontrada.");
  const [task] = await attachDetails(rows);
  return task;
}

// ---- Writers (every change writes its events in the same transaction) ----

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function requireWorkstream(tx: Tx, id: string): Promise<Workstream> {
  const [row] = await tx.select().from(workstreams).where(eq(workstreams.id, id)).for("update");
  if (!row) {
    throw new DataError("invalid_input", "Frente não encontrada.", { workstreamId: "Frente não encontrada." });
  }
  if (row.archivedAt) {
    const message = "Frente arquivada não recebe tarefas.";
    throw new DataError("invalid_input", message, { workstreamId: message });
  }
  return row;
}

async function requireActivityType(tx: Tx, id: string): Promise<ActivityType> {
  const [row] = await tx.select().from(activityTypes).where(eq(activityTypes.id, id)).for("update");
  if (!row) {
    throw new DataError("invalid_input", "Tipo de atividade não encontrado.", {
      activityTypeId: "Tipo de atividade não encontrado.",
    });
  }
  if (row.archivedAt) {
    const message = "Tipo de atividade arquivado não pode ser usado em tarefas.";
    throw new DataError("invalid_input", message, { activityTypeId: message });
  }
  return row;
}

async function requireParent(tx: Tx, id: string): Promise<TaskRow> {
  const [row] = await tx.select().from(tasks).where(eq(tasks.id, id)).for("update");
  if (!row) throw new DataError("not_found", "Tarefa mãe não encontrada.");
  return row;
}

interface EventDraft {
  kind: TaskEventKind;
  from?: unknown;
  to?: unknown;
}

async function appendEvents(tx: Tx, taskId: string, actor: TaskActor | undefined, drafts: EventDraft[]) {
  for (const draft of drafts) {
    await writeTaskEvent(tx, { taskId, actor, kind: draft.kind, from: draft.from, to: draft.to });
  }
}

function moveSnapshot(row: Pick<TaskRow, "clientId" | "workstreamId" | "parentId">) {
  return { clientId: row.clientId, workstreamId: row.workstreamId, parentId: row.parentId };
}

/**
 * Quick create: a client and a title are enough; the task goes to the end of its status group. A child
 * (parentId) inherits the client and the front of its mother instead of taking them from the input.
 */
export async function createTask(input: unknown, actor?: TaskActor): Promise<Task> {
  const reader = new InputReader(input, TASK_KEYS);
  const fields = readTaskFields(reader, "create");
  reader.done();

  if (!fields.clientId && !fields.parentId) {
    const message = "Cliente: obrigatório.";
    throw new DataError("invalid_input", message, { clientId: message });
  }

  const status = fields.status ?? "not_started";
  const { db } = getDb();
  try {
    const [task] = await db.transaction(async (tx) => {
      // Lock order, same direction everywhere: client row first, then the status group, then the new row.
      // Reads of the mother, front and type below lock their rows too, so a concurrent archival waits.
      let clientId = fields.clientId ?? null;
      let workstreamId: string | null = null;
      if (fields.parentId) {
        const parent = await requireParent(tx, fields.parentId);
        if ((await ancestorIds(tx, parent.id)).length >= MAX_TASK_DEPTH) {
          const message = "No máximo dois níveis abaixo da tarefa principal.";
          throw new DataError("invalid_input", message, { parentId: message });
        }
        if (clientId && clientId !== parent.clientId) {
          const message = "A filha herda o cliente da mãe.";
          throw new DataError("invalid_input", message, { clientId: message });
        }
        if (fields.workstreamId !== undefined && fields.workstreamId !== parent.workstreamId) {
          const message = "A filha herda a frente da mãe.";
          throw new DataError("invalid_input", message, { workstreamId: message });
        }
        clientId = parent.clientId;
        workstreamId = parent.workstreamId;
      }
      await assertActiveClient(clientId!, tx);
      if (!fields.parentId && fields.workstreamId) {
        const workstream = await requireWorkstream(tx, fields.workstreamId);
        if (workstream.clientId !== clientId) {
          const message = "A frente pertence a outro cliente.";
          throw new DataError("invalid_input", message, { workstreamId: message });
        }
        workstreamId = workstream.id;
      }
      if (fields.activityTypeId) await requireActivityType(tx, fields.activityTypeId);

      await lockStatusGroup(tx, status);
      const [created] = await tx
        .insert(tasks)
        .values({
          clientId: clientId!,
          title: fields.title!,
          description: fields.description ?? null,
          status,
          priority: fields.priority ?? "normal",
          source: fields.source ?? "manual",
          dueAt: fields.dueAt ?? null,
          assigneeId: fields.assigneeId ?? null,
          activityTypeId: fields.activityTypeId ?? null,
          workstreamId,
          parentId: fields.parentId ?? null,
          copyUrl: fields.copyUrl ?? null,
          kvUrl: fields.kvUrl ?? null,
          creativeUrl: fields.creativeUrl ?? null,
          landingPageUrl: fields.landingPageUrl ?? null,
          position: endOfStatus(status),
        })
        .returning();
      await appendEvents(tx, created.id, actor, [{ kind: "created" }]);
      return [created];
    });
    return task;
  } catch (error) {
    rethrowReference(error);
  }
}

/** Locks task rows in id order, so two writers touching the same rows never wait in a circle. */
async function lockTaskRowsOrdered(tx: Tx, ids: readonly string[]): Promise<void> {
  const ordered = [...new Set(ids)].sort();
  for (const id of ordered) {
    await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, id)).for("update");
  }
}

/**
 * Partial update. A status change moves the task to the end of the new status group; a client, front or
 * mother change moves the whole subtree with it. Every change appends its events in the same transaction.
 */
export async function updateTask(id: unknown, input: unknown, actor?: TaskActor): Promise<Task> {
  const taskId = parseId(id, "Tarefa");
  const reader = new InputReader(input, TASK_KEYS);
  const fields: TaskFields = readTaskFields(reader, "update");
  reader.done();

  const { db } = getDb();
  try {
    const [task] = await db.transaction(async (tx) => {
      // Planning reads (no locks yet): they only decide which client row to lock first. Everything they
      // conclude is rechecked on locked rows below, so a concurrent move or archival is seen, not missed.
      const [planned] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
      if (!planned) throw new DataError("not_found", "Tarefa não encontrada.");
      let plannedClient = planned.clientId;
      if (fields.parentId) {
        const [mother] = await tx.select().from(tasks).where(eq(tasks.id, fields.parentId));
        if (mother) plannedClient = mother.clientId;
      } else if (fields.parentId === undefined && fields.workstreamId) {
        const [front] = await tx.select().from(workstreams).where(eq(workstreams.id, fields.workstreamId));
        if (front) plannedClient = front.clientId;
      } else if (fields.clientId) {
        plannedClient = fields.clientId;
      }

      // Lock order, same direction as createTask: the destination client row first, then the destination
      // status group, then the task row (plus the mother chain when reparenting), then the front and type
      // rows. The group lock is taken whenever a status was requested (even one that turns out unchanged)
      // so the lock order never inverts.
      const touchesPlacement = fields.clientId !== undefined || fields.workstreamId !== undefined || fields.parentId !== undefined;
      if (touchesPlacement) await assertActiveClient(plannedClient, tx);
      if (fields.status !== undefined) await lockStatusGroup(tx, fields.status);
      if (fields.parentId) {
        await lockTaskRowsOrdered(tx, [taskId, fields.parentId, ...(await ancestorIds(tx, fields.parentId))]);
      } else {
        await lockTaskRowsOrdered(tx, [taskId]);
      }
      const [current] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
      if (!current) throw new DataError("not_found", "Tarefa não encontrada.");

      // Placement, resolved on locked rows: the mother wins over the front, the front over the client.
      let clientId = current.clientId;
      let workstreamId = current.workstreamId;
      let parentId = current.parentId;
      const finalParentId = fields.parentId !== undefined ? fields.parentId : current.parentId;
      if (fields.parentId !== undefined && fields.parentId !== null) {
        if (fields.parentId === taskId) {
          const message = "Uma tarefa não pode ser mãe dela mesma.";
          throw new DataError("invalid_input", message, { parentId: message });
        }
        const mother = await requireParent(tx, fields.parentId);
        const chain = await ancestorIds(tx, mother.id);
        if (chain.includes(taskId)) {
          const message = "Não é possível mover: criaria um ciclo.";
          throw new DataError("invalid_input", message, { parentId: message });
        }
        const depth = chain.length + 1 + (await subtreeHeight(tx, taskId));
        if (depth > MAX_TASK_DEPTH) {
          const message = "No máximo dois níveis abaixo da tarefa principal.";
          throw new DataError("invalid_input", message, { parentId: message });
        }
        parentId = mother.id;
        clientId = mother.clientId;
        workstreamId = mother.workstreamId;
        if (fields.clientId !== undefined && fields.clientId !== clientId) {
          const message = "A filha herda o cliente da mãe.";
          throw new DataError("invalid_input", message, { clientId: message });
        }
        if (fields.workstreamId !== undefined && fields.workstreamId !== workstreamId) {
          const message = "A filha herda a frente da mãe.";
          throw new DataError("invalid_input", message, { workstreamId: message });
        }
      } else if (finalParentId !== null) {
        // Still a child (mother unchanged): the placement stays frozen to the mother's
        if (fields.clientId !== undefined && fields.clientId !== current.clientId) {
          const message = "A filha herda o cliente da mãe.";
          throw new DataError("invalid_input", message, { clientId: message });
        }
        if (fields.workstreamId !== undefined && fields.workstreamId !== current.workstreamId) {
          const message = "A filha herda a frente da mãe.";
          throw new DataError("invalid_input", message, { workstreamId: message });
        }
      } else {
        // Top-level after this update (detaching keeps the client and the front unless told otherwise)
        if (fields.parentId !== undefined) parentId = null;
        if (fields.workstreamId !== undefined) {
          if (fields.workstreamId === null) {
            workstreamId = null;
          } else {
            const front = await requireWorkstream(tx, fields.workstreamId);
            workstreamId = front.id;
            clientId = front.clientId;
          }
        }
        if (fields.clientId !== undefined) {
          if (fields.workstreamId !== undefined && fields.workstreamId !== null) {
            if (fields.clientId !== clientId) {
              const message = "O cliente da tarefa vem da frente dela.";
              throw new DataError("invalid_input", message, { clientId: message });
            }
          } else {
            clientId = fields.clientId;
          }
        }
        if (workstreamId) {
          const [front] = await tx.select().from(workstreams).where(eq(workstreams.id, workstreamId));
          if (!front || front.clientId !== clientId) {
            const message = "A frente pertence a outro cliente.";
            throw new DataError("invalid_input", message, { clientId: message });
          }
        }
      }
      // A move planned on stale reads may have locked the wrong client row: lock the resolved one too.
      if (touchesPlacement && clientId !== plannedClient) await assertActiveClient(clientId, tx);

      // The activity type, resolved the same way: a change lands on an active type; an unchanged archived
      // type stays as history and still feeds the transition rules below.
      const changingType = fields.activityTypeId !== undefined;
      const resolvedTypeId = changingType ? fields.activityTypeId! : current.activityTypeId;
      let resolvedType: ActivityType | null = null;
      if (changingType && resolvedTypeId) {
        resolvedType = await requireActivityType(tx, resolvedTypeId);
      } else if (resolvedTypeId) {
        const [kept] = await tx.select().from(activityTypes).where(eq(activityTypes.id, resolvedTypeId));
        resolvedType = kept ?? null;
      }

      const changes: PgUpdateSetSource<typeof tasks> = {};
      const drafts: EventDraft[] = [];
      if (clientId !== current.clientId) changes.clientId = clientId;
      if (workstreamId !== current.workstreamId) changes.workstreamId = workstreamId;
      if (parentId !== current.parentId) changes.parentId = parentId;
      if (changes.clientId !== undefined || changes.workstreamId !== undefined || changes.parentId !== undefined) {
        drafts.push({
          kind: "moved",
          from: moveSnapshot(current),
          to: moveSnapshot({ clientId, workstreamId, parentId }),
        });
      }

      if (changingType && resolvedTypeId !== current.activityTypeId) {
        changes.activityTypeId = resolvedTypeId;
        drafts.push({ kind: "field_changed", to: { field: "activityType" } });
      }

      if (fields.status !== undefined && fields.status !== current.status) {
        if (resolvedType?.isUmbrella) {
          const message = "Tarefa guarda-chuva não tem status próprio: ele é calculado das filhas.";
          throw new DataError("invalid_input", message, { status: message });
        }
        if (!canTransition(current.status, fields.status, { skipsInternalReview: resolvedType?.skipsInternalReview ?? false })) {
          const message = transitionErrorMessage(current.status, fields.status);
          throw new DataError("invalid_input", message, { status: message });
        }
        if (current.status === "briefing" && fields.status === "todo" && !resolvedTypeId) {
          const message = "Escolha o tipo de atividade antes de mover para A fazer.";
          throw new DataError("invalid_input", message, { activityTypeId: message });
        }
        changes.status = fields.status;
        changes.position = endOfStatus(fields.status);
        drafts.push({ kind: "status_changed", from: current.status, to: fields.status });
      }

      if (fields.title !== undefined) changes.title = fields.title;
      if (fields.title !== undefined && fields.title !== current.title) {
        drafts.push({ kind: "field_changed", to: { field: "title" } });
      }
      if (fields.description !== undefined) changes.description = fields.description;
      if (fields.description !== undefined && fields.description !== current.description) {
        drafts.push({ kind: "field_changed", to: { field: "description" } });
      }
      if (fields.priority !== undefined && fields.priority !== current.priority) {
        changes.priority = fields.priority;
        drafts.push({ kind: "field_changed", to: { field: "priority" } });
      }
      if (fields.source !== undefined && fields.source !== current.source) {
        changes.source = fields.source;
        drafts.push({ kind: "field_changed", to: { field: "source" } });
      }
      if (fields.assigneeId !== undefined && fields.assigneeId !== current.assigneeId) {
        changes.assigneeId = fields.assigneeId;
        drafts.push({ kind: "assignee_changed", from: current.assigneeId, to: fields.assigneeId });
      }
      const dueAtChanged =
        fields.dueAt !== undefined && (fields.dueAt?.getTime() ?? null) !== (current.dueAt?.getTime() ?? null);
      if (dueAtChanged) {
        changes.dueAt = fields.dueAt!;
        drafts.push({
          kind: "due_changed",
          from: current.dueAt?.toISOString() ?? null,
          to: fields.dueAt?.toISOString() ?? null,
        });
      }
      const linkFields = [
        ["copyUrl", fields.copyUrl, current.copyUrl],
        ["kvUrl", fields.kvUrl, current.kvUrl],
        ["creativeUrl", fields.creativeUrl, current.creativeUrl],
        ["landingPageUrl", fields.landingPageUrl, current.landingPageUrl],
      ] as const;
      for (const [name, next, previous] of linkFields) {
        if (next !== undefined && next !== previous) {
          changes[name] = next;
          drafts.push({ kind: "field_changed", to: { field: name } });
        }
      }

      if (Object.keys(changes).length === 0) {
        const [unchanged] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
        return [unchanged];
      }
      const [updated] = await tx.update(tasks).set(changes).where(eq(tasks.id, taskId)).returning();

      // The subtree follows a move in the same transaction, each descendant with its own moved event.
      if (changes.clientId !== undefined || changes.workstreamId !== undefined) {
        const descendants = await descendantIds(tx, taskId);
        if (descendants.length > 0) {
          const olds = await tx
            .select({
              id: tasks.id,
              clientId: tasks.clientId,
              workstreamId: tasks.workstreamId,
              parentId: tasks.parentId,
            })
            .from(tasks)
            .where(inArray(tasks.id, descendants));
          await tx
            .update(tasks)
            .set({ clientId: updated.clientId, workstreamId: updated.workstreamId })
            .where(inArray(tasks.id, descendants));
          for (const old of olds) {
            await appendEvents(tx, old.id, actor, [
              {
                kind: "moved",
                from: moveSnapshot(old),
                to: moveSnapshot({ clientId: updated.clientId, workstreamId: updated.workstreamId, parentId: old.parentId }),
              },
            ]);
          }
        }
      }
      await appendEvents(tx, taskId, actor, drafts);
      return [updated];
    });
    if (!task) throw new DataError("not_found", "Tarefa não encontrada.");
    return task;
  } catch (error) {
    rethrowReference(error);
  }
}

export function setTaskStatus(id: unknown, status: unknown, actor?: TaskActor): Promise<Task> {
  return updateTask(id, { status }, actor);
}

export function setTaskPriority(id: unknown, priority: unknown, actor?: TaskActor): Promise<Task> {
  return updateTask(id, { priority }, actor);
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
  const open = taskOpenCondition();
  const activeClient = isNull(clients.archivedAt);
  const warning = or(sql`${dueDay} < ${today}`, and(sql`${dueDay} = ${today}`, eq(tasks.priority, "urgent")))!;

  const openTasks = db
    .select({ value: sql<number>`count(*)::int` })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
    .where(and(open, activeClient));
  const [openRow] = await openTasks;
  const [warningRow] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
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
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
    .where(and(open, activeClient, warning))
    .orderBy(asc(tasks.dueAt))
    .limit(limit);
  return {
    openTaskCount: openRow.value,
    warningCount: warningRow.value,
    warnings: warnings.map((row) => ({ ...row, dueAt: row.dueAt! })),
  };
}

/** Deletes a task; its children and events go with it (ON DELETE CASCADE). */
export async function deleteTask(id: unknown): Promise<void> {
  const taskId = parseId(id, "Tarefa");
  const { db } = getDb();
  const deleted = await db.delete(tasks).where(eq(tasks.id, taskId)).returning({ id: tasks.id });
  if (deleted.length === 0) throw new DataError("not_found", "Tarefa não encontrada.");
}
