import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { getDb, type Database, type DbTransaction } from "@/db/client";
import { agentAlerts, type AgentAlertMetrics } from "@/db/schema";
import { pgErrorCode } from "@/data/errors";
import type { AgentAlert, AgentAlertKind, AgentName } from "@/data/types";
import { businessDaysAfter, toAgentDayKey } from "./calendar";
import type { AlertDraft } from "./evaluate";
import { missingSourceDedupeKey } from "./source-alerts";

/** The shared database or a transaction of it: drafts apply inside the caller's unit of work. */
export type DbExecutor = Database | DbTransaction;

/** Business days without change after which an open alert is notified again. */
export const RENOTIFY_BUSINESS_DAYS = 3;

export type ApplyOutcome = "opened" | "renotified" | "silent";

export interface NotifyContext {
  agent: AgentName;
  clientId: string | null;
  adAccountId: string | null;
}

/**
 * Whether the new reading is worse than the notified one, per kind: a bigger excess over the
 * budget, a pace further off, a bigger shortfall to the needed balance, more days without spend.
 * Collection, missed-run and unknown-balance alerts never worsen — only time re-notifies them.
 */
export function isWorse(kind: AgentAlertKind, previous: AgentAlertMetrics, current: AgentAlertMetrics): boolean {
  switch (kind) {
    case "overspend_month":
      return (current.overCents ?? 0) > (previous.overCents ?? 0);
    case "pace_above":
      return (current.diffCents ?? 0) > (previous.diffCents ?? 0);
    case "pace_below":
      return (current.diffCents ?? 0) < (previous.diffCents ?? 0);
    case "low_balance": {
      const shortfall = (metrics: AgentAlertMetrics) => (metrics.neededCents ?? 0) - (metrics.balanceCents ?? 0);
      return shortfall(current) > shortfall(previous);
    }
    case "no_spend_active":
      return (current.daysWithoutSpend ?? 0) > (previous.daysWithoutSpend ?? 0);
    default:
      return false;
  }
}

/**
 * The anti-noise rule: notify once, then again only when the reading worsens or after 3 business
 * days without change. A change of currency certainty or failure cause alone refreshes the data
 * silently; otherwise leave the row untouched. Re-notifying an acknowledged alert puts
 * it back open (there is news again); a resolved alert never blocks a fresh one, since only open
 * rows are unique per dedupe key. A concurrent insert winning the race reads as silent, never as
 * an error.
 */
export async function applyDraft(
  draft: AlertDraft,
  context: NotifyContext,
  now: Date,
  db: DbExecutor = getDb().db,
): Promise<ApplyOutcome> {
  const [existing] = await db
    .select()
    .from(agentAlerts)
    .where(and(eq(agentAlerts.dedupeKey, draft.dedupeKey), ne(agentAlerts.state, "resolved")))
    .orderBy(desc(agentAlerts.createdAt))
    .limit(1);
  if (!existing) {
    try {
      await db.insert(agentAlerts).values({
        agent: context.agent,
        clientId: context.clientId,
        adAccountId: context.adAccountId,
        kind: draft.kind,
        severity: draft.severity,
        state: "open",
        title: draft.title,
        detail: draft.detail,
        metrics: draft.metrics,
        dataAsOf: draft.dataAsOf,
        dedupeKey: draft.dedupeKey,
        lastNotifiedAt: now,
      });
    } catch (error) {
      const { code, constraint } = pgErrorCode(error);
      if (code === "23505" && constraint === "agent_alerts_open_dedupe_uniq") return "silent";
      throw error;
    }
    return "opened";
  }

  const daysQuiet = businessDaysAfter(toAgentDayKey(existing.lastNotifiedAt), toAgentDayKey(now));
  const notified = existing.metrics.lastNotifiedMetrics ?? existing.metrics;
  if (!isWorse(draft.kind, notified, draft.metrics) && daysQuiet < RENOTIFY_BUSINESS_DAYS) {
    if (
      existing.metrics.currencyAssumed !== draft.metrics.currencyAssumed ||
      existing.metrics.failureReason !== draft.metrics.failureReason ||
      existing.metrics.failureDetail !== draft.metrics.failureDetail
    ) {
      // A simultaneous improvement must not lower the threshold for the next notification.
      const metrics = isWorse(draft.kind, draft.metrics, notified)
        ? { ...draft.metrics, lastNotifiedMetrics: notified }
        : draft.metrics;
      await db
        .update(agentAlerts)
        .set({ detail: draft.detail, metrics, dataAsOf: draft.dataAsOf })
        .where(and(eq(agentAlerts.id, existing.id), ne(agentAlerts.state, "resolved")));
    }
    return "silent";
  }

  const updated = await db
    .update(agentAlerts)
    .set({
      title: draft.title,
      detail: draft.detail,
      metrics: draft.metrics,
      dataAsOf: draft.dataAsOf,
      lastNotifiedAt: now,
      state: "open",
      acknowledgedBy: null,
    })
    .where(and(eq(agentAlerts.id, existing.id), ne(agentAlerts.state, "resolved")))
    .returning({ id: agentAlerts.id });
  if (updated.length === 0) return "silent";
  return "renotified";
}

export interface ResolveOutcome {
  resolved: number;
}

/**
 * Resolves the open and acknowledged alerts of an account whose condition is gone: the month kinds
 * of an evaluated month whose dedupe key is not among the fresh drafts. Months the round did not
 * evaluate keep their alerts untouched — a closing alert never resolves just because the month key
 * turned. Resolved rows keep their history and never block a future alert.
 */
export async function resolveStaleAccountAlerts(
  adAccountId: string,
  freshDedupeKeys: ReadonlySet<string>,
  evaluatedMonths: readonly string[],
): Promise<ResolveOutcome> {
  const { db } = getDb();
  const stale = await db
    .select({ id: agentAlerts.id, dedupeKey: agentAlerts.dedupeKey })
    .from(agentAlerts)
    .where(
      and(
        eq(agentAlerts.adAccountId, adAccountId),
        inArray(agentAlerts.kind, ["overspend_month", "pace_above", "pace_below", "low_balance", "no_spend_active"]),
        inArray(agentAlerts.state, ["open", "acknowledged"]),
      ),
    );
  const evaluated = new Set(evaluatedMonths);
  const ids = stale
    .filter((row) => !freshDedupeKeys.has(row.dedupeKey) && evaluated.has(monthOfDedupeKey(row.dedupeKey)))
    .map((row) => row.id);
  if (ids.length === 0) return { resolved: 0 };
  await db.update(agentAlerts).set({ state: "resolved" }).where(inArray(agentAlerts.id, ids));
  return { resolved: ids.length };
}

/** The "YYYY-MM" suffix of an account dedupe key (`<account>:<kind>:<month>`), or "" when absent. */
function monthOfDedupeKey(dedupeKey: string): string {
  return dedupeKey.match(/:(\d{4}-\d{2})$/)?.[1] ?? "";
}

/** Resolves the open and acknowledged collection failures of one account after a good collection. */
export async function resolveAccountCollectionFailures(adAccountId: string): Promise<ResolveOutcome> {
  return resolveMatching(
    and(
      eq(agentAlerts.adAccountId, adAccountId),
      eq(agentAlerts.kind, "collection_failed"),
      inArray(agentAlerts.state, ["open", "acknowledged"]),
    ),
  );
}

/**
 * Resolves the configuration warning "account without a Nekt source" of one account, and only that one: it is
 * called once a source is registered, before the Nekt is asked about it, so the warning never outlives the
 * registration however the new source turns out. The other collection failures of the account (and every other
 * kind) stay open until their own conditions clear.
 */
export async function resolveAccountMissingSource(adAccountId: string): Promise<ResolveOutcome> {
  return resolveMatching(
    and(
      eq(agentAlerts.adAccountId, adAccountId),
      eq(agentAlerts.kind, "collection_failed"),
      eq(agentAlerts.dedupeKey, missingSourceDedupeKey(adAccountId)),
      inArray(agentAlerts.state, ["open", "acknowledged"]),
    ),
  );
}

/** Resolves the open and acknowledged unknown-balance warnings of one account after a good balance read. */
export async function resolveAccountBalanceUnknown(adAccountId: string): Promise<ResolveOutcome> {
  return resolveMatching(
    and(
      eq(agentAlerts.adAccountId, adAccountId),
      eq(agentAlerts.kind, "balance_unknown"),
      inArray(agentAlerts.state, ["open", "acknowledged"]),
    ),
  );
}

/**
 * Resolves the open and acknowledged source alerts (late data, failed source) of one account. Called with no
 * exception once the source is on time again; called with the dedupe key of the alert just raised, it retires
 * the ones of earlier days and of the other kind, so an account keeps one live source alert at a time instead
 * of one per day of an outage.
 */
export async function resolveAccountSourceAlerts(
  adAccountId: string,
  options: { exceptDedupeKey?: string } = {},
): Promise<ResolveOutcome> {
  return resolveMatching(
    and(
      eq(agentAlerts.adAccountId, adAccountId),
      inArray(agentAlerts.kind, ["source_stale", "source_failed"]),
      inArray(agentAlerts.state, ["open", "acknowledged"]),
      options.exceptDedupeKey === undefined ? undefined : ne(agentAlerts.dedupeKey, options.exceptDedupeKey),
    ),
  );
}

/** Resolves the unsupported-currency warnings of one account once it reads as BRL. */
export async function resolveAccountUnsupportedCurrency(adAccountId: string): Promise<ResolveOutcome> {
  return resolveMatching(
    and(
      eq(agentAlerts.adAccountId, adAccountId),
      eq(agentAlerts.kind, "unsupported_currency"),
      inArray(agentAlerts.state, ["open", "acknowledged"]),
    ),
  );
}

/** Resolves the global alerts of a kind (no account) once their condition clears. */
export async function resolveGlobalAlerts(kind: AgentAlertKind): Promise<ResolveOutcome> {
  return resolveMatching(
    and(isNull(agentAlerts.adAccountId), eq(agentAlerts.kind, kind), inArray(agentAlerts.state, ["open", "acknowledged"])),
  );
}

async function resolveMatching(condition: ReturnType<typeof and>): Promise<ResolveOutcome> {
  const { db } = getDb();
  const rows = await db.select({ id: agentAlerts.id }).from(agentAlerts).where(condition);
  if (rows.length === 0) return { resolved: 0 };
  await db
    .update(agentAlerts)
    .set({ state: "resolved" })
    .where(
      inArray(
        agentAlerts.id,
        rows.map((row) => row.id),
      ),
    );
  return { resolved: rows.length };
}

/** Latest open or acknowledged alert of a dedupe key, for tests and the interface. */
export async function findLiveAlert(dedupeKey: string): Promise<AgentAlert | null> {
  const { db } = getDb();
  const [row] = await db
    .select()
    .from(agentAlerts)
    .where(and(eq(agentAlerts.dedupeKey, dedupeKey), ne(agentAlerts.state, "resolved")))
    .orderBy(desc(agentAlerts.createdAt))
    .limit(1);
  return row ?? null;
}


