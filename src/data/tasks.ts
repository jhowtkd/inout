import { and, asc, desc, eq, gte, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { getDb, type Database, type DbTransaction } from "@/db/client";
import { activityTypes, clients, taskEvents, tasks, workstreams } from "@/db/schema";
import { assertActiveClient } from "./clients";
import { DataError, pgErrorCode } from "./errors";
import { foldForSearch } from "@/search-text";
import { writeTaskEvent } from "./task-events";
import { STATUS_ORDER, canTransition, transitionErrorMessage } from "./transitions";
import {
  DEADLINE_WARNING_FILTERS,
  DEADLINE_WARNINGS_PAGE_SIZE,
  OPEN_TASK_STATUSES,
  TASK_DUE_GROUPS,
  TASK_GROUP_PAGE_SIZE,
  TASK_PRIORITIES,
  TASK_SOURCES,
  TASK_STATUSES,
  type ActivityType,
  type CompanionSummary,
  type DeadlineWarningsPage,
  type Task,
  type TaskActor,
  type TaskDueCounts,
  type TaskDueGroup,
  type TaskEventKind,
  type TaskGroupPage,
  type TaskListItem,
  type TaskSearchHit,
  type TaskStatus,
  type TaskStatusCounts,
  type TaskWithDetails,
  type WorkspaceTaskDueGroups,
  type WorkspaceTaskGroups,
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
const WORKSPACE_GROUP_FILTER_KEYS = ["clientId", "status", "search", "workstreamId"] as const;
const TASK_GROUP_PAGE_KEYS = ["clientId", "workstreamId", "search", "status", "limit", "offset"] as const;
const TASK_DUE_GROUP_PAGE_KEYS = ["clientId", "workstreamId", "search", "status", "group", "limit", "offset"] as const;
const OPEN_DUE_GROUPS: readonly TaskDueGroup[] = TASK_DUE_GROUPS.filter((group) => group !== "done");
const TASK_GROUP_PAGE_MAX = 100;
const TASK_GROUP_OFFSET_MAX = 1_000_000;
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 25_000;
export const SEARCH_MAX = 200;
/** How deep a task may sit: a top task (0), a delivery (1) or a step (2). */
const MAX_TASK_DEPTH = 2;

type TaskRow = typeof tasks.$inferSelect;

function readTaskFields(reader: InputReader, mode: "create" | "update") {
  // On creation the client is required unless a mother is given (a child inherits it); createTask enforces
  // the "one of the two" rule after the strict read, so a missing client alone is not a reader issue here.
  const needsClient = mode === "create" && !reader.has("parentId");
  const clientId = needsClient || reader.has("clientId") ? reader.uuid("clientId", "Cliente") : undefined;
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

// An import can exceed the editor limits. Allow corrections up to the stored length,
// using the locked row so an edit cannot grow an oversized field or rely on stale data.
function readTaskText(reader: InputReader, current?: TaskRow) {
  const imported = current?.externalRef ? current : undefined;
  const title = !current || reader.has("title")
    ? reader.string("title", { max: Math.max(TITLE_MAX, imported?.title.length ?? 0), label: "Título" })
    : undefined;
  const description = reader.has("description")
    ? reader.nullableText("description", {
        max: Math.max(DESCRIPTION_MAX, imported?.description?.length ?? 0), label: "Descrição",
      })
    : undefined;
  return { title, description };
}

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
 * Exported so createCorrectiveTask takes it before the client row too, keeping the global lock order:
 * status group -> clients -> agent_alerts -> tasks.
 */
export async function lockStatusGroup(tx: Pick<Database, "execute">, status: TaskStatus) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`inout:tasks:position:${status}`}))`);
}

/** Next position at the end of a status group, computed in the same statement that writes it. */
function endOfStatus(status: TaskStatus): SQL {
  return sql`(select coalesce(max(${tasks.position}), -1) + 1 from ${tasks} where ${tasks.status} = ${status})`;
}

/** Next position at the end of a mother's children, computed in the same statement that writes it. */
function endOfChildren(parentId: string): SQL {
  return sql`(select coalesce(max(${tasks.position}), -1) + 1 from ${tasks} where ${tasks.parentId} = ${parentId})`;
}

// ---- List search ----

interface SearchMatches {
  /** Tasks that match by themselves (title, code or description), at any depth. */
  matched: ReadonlySet<string>;
  /** The top tasks of the trees holding a match: what the list shows. */
  rootIds: string[];
}

type ListReader = Pick<Database, "select" | "execute">;

/**
 * A search compares the text first and loads the rows after. Both read one snapshot, so an edit in between
 * never leaves a row marked for text it no longer has.
 */
function readList<T>(search: string | null | undefined, read: (db: ListReader) => Promise<T>): Promise<T> {
  const { db } = getDb();
  return search ? db.transaction(read, { isolationLevel: "repeatable read", accessMode: "read only" }) : read(db);
}

/**
 * The list search. Text is compared here, not in SQL, so it reads exactly like the command palette
 * (foldForSearch). Only active clients, narrowed to the selected client and front, which descendants inherit
 * from their root; the status filter applies to the root alone.
 */
export async function findSearchMatches(
  db: Pick<Database, "select">, search: string, clientId?: string, workstreamId?: string,
): Promise<SearchMatches> {
  const needle = foldForSearch(search);
  const rows = await db
    .select({
      id: tasks.id, parentId: tasks.parentId, code: tasks.code, title: tasks.title, description: tasks.description,
    })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .where(and(
      isNull(clients.archivedAt),
      clientId ? eq(tasks.clientId, clientId) : undefined,
      workstreamId ? eq(tasks.workstreamId, workstreamId) : undefined,
    ));

  const parents = new Map(rows.map((row) => [row.id, row.parentId]));
  const matched = new Set<string>();
  const rootIds = new Set<string>();
  for (const row of rows) {
    if (![row.code, row.title, row.description].some((text) => text && foldForSearch(text).includes(needle))) continue;
    matched.add(row.id);
    let id = row.id;
    for (let parent = parents.get(id); parent; parent = parents.get(id)) id = parent;
    rootIds.add(id);
  }
  return { matched, rootIds: [...rootIds] };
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

/** The topmost ancestor of a task (the task itself when it is top-level), in one recursive read. */
async function rootAncestorRef(
  db: Queryable, taskId: string,
): Promise<{ id: string; code: string; title: string } | null> {
  const result = await db.execute<{ id: string; code: string; title: string }>(sql`
    with recursive chain(id, parent_id, code, title, depth) as (
      select ${tasks.id}, ${tasks.parentId}, ${tasks.code}, ${tasks.title}, 0 from ${tasks} where ${tasks.id} = ${taskId}
      union all
      select ${tasks.id}, ${tasks.parentId}, ${tasks.code}, ${tasks.title}, chain.depth + 1
      from ${tasks} join chain on ${tasks.id} = chain.parent_id
    ) select id, code, title from chain order by depth desc limit 1`);
  const row = result.rows[0];
  return row ? { id: row.id, code: row.code, title: row.title } : null;
}

/**
 * attachChildren points every descendant at the loaded root; when the loaded task is itself a subtask, that
 * root is not the principal. Re-point the whole tree at the topmost ancestor so the panel can link back to it.
 */
async function resolveRootTask(task: TaskWithDetails): Promise<TaskWithDetails> {
  if (!task.parentId) return task;
  const ref = await rootAncestorRef(getDb().db, task.id);
  const rootRef = ref && ref.id !== task.id ? ref : null;
  task.rootTask = rootRef;
  if (rootRef) {
    const walk = (node: TaskWithDetails) => {
      for (const child of node.children) {
        child.rootTask = rootRef;
        walk(child);
      }
    };
    walk(task);
  }
  return task;
}

/**
 * What a childless umbrella displays. Provisional product decision (to confirm): "Não iniciado" until the
 * first child exists, whatever is stored. Kept in one function so the decision is easy to swap later.
 * taskOpenCondition() encodes this same choice in SQL (a childless umbrella counts as open exactly when
 * this status is open): change both together — the agreement test in nucleo-fluxo-r3 fails if they diverge.
 */
export function childlessUmbrellaStatus(): TaskStatus {
  return "not_started";
}

/** Umbrella display status: done when every child is done, otherwise the least advanced child status. */
function deriveUmbrellaStatus(_stored: TaskStatus, childStatuses: readonly TaskStatus[]): TaskStatus {
  if (childStatuses.length === 0) return childlessUmbrellaStatus();
  if (childStatuses.every((status) => status === "done")) return "done";
  return childStatuses.reduce((least, status) =>
    STATUS_ORDER.indexOf(status) < STATUS_ORDER.indexOf(least) ? status : least,
  );
}

/**
 * Whether a task counts as open, for SQL queries that already join the activity type. Plain tasks are open
 * while their stored status is not done; umbrellas mirror the read-time derivation on both levels. The
 * childless branches below (no children, no grandchildren, grandchild umbrella) encode
 * childlessUmbrellaStatus() — today not_started, which is open: change both together, because the
 * agreement test in nucleo-fluxo-r3 fails if they diverge. Level 2 loads no children, so a grandchild
 * umbrella always displays the childless status and counts as open. Assumes at most two levels below the
 * top task, which the writers enforce.
 */
function buildTaskConditions({
  clientId,
  workstreamId,
  parentId,
  includeArchivedClients,
  searchRootIds,
}: {
  clientId?: string;
  workstreamId?: string;
  parentId: string | null;
  includeArchivedClients: boolean;
  /** With a search on, the only roots that may show (findSearchMatches). */
  searchRootIds?: string[];
}): SQL[] {
  const conditions: SQL[] = [];
  if (clientId) conditions.push(eq(tasks.clientId, clientId));
  if (workstreamId) conditions.push(eq(tasks.workstreamId, workstreamId));
  conditions.push(parentId === null ? isNull(tasks.parentId) : eq(tasks.parentId, parentId));
  if (!includeArchivedClients) conditions.push(isNull(clients.archivedAt));
  // One array parameter: a broad term can match more roots than a statement takes parameters.
  if (searchRootIds) conditions.push(sql`${tasks.id} = any(${sql.param(searchRootIds)}::uuid[])`);
  return conditions;
}

function emptyStatusCounts(): TaskStatusCounts {
  return Object.fromEntries(TASK_STATUSES.map((status) => [status, 0])) as TaskStatusCounts;
}

function emptyDueCounts(): TaskDueCounts {
  return Object.fromEntries(TASK_DUE_GROUPS.map((group) => [group, 0])) as TaskDueCounts;
}

/** SQL bounds of the due grouping: today and the coming Sunday (inclusive) in São Paulo time, like the daily overview. */
function dueGroupBounds(now: Date): { today: SQL; sunday: SQL } {
  const today = sql`(${now.toISOString()}::timestamptz at time zone 'America/Sao_Paulo')::date`;
  const sunday = sql`(${today} + (7 - extract(isodow from ${today})::int))`;
  return { today, sunday };
}

/**
 * Bucket of a root task in the due grouping. Expects the CTE columns `displayed_status` and `due_at`.
 * Completed tasks (displayed status done) go to their own group at the end, whatever their deadline.
 */
function dueGroupCaseSql(today: SQL, sunday: SQL): SQL<TaskDueGroup> {
  const dueDay = sql`(due_at at time zone 'America/Sao_Paulo')::date`;
  return sql<TaskDueGroup>`case
    when displayed_status = 'done' then 'done'
    when due_at is null then 'no_due'
    when ${dueDay} < ${today} then 'late'
    when ${dueDay} = ${today} then 'today'
    when ${dueDay} <= ${sunday} then 'week'
    else 'later'
  end`;
}

/**
 * Displayed status of a task in SQL, mirroring deriveUmbrellaStatus() and childlessUmbrellaStatus()
 * across two child levels. Relies on public.task_status enum order matching STATUS_ORDER (least
 * advanced first, done last), so Postgres min() yields the least advanced child status or done when all
 * children are done. Assumes the caller joins clients and left-joins activityTypes.
 */
export function displayedStatusSql(): SQL<TaskStatus> {
  const childless = childlessUmbrellaStatus();
  const grandchildStatus = sql`
    case
      when gc_type.is_umbrella is true then ${childless}::"public"."task_status"
      else gc.status
    end`;
  const childStatus = sql`
    case
      when c_type.is_umbrella is true then coalesce(
        (
          select min(${grandchildStatus})
          from ${tasks} as gc
          left join ${activityTypes} as gc_type on gc_type.id = gc.activity_type_id
          where gc.parent_id = c.id
        ),
        ${childless}::"public"."task_status"
      )
      else c.status
    end`;
  return sql<TaskStatus>`
    case
      when ${activityTypes.isUmbrella} is true then coalesce(
        (
          select min(${childStatus})
          from ${tasks} as c
          left join ${activityTypes} as c_type on c_type.id = c.activity_type_id
          where c.parent_id = ${tasks.id}
        ),
        ${childless}::"public"."task_status"
      )
      else ${tasks.status}
    end`;
}

export function taskOpenCondition(): SQL {
  return sql`(
    (${activityTypes.isUmbrella} is distinct from true and ${tasks.status} <> 'done')
    or (
      ${activityTypes.isUmbrella} is true
      and (
        exists(
          select 1 from ${tasks} as open_child
          left join ${activityTypes} as open_child_type on open_child_type.id = open_child.activity_type_id
          where open_child.parent_id = ${tasks.id} and (
            (open_child_type.is_umbrella is distinct from true and open_child.status <> 'done')
            or (
              open_child_type.is_umbrella is true
              and (
                exists(
                  select 1 from ${tasks} as open_grandchild
                  left join ${activityTypes} as open_grandchild_type
                    on open_grandchild_type.id = open_grandchild.activity_type_id
                  where open_grandchild.parent_id = open_child.id and (
                    (open_grandchild_type.is_umbrella is distinct from true and open_grandchild.status <> 'done')
                    or open_grandchild_type.is_umbrella is true
                  )
                )
                or not exists(
                  select 1 from ${tasks} as any_grandchild where any_grandchild.parent_id = open_child.id
                )
              )
            )
          )
        )
        or not exists(select 1 from ${tasks} as any_child where any_child.parent_id = ${tasks.id})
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

/** Children read in checklist order: position first, so advancing one never reorders the others. */
const CHILD_ORDER = [asc(tasks.position), asc(tasks.createdAt)] as const;

/** Deterministic order within a displayed-status group, shared by initial load and "Carregar mais". */
const GROUP_ORDER = [...CHILD_ORDER, asc(tasks.id)] as const;

const ROOT_ORDER = [asc(tasks.status), ...CHILD_ORDER] as const;

type TreeFields = Pick<Task, "id" | "parentId" | "status" | "code" | "title"> & {
  activityType: Pick<ActivityType, "isUmbrella"> | null;
  rootTask?: { id: string; code: string; title: string } | null;
};
type TaskTree<T> = T & { children: TaskTree<T>[]; derivedStatus: TaskStatus | null };

/** Both projections load the same two levels and derive display status bottom up. */
async function attachChildren<T extends TreeFields>(
  roots: T[], load: (parentIds: string[]) => Promise<T[]>,
): Promise<TaskTree<T>[]> {
  if (!roots.length) return [];
  const children = await load(roots.map(t => t.id));
  const grandchildren = children.length ? await load(children.map(t => t.id)) : [];
  const byParent = new Map<string, T[]>();
  for (const row of [...children, ...grandchildren]) {
    const list = byParent.get(row.parentId!) ?? [];
    list.push(row);
    byParent.set(row.parentId!, list);
  }

  function build(task: T): TaskTree<T> {
    const children = (byParent.get(task.id) ?? []).map(build);
    const derivedStatus = task.activityType?.isUmbrella
      ? deriveUmbrellaStatus(task.status, children.map(child => child.derivedStatus ?? child.status))
      : null;
    return { ...task, children, derivedStatus };
  }
  const trees = roots.map(build);
  // Each descendant points back at the root of its tree, so a subtask opened on its own can name its principal.
  for (const tree of trees) {
    const ref = { id: tree.id, code: tree.code, title: tree.title };
    tree.rootTask = null;
    const walk = (node: TaskTree<T>) => {
      for (const child of node.children) {
        child.rootTask = ref;
        walk(child);
      }
    };
    walk(tree);
  }
  return trees;
}

function detailFields(row: JoinedTaskRow) {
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
    // The editor loads events on demand (listTaskEvents, paginated).
    events: [],
    rootTask: null,
  };
}

function attachDetails(rows: JoinedTaskRow[]): Promise<TaskWithDetails[]> {
  return attachChildren(rows.map(detailFields), async ids => {
    const children = await joinedTaskQuery(getDb().db)
      .where(inArray(tasks.parentId, ids))
      .orderBy(...CHILD_ORDER);
    return children.map(detailFields);
  });
}

function leanJoinedTaskQuery(db: ListReader) {
  return db
    .select({
      id: tasks.id,
      number: tasks.number,
      code: tasks.code,
      clientId: tasks.clientId,
      assigneeId: tasks.assigneeId,
      parentId: tasks.parentId,
      activityTypeId: tasks.activityTypeId,
      workstreamId: tasks.workstreamId,
      title: tasks.title,
      status: tasks.status,
      priority: tasks.priority,
      source: tasks.source,
      dueAt: tasks.dueAt,
      position: tasks.position,
      createdAt: tasks.createdAt,
      updatedAt: tasks.updatedAt,
      client: {
        id: clients.id,
        name: clients.name,
        slug: clients.slug,
        healthStatus: clients.healthStatus,
      },
      activityType: {
        id: activityTypes.id,
        name: activityTypes.name,
        area: activityTypes.area,
        skipsInternalReview: activityTypes.skipsInternalReview,
        isUmbrella: activityTypes.isUmbrella,
      },
      workstream: {
        id: workstreams.id,
        name: workstreams.name,
      },
    })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
    .leftJoin(workstreams, eq(tasks.workstreamId, workstreams.id));
}

type LeanJoinedRow = Awaited<ReturnType<typeof leanJoinedTaskQuery>>[number];

function leanFields(row: LeanJoinedRow, matched?: ReadonlySet<string>) {
  return {
    ...row,
    rootTask: null,
    ...(matched?.has(row.id) ? { isSearchMatch: true } : {}),
    activityType: row.activityType?.id ? row.activityType : null,
    workstream: row.workstream?.id ? row.workstream : null,
    detailsLoaded: false as const,
  };
}

function attachLeanDetails(
  db: ListReader, rows: LeanJoinedRow[], matched?: ReadonlySet<string>,
): Promise<TaskListItem[]> {
  const fields = (row: LeanJoinedRow) => leanFields(row, matched);
  return attachChildren(rows.map(fields), async (ids) => {
    const children = await leanJoinedTaskQuery(db)
      .where(inArray(tasks.parentId, ids))
      .orderBy(...CHILD_ORDER);
    return children.map(fields);
  });
}

export interface TaskSearchFilters {
  /** Only tasks whose displayed status (derived for umbrellas) is open. */
  openOnly?: boolean;
  /** Displayed status (derived for umbrellas). */
  status?: TaskStatus;
  /** Due day in São Paulo time, YYYY-MM-DD, inclusive. */
  from?: string;
  /** Due day in São Paulo time, YYYY-MM-DD, inclusive. */
  to?: string;
}

/** Read-only search projection: descriptions and editor fields stay out of every level. */
export async function listTasksForSearch(
  clientId?: string | string[],
  db: Pick<Database, "select"> = getDb().db,
  filters: TaskSearchFilters = {},
) {
  const dueDay = sql`(${tasks.dueAt} at time zone 'America/Sao_Paulo')::date`;
  const conditions = [
    isNull(clients.archivedAt),
    Array.isArray(clientId) ? inArray(tasks.clientId, clientId) : clientId ? eq(tasks.clientId, clientId) : undefined,
    filters.openOnly ? taskOpenCondition() : undefined,
    filters.status ? sql`${displayedStatusSql()} = ${filters.status}::"public"."task_status"` : undefined,
    filters.from ? sql`${dueDay} >= ${filters.from}::date` : undefined,
    filters.to ? sql`${dueDay} <= ${filters.to}::date` : undefined,
  ];
  const rows = await db.select({
    id: tasks.id, parentId: tasks.parentId, code: tasks.code, title: tasks.title,
    status: tasks.status, priority: tasks.priority, dueAt: tasks.dueAt,
    assigneeId: tasks.assigneeId, workstreamId: tasks.workstreamId,
    position: tasks.position, createdAt: tasks.createdAt,
    client: { id: clients.id, name: clients.name },
    activityType: { isUmbrella: activityTypes.isUmbrella },
    workstream: { name: workstreams.name },
    derivedStatus: sql<TaskStatus | null>`case when ${activityTypes.isUmbrella} is true then ${displayedStatusSql()} else null end`,
    hasChildren: sql<boolean>`exists(select 1 from ${tasks} as child where child.parent_id = ${tasks.id})`,
  }).from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
    .leftJoin(workstreams, eq(tasks.workstreamId, workstreams.id))
    .where(and(...conditions))
    .orderBy(...ROOT_ORDER);

  type SearchNode = (typeof rows)[number] & { children: SearchNode[] };
  const nodes = new Map<string, SearchNode>();
  const roots: SearchNode[] = [];
  for (const row of rows) nodes.set(row.id, { ...row, children: [] });
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  const byChildOrder = (a: SearchNode, b: SearchNode) =>
    a.position - b.position || a.createdAt.getTime() - b.createdAt.getTime();
  const sortChildren = (node: SearchNode) => {
    node.children.sort(byChildOrder);
    for (const child of node.children) sortChildren(child);
  };
  for (const root of roots) sortChildren(root);
  return roots;
}

export type TaskForSearch = Awaited<ReturnType<typeof listTasksForSearch>>[number];

/** How many tasks the command palette shows for one query. */
export const PALETTE_TASK_LIMIT = 8;

function flattenForSearch(roots: TaskForSearch[], out: TaskForSearch[] = []): TaskForSearch[] {
  for (const root of roots) {
    out.push(root);
    flattenForSearch(root.children, out);
  }
  return out;
}

/**
 * Read-only command palette search: tasks by code or title, children included, same visibility as the list
 * (active clients), limited to 8. Exact and prefix code matches
 * come first, then title matches, preserving the list order on ties. Empty query returns no tasks.
 */
export async function searchTasksForPalette(query: unknown): Promise<TaskSearchHit[]> {
  const reader = new InputReader({ query }, ["query"]);
  const text = reader.nullableText("query", { max: SEARCH_MAX, label: "Busca" });
  reader.done();
  if (!text) return [];

  const needle = foldForSearch(text);
  const rows = flattenForSearch(await listTasksForSearch());
  const scored: Array<{ row: TaskForSearch; score: number; index: number }> = [];
  rows.forEach((row, index) => {
    const code = foldForSearch(row.code);
    const title = foldForSearch(row.title);
    const score =
      code === needle ? 0
        : code.startsWith(needle) ? 1
          : code.includes(needle) ? 2
            : title.startsWith(needle) ? 3
              : title.includes(needle) ? 4
                : -1;
    if (score >= 0) scored.push({ row, score, index });
  });
  scored.sort((a, b) => a.score - b.score || a.index - b.index);
  return scored.slice(0, PALETTE_TASK_LIMIT).map(({ row }) => ({
    id: row.id,
    code: row.code,
    title: row.title,
    clientName: row.client.name,
    status: row.derivedStatus ?? row.status,
  }));
}

/**
 * Initial workspace projection: counts matching root tasks per displayed status and returns up to
 * `limit` lean root rows (plus two child levels, without descriptions/links/events) per open group.
 * Completed ("done") rows are omitted unless requested by `filter.status === "done"` or a search is on, when
 * every group with a result loads so none of them stays hidden.
 */
export async function listWorkspaceTaskGroups(
  filter: unknown = {},
  options: { limit?: number } = {},
): Promise<WorkspaceTaskGroups> {
  const reader = new InputReader(filter ?? {}, WORKSPACE_GROUP_FILTER_KEYS);
  const clientId = reader.has("clientId") ? reader.uuid("clientId", "Cliente") : undefined;
  const status = reader.has("status") ? reader.oneOf("status", TASK_STATUSES, "Status") : undefined;
  const workstreamId = reader.has("workstreamId") ? reader.uuid("workstreamId", "Frente") : undefined;
  const search = reader.has("search") ? reader.nullableText("search", { max: SEARCH_MAX, label: "Busca" }) : undefined;
  reader.done();

  const optionsReader = new InputReader(options ?? {}, ["limit"]);
  const limit = optionsReader.has("limit")
    ? optionsReader.int("limit", { min: 1, max: TASK_GROUP_PAGE_MAX, label: "Limite" })!
    : TASK_GROUP_PAGE_SIZE;
  optionsReader.done();

  return readList(search, async (db) => {
    const matches = search ? await findSearchMatches(db, search, clientId, workstreamId) : null;
    const baseWhere = and(
      ...buildTaskConditions({
        clientId,
        workstreamId,
        parentId: null,
        includeArchivedClients: false,
        searchRootIds: matches?.rootIds,
      }),
    )!;

    const countResult = await db.execute<{ status: TaskStatus; count: number }>(sql`
      with filtered as (
        select ${displayedStatusSql()} as displayed_status
        from ${tasks}
        inner join ${clients} on ${eq(tasks.clientId, clients.id)}
        left join ${activityTypes} on ${eq(tasks.activityTypeId, activityTypes.id)}
        where ${baseWhere}
      )
      select displayed_status as status, count(*)::int as count
      from filtered
      ${status ? sql`where displayed_status = ${status}::"public"."task_status"` : sql``}
      group by displayed_status`);

    const statusCounts = emptyStatusCounts();
    for (const row of countResult.rows) statusCounts[row.status] = row.count;

    const statusesToLoad = status
      ? statusCounts[status] > 0
        ? [status]
        : []
      : (search ? TASK_STATUSES : OPEN_TASK_STATUSES).filter((entry) => statusCounts[entry] > 0);

    if (statusesToLoad.length === 0) return { tasks: [], statusCounts };

    const idResult = await db.execute<{ id: string }>(sql`
      with filtered as (
        select ${tasks.id} as id, ${tasks.position} as position, ${tasks.createdAt} as created_at,
               ${displayedStatusSql()} as displayed_status
        from ${tasks}
        inner join ${clients} on ${eq(tasks.clientId, clients.id)}
        left join ${activityTypes} on ${eq(tasks.activityTypeId, activityTypes.id)}
        where ${baseWhere}
      ),
      ranked as (
        select id,
               row_number() over (partition by displayed_status order by position asc, created_at asc, id asc) as rn
        from filtered
        where displayed_status in (${sql.join(statusesToLoad.map((entry) => sql`${entry}::"public"."task_status"`), sql`, `)})
      )
      select id from ranked where rn <= ${limit}`);

    const rootIds = idResult.rows.map((row) => row.id);
    if (rootIds.length === 0) return { tasks: [], statusCounts };

    const rows = await leanJoinedTaskQuery(db)
      .where(inArray(tasks.id, rootIds))
      .orderBy(...GROUP_ORDER);
    return {
      tasks: await attachLeanDetails(db, rows, matches?.matched),
      statusCounts,
    };
  });
}

/** One page of lean root tasks for a single displayed-status group ("Carregar mais" or expanding Concluído). */
export async function listTaskGroupPage(input: unknown): Promise<TaskGroupPage> {
  const reader = new InputReader(input ?? {}, TASK_GROUP_PAGE_KEYS);
  const clientId = reader.has("clientId") ? reader.uuid("clientId", "Cliente") : undefined;
  const workstreamId = reader.has("workstreamId") ? reader.uuid("workstreamId", "Frente") : undefined;
  const search = reader.has("search") ? reader.nullableText("search", { max: SEARCH_MAX, label: "Busca" }) : undefined;
  const status = reader.oneOf("status", TASK_STATUSES, "Status");
  const limit = reader.has("limit")
    ? reader.int("limit", { min: 1, max: TASK_GROUP_PAGE_MAX, label: "Limite" })!
    : TASK_GROUP_PAGE_SIZE;
  const offset = reader.has("offset")
    ? reader.int("offset", { min: 0, max: TASK_GROUP_OFFSET_MAX, label: "Deslocamento" })!
    : 0;
  reader.done();

  return readList(search, async (db) => {
    const matches = search ? await findSearchMatches(db, search, clientId, workstreamId) : null;
    const baseWhere = and(
      ...buildTaskConditions({
        clientId,
        workstreamId,
        parentId: null,
        includeArchivedClients: false,
        searchRootIds: matches?.rootIds,
      }),
    )!;

    const idResult = await db.execute<{ id: string }>(sql`
      with filtered as (
        select ${tasks.id} as id, ${tasks.position} as position, ${tasks.createdAt} as created_at,
               ${displayedStatusSql()} as displayed_status
        from ${tasks}
        inner join ${clients} on ${eq(tasks.clientId, clients.id)}
        left join ${activityTypes} on ${eq(tasks.activityTypeId, activityTypes.id)}
        where ${baseWhere}
      )
      select id
      from filtered
      where displayed_status = ${status!}::"public"."task_status"
      order by position asc, created_at asc, id asc
      limit ${limit + 1} offset ${offset}`);

    const hasMore = idResult.rows.length > limit;
    const rootIds = idResult.rows.slice(0, limit).map((row) => row.id);
    if (rootIds.length === 0) return { tasks: [], hasMore: false };

    const rows = await leanJoinedTaskQuery(db)
      .where(inArray(tasks.id, rootIds))
      .orderBy(...GROUP_ORDER);
    return {
      tasks: await attachLeanDetails(db, rows, matches?.matched),
      hasMore,
    };
  });
}

/**
 * Due grouping sibling of listWorkspaceTaskGroups: counts matching root tasks per due bucket in São
 * Paulo time (late, today, this week up to Sunday like the daily overview, later, no due date) and
 * returns up to `limit` lean root rows per open bucket. Completed tasks (displayed status done) stay
 * out of the initial load unless the status filter asks for them or a search is on; they live in their
 * own group at the end, collapsed outside a search. Also returns the same filtered status counts as the
 * status grouping, so the header subtitle does not change when the grouping does.
 */
export async function listWorkspaceTaskGroupsByDue(
  filter: unknown = {},
  options: { limit?: number } = {},
  now: Date = new Date(),
): Promise<WorkspaceTaskDueGroups> {
  const reader = new InputReader(filter ?? {}, WORKSPACE_GROUP_FILTER_KEYS);
  const clientId = reader.has("clientId") ? reader.uuid("clientId", "Cliente") : undefined;
  const status = reader.has("status") ? reader.oneOf("status", TASK_STATUSES, "Status") : undefined;
  const workstreamId = reader.has("workstreamId") ? reader.uuid("workstreamId", "Frente") : undefined;
  const search = reader.has("search") ? reader.nullableText("search", { max: SEARCH_MAX, label: "Busca" }) : undefined;
  reader.done();

  const optionsReader = new InputReader(options ?? {}, ["limit"]);
  const limit = optionsReader.has("limit")
    ? optionsReader.int("limit", { min: 1, max: TASK_GROUP_PAGE_MAX, label: "Limite" })!
    : TASK_GROUP_PAGE_SIZE;
  optionsReader.done();

  return readList(search, async (db) => {
    const matches = search ? await findSearchMatches(db, search, clientId, workstreamId) : null;
    const baseWhere = and(
      ...buildTaskConditions({
        clientId,
        workstreamId,
        parentId: null,
        includeArchivedClients: false,
        searchRootIds: matches?.rootIds,
      }),
    )!;
    const { today, sunday } = dueGroupBounds(now);

    const countResult = await db.execute<{ status: TaskStatus; group: TaskDueGroup; count: number }>(sql`
      with filtered as (
        select ${displayedStatusSql()} as displayed_status, ${tasks.dueAt} as due_at
        from ${tasks}
        inner join ${clients} on ${eq(tasks.clientId, clients.id)}
        left join ${activityTypes} on ${eq(tasks.activityTypeId, activityTypes.id)}
        where ${baseWhere}
      ),
      bucketed as (
        select displayed_status, ${dueGroupCaseSql(today, sunday)} as due_group
        from filtered
      )
      select displayed_status as status, due_group as "group", count(*)::int as count
      from bucketed
      ${status ? sql`where displayed_status = ${status}::"public"."task_status"` : sql``}
      group by displayed_status, due_group`);

    const statusCounts = emptyStatusCounts();
    const dueCounts = emptyDueCounts();
    for (const row of countResult.rows) {
      statusCounts[row.status] += row.count;
      dueCounts[row.group] += row.count;
    }

    const groupsToLoad: TaskDueGroup[] =
      status === "done"
        ? dueCounts.done > 0
          ? ["done"]
          : []
        : (search ? TASK_DUE_GROUPS : OPEN_DUE_GROUPS).filter((group) => dueCounts[group] > 0);
    if (groupsToLoad.length === 0) return { tasks: [], dueCounts, statusCounts };

    const idResult = await db.execute<{ id: string }>(sql`
      with filtered as (
        select ${tasks.id} as id, ${tasks.position} as position, ${tasks.createdAt} as created_at,
               ${displayedStatusSql()} as displayed_status, ${tasks.dueAt} as due_at
        from ${tasks}
        inner join ${clients} on ${eq(tasks.clientId, clients.id)}
        left join ${activityTypes} on ${eq(tasks.activityTypeId, activityTypes.id)}
        where ${baseWhere}
      ),
      bucketed as (
        select id, position, created_at, displayed_status,
               ${dueGroupCaseSql(today, sunday)} as due_group
        from filtered
      ),
      ranked as (
        select id,
               row_number() over (partition by due_group order by position asc, created_at asc, id asc) as rn
        from bucketed
        where due_group in (${sql.join(groupsToLoad.map((group) => sql`${group}::text`), sql`, `)})
          ${status ? sql`and displayed_status = ${status}::"public"."task_status"` : sql``}
      )
      select id from ranked where rn <= ${limit}`);

    const rootIds = idResult.rows.map((row) => row.id);
    if (rootIds.length === 0) return { tasks: [], dueCounts, statusCounts };

    const rows = await leanJoinedTaskQuery(db)
      .where(inArray(tasks.id, rootIds))
      .orderBy(...GROUP_ORDER);
    return {
      tasks: await attachLeanDetails(db, rows, matches?.matched),
      dueCounts,
      statusCounts,
    };
  });
}

/** One page of lean root tasks for a single due bucket ("Carregar mais" or expanding Concluídas). */
export async function listTaskDueGroupPage(input: unknown, now: Date = new Date()): Promise<TaskGroupPage> {
  const reader = new InputReader(input ?? {}, TASK_DUE_GROUP_PAGE_KEYS);
  const clientId = reader.has("clientId") ? reader.uuid("clientId", "Cliente") : undefined;
  const workstreamId = reader.has("workstreamId") ? reader.uuid("workstreamId", "Frente") : undefined;
  const search = reader.has("search") ? reader.nullableText("search", { max: SEARCH_MAX, label: "Busca" }) : undefined;
  const status = reader.has("status") ? reader.oneOf("status", TASK_STATUSES, "Status") : undefined;
  const group = reader.oneOf("group", TASK_DUE_GROUPS, "Grupo");
  const limit = reader.has("limit")
    ? reader.int("limit", { min: 1, max: TASK_GROUP_PAGE_MAX, label: "Limite" })!
    : TASK_GROUP_PAGE_SIZE;
  const offset = reader.has("offset")
    ? reader.int("offset", { min: 0, max: TASK_GROUP_OFFSET_MAX, label: "Deslocamento" })!
    : 0;
  reader.done();

  return readList(search, async (db) => {
    const matches = search ? await findSearchMatches(db, search, clientId, workstreamId) : null;
    const baseWhere = and(
      ...buildTaskConditions({
        clientId,
        workstreamId,
        parentId: null,
        includeArchivedClients: false,
        searchRootIds: matches?.rootIds,
      }),
    )!;
    const { today, sunday } = dueGroupBounds(now);
    const idResult = await db.execute<{ id: string }>(sql`
      with filtered as (
        select ${tasks.id} as id, ${tasks.position} as position, ${tasks.createdAt} as created_at,
               ${displayedStatusSql()} as displayed_status, ${tasks.dueAt} as due_at
        from ${tasks}
        inner join ${clients} on ${eq(tasks.clientId, clients.id)}
        left join ${activityTypes} on ${eq(tasks.activityTypeId, activityTypes.id)}
        where ${baseWhere}
      ),
      bucketed as (
        select id, position, created_at, displayed_status,
               ${dueGroupCaseSql(today, sunday)} as due_group
        from filtered
      )
      select id
      from bucketed
      where due_group = ${group!}::text
        ${status ? sql`and displayed_status = ${status}::"public"."task_status"` : sql``}
      order by position asc, created_at asc, id asc
      limit ${limit + 1} offset ${offset}`);

    const hasMore = idResult.rows.length > limit;
    const rootIds = idResult.rows.slice(0, limit).map((row) => row.id);
    if (rootIds.length === 0) return { tasks: [], hasMore: false };

    const rows = await leanJoinedTaskQuery(db)
      .where(inArray(tasks.id, rootIds))
      .orderBy(...GROUP_ORDER);
    return {
      tasks: await attachLeanDetails(db, rows, matches?.matched),
      hasMore,
    };
  });
}

export async function getTask(id: unknown): Promise<TaskWithDetails> {
  const taskId = parseId(id, "Tarefa");
  const { db } = getDb();
  const rows = await joinedTaskQuery(db).where(eq(tasks.id, taskId));
  if (rows.length === 0) throw new DataError("not_found", "Tarefa não encontrada.");
  const [task] = await attachDetails(rows);
  return resolveRootTask(task);
}

export const TASK_CODE_PATTERN = /^IN-\d{1,9}$/i;

/**
 * One task by its friendly code (IN-123), with the same children and details as getTask. The direct
 * link of the detail panel uses it; an invalid code is refused like any other untrusted input.
 */
export async function getTaskByCode(code: unknown): Promise<TaskWithDetails> {
  if (typeof code !== "string" || !TASK_CODE_PATTERN.test(code.trim())) {
    throw new DataError("invalid_input", "Código de tarefa inválido.", { code: "Código de tarefa inválido." });
  }
  const normalized = code.trim().toUpperCase();
  const { db } = getDb();
  const rows = await joinedTaskQuery(db).where(eq(tasks.code, normalized));
  if (rows.length === 0) throw new DataError("not_found", "Tarefa não encontrada.");
  const [task] = await attachDetails(rows);
  return resolveRootTask(task);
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

interface EventDraft {
  kind: TaskEventKind;
  from?: unknown;
  to?: unknown;
  fromPosition?: number | null;
}

async function appendEvents(tx: Tx, taskId: string, actor: TaskActor | undefined, drafts: EventDraft[]) {
  for (const draft of drafts) {
    await writeTaskEvent(tx, {
      taskId,
      actor,
      kind: draft.kind,
      from: draft.from,
      to: draft.to,
      fromPosition: draft.fromPosition,
    });
  }
}

function moveSnapshot(row: Pick<TaskRow, "clientId" | "workstreamId" | "parentId">) {
  return { clientId: row.clientId, workstreamId: row.workstreamId, parentId: row.parentId };
}

/**
 * The single tree lock of every operation that creates, moves or re-homes tasks: the client rows first
 * (in id order), then the task rows (in id order). One order everywhere means two writers touching the
 * same rows never wait in a circle. The status-group advisory lock (when used) always comes before this
 * one, so advisory and row locks never invert either. Callers re-read the placement on the locked rows:
 * anything concluded before locking may already be stale.
 */
async function lockTreeForWrite(tx: Tx, clientIds: readonly string[], taskIds: readonly string[]): Promise<void> {
  for (const id of [...new Set(clientIds)].sort()) await assertActiveClient(id, tx);
  for (const id of [...new Set(taskIds)].sort()) {
    await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, id)).for("update");
  }
}

/**
 * Locks a mother and her whole ancestor chain, following the chain until it stops moving: a reparent
 * committed while this operation waited shows up on the re-read and its rows join the locked set. Once
 * the whole chain is held, no concurrent tree writer can change it (every one of them locks through the
 * same function), so the returned rows are the placement to validate against.
 */
async function lockMotherChain(tx: Tx, parentId: string): Promise<{ parent: TaskRow; ancestors: string[] }> {
  const locked = new Set<string>();
  for (;;) {
    const [parent] = await tx.select().from(tasks).where(eq(tasks.id, parentId));
    if (!parent) throw new DataError("not_found", "Tarefa mãe não encontrada.");
    const ancestors = await ancestorIds(tx, parentId);
    const missing = [parentId, ...ancestors].filter((id) => !locked.has(id));
    if (missing.length === 0) return { parent, ancestors };
    await lockTreeForWrite(tx, [], missing);
    for (const id of missing) locked.add(id);
  }
}

/**
 * Locks a task and its whole subtree, following new children until none appear: a child committed while
 * this operation waited shows up on the re-read and joins the locked set, so a move never leaves a
 * newborn behind. Returns the descendant ids, stable while the locks are held.
 */
async function lockSubtree(tx: Tx, taskId: string): Promise<string[]> {
  const locked = new Set<string>();
  let descendants: string[] = [];
  for (;;) {
    descendants = await descendantIds(tx, taskId);
    const missing = [taskId, ...descendants].filter((id) => !locked.has(id));
    if (missing.length === 0) return descendants;
    await lockTreeForWrite(tx, [], missing);
    for (const id of missing) locked.add(id);
  }
}

/** Internal signal: the mother changed clients mid-creation, so this attempt rolls back and restarts. */
class MotherMovedDuringCreate extends Error {}

/** Internal signal: the resolved client was not locked at the start of the update, so it retries. */
class TaskMovedDuringUpdate extends Error {}

/** How many times a write restarts when its placement keeps changing clients. */
const CREATE_TASK_MAX_ATTEMPTS = 5;

async function retryMovedUpdate<T>(write: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await write();
    } catch (error) {
      if (error instanceof TaskMovedDuringUpdate) {
        if (attempt < CREATE_TASK_MAX_ATTEMPTS) continue;
        throw new DataError("conflict", "A tarefa mudou de cliente durante a atualização. Tente salvar de novo.");
      }
      rethrowReference(error);
    }
  }
}

/**
 * Quick create: a client and a title are enough; the task goes to the end of the not_started group. A
 * child (parentId) inherits the client and the front of its mother instead of taking them from the input,
 * and goes to the end of the mother's children (the status group orders top-level tasks only). If the
 * mother changes clients while the creation waits, the attempt restarts, so the locks always come in
 * tree order. Creation always stores not_started (an input status is validated but never honored): only
 * the seed and the migration write other statuses directly, with SQL inserts instead of this function.
 * With a transaction, the task and its `created` event join it instead of opening a new one (the
 * corrective-task link needs task, event and link in one unit of work); the join runs a single
 * attempt, so a mother that moved mid-creation surfaces as a conflict for the caller to retry.
 */
export async function createTask(input: unknown, actor?: TaskActor, outerTx?: DbTransaction): Promise<Task> {
  const reader = new InputReader(input, TASK_KEYS);
  const fields = { ...readTaskFields(reader, "create"), ...readTaskText(reader) };
  reader.done();

  if (!fields.clientId && !fields.parentId) {
    const message = "Cliente: obrigatório.";
    throw new DataError("invalid_input", message, { clientId: message });
  }

  const status = "not_started" as const;
  const attemptCreate = async (tx: Tx): Promise<Task[]> => {
    // Planning read (no locks yet): only decides which client row to lock first. The placement is
    // rechecked on locked rows below, so a concurrent move is seen, not missed.
    let plannedClient = fields.clientId ?? null;
    if (fields.parentId) {
      const [planned] = await tx.select().from(tasks).where(eq(tasks.id, fields.parentId));
      if (!planned) throw new DataError("not_found", "Tarefa mãe não encontrada.");
      plannedClient = planned.clientId;
    }
    // The mother lock below already serializes endOfChildren for this checklist.
    if (!fields.parentId) await lockStatusGroup(tx, status);
    await lockTreeForWrite(tx, plannedClient ? [plannedClient] : [], []);

    let clientId = plannedClient;
    let workstreamId: string | null = null;
    if (fields.parentId) {
      const { parent, ancestors } = await lockMotherChain(tx, fields.parentId);
      if (ancestors.length >= MAX_TASK_DEPTH) {
        const message = "No máximo dois níveis abaixo da tarefa principal.";
        throw new DataError("invalid_input", message, { parentId: message });
      }
      if (fields.clientId && fields.clientId !== parent.clientId) {
        const message = "A filha herda o cliente da mãe.";
        throw new DataError("invalid_input", message, { clientId: message });
      }
      if (fields.workstreamId !== undefined && fields.workstreamId !== parent.workstreamId) {
        const message = "A filha herda a frente da mãe.";
        throw new DataError("invalid_input", message, { workstreamId: message });
      }
      // The mother moved to another client while this creation waited for the chain. Locking that
      // client now would invert the tree order (tasks before clients) and can deadlock against a
      // writer holding it: roll back instead, so the next attempt locks the right client first.
      if (parent.clientId !== plannedClient) throw new MotherMovedDuringCreate();
      clientId = parent.clientId;
      workstreamId = parent.workstreamId;
    }
    if (!fields.parentId && fields.workstreamId) {
      const workstream = await requireWorkstream(tx, fields.workstreamId);
      if (workstream.clientId !== clientId) {
        const message = "A frente pertence a outro cliente.";
        throw new DataError("invalid_input", message, { workstreamId: message });
      }
      workstreamId = workstream.id;
    }
    if (fields.activityTypeId) await requireActivityType(tx, fields.activityTypeId);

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
        position: fields.parentId ? endOfChildren(fields.parentId) : endOfStatus(status),
      })
      .returning();
    await appendEvents(tx, created.id, actor, [{ kind: "created" }]);
    return [created];
  };
  if (outerTx) {
    try {
      const [task] = await attemptCreate(outerTx);
      return task;
    } catch (error) {
      if (error instanceof MotherMovedDuringCreate) {
        throw new DataError("conflict", "A tarefa mãe mudou de cliente durante a criação. Tente criar de novo.");
      }
      rethrowReference(error);
    }
  }
  const { db } = getDb();
  for (let attempt = 1; ; attempt += 1) {
    try {
      const [task] = await db.transaction(attemptCreate);
      return task;
    } catch (error) {
      if (error instanceof MotherMovedDuringCreate) {
        if (attempt < CREATE_TASK_MAX_ATTEMPTS) continue;
        throw new DataError("conflict", "A tarefa mãe mudou de cliente durante a criação. Tente criar de novo.");
      }
      rethrowReference(error);
    }
  }
}

/**
 * Partial update. A status change moves a top-level task to the end of the new status group (children
 * keep their checklist position); a client, front or mother change moves the whole subtree with it.
 * Every change appends its events in the same transaction.
 *
 * `shownStatus` is the stage the person was looking at when they asked to advance: if the task is at another one by
 * now, nothing is written. Without it, the change applies to whatever stage the task is at.
 */
export async function updateTask(
  id: unknown,
  input: unknown,
  actor?: TaskActor,
  shownStatus?: unknown,
): Promise<Task> {
  const taskId = parseId(id, "Tarefa");
  const reader = new InputReader(input, TASK_KEYS);
  const fields = readTaskFields(reader, "update");
  reader.done();

  const { db } = getDb();
  return retryMovedUpdate(async () => {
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

      // The single tree lock, same order as createTask: the status group first (advisory, whenever a
      // status was requested, even one that turns out unchanged, so the order never inverts), then the
      // client rows (current and planned, in id order), then the task row (plus the planned mother chain
      // when reparenting and the whole subtree when the placement moves, so a concurrent creation under
      // any of them waits here). Everything is rechecked on locked rows below.
      const touchesPlacement = fields.clientId !== undefined || fields.workstreamId !== undefined || fields.parentId !== undefined;
      if (fields.status !== undefined) await lockStatusGroup(tx, fields.status);
      let plannedChain: string[] = [];
      if (fields.parentId) plannedChain = [fields.parentId, ...(await ancestorIds(tx, fields.parentId))];
      await lockTreeForWrite(
        tx,
        touchesPlacement ? [planned.clientId, plannedClient] : [],
        [taskId, ...plannedChain],
      );
      // The descendants, locked before they are listed below: a child committed while this update waited
      // joins the set instead of being left behind on the old client.
      const lockedDescendants = touchesPlacement ? await lockSubtree(tx, taskId) : [];
      const [current] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
      if (!current) throw new DataError("not_found", "Tarefa não encontrada.");
      if (shownStatus !== undefined && shownStatus !== current.status) {
        throw new DataError("conflict", "Esta tarefa já mudou de etapa. Confira a etapa atual antes de avançar.");
      }

      const text = readTaskText(reader, current);
      reader.done();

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
        // Re-read on locked rows: the chain is followed until it stops moving, so the depth below
        // counts children committed while this update waited.
        const { parent: mother, ancestors: chain } = await lockMotherChain(tx, fields.parentId);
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
      // A concurrent move may have placed the task under a client not locked at the start. Locking it
      // now would invert the tree order (tasks before clients) and can deadlock: roll back and retry
      // with the fresh placement, so the next attempt locks the right client first.
      if (touchesPlacement && clientId !== planned.clientId && clientId !== plannedClient) {
        throw new TaskMovedDuringUpdate();
      }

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
        // Only top-level tasks move to the end of the new group: a child keeps its checklist position,
        // so the mother's order never jumps when a step advances.
        if (finalParentId === null) changes.position = endOfStatus(fields.status);
        drafts.push({
          kind: "status_changed",
          from: current.status,
          to: fields.status,
          // Stored so a quick undo returns the task to the exact position it had before the advance.
          fromPosition: finalParentId === null ? current.position : null,
        });
      }

      if (text.title !== undefined && text.title !== current.title) {
        changes.title = text.title;
        drafts.push({ kind: "field_changed", to: { field: "title" } });
      }
      if (text.description !== undefined && text.description !== current.description) {
        changes.description = text.description;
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
      // The list is the one locked above: no child committed mid-move is missing from it.
      if (changes.clientId !== undefined || changes.workstreamId !== undefined) {
        const descendants = lockedDescendants;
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
  });
}

export function setTaskStatus(
  id: unknown,
  status: unknown,
  actor?: TaskActor,
  shownStatus?: unknown,
): Promise<Task> {
  return updateTask(id, { status }, actor, shownStatus);
}

/** How long after a status advance its author may undo it. The toast disappears sooner on purpose. */
export const REVERT_WINDOW_MS = 10_000;
const REVERT_MAX_ATTEMPTS = 3;

type TaskEventRow = typeof taskEvents.$inferSelect;

/** Internal signal: the last event changed between planning the undo and locking the task. */
class RevertPlanChanged extends Error {}

function isKnownStatus(value: unknown): value is TaskStatus {
  return typeof value === "string" && (TASK_STATUSES as readonly string[]).includes(value);
}

async function latestTaskEvent(tx: Tx, taskId: string): Promise<TaskEventRow | undefined> {
  const [event] = await tx
    .select()
    .from(taskEvents)
    .where(eq(taskEvents.taskId, taskId))
    .orderBy(desc(taskEvents.createdAt), desc(taskEvents.id))
    .limit(1);
  return event;
}

/**
 * Checks whether the last event of the task can be undone by this user at this moment and returns the
 * status to restore. Every refusal is a conflict with a message the interface can show as is.
 */
function statusToRestore(
  current: Pick<TaskRow, "status">,
  isUmbrella: boolean,
  last: TaskEventRow | undefined,
  userId: string,
  now: Date,
): TaskStatus {
  if (isUmbrella) {
    throw new DataError("conflict", "Tarefa guarda-chuva não tem status próprio: não é possível desfazer.");
  }
  if (!last) throw new DataError("conflict", "Não há avanço para desfazer.");
  if (last.kind === "status_reverted") throw new DataError("conflict", "O último avanço já foi desfeito.");
  if (last.kind !== "status_changed") {
    throw new DataError("conflict", "A última mudança da tarefa não foi um avanço de status.");
  }
  if (last.actorType !== "user" || last.actorUserId !== userId) {
    throw new DataError("conflict", "Só quem avançou a tarefa pode desfazer.");
  }
  if (now.getTime() - last.createdAt.getTime() > REVERT_WINDOW_MS) {
    throw new DataError("conflict", "Passaram mais de 10 segundos desde o avanço: não é possível desfazer.");
  }
  if (!isKnownStatus(last.from) || !isKnownStatus(last.to) || current.status !== last.to) {
    throw new DataError("conflict", "A tarefa mudou depois do avanço: não é possível desfazer.");
  }
  return last.from;
}

/**
 * Undoes the last status advance of a task when its last event is a status change made by the same
 * person at most 10 seconds ago. A top-level task returns to its previous status group at the position
 * it had before the advance (the advance moves it to the end of the new group; if another task took that
 * position in the meantime, the tasks from there on move down one to make room). The reversal is a
 * status_reverted event written in the same transaction, so the history shows the advance and the
 * reversal. Any other situation is refused as a conflict. Umbrella tasks stay out: they have no status
 * of their own.
 */
export async function revertLastTransition(
  id: unknown,
  userId: unknown,
  now: Date = new Date(),
): Promise<Task> {
  const taskId = parseId(id, "Tarefa");
  const actorId = parseId(userId, "Usuário");
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new DataError("invalid_input", "Data inválida.");
  }
  const { db } = getDb();

  const attempt = async (tx: Tx): Promise<Task> => {
    const readTask = async () => {
      const [row] = await tx
        .select({
          status: tasks.status,
          parentId: tasks.parentId,
          position: tasks.position,
          isUmbrella: activityTypes.isUmbrella,
        })
        .from(tasks)
        .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
        .where(eq(tasks.id, taskId));
      return row;
    };

    // Planning read (no locks yet): the destination status comes from the last event, so the status
    // group lock has to be taken before the task row, in the same order as updateTask.
    const planned = await readTask();
    if (!planned) throw new DataError("not_found", "Tarefa não encontrada.");
    const plannedEvent = await latestTaskEvent(tx, taskId);
    const plannedPrevious = statusToRestore(planned, planned.isUmbrella === true, plannedEvent, actorId, now);

    await lockStatusGroup(tx, plannedPrevious);
    await lockTreeForWrite(tx, [], [taskId]);

    const current = await readTask();
    if (!current) throw new DataError("not_found", "Tarefa não encontrada.");
    const last = await latestTaskEvent(tx, taskId);
    const previous = statusToRestore(current, current.isUmbrella === true, last, actorId, now);
    // If another event arrived while the lock was taken, the advisory lock may be on the wrong group:
    // roll back and plan again on the fresh last event.
    if (!last || last.id !== plannedEvent?.id || previous !== plannedPrevious) {
      throw new RevertPlanChanged();
    }

    const changes: PgUpdateSetSource<typeof tasks> = { status: previous };
    if (current.parentId === null) {
      if (last.fromPosition === null) {
        // Older status events have no stored position: fall back to the end of the original group.
        changes.position = endOfStatus(previous);
      } else {
        const restorePosition = last.fromPosition;
        const [occupied] = await tx
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(eq(tasks.status, previous), eq(tasks.position, restorePosition), ne(tasks.id, taskId)))
          .limit(1);
        if (occupied) {
          // Make room at the original position, keeping the relative order of the tasks that took it.
          await tx
            .update(tasks)
            .set({ position: sql`${tasks.position} + 1`, updatedAt: tasks.updatedAt })
            .where(and(eq(tasks.status, previous), gte(tasks.position, restorePosition), ne(tasks.id, taskId)));
        }
        changes.position = restorePosition;
      }
    }
    const [updated] = await tx.update(tasks).set(changes).where(eq(tasks.id, taskId)).returning();
    await appendEvents(tx, taskId, { type: "user", userId: actorId }, [
      { kind: "status_reverted", from: current.status, to: previous },
    ]);
    return updated;
  };

  for (let attemptNumber = 1; ; attemptNumber += 1) {
    try {
      return await db.transaction(attempt);
    } catch (error) {
      if (error instanceof RevertPlanChanged) {
        if (attemptNumber < REVERT_MAX_ATTEMPTS) continue;
        throw new DataError("conflict", "A tarefa mudou enquanto o avanço era desfeito. Tente de novo.");
      }
      throw error;
    }
  }
}

// Same zone as the interface (APP_TIME_ZONE in the workspace dates module): the server and the browser
// must agree on what "today" means. Kept as a literal because the data layer cannot import from the interface.
const COMPANION_TIME_ZONE = "America/Sao_Paulo";
const COMPANION_WARNING_LIMIT = 3;

function companionWarningParts(now: Date) {
  const dueDay = sql`(${tasks.dueAt} at time zone ${COMPANION_TIME_ZONE})::date`;
  const today = sql`(${now.toISOString()}::timestamptz at time zone ${COMPANION_TIME_ZONE})::date`;
  const open = taskOpenCondition();
  const activeClient = isNull(clients.archivedAt);
  const overdue = sql`${dueDay} < ${today}`;
  const dueTodayUrgent = and(sql`${dueDay} = ${today}`, eq(tasks.priority, "urgent"))!;
  const warning = or(overdue, dueTodayUrgent)!;
  return { dueDay, today, open, activeClient, overdue, dueTodayUrgent, warning };
}

/**
 * What the Companion panel shows, without sending the open tasks themselves: the open count plus the first
 * deadline warnings (overdue open tasks, and urgent ones due today), oldest first, with the total warning
 * count for the "+ N" line. Days are compared in São Paulo time; `now` is a parameter so tests can fix it.
 */
export async function getCompanionSummary(now: Date = new Date(), limit = COMPANION_WARNING_LIMIT): Promise<CompanionSummary> {
  const { db } = getDb();
  const { dueDay, today, open, activeClient, warning } = companionWarningParts(now);

  const openTasks = db
    .select({
      value: sql<number>`count(*)::int`,
      rootValue: sql<number>`(count(*) filter (where ${tasks.parentId} is null))::int`,
    })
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
    .orderBy(asc(tasks.dueAt), asc(tasks.id))
    .limit(limit);
  return {
    openTaskCount: openRow.value,
    openRootTaskCount: openRow.rootValue,
    warningCount: warningRow.value,
    warnings: warnings.map((row) => ({ ...row, dueAt: row.dueAt! })),
  };
}

/**
 * Paginated deadline warnings for the Companion panel's notices view, filtered by `"all"`,
 * `"overdue"`, or `"today"` (urgent tasks due today), ordered deterministically by due date and id.
 */
export async function listDeadlineWarningsPage(
  input: unknown = {},
  now: Date = new Date(),
): Promise<DeadlineWarningsPage> {
  const reader = new InputReader(input ?? {}, ["filter", "limit", "offset"]);
  const filter = reader.has("filter") ? reader.oneOf("filter", DEADLINE_WARNING_FILTERS, "Filtro")! : "all";
  const limit = reader.has("limit")
    ? reader.int("limit", { min: 1, max: 100, label: "Limite" })!
    : DEADLINE_WARNINGS_PAGE_SIZE;
  const offset = reader.has("offset")
    ? reader.int("offset", { min: 0, max: 100000, label: "Deslocamento" })!
    : 0;
  reader.done();

  const { db } = getDb();
  const { dueDay, today, open, activeClient, overdue, dueTodayUrgent, warning } = companionWarningParts(now);
  const filterCondition = filter === "overdue" ? overdue : filter === "today" ? dueTodayUrgent : warning;
  const where = and(open, activeClient, filterCondition);

  const [totalRow] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
    .where(where);
  const rows = await db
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
    .where(where)
    .orderBy(asc(tasks.dueAt), asc(tasks.id))
    .limit(limit + 1)
    .offset(offset);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  return {
    warnings: pageRows.map((row) => ({ ...row, dueAt: row.dueAt! })),
    total: totalRow.value,
    hasMore,
  };
}

/** Deletes a task; its children and events go with it (ON DELETE CASCADE). */
export async function deleteTask(id: unknown): Promise<void> {
  const taskId = parseId(id, "Tarefa");
  const { db } = getDb();
  const deleted = await db.delete(tasks).where(eq(tasks.id, taskId)).returning({ id: tasks.id });
  if (deleted.length === 0) throw new DataError("not_found", "Tarefa não encontrada.");
}
