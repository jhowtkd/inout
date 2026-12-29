import type { AdPlatform } from "@/data/types";

/** One day of account-level insights: spend, delivery and leads when the platform reports them. */
export interface DailyInsight {
  /** Calendar day in YYYY-MM-DD. */
  day: string;
  spendCents: number;
  impressions: number;
  clicks: number;
  /** Null when the platform reports no lead action for the day. */
  leads: number | null;
}

/** ISO currency of the account and whether it was assumed rather than read. */
export interface AccountCurrency {
  code: string;
  assumed: boolean;
}

/** Prepaid funds available to spend, in cents. Never the invoice amount due. */
export interface AccountBalance {
  balanceCents: number;
}

/** One run of a data source (the Nekt `last_run`), as the freshness check reads it. */
export interface SourceRun {
  /** The run status as the platform names it: "success", "partial_success", "failed", "running", "queued", "canceled"... */
  status: string;
  startedAt: Date | null;
  endedAt: Date | null;
}

/**
 * What the agent knows about the data source an account is read from: whether it is switched on and how its
 * last sync went. Carries nothing else from the source (never its connector configuration).
 */
export interface SourceSnapshot {
  /** The source status as the platform names it: "idle", "inactive"... */
  status: string;
  /** False when the source is switched off. */
  active: boolean;
  /** Null when the source never ran. */
  lastRun: SourceRun | null;
}

const SYNCING_STATUSES: ReadonlySet<string> = new Set(["running", "queued"]);

/**
 * Whether the source is on and its sync is running or queued right now (on the source or on its last run): the one
 * answer worth asking again after a wait. A source switched off is not syncing, whatever its last run says. The
 * platform's words are compared in lower case. The freshness check and the client share this, so "still syncing"
 * means the same thing to both.
 */
export function isSyncInProgress(source: SourceSnapshot): boolean {
  if (!source.active || source.status.toLowerCase() === "inactive") return false;
  const runStatus = source.lastRun?.status.toLowerCase() ?? null;
  return SYNCING_STATUSES.has(source.status.toLowerCase()) || (runStatus !== null && SYNCING_STATUSES.has(runStatus));
}

/**
 * What the agent needs from an ads platform. Google Ads arrives later behind this same interface; the worker
 * only ever talks to these methods. Reads go through the Nekt data platform: the optional `sourceSlug` names the
 * Nekt source an account is read from (clients that read straight from a platform ignore it).
 */
export interface AdsPlatformClient {
  readonly platform: AdPlatform;
  /** ISO currency code of the account (for example "BRL"): spend is reported in this currency. */
  fetchCurrency(externalAccountId: string, sourceSlug?: string | null): Promise<AccountCurrency>;
  /** Daily rows from `from` to `to` (both YYYY-MM-DD, inclusive). Days without spend may be absent. */
  fetchDailyInsights(
    externalAccountId: string,
    from: string,
    to: string,
    sourceSlug?: string | null,
  ): Promise<DailyInsight[]>;
  /** The count of effectively active ads, or null when the source cannot confirm it. */
  fetchActiveAdCount?(externalAccountId: string, sourceSlug: string): Promise<number | null>;
  /** Prepaid funds available, or null when unknown (the platform reports none). Null means "not checked", never zero. */
  fetchBalance(externalAccountId: string, sourceSlug?: string | null): Promise<AccountBalance | null>;
  /**
   * How the data source of an account is doing, for clients that read through a data pipeline (Nekt). A client
   * without one leaves it out and its data counts as current. What was resolved is kept for the round, a failure
   * included, so a failing source is not asked about once per account. `refresh` is the one way to ask again: the
   * second look at a source whose sync was still running or queued; it changes nothing for any other answer.
   */
  fetchSource?(sourceSlug: string, options?: { refresh?: boolean }): Promise<SourceSnapshot>;
}

/**
 * A short, safe platform failure: built only from static text and numeric codes, never from the
 * request (which carries the key) nor from the raw payload. Safe for the run log and the database.
 */
export class AdsApiError extends Error {
  readonly retryable: boolean;
  readonly reason?: string;

  constructor(message: string, options: { retryable?: boolean; reason?: string } = {}) {
    super(message);
    this.name = "AdsApiError";
    this.retryable = options.retryable ?? false;
    this.reason = options.reason;
  }
}

/** "123.45" (currency units, as the platform reports spend) -> 12345 cents. */
export function spendToCents(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new AdsApiError("Resposta da plataforma inválida.");
  return Math.round(parsed * 100);
}

/** Count string ("123") -> 123; delivery counters arrive as text. */
export function countToInt(value: string, field: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new AdsApiError(`Resposta da plataforma inválida (${field}).`);
  }
  return parsed;
}
