import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { addDaysKey } from "@/agent/calendar";
import { getDb } from "@/db/client";
import { activityTypes, clients, tasks } from "@/db/schema";
import { SNAPSHOT, count, taskGroupScope } from "./task-counts";
import { SEARCH_MAX, findSearchMatches } from "./tasks";
import { selectTaskLines, todayScope } from "./today";
import {
  LATE_BANDS,
  STALLED_AFTER_DAYS,
  TASK_COUNT_GROUPS,
  TASK_GROUP_FIRST_SIZE,
  TASK_STATUSES,
  URGENT_ON_TOP,
  type LateBand,
  type PriorityViewer,
  type TaskCountGroup,
  type TaskGroupList,
  type TaskGroupListInput,
} from "./types";
import { InputReader } from "./validation";

const INPUT_KEYS = ["group", "clientId", "workstreamId", "status", "search", "late", "shown"] as const;
const SHOWN_MAX = 100_000;

const isUrgent = sql`(${tasks.priority} = 'urgent')`;

/** Every order ends in the task number, so equal deadlines never trade places between two reads. */
const ORDERS: Record<TaskCountGroup, SQL[]> = {
  // Ranked after the filters, so the three on top are the latest urgent ones of what is being looked at.
  overdue: [
    desc(sql`(${isUrgent} and row_number() over (partition by ${isUrgent} order by ${tasks.dueAt} desc, ${tasks.number}) <= ${URGENT_ON_TOP})`),
    desc(tasks.dueAt),
  ],
  upcoming: [asc(tasks.dueAt)],
  undated: [desc(isUrgent), desc(tasks.createdAt), desc(tasks.number)],
  // Ascending puts the ones without a deadline at the end.
  with_client: [asc(tasks.dueAt)],
};

/**
 * One group of Tarefas (#171) and the count of all four, by the rule of taskGroupScope and with the filters applied
 * before anything is cut. A delay band (`late`) only cuts Atrasadas and, for age slices, Com o cliente; the other
 * tabs keep the counts of their own queues. An admin sees every active client, anyone else their own tasks.
 *
 * It always reads from the first line: "Mostrar mais" asks for the lines on screen plus one batch. A page by offset
 * would repeat or skip a line whenever a task changes group between two reads, which is what midnight does to
 * everything due the day before. `now` is a parameter so tests can fix it.
 */
export async function listTaskGroupLines(
  viewer: PriorityViewer,
  input: TaskGroupListInput,
  now: Date = new Date(),
): Promise<TaskGroupList> {
  const reader = new InputReader(input, INPUT_KEYS);
  const asked = reader.has("group") ? reader.oneOf("group", TASK_COUNT_GROUPS, "Grupo") : undefined;
  const clientId = reader.has("clientId") ? reader.uuid("clientId", "Cliente") : undefined;
  const workstreamId = reader.has("workstreamId") ? reader.uuid("workstreamId", "Frente") : undefined;
  const wantedStatus = reader.has("status") ? reader.oneOf("status", TASK_STATUSES, "Status") : undefined;
  const search = reader.has("search") ? reader.nullableText("search", { max: SEARCH_MAX, label: "Busca" }) : undefined;
  const late = reader.has("late") ? reader.oneOf("late", LATE_BANDS, "Atraso") : undefined;
  const shown = reader.has("shown")
    ? reader.int("shown", { min: 1, max: SHOWN_MAX, label: "Quantidade" })!
    : TASK_GROUP_FIRST_SIZE;
  reader.done();

  const { today, openWork, dueDay, groups } = taskGroupScope(viewer, now);
  const { status, late: ages } = todayScope(viewer, now);
  const stalled = sql`${groups.overdue} and ${status} = 'not_started'
    and ${dueDay} < ${addDaysKey(today, -STALLED_AFTER_DAYS)}::date`;
  const bands: Record<LateBand, SQL> = { ate7: ages.ate7, "8a30": ages["8a30"], mais30: ages.mais30, paradas: stalled };

  return getDb().db.transaction(async (tx) => {
    const matches = search ? await findSearchMatches(tx, search, clientId, workstreamId) : null;
    const baseScope = and(
      openWork,
      clientId ? eq(tasks.clientId, clientId) : undefined,
      workstreamId ? eq(tasks.workstreamId, workstreamId) : undefined,
      wantedStatus ? sql`${status} = ${wantedStatus}` : undefined,
      matches ? inArray(tasks.id, [...matches.matched]) : undefined,
    );
    // A delay band only cuts late work. Upcoming and undated keep their own
    // counts, so the tabs do not read as empty just because nothing there is late.
    // "Paradas" is agency-only, so it never applies to "Com o cliente".
    const lateOn = (group: TaskCountGroup) =>
      Boolean(late) && (group === "overdue" || (group === "with_client" && late !== "paradas"));
    const [{ urgent, stalled: stalledCount, ...counts }] = await tx
      .select({
        overdue: count(and(groups.overdue, late ? bands[late] : undefined)),
        upcoming: count(groups.upcoming),
        undated: count(groups.undated),
        with_client: count(and(groups.with_client, late && late !== "paradas" ? bands[late] : undefined)),
        urgent: count(and(groups.overdue, isUrgent, late ? bands[late] : undefined)),
        stalled: count(stalled),
      })
      .from(tasks)
      .innerJoin(clients, eq(tasks.clientId, clients.id))
      .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
      .where(baseScope);

    const group = asked ?? TASK_COUNT_GROUPS.find((key) => counts[key] > 0) ?? "overdue";
    const lines = await selectTaskLines(
      tx,
      and(baseScope, groups[group], lateOn(group) ? bands[late!] : undefined),
      ORDERS[group],
      shown,
    );
    return {
      today,
      counts,
      group,
      lines,
      urgentOnTop: group === "overdue" ? Math.min(urgent, URGENT_ON_TOP, lines.length) : 0,
      stalled: stalledCount,
    };
  }, SNAPSHOT);
}
