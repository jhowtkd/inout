// Due dates are calendar days. Every day comparison and every formatted date uses one fixed time zone, so the
// server render and the browser agree (no hydration mismatch) whatever the machine's own zone is.
// The team works in Brazil; when users get their own zone (PR 3), this becomes a user setting.
import { addDaysKey, toAgentDayKey } from "@/agent/calendar";
import { isOpenStatus } from "@/data/transitions";
import { foldForSearch } from "@/search-text";
import type { TaskDueGroup, WorkspaceTask } from "@/data/types";

export const APP_TIME_ZONE = "America/Sao_Paulo";

const shortDateFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: APP_TIME_ZONE, day: "numeric", month: "short" });
const fullDateFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: APP_TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
});

const timePartsFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: APP_TIME_ZONE,
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
  hourCycle: "h23",
});

const DAY_MS = 24 * 60 * 60 * 1000;

/** The calendar day of an instant in the app time zone, as "YYYY-MM-DD" (comparable as text). */
export function toDayKey(date: Date): string {
  return toAgentDayKey(date);
}

export function todayKey(now: Date = new Date()): string {
  return toDayKey(now);
}

/**
 * Milliseconds from `now` until the next midnight in the app time zone, for rescheduling "today".
 * São Paulo has no daylight saving time, so every local day is exactly 24h. At the midnight instant itself
 * the answer is a full day away.
 */
export function msUntilNextMidnight(now: Date = new Date()): number {
  const parts = timePartsFormat.formatToParts(now);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const elapsed = (value("hour") * 3600 + value("minute") * 60 + value("second")) * 1000 + now.getMilliseconds();
  const remaining = DAY_MS - elapsed;
  return remaining > 0 ? remaining : DAY_MS;
}

/** A day key plus a number of days, as a day key. */
export function addDays(dayKey: string, days: number): string {
  return addDaysKey(dayKey, days);
}

/**
 * Due bucket of a root task, matching listWorkspaceTaskGroupsByDue: completed tasks go to "done",
 * no deadline to "no_due", and the rest by São Paulo calendar day relative to today and the coming
 * Sunday (inclusive, like the daily overview).
 */
export function dueGroupForTask(
  task: Pick<WorkspaceTask, "dueAt" | "status" | "derivedStatus">,
  today: string,
): TaskDueGroup {
  if ((task.derivedStatus ?? task.status) === "done") return "done";
  if (!task.dueAt) return "no_due";
  const day = toDayKey(task.dueAt);
  if (day < today) return "late";
  if (day === today) return "today";
  const sunday = addDays(today, (7 - new Date(`${today}T12:00:00Z`).getUTCDay()) % 7);
  return day <= sunday ? "week" : "later";
}

/** What is sent to the server for a day picked in the interface: noon UTC, the same day in every zone of the Americas. */
export function dayKeyToDueAt(dayKey: string): string {
  return `${dayKey}T12:00:00.000Z`;
}

/** "2026-12-17" -> "17/12". */
export function formatDayKeyShort(dayKey: string): string {
  return `${dayKey.slice(8, 10)}/${dayKey.slice(5, 7)}`;
}

/** "2026-12-17" -> "17/12/2026". */
export function formatDayKeyBR(dayKey: string): string {
  return `${dayKey.slice(8, 10)}/${dayKey.slice(5, 7)}/${dayKey.slice(0, 4)}`;
}

const MONTH_NAMES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
].map(foldForSearch);

const ENGLISH_MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
].map(foldForSearch);

// On folded text, so [a-z] is every letter a month name can have. The separator before the year is optional
// only because "5mai2027" joins month and year with nothing between them.
const DAY_FIRST =
  /^(\d{1,2})(?:\s*[\s/.,-]\s*(?:de\s+)?|(?=[a-z]{3,}))(\d{1,2}|[a-z]{3,}\.?)(?:\s*[\s/.,-]?\s*(?:de\s+)?(\d{4}|\d{2}))?$/;
const MONTH_FIRST = /^([a-z]{3,}\.?)\s+(\d{1,2})(?:,?\s+(\d{4}|\d{2}))?$/;
const YEAR_FIRST = /^(\d{4})\s*[\s/.,-]\s*(\d{1,2})\s*[\s/.,-]\s*(\d{1,2})$/;

/**
 * The day a typed text names, as "YYYY-MM-DD", or null. It never guesses: the whole text has to be a date
 * that exists, day first, month first or year first. With no year it is the year of `today`; a two-digit
 * year takes the century that puts it at most 80 years before and 19 after `today` (the window DateInput
 * itself used, so a date typed before this check meant the same day).
 */
export function parseDayKey(text: string, today: string): string | null {
  // Folding the whole text first makes case and accents (composed or decomposed) not count, and collapsing
  // runs of spaces keeps the patterns below from stalling on pasted text full of spaces.
  const typed = foldForSearch(text).replace(/\s+/g, " ").trim();
  const yearFirst = YEAR_FIRST.exec(typed);
  const monthFirst = MONTH_FIRST.exec(typed);
  const dayFirst = DAY_FIRST.exec(typed);
  const [day, month, year] = yearFirst
    ? yearFirst.slice(1).reverse()
    : monthFirst
      ? [monthFirst[2], monthFirst[1], monthFirst[3]]
      : (dayFirst?.slice(1) ?? []);
  if (!day || !month) return null;
  const name = month.replace(".", "");
  const portuguese = MONTH_NAMES.findIndex((full) => full.startsWith(name));
  const monthNumber = /\d/.test(month)
    ? Number(month)
    : portuguese >= 0
      ? portuguese + 1
      : ENGLISH_MONTH_NAMES.findIndex((full) => full.startsWith(name)) + 1;
  const currentYear = Number(today.slice(0, 4));
  let fullYear = String(currentYear);
  if (year) {
    if (year.length === 2) {
      let expanded = currentYear - (currentYear % 100) + Number(year);
      if (expanded > currentYear + 19) expanded -= 100;
      else if (expanded < currentYear - 80) expanded += 100;
      fullYear = String(expanded);
    } else {
      fullYear = year;
    }
  }
  // setUTCFullYear rolls a day that does not exist over to another one, which the comparison catches; unlike
  // Date.UTC it does not send years 0000-0099 to 1900-1999, which the app itself can hold.
  const key = `${fullYear}-${String(monthNumber).padStart(2, "0")}-${day.padStart(2, "0")}`;
  const real = new Date(0);
  real.setUTCFullYear(Number(fullYear), monthNumber - 1, Number(day));
  return real.toISOString().slice(0, 10) === key ? key : null;
}

/** "10 de dez." in the year of `today`, "10 de dez. de 2027" in any other year. */
export function formatDay(date: Date, today: string): string {
  const isThisYear = toDayKey(date).slice(0, 4) === today.slice(0, 4);
  return (isThisYear ? shortDateFormat : fullDateFormat).format(date);
}

const monthFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", month: "short" });

/** "9 mar" in the year of `today`, "9 mar 2025" in any other year: a date inside a short phrase. */
export function formatDayKeyPlain(dayKey: string, today: string): string {
  const month = monthFormat.format(new Date(`${dayKey}T12:00:00Z`)).replace(".", "");
  const short = `${Number(dayKey.slice(8, 10))} ${month}`;
  return dayKey.slice(0, 4) === today.slice(0, 4) ? short : `${short} ${dayKey.slice(0, 4)}`;
}

const dateTimeFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: APP_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** "10/01/2027, 14:30": when something happened, for the activity history. */
export function formatDateTime(date: Date): string {
  return dateTimeFormat.format(date);
}

const timeFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: APP_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
});

/** "08:31": the time of day in the app time zone, as the phone agent strip shows it. */
export function formatTime(date: Date): string {
  return timeFormat.format(date);
}

const weekdayFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: APP_TIME_ZONE, weekday: "short" });

const longWeekdayFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "long" });

/** "sexta": the weekday of a day key, without "-feira". */
export function weekdayOf(dayKey: string): string {
  return longWeekdayFormat.format(new Date(`${dayKey}T12:00:00Z`)).replace("-feira", "");
}

/** "Hoje, sexta 14/03": the browser tab of the day view, from a day key. */
export function formatTodayTitle(dayKey: string): string {
  return `Hoje, ${weekdayOf(dayKey)} ${formatDayKeyShort(dayKey)}`;
}

/** "sex": the short weekday, without the trailing dot. */
export function formatWeekday(date: Date): string {
  return weekdayFormat.format(date).replace(".", "");
}

export type DueState = "overdue" | "today" | "tomorrow" | "later";

export function dueState(dueAt: Date | null, today: string): DueState | null {
  if (!dueAt) return null;
  const day = toDayKey(dueAt);
  if (day < today) return "overdue";
  if (day === today) return "today";
  if (day === addDays(today, 1)) return "tomorrow";
  return "later";
}

type DueTreeNode = Pick<WorkspaceTask, "status" | "derivedStatus" | "dueAt"> & {
  children: readonly DueTreeNode[];
};

/**
 * Open descendants past their deadline, at any depth below the given task (the task itself never counts):
 * a root without a deadline still warns about the overdue delivery hiding under it.
 */
export function overdueDescendantCount(task: DueTreeNode, today: string): number {
  let count = 0;
  for (const child of task.children) {
    if (isOpenStatus(child.derivedStatus ?? child.status) && child.dueAt && toDayKey(child.dueAt) < today) {
      count += 1;
    }
    count += overdueDescendantCount(child, today);
  }
  return count;
}

/** "1 subtarefa vencida" / "3 subtarefas vencidas": the collapsed-row warning label. */
export function overdueDescendantsText(count: number): string {
  return count === 1 ? "1 subtarefa vencida" : `${count} subtarefas vencidas`;
}

/** Due date as the task row shows it: "Hoje", "Amanhã", "Atrasada · 3 de dez.", "10 de dez." or "Sem prazo"; other years show. */
export function dueLabel(dueAt: Date | null, today: string, options?: { isDone?: boolean }): string {
  if (!dueAt) return "Sem prazo";
  if (options?.isDone) return formatDay(dueAt, today);
  const state = dueState(dueAt, today);
  if (!state) return "Sem prazo";
  if (state === "today") return "Hoje";
  if (state === "tomorrow") return "Amanhã";
  if (state === "overdue") return `Atrasada · ${formatDay(dueAt, today)}`;
  return formatDay(dueAt, today);
}
