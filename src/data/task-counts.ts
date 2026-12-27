import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, type Database } from "@/db/client";
import { activityTypes, clients, tasks } from "@/db/schema";
import { DataError } from "./errors";
import { getTodayOverview, todayScope } from "./today";
import {
  TASK_COUNT_GROUPS,
  TOPIC_ORDERS,
  type ClientOverdueSplit,
  type CollectionTopic,
  type DirectorOverdue,
  type OverdueClient,
  type OverdueSplit,
  type PriorityViewer,
  type TaskCountGroup,
  type TaskGroupCounts,
  type TodayOverview,
  type TopicOrder,
} from "./types";

export const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

export const count = (condition?: SQL) =>
  condition ? sql<number>`(count(*) filter (where ${condition}))::int` : sql<number>`count(*)::int`;

/**
 * The one rule behind every task count and the list it opens: the scope of the "Hoje" view (todayScope) cut in
 * four groups that never overlap. What waits on the client leaves first, whatever its deadline; the rest is
 * split by deadline. Needs the same joins as todayScope: `clients`, and `activityTypes` on the left.
 */
export function taskGroupScope(viewer: PriorityViewer, now: Date) {
  const { openWork, late, dueDay, today, holder } = todayScope(viewer, now);
  const { agency: withAgency, client: withClient } = holder;
  const groups: Record<TaskCountGroup, SQL> = {
    overdue: sql`${withAgency} and ${late.todas}`,
    upcoming: sql`${withAgency} and ${dueDay} >= ${today}::date`,
    undated: sql`${withAgency} and ${tasks.dueAt} is null`,
    with_client: withClient,
  };
  return { today, withAgency, openWork, dueDay, late, overdue: late.todas, overdueWithClient: sql`${withClient} and ${late.todas}`, groups };
}

/**
 * How many open tasks are in each group, the total, and the overdue ones split by who holds them. An admin
 * sees every active client, anyone else their own tasks. `now` is a parameter so tests can fix it.
 */
export async function getTaskGroupCounts(
  viewer: PriorityViewer,
  now: Date = new Date(),
  db: Pick<Database, "transaction"> = getDb().db,
): Promise<TaskGroupCounts> {
  const { openWork, overdueWithClient, groups } = taskGroupScope(viewer, now);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        overdue: count(groups.overdue),
        upcoming: count(groups.upcoming),
        undated: count(groups.undated),
        with_client: count(groups.with_client),
        total: count(),
        overdueWithClient: count(overdueWithClient),
      })
      .from(tasks)
      .innerJoin(clients, eq(tasks.clientId, clients.id))
      .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
      .where(openWork);
    const { total, overdueWithClient: withClient, ...counts } = row;
    return { groups: counts, total, overdue: { withAgency: counts.overdue, withClient } };
  }, SNAPSHOT);
}

/** The tasks behind the count of one group, by number: same rule, so the length is the number shown. */
export async function listTaskIdsInGroup(
  viewer: PriorityViewer,
  group: TaskCountGroup,
  now: Date = new Date(),
): Promise<{ id: string; code: string }[]> {
  if (!TASK_COUNT_GROUPS.includes(group)) throw new DataError("invalid_input", "Grupo inválido.");
  const { openWork, groups } = taskGroupScope(viewer, now);
  return getDb().db.transaction(
    (tx) =>
      tx
        .select({ id: tasks.id, code: tasks.code })
        .from(tasks)
        .innerJoin(clients, eq(tasks.clientId, clients.id))
        .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
        .where(and(openWork, groups[group]))
        .orderBy(asc(tasks.number)),
    SNAPSHOT,
  );
}

/** The overdue tasks of each client that has any, split by who holds them, in one query; by client name. */
export async function getClientOverdueSplit(
  viewer: PriorityViewer,
  now: Date = new Date(),
  db: Pick<Database, "transaction"> = getDb().db,
): Promise<ClientOverdueSplit[]> {
  const { openWork, late, overdue, overdueWithClient, groups } = taskGroupScope(viewer, now);
  return db.transaction(
    (tx) =>
      tx
        .select({
          clientId: clients.id,
          clientName: clients.name,
          clientSlug: clients.slug,
          withAgency: count(groups.overdue),
          withClient: count(overdueWithClient),
          older: count(late.mais30),
          oldestDueWithClient: sql<Date | null>`min(${tasks.dueAt}) filter (where ${overdueWithClient})`.mapWith(
            tasks.dueAt,
          ),
        })
        .from(tasks)
        .innerJoin(clients, eq(tasks.clientId, clients.id))
        .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
        .where(and(openWork, overdue))
        .groupBy(clients.id)
        .orderBy(asc(clients.name), asc(clients.id)),
    SNAPSHOT,
  );
}

const lateTasks = (row: OverdueSplit) => row.withAgency + row.withClient;

/** The two clients "Para decidir" (Diretoria) may name, among those with late tasks; a tie falls to the name. */
function clientsToDecide(rows: readonly ClientOverdueSplit[]) {
  const mostLate = [...rows].sort(
    (a, b) =>
      lateTasks(b) - lateTasks(a) ||
      a.clientName.localeCompare(b.clientName, "pt-BR") ||
      a.clientId.localeCompare(b.clientId),
  );
  const waiting = mostLate.find((row) => row.withClient * 2 >= lateTasks(row));
  const longOverdue = mostLate.find((row) => row !== waiting && row.older === lateTasks(row));
  return { waitingClient: waiting ? overdueClient(waiting) : null, longOverdueClient: longOverdue ? overdueClient(longOverdue) : null };
}

const overdueClient = ({ clientId, clientName, clientSlug, withAgency, withClient }: ClientOverdueSplit): OverdueClient => ({
  clientId,
  clientName,
  clientSlug,
  withAgency,
  withClient,
});

/**
 * The numbers of "Hoje" and the overdue block of Diretoria, read in one snapshot so an edit landing in between
 * never makes the two screens disagree. It counts nothing itself: it only puts the counts above together. The
 * clients named are the ones "Hoje" names, so "Outros N clientes" is the same group in both and in the list it opens.
 */
export async function getOverdueOverview(
  viewer: PriorityViewer,
  now: Date = new Date(),
): Promise<{ today: TodayOverview; overdue: DirectorOverdue }> {
  return getDb().db.transaction(async (tx) => {
    const today = await getTodayOverview(viewer, now, tx);
    const { total, overdue: totals } = await getTaskGroupCounts(viewer, now, tx);
    const rows = await getClientOverdueSplit(viewer, now, tx);
    const split = new Map(rows.map((row) => [row.clientId, row]));

    const named = today.clients.flatMap(({ clientId }) => split.get(clientId) ?? []);
    for (const { clientId } of named) split.delete(clientId);
    const rest = [...split.values()];
    const { upToWeek, upToMonth, older } = today.totals;
    return {
      today,
      overdue: {
        isAgencyWide: today.isAgencyWide,
        openTasks: total,
        ages: { upToWeek, upToMonth, older },
        totals,
        ...clientsToDecide(rows),
        clients: named.map(overdueClient),
        others:
          rest.length > 0
            ? {
                clientCount: rest.length,
                withAgency: rest.reduce((sum, row) => sum + row.withAgency, 0),
                withClient: rest.reduce((sum, row) => sum + row.withClient, 0),
              }
            : null,
      },
    };
  }, SNAPSHOT);
}

export const parentTask = alias(tasks, "parent");
/** The top-level task of each task: two levels up, the most the writers allow. Needs `parentTask` joined on the left. */
export const topicOfTask = sql<string>`coalesce(${parentTask.parentId}, ${parentTask.id}, ${tasks.id})`;

/**
 * The tasks each of these topics counts, by the same rule as listCollectionTopics, by task id. Runs in the caller's
 * transaction: recording a chase reads it before and after locking.
 */
export async function listTopicTasks(
  tx: Pick<Database, "select">,
  viewer: PriorityViewer,
  topicIds: readonly string[],
  now: Date,
): Promise<{ topicId: string; taskId: string; clientId: string }[]> {
  const { openWork, overdueWithClient } = taskGroupScope(viewer, now);
  return tx
    .select({ topicId: topicOfTask, taskId: tasks.id, clientId: tasks.clientId })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
    .leftJoin(parentTask, eq(parentTask.id, tasks.parentId))
    .where(and(openWork, overdueWithClient, inArray(topicOfTask, [...topicIds])))
    .orderBy(asc(tasks.id));
}

/**
 * The topics ("assuntos"): each top-level task that has, in itself or below it, at least one task that is overdue
 * and with the client, by the same rule as the counts, so the topics add up to `overdue.withClient`. A member only
 * gets their own tasks counted, even when the top-level task is someone else's. With "most_tasks", the first three
 * are the initial suggestion. A tie falls to the other order and then to the task number; deadlines are compared
 * by day. `clientId` keeps the topics of one client.
 */
export async function listCollectionTopics(
  viewer: PriorityViewer,
  order: TopicOrder = "most_tasks",
  now: Date = new Date(),
  { clientId, db = getDb().db, withItems }: { clientId?: string; db?: Pick<Database, "transaction">; withItems?: boolean } = {},
): Promise<CollectionTopic[]> {
  if (!TOPIC_ORDERS.includes(order)) throw new DataError("invalid_input", "Ordem inválida.");
  const { openWork, dueDay, overdueWithClient } = taskGroupScope(viewer, now);
  const root = alias(tasks, "root");
  // Keep the original sort key for the three suggestions. Only activity types change case, never task titles.
  const item = sql`array[coalesce(${activityTypes.name}, ${tasks.title}), ${activityTypes.name}]`;
  const items = sql`array_agg(distinct ${item} order by ${item})`.mapWith((rows: [string, string | null][]) => {
    // A title and a type can produce the same visible label. Only distinct labels take a slot.
    const labels = new Set<string>();
    for (const [label, type] of rows) {
      labels.add(type === null ? label : type.replace(/^\p{Lu}(?=\p{Ll})/u, (first) => first.toLowerCase()));
      if (labels.size === 3) break;
    }
    return [...labels];
  });
  const mostTasks = desc(count());
  const oldest = asc(sql`min(${dueDay})`);
  return db.transaction(
    (tx) =>
      tx
        .select({
          // Aggregate only the rows counted for this viewer, in the very same snapshot.
          ...(withItems ? { items, taskIds: sql<string[]>`array_agg(${tasks.id}::text order by ${tasks.id})` } : {}),
          id: root.id,
          code: root.code,
          title: root.title,
          clientId: clients.id,
          clientName: clients.name,
          clientSlug: clients.slug,
          taskCount: count(),
          oldestDue: sql<Date>`min(${tasks.dueAt})`.mapWith(tasks.dueAt),
        })
        .from(tasks)
        .innerJoin(clients, eq(tasks.clientId, clients.id))
        .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
        .leftJoin(parentTask, eq(parentTask.id, tasks.parentId))
        .innerJoin(root, eq(root.id, topicOfTask))
        .where(and(openWork, overdueWithClient, clientId ? eq(tasks.clientId, clientId) : undefined))
        .groupBy(root.id, clients.id)
        .orderBy(...(order === "oldest" ? [oldest, mostTasks] : [mostTasks, oldest]), asc(root.number)),
    SNAPSHOT,
  );
}
