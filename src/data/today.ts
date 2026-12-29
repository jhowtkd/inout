import { and, asc, desc, eq, inArray, isNull, ne, not, notInArray, or, sql, type SQL } from "drizzle-orm";
import { addDaysKey, toAgentDayKey } from "@/agent/calendar";
import { getDb, type Database } from "@/db/client";
import { activityTypes, agentAlerts, clients, tasks } from "@/db/schema";
import { DataError } from "./errors";
import { alertScopeFor } from "./priorities";
import { SEARCH_MAX, TASK_CODE_PATTERN, childlessUmbrellaStatus, findSearchMatches } from "./tasks";
import {
  CLIENT_WAITING_STATUSES,
  OVERDUE_HOLDERS,
  OVERDUE_SLICES,
  TASK_GROUP_PAGE_SIZE,
  type OverdueHolder,
  type OverdueSlice,
  type OverdueTask,
  type PriorityViewer,
  type TaskLine,
  type TodayClientRow,
  type TodayCounts,
  type TodayOverview,
} from "./types";
import { InputReader, parseId } from "./validation";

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
 * What the "Hoje" view counts and the list it opens shows, in one place so the two cannot drift apart: open
 * work of the active clients at every level, of everyone (admin) or of the viewer. An umbrella task is left out
 * because its work is in its children; one that has none yet counts once it is late, so no missed deadline
 * disappears. Needs the query to join `clients` and left-join `activityTypes`.
 */
export function todayScope(viewer: PriorityViewer, now: Date) {
  const userId = parseId(viewer.userId, "Usuário");
  const today = toAgentDayKey(now);
  const sunday = addDaysKey(today, (7 - new Date(`${today}T12:00:00Z`).getUTCDay()) % 7);
  const weekAgo = addDaysKey(today, -7);
  const monthAgo = addDaysKey(today, -30);
  const dueDay = sql`(${tasks.dueAt} at time zone ${TODAY_TIME_ZONE})::date`;
  const openWork = and(
    isNull(clients.archivedAt),
    or(
      and(ne(tasks.status, "done"), sql`${activityTypes.isUmbrella} is distinct from true`),
      // A childless umbrella is open whatever is stored (childlessUmbrellaStatus).
      and(
        sql`${activityTypes.isUmbrella} is true`,
        sql`${dueDay} < ${today}::date`,
        sql`not exists(select 1 from ${tasks} as child where child.parent_id = ${tasks.id})`,
      ),
    ),
    viewer.isAdmin ? undefined : eq(tasks.assigneeId, userId),
  );
  const late: Record<OverdueSlice, ReturnType<typeof sql>> = {
    todas: sql`${dueDay} < ${today}::date`,
    ate7: sql`${dueDay} < ${today}::date and ${dueDay} >= ${weekAgo}::date`,
    "8a30": sql`${dueDay} < ${weekAgo}::date and ${dueDay} >= ${monthAgo}::date`,
    mais30: sql`${dueDay} < ${monthAgo}::date`,
  };
  // The only umbrella in scope has no children, so it shows childlessUmbrellaStatus whatever is stored.
  const status = sql`(case when ${activityTypes.isUmbrella} is true
    then ${childlessUmbrellaStatus()}::"public"."task_status" else ${tasks.status} end)`;
  const withClient = inArray(status, [...CLIENT_WAITING_STATUSES]);
  const holder: Record<OverdueHolder, SQL> = { agency: not(withClient), client: withClient };
  return { userId, today, sunday, dueDay, openWork, late, status, holder };
}

/**
 * Numbers of the "Hoje" view: how many tasks are overdue and for how long, per client, what is still due by
 * Sunday and the open agent alerts. Plain database counting, no AI and nothing leaves the server.
 *
 * Every level of task counts (a subtask is work like any other); see todayScope for umbrella tasks. Scope is the one of "Comece por aqui": an admin sees every active client, anyone else
 * their own tasks and the alerts of the clients where they hold one. `now` is a parameter so tests can fix it;
 * `db` lets a caller read it in the same snapshot as other counts.
 */
export async function getTodayOverview(
  viewer: PriorityViewer,
  now: Date = new Date(),
  db: Pick<Database, "transaction"> = getDb().db,
): Promise<TodayOverview> {
  const { userId, today, sunday, dueDay, openWork, late } = todayScope(viewer, now);
  // One snapshot: an edit landing between the queries must not leave a count and its list disagreeing.
  return db.transaction(
    async (tx) => {
    const count = (condition: ReturnType<typeof sql>) => sql<number>`(count(*) filter (where ${condition}))::int`;

    const taskRows = await tx
      .select({
        clientId: clients.id,
        clientName: clients.name,
        clientSlug: clients.slug,
        upToWeek: count(late.ate7),
        upToMonth: count(late["8a30"]),
        older: count(late.mais30),
        overdue: count(late.todas),
        dueByWeekEnd: count(sql`${dueDay} >= ${today}::date`),
      })
      .from(tasks)
      .innerJoin(clients, eq(tasks.clientId, clients.id))
      .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
      // A task without a deadline has a null day and fails this comparison too.
      .where(and(openWork, sql`${dueDay} <= ${sunday}::date`))
      .groupBy(clients.id);

    const alertRows = await tx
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

    const recent = await tx
      .select({ id: tasks.id, code: tasks.code, title: tasks.title, clientName: clients.name, dueAt: tasks.dueAt })
      .from(tasks)
      .innerJoin(clients, eq(tasks.clientId, clients.id))
      .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
      .where(and(openWork, late.ate7))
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
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/** The code of the top-level task of each task, itself included: two levels up, the most the writers allow. */
const rootCode = sql`(
  select coalesce(grandparent.code, parent.code, own.code)
  from ${tasks} as own
  left join ${tasks} as parent on parent.id = own.parent_id
  left join ${tasks} as grandparent on grandparent.id = parent.parent_id
  where own.id = ${tasks.id}
)`;

export interface OverdueListFilter {
  slice: OverdueSlice;
  clientId?: string;
  /** Only the tasks that wait on the agency, or on the client. */
  holder?: OverdueHolder;
  /** Only this top-level task and what is below it: the tasks of a topic (listCollectionTopics). */
  topicCode?: string;
  /** Only the clients the "Hoje" table adds up as "Outros N clientes". */
  otherClients?: boolean;
  /** Suggestions already shown in Hoje. */
  except?: readonly string[];
  search?: string;
  offset?: number;
}

export interface OverduePage {
  lines: OverdueTask[];
  total: number;
}

/** A page behind a number, latest miss first. Apply every filter to the viewer's work before counting or paging. */
export async function listOverdueTasks(
  viewer: PriorityViewer,
  filter: OverdueListFilter,
  now: Date = new Date(),
  namedClientIds?: string[],
): Promise<OverduePage> {
  const reader = new InputReader(filter, ["slice", "holder", "topicCode", "clientId", "otherClients", "except", "search", "offset"]);
  const clientId = reader.has("clientId") ? reader.uuid("clientId", "Cliente") : undefined;
  const otherClients = reader.has("otherClients") && reader.boolean("otherClients", "Outros clientes");
  const search = reader.has("search") ? reader.nullableText("search", { max: SEARCH_MAX, label: "Busca" }) : null;
  const offset = reader.has("offset") ? reader.int("offset", { min: 0, max: 1_000_000, label: "Deslocamento" }) : 0;
  const topicCode = reader.has("topicCode")
    ? reader.string("topicCode", { max: 12, label: "Assunto", pattern: TASK_CODE_PATTERN })
    : undefined;
  reader.done();
  const { slice, holder: owner, except = [] } = filter;
  if (!OVERDUE_SLICES.includes(slice) || (owner !== undefined && !OVERDUE_HOLDERS.includes(owner))) {
    throw new DataError("invalid_input", "Recorte inválido.");
  }
  if (!Array.isArray(except) || except.length > 10 || !except.every((code) => typeof code === "string" && TASK_CODE_PATTERN.test(code))) {
    throw new DataError("invalid_input", "Tarefas inválidas.");
  }
  const { openWork, late, holder } = todayScope(viewer, now);
  const top = otherClients ? namedClientIds ?? (await getTodayOverview(viewer, now)).clients.map((row) => row.clientId) : [];
  return getDb().db.transaction(async (tx) => {
    const matches = search && !TASK_CODE_PATTERN.test(search) ? await findSearchMatches(tx, search, clientId) : null;
    const condition = and(
      openWork,
      late[slice],
      owner ? holder[owner] : undefined,
      clientId ? eq(tasks.clientId, clientId) : undefined,
      topicCode ? sql`${topicCode.toUpperCase()} = ${rootCode}` : undefined,
      top.length > 0 ? notInArray(tasks.clientId, top) : undefined,
      except.length ? notInArray(tasks.code, except.map((code) => code.toUpperCase())) : undefined,
      matches ? inArray(tasks.id, [...matches.matched]) : search ? eq(tasks.code, search.toUpperCase()) : undefined,
    );
    const [{ total }] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(tasks)
      .innerJoin(clients, eq(tasks.clientId, clients.id))
      .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
      .where(condition);
    const lines = await selectTaskLines(tx, condition, desc(tasks.dueAt), TASK_GROUP_PAGE_SIZE, offset);
    return { total, lines: lines.map((line) => ({ ...line, dueAt: line.dueAt! })) };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

/** The lines of a list behind a number, for a condition built on todayScope; a tie falls to the task number. */
export async function selectTaskLines(
  db: Pick<Database, "select">,
  condition: SQL | undefined,
  order: SQL | SQL[],
  limit?: number,
  offset = 0,
): Promise<TaskLine[]> {
  const query = db
    .select({
      id: tasks.id,
      code: tasks.code,
      title: tasks.title,
      status: tasks.status,
      clientName: clients.name,
      dueAt: tasks.dueAt,
      isUmbrella: activityTypes.isUmbrella,
      // A subtask says which task it sits under.
      parentTitle: sql<string | null>`(select parent.title from ${tasks} as parent where parent.id = ${tasks.parentId})`,
      rootTitle: sql<string | null>`(
        select root.title from ${tasks} as parent join ${tasks} as root on root.id = parent.parent_id where parent.id = ${tasks.parentId}
      )`,
    })
    .from(tasks)
    .innerJoin(clients, eq(tasks.clientId, clients.id))
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
    .where(condition)
    .orderBy(...[order].flat(), asc(tasks.number))
    .offset(offset)
    .$dynamic();
  const rows = await (limit === undefined ? query : query.limit(limit));
  return rows.map(({ isUmbrella, ...row }) => ({ ...row, status: isUmbrella ? childlessUmbrellaStatus() : row.status }));
}
