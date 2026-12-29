import { and, eq } from "drizzle-orm";
import { AdsApiError, type AdsPlatformClient } from "@/ads";
import { getDb } from "@/db/client";
import { adAccountActiveAds, agentRuns, type AgentAlertMetrics } from "@/db/schema";
import { getLastAgentRun, resolveAccountAlerts } from "@/data/agentAlerts";
import { DataError, pgErrorCode } from "@/data/errors";
import {
  getLastCollectedDay,
  isAccountCollectible,
  listActiveAdAccounts,
  listDailyInsights,
  storeActiveAds,
  storeBalance,
  storeCollectedRange,
} from "@/data/adAccounts";
import type { AdAccount, AdAccountWithBudgets, AgentRun, AgentRunTrigger } from "@/data/types";
import {
  addDaysKey,
  COLLECTION_DAYS,
  collectionWindowStart,
  lastDayKeyOfMonth,
  monthKeyOf,
  previousDayKey,
  toAgentDayKey,
} from "./calendar";
import {
  currencyNote,
  evaluateAccount,
  evaluateClosedMonth,
  type AlertDraft,
  type EvaluateBalanceInput,
  type EvaluateSourceInput,
} from "./evaluate";
import { formatDayKey } from "./format";
import { decideFreshness, staleFromPending, type FreshnessDecision } from "./freshness";
import {
  applyDraft,
  type ApplyOutcome,
  resolveAccountBalanceUnknown,
  resolveAccountCollectionFailures,
  resolveAccountMissingSource,
  resolveAccountSourceAlerts,
  resolveAccountUnsupportedCurrency,
  resolveGlobalAlerts,
  resolveStaleAccountAlerts,
} from "./notify";
import { lastSlotBefore, MISSED_RUN_GRACE_MINUTES, shouldRunNow } from "./schedule";
import { missingSourceDedupeKey, sourceAlertDraft } from "./source-alerts";

export type RoundResult = { status: "ran"; run: AgentRun } | { status: "locked" } | { status: "skipped" };

export interface RoundOptions {
  /** Who started the round: the worker schedule, or a manual CLI run. Defaults to scheduled. */
  trigger?: AgentRunTrigger;
  /** Re-check the schedule inside the lock and skip when another round already covered the slot. */
  skipUnlessDue?: boolean;
  /** The wait before the one second look at sources still syncing; tests pass an instant one. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Aborted on worker shutdown to cut the 5-minute source wait short. */
  signal?: AbortSignal;
  /**
   * Called once the run row exists (and is committed), so a caller such as the worker's request
   * queue can link its request to the round while it is still running. Bookkeeping failures are
   * logged and never fail the round.
   */
  onRunStarted?: (run: AgentRun) => void | Promise<void>;
}

/**
 * How long the round waits, once, before looking again at the sources whose sync was still running or
 * queued. One wait for the whole round (every pending source is looked at again after it), so the total
 * stays far below the 30 minutes after which the watchdog calls a round stuck.
 */
export const SOURCE_RETRY_DELAY_MS = 5 * 60_000;

class RoundAbortedError extends Error {}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return new Promise((resolve) => setTimeout(resolve, ms));
  if (signal.aborted) return Promise.reject(new RoundAbortedError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new RoundAbortedError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

// The collection always rereads the last COLLECTION_DAYS days so late adjustments land on the stored rows,
// on top of the backfill (first collection) and any gap left by an outage.
const ROUND_LOCK_KEY = "inout:agent:meta_ads:run";

/**
 * Runs `work` under the single-round advisory lock. Every round — collection or misconfiguration —
 * passes here, so concurrent beats and manual runs never interleave; a round finding the lock held
 * reports `locked` and touches nothing.
 */
async function withRoundLock<T>(work: () => Promise<T>): Promise<T | { status: "locked" }> {
  const { pool } = getDb();
  const holder = await pool.connect();
  let broken = false;
  const onError = (error: Error) => {
    broken = true;
    console.error("agent round lock connection error:", error.message);
  };
  // pg removes the pool's idle error listener when a client is checked out. Without this listener a
  // database restart during the round would emit an unhandled "error" and kill the worker process.
  holder.on("error", onError);
  try {
    let locked;
    try {
      locked = await holder.query("select pg_try_advisory_lock(hashtext($1)) as locked", [ROUND_LOCK_KEY]);
    } catch (error) {
      broken = true;
      throw error;
    }
    if (!locked.rows[0]?.locked) return { status: "locked" };
    try {
      return await work();
    } finally {
      try {
        await holder.query("select pg_advisory_unlock(hashtext($1))", [ROUND_LOCK_KEY]);
      } catch {
        // Returning a connection whose unlock failed to the pool could keep the advisory lock held forever.
        broken = true;
      }
    }
  } finally {
    holder.off("error", onError);
    holder.release(broken);
  }
}

/** Whether the slot still wants a scheduled round: re-checked inside the lock by automatic runs. */
async function scheduledRoundDue(now: Date): Promise<boolean> {
  const last = await getLastAgentRun("meta_ads", "scheduled");
  return shouldRunNow(last?.startedAt ?? null, now);
}

/**
 * One Meta Ads round, read through Nekt: checks that the source of each active account synced today,
 * collects the last days of the accounts it can trust, stores the balances, evaluates the month rules and
 * applies the drafts through the anti-noise rule. An account whose source is late or broken is not
 * evaluated with old data: it gets a source alert and its month alerts stay as they were. A source still
 * syncing is looked at again once, after a wait. Failures are recorded on the run row and raised as alerts
 * — never silence.
 */
export async function runMetaAdsRound(
  client: AdsPlatformClient,
  now: Date = new Date(),
  options: RoundOptions = {},
): Promise<RoundResult> {
  const trigger = options.trigger ?? "scheduled";
  return withRoundLock(async (): Promise<RoundResult> => {
    if (options.skipUnlessDue && !(await scheduledRoundDue(now))) return { status: "skipped" };
    return {
      status: "ran",
      run: await collectAndEvaluate(client, now, trigger, options.sleep ?? defaultSleep, options.signal, options.onRunStarted),
    };
  });
}

/**
 * The configuration-failure round: without NEKT_API_KEY the worker calls no API, records the
 * round as failed and raises the single global collection alert. The worker stays alive. The run
 * row and its alert commit together, under the same lock as a collection.
 */
export async function recordMisconfiguredRun(now: Date = new Date(), options: RoundOptions = {}): Promise<RoundResult> {
  const trigger = options.trigger ?? "scheduled";
  return withRoundLock(async (): Promise<RoundResult> => {
    if (options.skipUnlessDue && !(await scheduledRoundDue(now))) return { status: "skipped" };
    const { db } = getDb();
    const todayKey = toAgentDayKey(now);
    const failed = await db.transaction(async (tx) => {
      await tx.delete(adAccountActiveAds);
      const [run] = await tx
        .insert(agentRuns)
        .values({ agent: "meta_ads", status: "running", startedAt: now, trigger })
        .returning();
      const outcome = await applyDraft(
        {
          kind: "collection_failed",
          severity: "warning",
          title: "Coleta do Meta Ads sem chave da Nekt",
          detail:
            `O worker está sem a chave da Nekt, então nenhuma conta foi lida na rodada de ${formatDayKey(todayKey)}. ` +
            `Os avisos de mídia paga podem estar desatualizados — nada foi concluído sobre o mês. ` +
            `Confira a chave da Nekt do worker com o responsável.`,
          metrics: {},
          dataAsOf: null,
          dedupeKey: "config:collection_failed",
        },
        { agent: "meta_ads", clientId: null, adAccountId: null },
        now,
        tx,
      );
      const [finished] = await tx
        .update(agentRuns)
        .set({
          status: "failed",
          finishedAt: now,
          accountsRead: 0,
          alertsOpened: outcome === "opened" ? 1 : 0,
          error: "Chave da Nekt não configurada.",
        })
        .where(eq(agentRuns.id, run.id))
        .returning();
      return finished;
    });
    if (options.onRunStarted) {
      try {
        await options.onRunStarted(failed);
      } catch (error) {
        console.error("agent run started hook failed:", error instanceof Error ? error.message : error);
      }
    }
    return { status: "ran", run: failed };
  });
}

async function collectAndEvaluate(
  client: AdsPlatformClient,
  now: Date,
  trigger: AgentRunTrigger,
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>,
  signal?: AbortSignal,
  onRunStarted?: (run: AgentRun) => void | Promise<void>,
): Promise<AgentRun> {
  const { db } = getDb();
  const [run] = await db
    .insert(agentRuns)
    .values({ agent: "meta_ads", status: "running", startedAt: now, trigger })
    .returning();

  if (onRunStarted) {
    try {
      await onRunStarted(run);
    } catch (error) {
      console.error("agent run started hook failed:", error instanceof Error ? error.message : error);
    }
  }

  const todayKey = toAgentDayKey(now);
  const dataAsOf = previousDayKey(todayKey);
  const monthKey = monthKeyOf(todayKey);
  // accountsConsulted is what the run row records as accountsRead: the platform answered for the
  // account (its spend was collected, its currency turned out unsupported, or its source was read and
  // found late or broken). The watchdog accepts an on-time failed round that consulted accounts as the
  // round of the slot, while a round where no account answered still opens run_missed. spendRead is
  // narrower: only the accounts whose spend was actually read and evaluated.
  let accountsConsulted = 0;
  let spendRead = 0;
  let alertsOpened = 0;
  let spendFailures = 0;

  // One account, start to finish. Returns "deferred" for an account whose source was still syncing: it
  // waits for the single second look after the others.
  const secondLook = new Set<string>();
  const countAfterSpend: { account: AdAccount; syncedAt: Date }[] = [];
  const processAccount = async (account: AdAccountWithBudgets, retry: boolean): Promise<"deferred" | "done"> => {
    const collected = await collectAccount(client, account, dataAsOf, monthKey, todayKey, now, retry ? secondLook : null);
    if (collected.sourcePending) return "deferred";
    // A complete sync can confirm ad status even if the account cannot be evaluated for spend.
    if (client.fetchActiveAdCount && collected.source && !collected.source.partial) {
      countAfterSpend.push({ account, syncedAt: collected.source.syncedAt });
    }
    if (!collected.collected) {
      // The failure (and any balance warning collected on the way) was just published: an account
      // deactivated — or a client archived — during the wait must not keep it.
      if (!(await isAccountCollectible(account.id))) {
        await resolveAccountAlerts(account.id);
        return "done";
      }
      // A source found late or broken was consulted (Nekt answered) but its spend was not read: like an
      // unsupported currency, the round fails below while the watchdog still sees the routine ran.
      if (collected.sourceBlocked) {
        accountsConsulted += 1;
        alertsOpened += collected.alertsOpened;
      }
      spendFailures += 1;
      return "done";
    }
    // The account may have been deactivated (or its client archived) while the collection ran:
    // publish nothing for it, and leave no live alert behind.
    if (!(await isAccountCollectible(account.id))) {
      await resolveAccountAlerts(account.id);
      return "done";
    }
    accountsConsulted += 1;
    // A non-BRL account was warned about, but its spend was never read or compared: incomplete
    // coverage, so the round fails below instead of reading as fully checked. It still counts
    // as consulted above: the routine ran and the platform answered, so this is not a missed
    // round for the watchdog.
    if (collected.unsupportedCurrency) {
      spendFailures += 1;
      return "done";
    }
    spendRead += 1;
    alertsOpened += await evaluateStoredAccount(
      account,
      dataAsOf,
      todayKey,
      collected.balance,
      collected.collectedMonths,
      now,
      collected.source,
    );
    // A deactivation between the check above and these writes leaves nothing behind either.
    if (!(await isAccountCollectible(account.id))) {
      await resolveAccountAlerts(account.id);
      return "done";
    }
    await resolveAccountCollectionFailures(account.id);
    return "done";
  };

  try {
    // This cache belongs to one round. A failed or partial refresh must never leave a previous count visible.
    await db.delete(adAccountActiveAds);
    const accounts = await listActiveAdAccounts("meta");
    const deferred: AdAccountWithBudgets[] = [];
    for (const account of accounts) {
      if (signal?.aborted) throw new RoundAbortedError();
      if ((await processAccount(account, false)) === "deferred") deferred.push(account);
    }
    if (deferred.length > 0) {
      // Their sources were syncing: wait once for all of them, then look again. An account edited,
      // deactivated or archived during the wait is read again from the database, never from the list
      // taken before it.
      await sleep(SOURCE_RETRY_DELAY_MS, signal);
      const active = new Map((await listActiveAdAccounts("meta")).map((account) => [account.id, account]));
      for (const account of deferred) {
        if (signal?.aborted) throw new RoundAbortedError();
        const current = active.get(account.id);
        // Gone from the active list during the wait: nothing to read, and no live alert left behind.
        if (!current) await resolveAccountAlerts(account.id);
        else await processAccount(current, true);
      }
    }
    // Optional queries run last: a scan over the Nekt limit must not cut short the spend checks.
    for (const { account, syncedAt } of countAfterSpend) {
      if (signal?.aborted) throw new RoundAbortedError();
      if (!client.fetchActiveAdCount || !account.nektSourceSlug) continue;
      try {
        if (!(await isAccountCollectible(account.id, account.nektSourceSlug))) continue;
        const count = await client.fetchActiveAdCount(account.externalAccountId, account.nektSourceSlug);
        if (count !== null) await storeActiveAds(account, count, syncedAt);
      } catch (error) {
        console.warn("active ad count unavailable:", shortError(error));
      }
    }
    if (accountsConsulted > 0 && trigger === "scheduled") {
      await resolveGlobalAlerts("collection_failed");
    }
    // Any active account whose spend was not read fails the round (an unavailable balance does
    // not): a partial collection never reads as "everything checked" on the quiet screens.
    const failed = spendFailures > 0;
    const finished = await finishRun(run.id, {
      status: failed ? "failed" : "ok",
      finishedAt: now,
      accountsRead: accountsConsulted,
      alertsOpened,
      error: !failed
        ? null
        : spendRead === 0
          ? "O gasto de nenhuma conta pôde ser lido."
          : "O gasto de parte das contas não pôde ser lido.",
    });
    // A late recovery leaves fresh data but keeps the miss: the morning stayed stale. Only a round
    // whose own running → ok write won (the watchdog did not fail it first) and that started on
    // time resolves the missed-run alert.
    // Same rule as the watchdog: a scheduled on-time round satisfies the slot when it finished ok or,
    // even if partial, when it consulted at least one account (the platform answered for the routine).
    if (
      finished.won &&
      trigger === "scheduled" &&
      roundOnTime(run.startedAt) &&
      (finished.run.status === "ok" || accountsConsulted > 0)
    ) {
      await resolveGlobalAlerts("run_missed");
    }
    return finished.run;
  } catch (error) {
    if (!(error instanceof RoundAbortedError)) {
      console.error("agent round failed:", shortError(error), pgErrorCode(error).code ?? "");
    }
    const finished = await finishRun(run.id, {
      status: "failed",
      finishedAt: now,
      accountsRead: accountsConsulted,
      alertsOpened,
      error: shortError(error),
    });
    return finished.run;
  }
}

/** Whether a round that started at `startedAt` counts as the on-time round of its slot. */
function roundOnTime(startedAt: Date): boolean {
  const slot = lastSlotBefore(startedAt);
  return startedAt.getTime() <= slot.getTime() + MISSED_RUN_GRACE_MINUTES * 60_000;
}

/**
 * Finishes a run, but only from `running`: when the watchdog already failed a stuck round, a late
 * collection finishing afterwards keeps the watchdog verdict instead of flipping it to success.
 * `won` reports whether this write landed — callers gate side effects (resolving run_missed) on it.
 */
async function finishRun(
  id: string,
  patch: { status: "ok" | "failed"; finishedAt: Date; accountsRead: number; alertsOpened: number; error: string | null },
): Promise<{ run: AgentRun; won: boolean }> {
  const { db } = getDb();
  const [finished] = await db
    .update(agentRuns)
    .set(patch)
    .where(and(eq(agentRuns.id, id), eq(agentRuns.status, "running")))
    .returning();
  if (finished) return { run: finished, won: true };
  const [current] = await db.select().from(agentRuns).where(eq(agentRuns.id, id));
  if (!current) throw new Error("A rodada do agente sumiu antes de terminar.");
  return { run: current, won: false };
}

interface CollectedAccount {
  collected: boolean;
  /** Distinct "YYYY-MM" touched by this collection, for the month-closing evaluation. */
  collectedMonths: string[];
  /** Balance read by this round, or null when not prepaid, failed or unreported. */
  balance: EvaluateBalanceInput | null;
  /** The account bills in a currency other than BRL: warned, never compared, spend not stored. */
  unsupportedCurrency: boolean;
  /**
   * The source answered but its data is not today's (late) or its sync failed: a source alert was raised,
   * nothing was collected and the month alerts stay as they were. Distinct from a failed collection: the
   * platform did answer.
   */
  sourceBlocked: boolean;
  /** The source was still syncing: the account waits for the one second look of the round. */
  sourcePending: boolean;
  /** The sync the collected numbers come from, for the source line of the alerts; null without a pipeline. */
  source: EvaluateSourceInput | null;
  /** Alerts this account opened outside the month evaluation (the source alert of a blocked account). */
  alertsOpened: number;
}

const NOT_COLLECTED: CollectedAccount = {
  collected: false,
  collectedMonths: [],
  balance: null,
  unsupportedCurrency: false,
  sourceBlocked: false,
  sourcePending: false,
  source: null,
  alertsOpened: 0,
};

type SourceGate =
  /** The data is today's (or the client has no pipeline to ask): collect and evaluate. */
  | { kind: "ready"; source: EvaluateSourceInput | null }
  /** The sync is running or queued, and this is the first look: wait and look again. */
  | { kind: "pending" }
  /** The source is late or broken: raise its alert and leave the account out. */
  | { kind: "blocked"; decision: Extract<FreshnessDecision, { state: "stale" | "failed" }> }
  /** The sync ended after the day this round is judging (the round crossed midnight): the next round reads it. */
  | { kind: "next_round" };

/**
 * Looks at the source of an account before anything is collected: a source that did not sync today is no
 * ground for the month verdict. A client without a data pipeline has nothing to ask, so its data counts as
 * current. `secondLook` is set for the second look at a source that was still syncing: it asks for a fresh
 * answer (once per source, however many accounts share it) and a sync still running no longer waits — the
 * data is late.
 */
async function checkSource(
  client: AdsPlatformClient,
  sourceSlug: string,
  now: Date,
  secondLook: Set<string> | null,
): Promise<SourceGate> {
  if (!client.fetchSource) return { kind: "ready", source: null };
  // The second look must see what the source says now, not what the first look kept; the accounts that
  // share the source after the first one reuse that answer instead of asking again.
  const refresh = secondLook !== null && !secondLook.has(sourceSlug);
  const snapshot = await client.fetchSource(sourceSlug, { refresh });
  secondLook?.add(sourceSlug);
  const decision = decideFreshness(snapshot, now);
  switch (decision.state) {
    case "fresh":
      return { kind: "ready", source: { syncedAt: decision.syncedAt, partial: decision.partial } };
    case "pending":
      return secondLook ? { kind: "blocked", decision: staleFromPending(decision) } : { kind: "pending" };
    case "ahead":
      return { kind: "next_round" };
    default:
      return { kind: "blocked", decision };
  }
}

/**
 * Collects one account and freezes its month alerts on spend failure: nothing is resolved or
 * updated, and the collection failure itself is raised through the anti-noise rule. An active account
 * without a Nekt source is not collected either and says what is missing. The source is checked before
 * anything is read: late or broken, it is raised on its own and the account is left out. The balance is
 * independent: it is only consulted on prepaid accounts, and a balance failure never hides the
 * spend verdict — it raises its own warning instead.
 */
async function collectAccount(
  client: AdsPlatformClient,
  account: AdAccount,
  dataAsOf: string,
  monthKey: string,
  todayKey: string,
  now: Date,
  secondLook: Set<string> | null,
): Promise<CollectedAccount> {
  const sourceSlug = account.nektSourceSlug;
  if (!sourceSlug) {
    await raiseMissingSource(account, todayKey, now);
    return NOT_COLLECTED;
  }
  // A source is registered, so the warning that it was missing is over — before the Nekt is asked and whatever it
  // answers: a new source that fails must not leave "sem fonte" open beside its own, true, failure. Only that
  // warning closes; every other one of the account stays until its own condition clears.
  await resolveAccountMissingSource(account.id);
  let currencyAssumed = false;
  let source: EvaluateSourceInput | null = null;
  try {
    const gate = await checkSource(client, sourceSlug, now, secondLook);
    if (gate.kind === "pending") return { ...NOT_COLLECTED, sourcePending: true };
    if (gate.kind === "blocked") {
      const outcome = await raiseSourceAlert(account, gate.decision, now);
      return { ...NOT_COLLECTED, sourceBlocked: true, alertsOpened: outcome === "opened" ? 1 : 0 };
    }
    // The wait carried the round past midnight and the sync ended on the new day: not late, not broken, just not
    // the day this round judges (its reference time is fixed at its start). The account is not read with it and
    // says so, through the failure of the round, and the next round — whose reference day is the new one — reads it.
    if (gate.kind === "next_round") {
      throw new AdsApiError(
        "A rodada atravessou a meia-noite enquanto esperava a fonte da Nekt; a conta fica para a próxima rodada, com a nova data de referência.",
      );
    }
    source = gate.source;
    // The source is on time again: whatever it raised before is over.
    await resolveAccountSourceAlerts(account.id);

    // Spend arrives in the account currency: only BRL is ever compared against the planned
    // budget (in reais) or stored as cents. Any other currency warns and stops here.
    const reading = await client.fetchCurrency(account.externalAccountId, sourceSlug);
    const currency = reading.code.toUpperCase();
    currencyAssumed = reading.assumed;
    if (currency !== "BRL") {
      await raiseUnsupportedCurrency(account, currency, todayKey, now);
      return { ...NOT_COLLECTED, source, collected: true, unsupportedCurrency: true };
    }
    await resolveAccountUnsupportedCurrency(account.id);
    const { from, to } = await planCollectionRange(account.id, dataAsOf);
    const insights = await client.fetchDailyInsights(account.externalAccountId, from, to, sourceSlug);
    // The registration may have changed while the platform was being read (the list this round works from is
    // older than the answer): the rows are stored only if the account is still registered as it was asked about,
    // checked and written in one locked transaction. Otherwise the answer is discarded and the account fails
    // this round — the next one reads it through what it is registered with now.
    await storeCollectedRange(
      { accountId: account.id, externalAccountId: account.externalAccountId, nektSourceSlug: sourceSlug },
      insights,
      now,
      { from, to },
    );
    const balance = await collectBalance(client, account, sourceSlug, todayKey, now, currencyAssumed);
    return {
      ...NOT_COLLECTED,
      collected: true,
      collectedMonths: monthsInRange(from, to),
      balance,
      source: source && { ...source, currencyAssumed },
    };
  } catch (error) {
    const draft: AlertDraft = {
      kind: "collection_failed",
      severity: "warning",
      title: `Falha na coleta — ${account.name}`,
      detail:
        `Não foi possível ler a conta ${account.name} pela Nekt na rodada de ${formatDayKey(todayKey)} ` +
        `(${shortError(error)}). Os avisos dela podem estar desatualizados — nada foi concluído sobre o mês. ` +
        `Fonte: tentativa de coleta de ${formatDayKey(todayKey)}.${currencyNote(currencyAssumed)} ` +
        `Confira se a fonte da conta segue acessível na Nekt e avise o responsável se a falha repetir.`,
      metrics: { currencyAssumed, ...failureMetrics(error) },
      dataAsOf: null,
      dedupeKey: `${account.id}:collection_failed:${monthKey}`,
    };
    await applyDraft(draft, { agent: "meta_ads", clientId: account.clientId, adAccountId: account.id }, now);
    return { ...NOT_COLLECTED, source };
  }
}

/**
 * An active account with no Nekt source registered is not collected, and the warning says what is missing
 * (the same `collection_failed` kind as any account that could not be read, so reading it successfully
 * later resolves it). It has its own dedupe key: the text of an older failure of another cause must not
 * be kept in place of this one.
 */
async function raiseMissingSource(account: AdAccount, todayKey: string, now: Date): Promise<void> {
  await applyDraft(
    {
      kind: "collection_failed",
      severity: "warning",
      title: `Conta sem fonte na Nekt — ${account.name}`,
      detail:
        `A conta ${account.name} está ativa, mas não tem a fonte da Nekt cadastrada, então não foi lida na rodada de ` +
        `${formatDayKey(todayKey)}. Os avisos dela podem estar desatualizados — nada foi concluído sobre o mês. ` +
        `Cadastre a "Fonte na Nekt" em Contas de anúncio do cliente (Editar), ou desative a conta se ela não deve ser acompanhada.`,
      metrics: {},
      dataAsOf: null,
      dedupeKey: missingSourceDedupeKey(account.id),
    },
    { agent: "meta_ads", clientId: account.clientId, adAccountId: account.id },
    now,
  );
}

/**
 * Raises the alert of a source that is late or broken, through the anti-noise rule (one dedupe key per
 * account, kind and day), then retires the ones of earlier days and of the other kind: an account keeps
 * one live source alert at a time, not one per day of an outage.
 */
async function raiseSourceAlert(
  account: AdAccount,
  decision: Extract<FreshnessDecision, { state: "stale" | "failed" }>,
  now: Date,
): Promise<ApplyOutcome> {
  const draft = sourceAlertDraft(account, decision, now);
  const outcome = await applyDraft(draft, { agent: "meta_ads", clientId: account.clientId, adAccountId: account.id }, now);
  await resolveAccountSourceAlerts(account.id, { exceptDedupeKey: draft.dedupeKey });
  return outcome;
}

/**
 * The days to fetch for an account: everything past the last collected day (an outage leaves a gap to
 * fill), always extended to the last 3 days so late adjustments land. With no collected day at all (a
 * first collection, or an account whose marks a change of source forgot) it starts where the window the
 * round judges starts (`collectionWindowStart`): the first of the month the last 3 days begin in, which
 * in the first days of a month is the month before. That is the very window a change of source forgets,
 * so the days stored from the old source are all read again, never just the last 3 of them. Ranges are
 * recorded whole on success, so the uncollected days always form a single suffix and one range covers them.
 */
async function planCollectionRange(accountId: string, dataAsOf: string): Promise<{ from: string; to: string }> {
  const lastOk = await getLastCollectedDay(accountId, dataAsOf);
  const missingFrom = lastOk === null ? collectionWindowStart(dataAsOf) : addDaysKey(lastOk, 1);
  const refreshFrom = addDaysKey(dataAsOf, -(COLLECTION_DAYS - 1));
  return { from: missingFrom < refreshFrom ? missingFrom : refreshFrom, to: dataAsOf };
}

/** Every "YYYY-MM" between two day keys (inclusive), for the collected-months bookkeeping. */
function monthsInRange(from: string, to: string): string[] {
  const months: string[] = [];
  let cursor = from.slice(0, 7);
  const end = to.slice(0, 7);
  while (cursor <= end) {
    months.push(cursor);
    const year = Number(cursor.slice(0, 4));
    const month = Number(cursor.slice(5, 7));
    cursor = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
  }
  return months;
}

/**
 * Reads the prepaid balance of an account, or null without consulting anything on postpaid ones. A
 * failed or unreported balance raises balance_unknown and never borrows the last known reading:
 * only a balance collected by this round counts as current.
 */
async function collectBalance(
  client: AdsPlatformClient,
  account: AdAccount,
  sourceSlug: string,
  todayKey: string,
  now: Date,
  currencyAssumed: boolean,
): Promise<EvaluateBalanceInput | null> {
  if (!account.isPrepaid) {
    await resolveAccountBalanceUnknown(account.id);
    return null;
  }
  try {
    const funds = await client.fetchBalance(account.externalAccountId, sourceSlug);
    if (!funds) {
      await raiseBalanceUnknown(account, todayKey, now, null, currencyAssumed);
      return null;
    }
    await storeBalance(account.id, funds.balanceCents, now);
    await resolveAccountBalanceUnknown(account.id);
    return { balanceCents: funds.balanceCents, collectedDay: todayKey };
  } catch (error) {
    await raiseBalanceUnknown(account, todayKey, now, error, currencyAssumed);
    return null;
  }
}

async function raiseUnsupportedCurrency(
  account: AdAccount,
  currency: string,
  todayKey: string,
  now: Date,
): Promise<void> {
  await applyDraft(
    {
      kind: "unsupported_currency",
      severity: "warning",
      title: `Conta em outra moeda — ${account.name}`,
      detail:
        `A conta ${account.name} está em ${currency} no Meta Ads, mas o Hub só compara verbas em reais (BRL). ` +
        `Na rodada de ${formatDayKey(todayKey)} o gasto dela não foi comparado com a verba nem com o ritmo planejado, ` +
        `para não mostrar valores de outra moeda como se fossem reais. ` +
        `Acompanhe essa conta direto no Meta Ads ou fale com o responsável sobre a moeda dela.`,
      metrics: { currency },
      dataAsOf: null,
      dedupeKey: `${account.id}:unsupported_currency`,
    },
    { agent: "meta_ads", clientId: account.clientId, adAccountId: account.id },
    now,
  );
}

async function raiseBalanceUnknown(
  account: AdAccount,
  todayKey: string,
  now: Date,
  error: unknown,
  currencyAssumed: boolean,
): Promise<void> {
  const cause = error === null ? "o saldo pré-pago não está disponível pela Nekt" : shortError(error);
  await applyDraft(
    {
      kind: "balance_unknown",
      severity: "warning",
      title: `Saldo não conferido — ${account.name}`,
      detail:
        `Não foi possível conferir o saldo da conta ${account.name} na rodada de ${formatDayKey(todayKey)} ` +
        `(${cause}). Os avisos de gasto seguem normais, mas uma recarga pode ser necessária sem aviso. ` +
        `Fonte: tentativa de leitura de saldo de ${formatDayKey(todayKey)}.${currencyNote(currencyAssumed)} ` +
        `Confira o saldo no Meta Ads e programe a recarga antes que a entrega pare.`,
      metrics: { currencyAssumed, ...(error === null ? { failureReason: "balance_unavailable" } : failureMetrics(error)) },
      dataAsOf: null,
      dedupeKey: `${account.id}:balance_unknown`,
    },
    { agent: "meta_ads", clientId: account.clientId, adAccountId: account.id },
    now,
  );
}

async function evaluateStoredAccount(
  account: AdAccountWithBudgets,
  dataAsOf: string,
  todayKey: string,
  balance: EvaluateBalanceInput | null,
  collectedMonths: string[],
  now: Date,
  source: EvaluateSourceInput | null,
): Promise<number> {
  const fresh = new Set<string>();
  let opened = 0;
  const apply = async (draft: AlertDraft): Promise<void> => {
    const outcome = await applyDraft(
      draft,
      { agent: "meta_ads", clientId: account.clientId, adAccountId: account.id },
      now,
    );
    fresh.add(draft.dedupeKey);
    if (outcome === "opened") opened += 1;
  };

  // Each month is judged against its own planned budget: no budget for a month means no
  // comparison for it — never another month's number as a substitute.
  const budgetFor = (month: string): number | null =>
    account.budgets.find((budget) => budget.month === month)?.budgetCents ?? null;

  const monthStart = `${monthKeyOf(dataAsOf)}-01`;
  const rows = await listDailyInsights(account.id, monthStart, dataAsOf);
  const drafts = evaluateAccount(
    {
      id: account.id,
      name: account.name,
      monthlyBudgetCents: budgetFor(monthKeyOf(todayKey)),
      paceTolerancePct: account.paceTolerancePct,
      paceMinDiffCents: account.paceMinDiffCents,
      isPrepaid: account.isPrepaid,
    },
    rows,
    balance,
    now,
    source,
  );
  for (const draft of drafts) await apply(draft);

  // Collected days of a finished month close it: the verdict carries the previous month key, and
  // only evaluated months resolve their stale alerts.
  const currentMonth = monthKeyOf(todayKey);
  const evaluated = new Set([currentMonth]);
  for (const closed of collectedMonths) {
    if (closed === currentMonth) continue;
    evaluated.add(closed);
    const closedRows = await listDailyInsights(account.id, `${closed}-01`, lastDayKeyOfMonth(closed));
    const closing = evaluateClosedMonth(
      { id: account.id, name: account.name, monthlyBudgetCents: budgetFor(closed) },
      closedRows,
      closed,
      source,
    );
    for (const draft of closing) await apply(draft);
  }
  await resolveStaleAccountAlerts(account.id, fresh, [...evaluated]);
  return opened;
}

/** Keep uncoded failures distinguishable too, using only the safe cause already shown in the alert. */
function failureMetrics(error: unknown): AgentAlertMetrics {
  if (error instanceof AdsApiError) {
    return error.reason ? { failureReason: error.reason } : { failureReason: "platform_error", failureDetail: error.message };
  }
  if (error instanceof DataError) return { failureReason: error.code, failureDetail: error.message };
  return { failureReason: "unexpected" };
}

/** Short failure note for the run row: safe data-layer and platform messages pass, nothing else. */
function shortError(error: unknown): string {
  if (error instanceof RoundAbortedError) return "Rodada interrompida pelo desligamento do worker.";
  if (error instanceof AdsApiError) return error.message;
  if (error instanceof DataError) return error.message;
  return "Falha inesperada na rodada.";
}
