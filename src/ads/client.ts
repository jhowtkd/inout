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

/** Prepaid funds available to spend, in cents. Never the invoice amount due. */
export interface AccountBalance {
  balanceCents: number;
}

/**
 * What the agent needs from an ads platform. Google Ads arrives later behind this same interface;
 * the worker only ever talks to these two methods.
 */
export interface AdsPlatformClient {
  readonly platform: AdPlatform;
  /** ISO currency code of the account (for example "BRL"): spend is reported in this currency. */
  fetchCurrency(externalAccountId: string): Promise<string>;
  /** Daily rows from `from` to `to` (both YYYY-MM-DD, inclusive). Days without spend may be absent. */
  fetchDailyInsights(externalAccountId: string, from: string, to: string): Promise<DailyInsight[]>;
  /** Prepaid funds available, or null when unknown (the platform reports none). Null means "not checked", never zero. */
  fetchBalance(externalAccountId: string): Promise<AccountBalance | null>;
}

/**
 * A short, safe platform failure: built only from static text and numeric codes, never from the
 * request (which carries the token) nor from the raw payload. Safe for the run log and the database.
 */
export class AdsApiError extends Error {
  readonly retryable: boolean;

  constructor(message: string, options: { retryable?: boolean } = {}) {
    super(message);
    this.name = "AdsApiError";
    this.retryable = options.retryable ?? false;
  }
}

/** "123.45" (currency units, as Meta reports spend) -> 12345 cents. */
export function spendToCents(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new AdsApiError("Resposta da plataforma inválida.");
  return Math.round(parsed * 100);
}

/** Count string ("123") -> 123; Meta reports delivery counters as strings. */
export function countToInt(value: string, field: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new AdsApiError(`Resposta da plataforma inválida (${field}).`);
  }
  return parsed;
}
