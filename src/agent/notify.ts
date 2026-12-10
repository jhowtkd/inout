import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { agentAlerts, type AgentAlertMetrics } from "@/db/schema";
import type { AgentAlert, AgentAlertKind, AgentName } from "@/data/types";
import { businessDaysAfter, toAgentDayKey } from "./calendar";
import type { AlertDraft } from "./evaluate";

/** Business days without change after which an open alert is notified again. */
export const RENOTIFY_BUSINESS_DAYS = 3;

export type ApplyOutcome = "opened" | "renotified" | "silent";

export interface NotifyContext {
  agent: AgentName;
  clientId: string | null;
  adAccountId: string | null;
}

/**
 * Whether the new reading is worse than the notified one, per kind: a bigger month total, a pace
 * further off, a smaller balance, more days without spend. Collection and missed-run alerts never
 * worsen — only time re-notifies them.
 */
export function isWorse(kind: AgentAlertKind, previous: AgentAlertMetrics, current: AgentAlertMetrics): boolean {
  switch (kind) {
    case "overspend_month":
      return (current.monthTotalCents ?? 0) > (previous.monthTotalCents ?? 0);
    case "pace_above":
      return (current.diffCents ?? 0) > (previous.diffCents ?? 0);
    case "pace_below":
      return (current.diffCents ?? 0) < (previous.diffCents ?? 0);
    case "low_balance":
      return (current.balanceCents ?? Number.MAX_SAFE_INTEGER) < (previous.balanceCents ?? Number.MAX_SAFE_INTEGER);
    case "no_spend_active":
      return (current.daysWithoutSpend ?? 0) > (previous.daysWithoutSpend ?? 0);
    default:
      return false;
  }
}

/**
 * The anti-noise rule: notify once, then again only when the reading worsens or after 3 business
 * days without change; otherwise leave the row untouched. Re-notifying an acknowledged alert puts
 * it back open (there is news again); a resolved alert never blocks a fresh one, since only open
 * rows are unique per dedupe key.
 */
export async function applyDraft(draft: AlertDraft, context: NotifyContext, now: Date): Promise<ApplyOutcome> {
  const { db } = getDb();
  const [existing] = await db
    .select()
    .from(agentAlerts)
    .where(and(eq(agentAlerts.dedupeKey, draft.dedupeKey), ne(agentAlerts.state, "resolved")))
    .orderBy(desc(agentAlerts.createdAt))
    .limit(1);
  if (!existing) {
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
    return "opened";
  }

  const daysQuiet = businessDaysAfter(toAgentDayKey(existing.lastNotifiedAt), toAgentDayKey(now));
  if (!isWorse(draft.kind, existing.metrics, draft.metrics) && daysQuiet < RENOTIFY_BUSINESS_DAYS) return "silent";

  await db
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
    .where(eq(agentAlerts.id, existing.id));
  return "renotified";
}

export interface ResolveOutcome {
  resolved: number;
}

/**
 * Resolves the open and acknowledged alerts of an account whose condition is gone: the month kinds
 * whose dedupe key is not among the fresh drafts (a turned month resolves the same way, since its
 * keys never repeat). Resolved rows keep their history and never block a future alert.
 */
export async function resolveStaleAccountAlerts(
  adAccountId: string,
  freshDedupeKeys: ReadonlySet<string>,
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
  const ids = stale.filter((row) => !freshDedupeKeys.has(row.dedupeKey)).map((row) => row.id);
  if (ids.length === 0) return { resolved: 0 };
  await db.update(agentAlerts).set({ state: "resolved" }).where(inArray(agentAlerts.id, ids));
  return { resolved: ids.length };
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

/** Counts of open alerts by severity, for the side navigation and the Companion panel. */
export async function countOpenAlerts(): Promise<{ total: number; critical: number; warning: number; info: number }> {
  const { db } = getDb();
  const rows = await db
    .select({ severity: agentAlerts.severity, count: sql<number>`count(*)::int` })
    .from(agentAlerts)
    .where(eq(agentAlerts.state, "open"))
    .groupBy(agentAlerts.severity);
  const counts = { total: 0, critical: 0, warning: 0, info: 0 };
  for (const row of rows) {
    counts[row.severity] += row.count;
    counts.total += row.count;
  }
  return counts;
}
