import { and, eq } from "drizzle-orm";
import { toAgentDayKey } from "@/agent/calendar";
import { getDb } from "@/db/client";
import { activityTypes, clients, tasks, users } from "@/db/schema";
import { listOpenClientAlerts } from "./agentAlerts";
import { getNextClientTask } from "./priorities";
import { SNAPSHOT, count, listCollectionTopics, taskGroupScope } from "./task-counts";
import type { ClientPage, CollectionTopic, PriorityViewer } from "./types";
import { SLUG_PATTERN, parseId } from "./validation";

/**
 * The page of a client (#178): who holds its late work and up to three next steps, which are an open alert, the first
 * task of the queue with the agency and the topic with most tasks waiting on the client. Every number follows the rule
 * of the list it opens (taskGroupScope), read in one snapshot.
 *
 * An admin sees the whole client; anyone else their own tasks and, if they hold one there, its alerts. An address that
 * names no active client answers why instead of falling back to other clients. `now` is a parameter so tests can fix it.
 */
export async function getClientPage(viewer: PriorityViewer, slug: string, now: Date = new Date()): Promise<ClientPage> {
  const { openWork, overdueWithClient, groups, today } = taskGroupScope(viewer, now);
  if (!SLUG_PATTERN.test(slug)) return { state: "missing" };

  return getDb().db.transaction(async (tx) => {
    const [client] = await tx
      .select({ id: clients.id, name: clients.name, archivedAt: clients.archivedAt })
      .from(clients)
      .where(eq(clients.slug, slug));
    if (!client) return { state: "missing" };
    const { id: clientId, name, archivedAt } = client;
    if (archivedAt) return { state: "archived", name, archivedAt };

    const [{ openTasks, ...overdue }] = await tx
      .select({ openTasks: count(), withAgency: count(groups.overdue), withClient: count(overdueWithClient) })
      .from(tasks)
      .innerJoin(clients, eq(tasks.clientId, clients.id))
      .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
      .where(and(openWork, eq(tasks.clientId, clientId)));

    const nextTask = await getNextClientTask(viewer, clientId, now, tx);
    const [holder] = nextTask
      ? await tx
          .select({ id: users.id, name: users.name })
          .from(tasks)
          .innerJoin(users, eq(tasks.assigneeId, users.id))
          .where(eq(tasks.id, nextTask.task.id))
      : [];
    const assignee = holder ? { isViewer: holder.id === parseId(viewer.userId, "Usuário"), name: holder.name } : null;

    const topics = await listCollectionTopics(viewer, "most_tasks", now, { clientId, db: tx });
    // Between two of the same day, the one that already came first: more tasks, then the older number.
    const dayOf = ({ oldestDue }: CollectionTopic) => toAgentDayKey(oldestDue);
    const oldestTopic = topics.reduce<CollectionTopic | null>(
      (oldest, topic) => (oldest && dayOf(oldest) <= dayOf(topic) ? oldest : topic),
      null,
    );

    return {
      state: "active",
      clientId,
      name,
      today,
      isAgencyWide: viewer.isAdmin,
      openTasks,
      overdue,
      alerts: (await listOpenClientAlerts(viewer, tx)).filter((alert) => alert.clientId === clientId),
      nextTask: nextTask && { ...nextTask, assignee },
      topic: topics[0] ?? null,
      oldestTopic,
      topicCount: topics.length,
    };
  }, SNAPSHOT);
}
