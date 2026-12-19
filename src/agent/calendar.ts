// Calendar math of the agents, in the agency time zone (America/Sao_Paulo, same as the interface).
// Pure and deterministic: every function derives its answer from its arguments only.

export const AGENT_TIME_ZONE = "America/Sao_Paulo";

const dayKeyFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: AGENT_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const DAY_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The calendar day of an instant in the agency zone, as "YYYY-MM-DD" (comparable as text). */
export function toAgentDayKey(date: Date): string {
  const parts = dayKeyFormat.formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year").padStart(4, "0")}-${value("month")}-${value("day")}`;
}

/** A day as people read it: "DD/MM" in the year of `today`, "DD/MM/AA" in any other year, so order stays unambiguous. */
export function formatDayKeyCompact(dayKey: string, today: string): string {
  const { year } = parseDayKey(dayKey);
  const short = `${dayKey.slice(8, 10)}/${dayKey.slice(5, 7)}`;
  return year === parseDayKey(today).year ? short : `${short}/${dayKey.slice(2, 4)}`;
}

/** "YYYY-MM-DD" -> { year, month, day }; throws on anything else. */
export function parseDayKey(dayKey: string): { year: number; month: number; day: number } {
  const match = DAY_KEY_PATTERN.exec(dayKey);
  if (!match) throw new Error(`invalid day key: ${dayKey}`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** Number of days of a month (month is 1-12). */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** "YYYY-MM" of a day key. */
export function monthKeyOf(dayKey: string): string {
  return dayKey.slice(0, 7);
}

/** The month after a month key: nextMonthKey("2026-12") === "2027-01". */
export function nextMonthKey(monthKey: string): string {
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
}

/** Last day of a month key: lastDayKeyOfMonth("2026-12") === "2026-12-31". */
export function lastDayKeyOfMonth(monthKey: string): string {
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));
  return `${monthKey}-${String(daysInMonth(year, month)).padStart(2, "0")}`;
}

/** A day key plus a number of days, as a day key. */
export function addDaysKey(dayKey: string, days: number): string {
  const { year, month, day } = parseDayKey(dayKey);
  return new Date(Date.UTC(year, month - 1, day + days, 12)).toISOString().slice(0, 10);
}

/** Monday-Friday are business days; holidays are not modelled. */
export function isBusinessDay(dayKey: string): boolean {
  const { year, month, day } = parseDayKey(dayKey);
  const weekday = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
  return weekday >= 1 && weekday <= 5;
}

/**
 * Business days strictly after `fromExclusive` up to and including `toInclusive` (0 when the range
 * is empty or backwards). Used for "after N business days without change".
 */
export function businessDaysAfter(fromExclusive: string, toInclusive: string): number {
  if (toInclusive <= fromExclusive) return 0;
  let count = 0;
  let cursor = addDaysKey(fromExclusive, 1);
  while (cursor <= toInclusive) {
    if (isBusinessDay(cursor)) count += 1;
    cursor = addDaysKey(cursor, 1);
  }
  return count;
}

/** previousDayKey("2026-12-10") === "2026-12-09". */
export function previousDayKey(dayKey: string): string {
  return addDaysKey(dayKey, -1);
}

/**
 * How many of the last days every collection rereads, on top of any gap, so late adjustments land on the stored
 * rows (the platform keeps correcting a day for a while after it first reports it).
 */
export const COLLECTION_DAYS = 3;

/**
 * The first day of the data one collection judges when the account's collected days are forgotten: the first of
 * the month the always-reread window begins in. From `dataAsOf` (the last day of data) back to there lie the
 * month being evaluated and, in the first days of a month, the month before it, which the window reaches into
 * and the closing verdict reads again. Both sides of a change of source use it, so they cannot drift apart: the
 * change forgets the collected days from here (`updateAdAccount`), and a collection with no collected day left
 * starts from here (`planCollectionRange`), never just 3 days back.
 */
export function collectionWindowStart(dataAsOf: string): string {
  return `${monthKeyOf(addDaysKey(dataAsOf, -(COLLECTION_DAYS - 1)))}-01`;
}
