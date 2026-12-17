import { isBusinessDay, previousDayKey, toAgentDayKey } from "./calendar";

/** Business days at 8:30 in the agency zone. */
export const AGENT_RUN_HOUR = 8;
export const AGENT_RUN_MINUTE = 30;

/**
 * Small allowance after the slot: the first beat past 8:30 runs the round instead of crying
 * missed, and a round starting inside it still counts as on time.
 */
export const MISSED_RUN_GRACE_MINUTES = 5;

/**
 * The instant of the 8:30 slot of a day key. São Paulo stays on UTC-3 year-round (no daylight
 * saving time), so 8:30 there is always 11:30 UTC.
 */
export function slotInstant(dayKey: string): Date {
  return new Date(`${dayKey}T11:30:00.000Z`);
}

/**
 * The latest round slot at or before `now`: today's 8:30 when today is a business day past 8:30,
 * otherwise the 8:30 of the previous business day.
 */
export function lastSlotBefore(now: Date): Date {
  const todayKey = toAgentDayKey(now);
  if (isBusinessDay(todayKey) && now.getTime() >= slotInstant(todayKey).getTime()) return slotInstant(todayKey);
  let cursor = previousDayKey(todayKey);
  while (!isBusinessDay(cursor)) cursor = previousDayKey(cursor);
  return slotInstant(cursor);
}

/**
 * Whether the round is due: no run started at or after the latest slot. A run that already
 * started for this slot — finished or still going — holds the next one off.
 */
export function shouldRunNow(lastRunStartedAt: Date | null, now: Date): boolean {
  const slot = lastSlotBefore(now);
  return lastRunStartedAt === null || lastRunStartedAt.getTime() < slot.getTime();
}
