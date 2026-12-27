import { and, asc, desc, eq, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { getDb, type Database } from "@/db/client";
import { activityTypes, agentAlerts, clients, tasks } from "@/db/schema";
import { taskOpenCondition } from "./tasks";
import {
  CLIENT_WAITING_STATUSES,
  UNDERWAY_STATUSES,
  type PriorityReason,
  type PriorityTaskItem,
  type PriorityViewer,
} from "./types";
import { parseId } from "./validation";

export const PRIORITY_WEIGHTS = {
  overdue: 4,
  dueToday: 2,
  urgent: 3,
  high: 2,
  low: -1,
  /** The client of the task has an unresolved critical alert (open or seen). */
  clientCriticalAlert: 3,
  /** The client of the task has an unresolved warning alert (and no critical one). */
  clientWarningAlert: 1,
  fromAgent: 1,
  /** The next move is the client's, not ours. */
  awaitingClient: -3,
} as const;

/** An item needs at least this score to enter the queue. */
export const PRIORITY_MIN_SCORE = 3;
/** How many items the queue shows. */
export const PRIORITY_QUEUE_SIZE = 3;

const PRIORITY_TIME_ZONE = "America/Sao_Paulo";

const weight = (value: number) => sql.raw(String(value));

/**
 * Which alerts a person sees (needs the query to left-join `clients`): an admin, those of the active clients
 * and those without a client; anyone else, those of the active clients where they hold a task.
 */
export function alertScopeFor({ userId, isAdmin }: PriorityViewer): SQL | undefined {
  return isAdmin
    ? // Alerts without a client (a missed round, a missing key) are the admin's to handle.
      or(isNull(agentAlerts.clientId), isNull(clients.archivedAt))
    : and(
        isNull(clients.archivedAt),
        sql`exists(select 1 from ${tasks} as held where held.client_id = ${agentAlerts.clientId} and held.assignee_id = ${userId})`,
      );
}

interface RankedTasksOptions {
  clientId?: string;
  limit: number;
  /** On a tie, what somebody already started comes before the oldest deadline. */
  underwayFirst?: boolean;
  /** Only what is due today and with the agency, whatever its score. */
  onlyToday?: boolean;
  /** Leaves out what waits on the client. */
  onlyWithAgency?: boolean;
}

/** The tasks of the queue, best first: the one place that scores them. */
async function rankTasks(
  { userId, isAdmin }: PriorityViewer,
  { clientId, limit, underwayFirst = false, onlyToday = false, onlyWithAgency = false }: RankedTasksOptions,
  now: Date,
  db: Pick<Database, "select">,
): Promise<PriorityTaskItem[]> {
  const W = PRIORITY_WEIGHTS;
  const dueDay = sql`(${tasks.dueAt} at time zone ${PRIORITY_TIME_ZONE})::date`;
  const today = sql`(${now.toISOString()}::timestamptz at time zone ${PRIORITY_TIME_ZONE})::date`;
  // 0 critical, 1 warning, 2 info, null when the client has no unresolved alert (open or seen)
  const clientAlertRank = sql<number | null>`(
    select min(case live_alert.severity when 'critical' then 0 when 'warning' then 1 else 2 end)
    from ${agentAlerts} as live_alert
    where live_alert.client_id = ${tasks.clientId} and live_alert.state <> 'resolved'
  )`;
  const taskScore = sql<number>`(
    (case when ${dueDay} < ${today} then ${weight(W.overdue)} when ${dueDay} = ${today} then ${weight(W.dueToday)} else 0 end)
    + (case ${tasks.priority} when 'urgent' then ${weight(W.urgent)} when 'high' then ${weight(W.high)} when 'low' then ${weight(W.low)} else 0 end)
    + (case ${clientAlertRank} when 0 then ${weight(W.clientCriticalAlert)} when 1 then ${weight(W.clientWarningAlert)} else 0 end)
    + (case when ${tasks.source} = 'agent' then ${weight(W.fromAgent)} else 0 end)
    + (case when ${tasks.status} = 'awaiting_client' then ${weight(W.awaitingClient)} else 0 end)
  )`;

  // The work area lists and searches top-level tasks only, so a child also says which one it sits under
  const rootOf = (column: "code" | "title") => sql<string | null>`(
    select coalesce(grandparent.${sql.raw(column)}, parent.${sql.raw(column)})
    from ${tasks} as parent
    left join ${tasks} as grandparent on grandparent.id = parent.parent_id
    where parent.id = ${tasks.parentId}
  )`;

  const taskConditions: (SQL | undefined)[] = [
    taskOpenCondition(),
    isNull(clients.archivedAt),
    sql`${activityTypes.isUmbrella} is distinct from true`,
    onlyToday ? sql`${dueDay} = ${today}` : sql`${taskScore} >= ${weight(PRIORITY_MIN_SCORE)}`,
    onlyToday || onlyWithAgency ? notInArray(tasks.status, [...CLIENT_WAITING_STATUSES]) : undefined,
    isAdmin ? undefined : eq(tasks.assigneeId, userId),
    clientId ? eq(tasks.clientId, clientId) : undefined,
  ];
  const taskRows = await db
    .select({
      id: tasks.id,
      code: tasks.code,
      title: tasks.title,
      status: tasks.status,
      priority: tasks.priority,
      source: tasks.source,
      dueAt: tasks.dueAt,
      clientName: clients.name,
      clientSlug: clients.slug,
      rootCode: rootOf("code"),
      rootTitle: rootOf("title"),
      deadline: sql<"overdue" | "today" | null>`case when ${dueDay} < ${today} then 'overdue' when ${dueDay} = ${today} then 'today' end`,
      clientAlertRank,
      score: taskScore,
    })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
    .where(and(...taskConditions))
    .orderBy(
      desc(taskScore),
      ...(underwayFirst ? [desc(inArray(tasks.status, [...UNDERWAY_STATUSES]))] : []),
      sql`${tasks.dueAt} asc nulls last`,
      asc(tasks.number),
    )
    .limit(limit);

  return taskRows.map((row) => {
    const reasons: PriorityReason[] = [];
    if (row.deadline === "overdue") reasons.push("overdue");
    else if (row.deadline === "today") reasons.push("due_today");
    if (row.priority === "urgent") reasons.push("urgent");
    else if (row.priority === "high") reasons.push("high");
    if (row.clientAlertRank === 0) reasons.push("client_critical_alert");
    else if (row.clientAlertRank === 1) reasons.push("client_warning_alert");
    if (row.source === "agent") reasons.push("from_agent");
    if (row.status === "awaiting_client") reasons.push("awaiting_client");
    return {
      kind: "task",
      score: row.score,
      reasons,
      task: {
        id: row.id,
        code: row.code,
        title: row.title,
        status: row.status,
        priority: row.priority,
        dueAt: row.dueAt,
        clientName: row.clientName,
        clientSlug: row.clientSlug,
        rootCode: row.rootCode,
        rootTitle: row.rootTitle,
      },
    };
  });
}

/**
 * What "Hoje" suggests to start by. Alerts have a place of their own.
 * On a full day only what is due today is in, however low it scores.
 */
export function listTasksToStart(
  viewer: PriorityViewer,
  isFullDay: boolean,
  now: Date = new Date(),
  db: Pick<Database, "select"> = getDb().db,
): Promise<PriorityTaskItem[]> {
  const userId = parseId(viewer.userId, "Usuário");
  const options = { limit: PRIORITY_QUEUE_SIZE, underwayFirst: true, onlyToday: isFullDay };
  return rankTasks({ userId, isAdmin: viewer.isAdmin }, options, now, db);
}

/** The first task of the queue of one client that is with the agency, for the page of the client. */
export async function getNextClientTask(
  viewer: PriorityViewer,
  clientId: string,
  now: Date = new Date(),
  db: Pick<Database, "select"> = getDb().db,
): Promise<PriorityTaskItem | null> {
  const userId = parseId(viewer.userId, "Usuário");
  const options = { clientId: parseId(clientId, "Cliente"), limit: 1, onlyWithAgency: true };
  const [first] = await rankTasks({ userId, isAdmin: viewer.isAdmin }, options, now, db);
  return first ?? null;
}
