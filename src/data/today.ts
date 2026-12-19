import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { addDaysKey, toAgentDayKey } from "@/agent/calendar";
import { getDb } from "@/db/client";
import { activityTypes, agentAlerts, clients, tasks } from "@/db/schema";
import { alertScopeFor } from "./priorities";
import type { PriorityViewer, TodayClientRow, TodayCounts, TodayOverview } from "./types";
import { parseId } from "./validation";

/** How many clients the "Hoje" view names before adding the rest up in one line. */
export const TODAY_TOP_CLIENTS = 4;
/** How many of the latest misses the "Hoje" view lists. */
export const TODAY_RECENT_SIZE = 3;

// Same zone as the priority queue: the server and the browser must agree on what "today" means.
const TODAY_TIME_ZONE = "America/Sao_Paulo";

const COUNT_KEYS = ["upToWeek", "upToMonth", "older", "overdue", "dueByWeekEnd", "alerts", "criticalAlerts"] as const;

function emptyCounts(): TodayCounts {
  return { upToWeek: 0, upToMonth: 0, older: 0, overdue: 0, dueByWeekEnd: 0, alerts: 0, criticalAlerts: 0 };
}

function sumCounts(rows: readonly TodayCounts[]): TodayCounts {
  const total = emptyCounts();
  for (const row of rows) for (const key of COUNT_KEYS) total[key] += row[key];
  return total;
}

/**
 * Numbers of the "Hoje" view: how many tasks are overdue and for how long, per client, what is still due by
 * Sunday and the open agent alerts. Plain database counting, no AI and nothing leaves the server.
 *
 * Every level of task counts (a subtask is work like any other); umbrella tasks do not, because their work is
 * in their children. Scope is the one of "Comece por aqui": an admin sees every active client, anyone else
 * their own tasks and the alerts of the clients where they hold one. `now` is a parameter so tests can fix it.
 */
export async function getTodayOverview(viewer: PriorityViewer, now: Date = new Date()): Promise<TodayOverview> {
  const userId = parseId(viewer.userId, "Usuário");
  const { db } = getDb();

  const today = toAgentDayKey(now);
  const sunday = addDaysKey(today, (7 - new Date(`${today}T12:00:00Z`).getUTCDay()) % 7);
  const weekAgo = addDaysKey(today, -7);
  const monthAgo = addDaysKey(today, -30);
  const dueDay = sql`(${tasks.dueAt} at time zone ${TODAY_TIME_ZONE})::date`;

  const openWork = and(
    ne(tasks.status, "done"),
    isNull(clients.archivedAt),
    sql`${activityTypes.isUmbrella} is distinct from true`,
    viewer.isAdmin ? undefined : eq(tasks.assigneeId, userId),
  );
  const count = (condition: ReturnType<typeof sql>) => sql<number>`(count(*) filter (where ${condition}))::int`;

  const taskRows = await db
    .select({
      clientId: clients.id,
      clientName: clients.name,
      clientSlug: clients.slug,
      upToWeek: count(sql`${dueDay} < ${today}::date and ${dueDay} >= ${weekAgo}::date`),
      upToMonth: count(sql`${dueDay} < ${weekAgo}::date and ${dueDay} >= ${monthAgo}::date`),
      older: count(sql`${dueDay} < ${monthAgo}::date`),
      overdue: count(sql`${dueDay} < ${today}::date`),
      dueByWeekEnd: count(sql`${dueDay} >= ${today}::date`),
    })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
    // A task without a deadline has a null day and fails this comparison too.
    .where(and(openWork, sql`${dueDay} <= ${sunday}::date`))
    .groupBy(clients.id);

  const alertRows = await db
    .select({
      clientId: agentAlerts.clientId,
      clientName: clients.name,
      clientSlug: clients.slug,
      alerts: sql<number>`count(*)::int`,
      criticalAlerts: count(sql`${agentAlerts.severity} = 'critical'`),
    })
    .from(agentAlerts)
    .leftJoin(clients, eq(agentAlerts.clientId, clients.id))
    .where(and(eq(agentAlerts.state, "open"), alertScopeFor({ userId, isAdmin: viewer.isAdmin })))
    .groupBy(agentAlerts.clientId, clients.id);

  const byClient = new Map<string, TodayClientRow>(taskRows.map((row) => [row.clientId, { ...emptyCounts(), ...row }]));
  let withoutClient: TodayCounts | null = null;
  for (const { clientId, clientName, clientSlug, alerts, criticalAlerts } of alertRows) {
    if (clientId === null) {
      withoutClient = { ...emptyCounts(), alerts, criticalAlerts };
      continue;
    }
    const row = byClient.get(clientId) ?? { ...emptyCounts(), clientId, clientName: clientName!, clientSlug: clientSlug! };
    byClient.set(clientId, { ...row, alerts, criticalAlerts });
  }

  const ranked = [...byClient.values()].sort(
    (a, b) =>
      b.overdue - a.overdue ||
      b.dueByWeekEnd - a.dueByWeekEnd ||
      b.alerts - a.alerts ||
      a.clientName.localeCompare(b.clientName, "pt-BR") ||
      a.clientId.localeCompare(b.clientId),
  );
  const rest = ranked.slice(TODAY_TOP_CLIENTS);

  const recent = await db
    .select({ id: tasks.id, code: tasks.code, title: tasks.title, clientName: clients.name, dueAt: tasks.dueAt })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
    .where(and(openWork, sql`${dueDay} < ${today}::date and ${dueDay} >= ${weekAgo}::date`))
    .orderBy(desc(tasks.dueAt), asc(tasks.number))
    .limit(TODAY_RECENT_SIZE);

  return {
    today,
    isAgencyWide: viewer.isAdmin,
    totals: sumCounts(withoutClient ? [...ranked, withoutClient] : ranked),
    clients: ranked.slice(0, TODAY_TOP_CLIENTS),
    others: rest.length > 0 ? { ...sumCounts(rest), clientCount: rest.length } : null,
    withoutClient,
    recent: recent.map((row) => ({ ...row, dueAt: row.dueAt! })),
  };
}
