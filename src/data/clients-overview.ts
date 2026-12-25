import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { addDaysKey, toAgentDayKey } from "@/agent/calendar";
import { getDb } from "@/db/client";
import { activityTypes, clients, tasks } from "@/db/schema";
import { listOpenClientAlerts } from "./agentAlerts";
import { SNAPSHOT, count, getClientOverdueSplit, taskGroupScope } from "./task-counts";
import {
  CLIENT_BLOCK_SIZE,
  CLIENT_DEADLINE_DAYS,
  type AgentAlertListItem,
  type ClientReason,
  type ClientToStart,
  type ClientWaiting,
  type ClientsOverview,
  type PriorityViewer,
} from "./types";

/** Here and not in the query: the collation of the database may put "Ótica" after "Sorveteria". */
const byText = (a: string, b: string) => a.localeCompare(b, "pt-BR");
type Named = Pick<ClientToStart, "clientId" | "clientName">;
const byName = (a: Named, b: Named) => byText(a.clientName, b.clientName) || byText(a.clientId, b.clientId);
const byDay = (a: Date, b: Date) => toAgentDayKey(a).localeCompare(toAgentDayKey(b));

/**
 * The screen "Clientes" (#177), every number by the rule of the list it opens (taskGroupScope).
 *
 * `start` holds up to three clients, each once and with the first reason that applies: an open alert (worst first,
 * then the oldest), a deadline with the agency from today to CLIENT_DEADLINE_DAYS ahead (nearest first), urgent work
 * late with the agency (oldest first). `waiting` holds the three others with most late tasks on the client's side;
 * a tie falls to the oldest deadline. Deadlines are compared by day, and the last tie falls to the name.
 *
 * An admin sees every active client; anyone else their own tasks and the alerts of the clients where they hold one.
 * `clients` has them all for everyone. `now` is a parameter so tests can fix it.
 */
export async function getClientsOverview(viewer: PriorityViewer, now: Date = new Date()): Promise<ClientsOverview> {
  const { openWork, groups, dueDay, today } = taskGroupScope(viewer, now);

  return getDb().db.transaction(async (tx) => {
    const alerts = new Map<string, AgentAlertListItem[]>();
    for (const alert of await listOpenClientAlerts(viewer, tx)) {
      alerts.set(alert.clientId!, [...(alerts.get(alert.clientId!) ?? []), alert]);
    }
    const alerted = [...alerts.values()].map(
      (own): ClientToStart => ({
        clientId: own[0].clientId!,
        clientName: own[0].clientName!,
        clientSlug: own[0].clientSlug!,
        reason: { kind: "alert", alerts: own },
      }),
    );

    /** The first task of each client in a condition, by deadline, and the clients in that order. */
    const firstTasks = async (kind: Exclude<ClientReason["kind"], "alert">, condition: SQL): Promise<ClientToStart[]> => {
      const rows = await tx
        .selectDistinctOn([clients.id], {
          clientId: clients.id,
          clientName: clients.name,
          clientSlug: clients.slug,
          title: tasks.title,
          dueAt: tasks.dueAt,
        })
        .from(tasks)
        .innerJoin(clients, eq(tasks.clientId, clients.id))
        .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
        .where(and(openWork, condition))
        .orderBy(asc(clients.id), asc(dueDay), asc(tasks.number));
      return rows
        .map(({ title, dueAt, ...client }) => ({ ...client, reason: { kind, title, dueAt: dueAt! } }))
        .sort((a, b) => byDay(a.reason.dueAt, b.reason.dueAt) || byName(a, b));
    };
    const lastDay = addDaysKey(today, CLIENT_DEADLINE_DAYS);
    const dueSoon = await firstTasks("due_soon", sql`${groups.upcoming} and ${dueDay} <= ${lastDay}::date`);
    const urgentLate = await firstTasks("urgent_late", sql`${groups.overdue} and ${tasks.priority} = 'urgent'`);

    const start = new Map<string, ClientToStart>();
    for (const client of [...alerted, ...dueSoon, ...urgentLate]) {
      if (start.size < CLIENT_BLOCK_SIZE && !start.has(client.clientId)) start.set(client.clientId, client);
    }

    const waiting = (await getClientOverdueSplit(viewer, now, tx))
      .filter(({ withClient }) => withClient > 0)
      .map(
        ({ clientId, clientName, clientSlug, withClient, oldestDueWithClient }): ClientWaiting => ({
          clientId,
          clientName,
          clientSlug,
          taskCount: withClient,
          oldestDue: oldestDueWithClient!,
        }),
      )
      .sort((a, b) => b.taskCount - a.taskCount || byDay(a.oldestDue, b.oldestDue) || byName(a, b));

    const open = await tx
      .select({ clientId: tasks.clientId, openTasks: count() })
      .from(tasks)
      .innerJoin(clients, eq(tasks.clientId, clients.id))
      .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
      .where(openWork)
      .groupBy(tasks.clientId);
    const openByClient = new Map(open.map(({ clientId, openTasks }) => [clientId, openTasks]));
    const rows = await tx
      .select({ id: clients.id, name: clients.name, slug: clients.slug, archivedAt: clients.archivedAt })
      .from(clients);
    rows.sort(
      (a, b) =>
        Number(a.archivedAt !== null) - Number(b.archivedAt !== null) || byText(a.name, b.name) || byText(a.slug, b.slug),
    );

    return {
      today,
      isAgencyWide: viewer.isAdmin,
      start: [...start.values()],
      waiting: waiting.filter(({ clientId }) => !start.has(clientId)).slice(0, CLIENT_BLOCK_SIZE),
      mostWaiting: waiting.slice(0, CLIENT_BLOCK_SIZE),
      waitingTasks: waiting.reduce((sum, { taskCount }) => sum + taskCount, 0),
      clients: rows.map((row) => ({ ...row, openTasks: row.archivedAt ? null : (openByClient.get(row.id) ?? 0) })),
    };
  }, SNAPSHOT);
}
