import { and, eq, gt, gte, inArray, lt, lte, or } from "drizzle-orm";
import { getDb } from "@/db/client";
import { agentRuns } from "@/db/schema";
import type { AgentAlert } from "@/data/types";
import { toAgentDayKey } from "./calendar";
import { formatDayKey } from "./format";
import { applyDraft, findLiveAlert } from "./notify";
import { lastSlotBefore, MISSED_RUN_GRACE_MINUTES } from "./schedule";

/** A run stuck in `running` past this long counts as failed. */
export const STUCK_RUN_MINUTES = 30;

export const RUN_MISSED_DEDUPE_KEY = "run_missed";

/**
 * Fails the runs stuck in `running`, so a dead round reads as a failure instead of eternal
 * progress. Returns how many were marked.
 */
export async function markStuckRuns(now: Date = new Date()): Promise<number> {
  const { db } = getDb();
  const stuckBefore = new Date(now.getTime() - STUCK_RUN_MINUTES * 60 * 1000);
  const rows = await db
    .update(agentRuns)
    .set({ status: "failed", finishedAt: now, error: "Rodada travada há mais de 30 minutos." })
    .where(and(eq(agentRuns.status, "running"), lt(agentRuns.startedAt, stuckBefore)))
    .returning({ id: agentRuns.id });
  return rows.length;
}

/**
 * The silence guard: when the latest business-day slot left no fresh data, the missing round
 * itself becomes an alert through the anti-noise rule. Only a scheduled round covering the slot
 * counts — running, finished well, or finished with a partial failure after reading some accounts
 * on time (the routine ran; that failure stays visible on the run and its per-account alert).
 * Manual rounds never satisfy the schedule; failed ones that read nothing, ran late, or were just
 * marked stuck leave the miss open, and the first beat past the slot gets a grace period instead
 * of an instant alert. Returns the live missed-run alert, or null when the round happened (or is
 * happening now).
 */
export async function checkMissedRun(now: Date = new Date()): Promise<AgentAlert | null> {
  await markStuckRuns(now);
  const slot = lastSlotBefore(now);
  if (now.getTime() < slot.getTime() + MISSED_RUN_GRACE_MINUTES * 60_000) return null;
  const { db } = getDb();
  const onTimeDeadline = new Date(slot.getTime() + MISSED_RUN_GRACE_MINUTES * 60_000);
  const [run] = await db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.agent, "meta_ads"),
        eq(agentRuns.trigger, "scheduled"),
        gte(agentRuns.startedAt, slot),
        or(
          inArray(agentRuns.status, ["running", "ok"]),
          and(eq(agentRuns.status, "failed"), gt(agentRuns.accountsRead, 0), lte(agentRuns.startedAt, onTimeDeadline)),
        ),
      ),
    )
    .limit(1);
  if (run) return null;

  const todayKey = toAgentDayKey(now);
  await applyDraft(
    {
      kind: "run_missed",
      severity: "warning",
      title: "A rotina do agente não rodou",
      detail:
        `A rodada de ${formatDayKey(toAgentDayKey(slot))} (dia útil, 8h30) não deixou dados novos até ` +
        `${formatDayKey(todayKey)}. Sem rodada, sem avisos novos — o painel pode estar desatualizado. ` +
        `Confira se o worker está no ar e avise o responsável.`,
      metrics: {},
      dataAsOf: null,
      dedupeKey: RUN_MISSED_DEDUPE_KEY,
    },
    { agent: "meta_ads", clientId: null, adAccountId: null },
    now,
  );
  return findLiveAlert(RUN_MISSED_DEDUPE_KEY);
}
