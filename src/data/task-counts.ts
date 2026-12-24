import { and, asc, eq, inArray, not, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { activityTypes, clients, tasks } from "@/db/schema";
import { DataError } from "./errors";
import { childlessUmbrellaStatus } from "./tasks";
import { todayScope } from "./today";
import {
  CLIENT_WAITING_STATUSES,
  TASK_COUNT_GROUPS,
  type ClientOverdueSplit,
  type PriorityViewer,
  type TaskCountGroup,
  type TaskGroupCounts,
} from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

const count = (condition?: SQL) =>
  condition ? sql<number>`(count(*) filter (where ${condition}))::int` : sql<number>`count(*)::int`;

/**
 * The one rule behind every task count and the list it opens: the scope of the "Hoje" view (todayScope) cut in
 * four groups that never overlap. What waits on the client leaves first, whatever its deadline; the rest is
 * split by deadline. Needs the same joins as todayScope: `clients`, and `activityTypes` on the left.
 */
function taskGroupScope(viewer: PriorityViewer, now: Date) {
  const { openWork, late, dueDay, today } = todayScope(viewer, now);
  // The only umbrella in scope has no children, so it shows childlessUmbrellaStatus whatever is stored.
  const status = sql`(case when ${activityTypes.isUmbrella} is true
    then ${childlessUmbrellaStatus()}::"public"."task_status" else ${tasks.status} end)`;
  const withClient = inArray(status, [...CLIENT_WAITING_STATUSES]);
  const withAgency = not(withClient);
  const groups: Record<TaskCountGroup, SQL> = {
    overdue: sql`${withAgency} and ${late.todas}`,
    upcoming: sql`${withAgency} and ${dueDay} >= ${today}::date`,
    undated: sql`${withAgency} and ${tasks.dueAt} is null`,
    with_client: withClient,
  };
  return { openWork, overdue: late.todas, overdueWithClient: sql`${withClient} and ${late.todas}`, groups };
}

/**
 * How many open tasks are in each group, the total, and the overdue ones split by who holds them. An admin
 * sees every active client, anyone else their own tasks. `now` is a parameter so tests can fix it.
 */
export async function getTaskGroupCounts(viewer: PriorityViewer, now: Date = new Date()): Promise<TaskGroupCounts> {
  const { openWork, overdueWithClient, groups } = taskGroupScope(viewer, now);
  return getDb().db.transaction(async (tx) => {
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
): Promise<ClientOverdueSplit[]> {
  const { openWork, overdue, overdueWithClient, groups } = taskGroupScope(viewer, now);
  return getDb().db.transaction(
    (tx) =>
      tx
        .select({
          clientId: clients.id,
          clientName: clients.name,
          clientSlug: clients.slug,
          withAgency: count(groups.overdue),
          withClient: count(overdueWithClient),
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
