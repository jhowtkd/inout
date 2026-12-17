// Due dates are calendar days. Every day comparison and every formatted date uses one fixed time zone, so the
// server render and the browser agree (no hydration mismatch) whatever the machine's own zone is.
// The team works in Brazil; when users get their own zone (PR 3), this becomes a user setting.
export const APP_TIME_ZONE = "America/Sao_Paulo";

const dayKeyFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: APP_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const shortDateFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: APP_TIME_ZONE, day: "numeric", month: "short" });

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
  const parts = dayKeyFormat.formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  // Intl prints years below 1000 without leading zeros ("99-12-01"), which would sort after "2026-…"
  // as text and hide that the deadline already passed; pad to four digits so text order is date order.
  return `${value("year").padStart(4, "0")}-${value("month")}-${value("day")}`;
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
  const [year, month, day] = dayKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days, 12));
  return date.toISOString().slice(0, 10);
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

/** "10 de dez." */
export function formatDay(date: Date): string {
  return shortDateFormat.format(date);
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

export type DueState = "overdue" | "today" | "tomorrow" | "later";

export function dueState(dueAt: Date | null, today: string): DueState | null {
  if (!dueAt) return null;
  const day = toDayKey(dueAt);
  if (day < today) return "overdue";
  if (day === today) return "today";
  if (day === addDays(today, 1)) return "tomorrow";
  return "later";
}

/** Due date as the task row shows it: "Hoje", "Amanhã", "Atrasada · 3 de dez.", "10 de dez." or "Sem prazo". */
export function dueLabel(dueAt: Date | null, today: string, options?: { isDone?: boolean }): string {
  if (!dueAt) return "Sem prazo";
  if (options?.isDone) return formatDay(dueAt);
  const state = dueState(dueAt, today);
  if (!state) return "Sem prazo";
  if (state === "today") return "Hoje";
  if (state === "tomorrow") return "Amanhã";
  if (state === "overdue") return `Atrasada · ${formatDay(dueAt)}`;
  return formatDay(dueAt);
}
