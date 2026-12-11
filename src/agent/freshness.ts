import { isSyncInProgress, type SourceSnapshot } from "@/ads";
import { toAgentDayKey } from "./calendar";

/** Why a source that ran is still not good for today: when the problem is not a failure of the source itself. */
export type StaleReason =
  /** The last good sync ended before today (agency zone). */
  | "before_today"
  /** The source never ran. */
  | "never_synced"
  /** The last run was canceled, or ended in a state the agent does not know: today's data is not confirmed. */
  | "not_completed"
  /** The sync was still running (or queued) after the one retry of the round. */
  | "still_running";

export type FailedReason =
  /** The source is switched off (inactive). */
  | "inactive"
  /** The last run failed. */
  | "run_failed";

/** What the freshness check decides about the data of one source, right before an account is evaluated. */
export type FreshnessDecision =
  /** The last sync (fully or partially) ended today: collect and evaluate. `syncedAt` is when it ended. */
  | { state: "fresh"; syncedAt: Date; partial: boolean }
  /** The sync is running or queued right now: wait and look again once. */
  | { state: "pending"; startedAt: Date | null }
  /** The data is older than today: do not evaluate the account with it. `at` is the instant the text points to. */
  | { state: "stale"; reason: StaleReason; at: Date | null }
  /** The source is off or its last run failed: do not evaluate the account. */
  | { state: "failed"; reason: FailedReason; at: Date | null }
  /**
   * The last sync ended on a day after the reference day, which only happens when the round waited past midnight
   * (the reference time is fixed when the round starts). Not today's for this round, and not late either: the
   * account is left for a round whose reference day is that new day.
   */
  | { state: "ahead"; syncedAt: Date };

const SUCCESS_STATUSES: ReadonlySet<string> = new Set(["success", "partial_success"]);

/**
 * Whether the data a source holds can be trusted for today's evaluation, as a pure function of what the
 * source reports and `now`. "Today" is the calendar day in America/Sao_Paulo, never the server's or UTC's:
 * the nightly sync that ends at 06:05 São Paulo time is today's, and the one that ended at 23:30 the night
 * before is yesterday's even though UTC already calls it today.
 *
 * Order matters: a source switched off or whose last run failed is a failure however recent the run; a
 * sync still running is judged later, after the retry; only then does the last run's end day decide: the
 * same day is fresh, an earlier one is stale, a later one (the round crossed midnight) is ahead. A partially
 * successful sync counts as a success (the caller notes it in the alert).
 */
export function decideFreshness(source: SourceSnapshot, now: Date): FreshnessDecision {
  const lastRun = source.lastRun;
  const lastRunAt = lastRun?.endedAt ?? lastRun?.startedAt ?? null;
  // The platform's words are compared in lower case: a status never decides by its capitalisation.
  const sourceStatus = source.status.toLowerCase();
  const runStatus = lastRun?.status.toLowerCase() ?? null;

  if (!source.active || sourceStatus === "inactive") return { state: "failed", reason: "inactive", at: lastRunAt };

  if (isSyncInProgress(source)) return { state: "pending", startedAt: lastRun?.startedAt ?? null };

  if (lastRun === null || runStatus === null) return { state: "stale", reason: "never_synced", at: null };

  if (runStatus === "failed") return { state: "failed", reason: "run_failed", at: lastRunAt };

  if (!SUCCESS_STATUSES.has(runStatus)) return { state: "stale", reason: "not_completed", at: lastRunAt };

  // A success that does not say when it ended cannot be shown to be today's.
  if (lastRun.endedAt === null) return { state: "stale", reason: "not_completed", at: lastRun.startedAt };

  // The same day, not "that day or a later one": a sync of the day after the reference day is not the data this
  // round judges (it carries that new day's partial numbers), so it neither passes as today's nor reads as late.
  const syncedDay = toAgentDayKey(lastRun.endedAt);
  const referenceDay = toAgentDayKey(now);
  if (syncedDay === referenceDay) {
    return { state: "fresh", syncedAt: lastRun.endedAt, partial: runStatus === "partial_success" };
  }
  if (syncedDay > referenceDay) return { state: "ahead", syncedAt: lastRun.endedAt };
  return { state: "stale", reason: "before_today", at: lastRun.endedAt };
}

/** The decision for a sync that was still running after the retry: the data is not today's, so it is stale. */
export function staleFromPending(
  decision: Extract<FreshnessDecision, { state: "pending" }>,
): Extract<FreshnessDecision, { state: "stale" }> {
  return { state: "stale", reason: "still_running", at: decision.startedAt };
}
