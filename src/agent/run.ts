import { eq } from "drizzle-orm";
import { AdsApiError, type AdsPlatformClient } from "@/ads";
import { getDb } from "@/db/client";
import { agentRuns } from "@/db/schema";
import { DataError, pgErrorCode } from "@/data/errors";
import {
  getBalance,
  listActiveAdAccounts,
  listDailyInsights,
  storeBalance,
  storeDailyInsights,
} from "@/data/adAccounts";
import type { AdAccount, AgentRun } from "@/data/types";
import { addDaysKey, monthKeyOf, previousDayKey, toAgentDayKey } from "./calendar";
import { evaluateAccount, type AlertDraft } from "./evaluate";
import { formatDayKey } from "./format";
import {
  applyDraft,
  resolveAccountCollectionFailures,
  resolveGlobalAlerts,
  resolveStaleAccountAlerts,
} from "./notify";

export type RoundResult = { status: "ran"; run: AgentRun } | { status: "locked" };

// The collection rereads the last 3 days so late Meta adjustments land on the stored rows.
const COLLECTION_DAYS = 3;
const ROUND_LOCK_KEY = "inout:agent:meta_ads:run";

/**
 * One Meta Ads round: collects the last days of every active account, stores the balances,
 * evaluates the month rules and applies the drafts through the anti-noise rule. A single round
 * runs at a time (advisory lock); a round that finds the lock held reports `locked` and touches
 * nothing. Failures are recorded on the run row and raised as alerts — never silence.
 */
export async function runMetaAdsRound(client: AdsPlatformClient, now: Date = new Date()): Promise<RoundResult> {
  const { pool } = getDb();
  const holder = await pool.connect();
  try {
    const locked = await holder.query("select pg_try_advisory_lock(hashtext($1)) as locked", [ROUND_LOCK_KEY]);
    if (!locked.rows[0].locked) return { status: "locked" };
    try {
      return { status: "ran", run: await collectAndEvaluate(client, now) };
    } finally {
      await holder.query("select pg_advisory_unlock(hashtext($1))", [ROUND_LOCK_KEY]).catch(() => undefined);
    }
  } finally {
    holder.release();
  }
}

/**
 * The configuration-failure round: without META_ACCESS_TOKEN the worker calls no API, records the
 * round as failed and raises the single global collection alert. The worker stays alive.
 */
export async function recordMisconfiguredRun(now: Date = new Date()): Promise<AgentRun> {
  const { db } = getDb();
  const todayKey = toAgentDayKey(now);
  const [run] = await db
    .insert(agentRuns)
    .values({ agent: "meta_ads", status: "running", startedAt: now })
    .returning();
  const outcome = await applyDraft(
    {
      kind: "collection_failed",
      severity: "warning",
      title: "Coleta do Meta Ads sem token",
      detail:
        `O worker está sem o token do Meta Ads, então nenhuma conta foi lida na rodada de ${formatDayKey(todayKey)}. ` +
        `Os avisos de mídia paga podem estar desatualizados — nada foi concluído sobre o mês. ` +
        `Confira o token do worker com o responsável.`,
      metrics: {},
      dataAsOf: null,
      dedupeKey: "config:collection_failed",
    },
    { agent: "meta_ads", clientId: null, adAccountId: null },
    now,
  );
  const [failed] = await db
    .update(agentRuns)
    .set({
      status: "failed",
      finishedAt: now,
      accountsRead: 0,
      alertsOpened: outcome === "opened" ? 1 : 0,
      error: "Token do Meta Ads não configurado.",
    })
    .where(eq(agentRuns.id, run.id))
    .returning();
  return failed;
}

async function collectAndEvaluate(client: AdsPlatformClient, now: Date): Promise<AgentRun> {
  const { db } = getDb();
  const [run] = await db
    .insert(agentRuns)
    .values({ agent: "meta_ads", status: "running", startedAt: now })
    .returning();

  const todayKey = toAgentDayKey(now);
  const dataAsOf = previousDayKey(todayKey);
  const monthKey = monthKeyOf(todayKey);
  let accountsRead = 0;
  let alertsOpened = 0;

  try {
    const accounts = await listActiveAdAccounts("meta");
    for (const account of accounts) {
      const collected = await collectAccount(client, account, dataAsOf, monthKey, todayKey, now);
      if (!collected) continue;
      accountsRead += 1;
      alertsOpened += await evaluateStoredAccount(account, dataAsOf, now);
      await resolveAccountCollectionFailures(account.id);
    }
    if (accountsRead > 0) {
      await resolveGlobalAlerts("collection_failed");
      await resolveGlobalAlerts("run_missed");
    }
    const failed = accounts.length > 0 && accountsRead === 0;
    const [finished] = await db
      .update(agentRuns)
      .set({
        status: failed ? "failed" : "ok",
        finishedAt: now,
        accountsRead,
        alertsOpened,
        error: failed ? "Nenhuma conta pôde ser lida." : null,
      })
      .where(eq(agentRuns.id, run.id))
      .returning();
    return finished;
  } catch (error) {
    console.error("agent round failed:", shortError(error), pgErrorCode(error).code ?? "");
    const [failed] = await db
      .update(agentRuns)
      .set({ status: "failed", finishedAt: now, accountsRead, alertsOpened, error: shortError(error) })
      .where(eq(agentRuns.id, run.id))
      .returning();
    return failed;
  }
}

/**
 * Collects one account and freezes its month alerts on failure: nothing is resolved or updated,
 * and the collection failure itself is raised through the anti-noise rule.
 */
async function collectAccount(
  client: AdsPlatformClient,
  account: AdAccount,
  dataAsOf: string,
  monthKey: string,
  todayKey: string,
  now: Date,
): Promise<boolean> {
  try {
    const from = addDaysKey(dataAsOf, -(COLLECTION_DAYS - 1));
    const insights = await client.fetchDailyInsights(account.externalAccountId, from, dataAsOf);
    await storeDailyInsights(account.id, insights, now);
    const balance = await client.fetchBalance(account.externalAccountId);
    if (balance) await storeBalance(account.id, balance.balanceCents, now);
    return true;
  } catch (error) {
    const draft: AlertDraft = {
      kind: "collection_failed",
      severity: "warning",
      title: `Falha na coleta — ${account.name}`,
      detail:
        `Não foi possível ler a conta ${account.name} no Meta Ads na rodada de ${formatDayKey(todayKey)} ` +
        `(${shortError(error)}). Os avisos dela podem estar desatualizados — nada foi concluído sobre o mês. ` +
        `Fonte: tentativa de coleta de ${formatDayKey(todayKey)}. ` +
        `Confira se a conta segue acessível e avise o responsável se a falha repetir.`,
      metrics: {},
      dataAsOf: null,
      dedupeKey: `${account.id}:collection_failed:${monthKey}`,
    };
    await applyDraft(draft, { agent: "meta_ads", clientId: account.clientId, adAccountId: account.id }, now);
    return false;
  }
}

async function evaluateStoredAccount(account: AdAccount, dataAsOf: string, now: Date): Promise<number> {
  const monthStart = `${monthKeyOf(dataAsOf)}-01`;
  const rows = await listDailyInsights(account.id, monthStart, dataAsOf);
  const stored = await getBalance(account.id);
  const drafts = evaluateAccount(
    {
      id: account.id,
      name: account.name,
      monthlyBudgetCents: account.monthlyBudgetCents,
      paceTolerancePct: account.paceTolerancePct,
      paceMinDiffCents: account.paceMinDiffCents,
      isPrepaid: account.isPrepaid,
    },
    rows,
    stored ? { balanceCents: stored.balanceCents, collectedDay: toAgentDayKey(stored.collectedAt) } : null,
    now,
  );
  let opened = 0;
  const fresh = new Set<string>();
  for (const draft of drafts) {
    const outcome = await applyDraft(
      draft,
      { agent: "meta_ads", clientId: account.clientId, adAccountId: account.id },
      now,
    );
    fresh.add(draft.dedupeKey);
    if (outcome === "opened") opened += 1;
  }
  await resolveStaleAccountAlerts(account.id, fresh);
  return opened;
}

/** Short failure note for the run row: safe data-layer and platform messages pass, nothing else. */
function shortError(error: unknown): string {
  if (error instanceof AdsApiError) return error.message;
  if (error instanceof DataError) return error.message;
  return "Falha inesperada na rodada.";
}
