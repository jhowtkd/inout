import { and, asc, desc, eq, notInArray, sql } from "drizzle-orm";
import { addDaysKey } from "@/agent/calendar";
import { getDb } from "@/db/client";
import { activityTypes, clients, tasks } from "@/db/schema";
import { DataError } from "./errors";
import { listTasksToStart } from "./priorities";
import { SNAPSHOT, count, taskGroupScope } from "./task-counts";
import { selectTaskLines } from "./today";
import {
  FULL_DAY_DEADLINES,
  TASK_COUNT_GROUPS,
  isDayKey,
  type PriorityViewer,
  type TaskLine,
  type TaskListSlice,
  type TodayAgenda,
} from "./types";

/**
 * The day of whoever is looking (#170): the deadlines of the week, the next one, up to three tasks to start by and
 * what is left. Every number comes from taskGroupScope, the rule of the list it opens (listTasksBehind). An admin
 * sees every active client, anyone else their own tasks. `now` is a parameter so tests can fix it.
 */
export async function getTodayAgenda(viewer: PriorityViewer, now: Date = new Date()): Promise<TodayAgenda> {
  const { openWork, groups, withAgency, dueDay, today } = taskGroupScope(viewer, now);
  const monday = addDaysKey(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
  const dueOn = (day: string) => sql`${withAgency} and ${dueDay} = ${day}::date`;

  return getDb().db.transaction(async (tx) => {
    const deadlines = await tx
      .select({ day: sql<string>`${dueDay}::text`, count: count() })
      .from(tasks)
      .innerJoin(clients, eq(tasks.clientId, clients.id))
      .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
      .where(
        and(openWork, withAgency, sql`${dueDay} between ${monday}::date and ${addDaysKey(monday, 6)}::date`),
      )
      // By position: the expression has parameters, so written twice it would not be the same one.
      .groupBy(sql`1`);
    const countOf = (day: string) => deadlines.find((row) => row.day === day)?.count ?? 0;

    const toStart = await listTasksToStart(viewer, countOf(today) >= FULL_DAY_DEADLINES, now, tx);

    const shown = toStart.map(({ task }) => task.id);
    const left = shown.length > 0 ? notInArray(tasks.id, shown) : sql`true`;
    const [{ total, ...rest }] = await tx
      .select({
        overdue: count(sql`${groups.overdue} and ${left}`),
        upcoming: count(sql`${groups.upcoming} and ${left}`),
        undated: count(sql`${groups.undated} and ${left}`),
        with_client: count(sql`${groups.with_client} and ${left}`),
        today: count(sql`${dueOn(today)} and ${left}`),
        total: count(),
      })
      .from(tasks)
      .innerJoin(clients, eq(tasks.clientId, clients.id))
      .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
      .where(openWork);

    const [next] = await tx
      .select({ day: sql<string>`${dueDay}::text`, title: tasks.title, clientName: clients.name })
      .from(tasks)
      .innerJoin(clients, eq(tasks.clientId, clients.id))
      .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
      .where(and(openWork, withAgency, sql`${dueDay} > ${today}::date`))
      .orderBy(asc(tasks.dueAt), asc(tasks.number))
      .limit(1);

    return {
      today,
      isAgencyWide: viewer.isAdmin,
      week: Array.from({ length: 7 }, (_, index) => addDaysKey(monday, index)).map((day) => ({ day, count: countOf(day) })),
      next: next ?? null,
      tasks: toStart,
      rest,
      total,
    };
  }, SNAPSHOT);
}

/**
 * The tasks behind a number of "Hoje": a group or a day, without the tasks the screen already shows. Same rule as
 * the counts, so the length is the number that was clicked. Late work comes from the latest miss, the rest from
 * the nearest deadline. It comes whole, without pages.
 */
export async function listTasksBehind(
  viewer: PriorityViewer,
  { group, day, except = [] }: TaskListSlice,
  now: Date = new Date(),
): Promise<TaskLine[]> {
  if (group !== undefined ? !TASK_COUNT_GROUPS.includes(group) : day === undefined || !isDayKey(day)) {
    throw new DataError("invalid_input", "Recorte inválido.");
  }
  const { openWork, groups, withAgency, dueDay } = taskGroupScope(viewer, now);
  return selectTaskLines(
    getDb().db,
    and(
      openWork,
      group ? groups[group] : sql`${withAgency} and ${dueDay} = ${day}::date`,
      except.length > 0 ? notInArray(tasks.code, [...except]) : undefined,
    ),
    group === "overdue" ? desc(tasks.dueAt) : asc(tasks.dueAt),
  );
}
