import type { AccountBalance, AccountCurrency, AdsPlatformClient, DailyInsight } from "./client";

/**
 * Deterministic stand-in for the platform client: the same account and day always yield the same
 * numbers, with no network and no clock. Tests and the development seed use it; production reads through
 * NektAdsClient. It has no data pipeline, so it never reports a source (its data counts as current). Every
 * day carries spend, so collection never drops a fake row as empty.
 */
export class FakeAdsClient implements AdsPlatformClient {
  readonly platform = "meta" as const;

  async fetchCurrency(): Promise<AccountCurrency> {
    return { code: "BRL", assumed: false };
  }

  async fetchDailyInsights(externalAccountId: string, from: string, to: string): Promise<DailyInsight[]> {
    const rows: DailyInsight[] = [];
    for (const day of eachDay(from, to)) rows.push(this.rowFor(externalAccountId, day));
    return rows;
  }

  async fetchBalance(externalAccountId: string): Promise<AccountBalance | null> {
    // R$ 200,00 – R$ 1.700,00, stable per account.
    return { balanceCents: 20000 + (hash(`balance:${externalAccountId}`) % 150001) };
  }

  private rowFor(externalAccountId: string, day: string): DailyInsight {
    const spendCents = 8000 + (hash(`spend:${externalAccountId}:${day}`) % 30001);
    return {
      day,
      spendCents,
      impressions: 1000 + (hash(`impr:${externalAccountId}:${day}`) % 9000),
      clicks: 50 + (hash(`click:${externalAccountId}:${day}`) % 450),
      leads: hash(`lead:${externalAccountId}:${day}`) % 3 === 0 ? null : hash(`leadv:${externalAccountId}:${day}`) % 8,
    };
  }
}

/** FNV-1a over UTF-16 code units: stable across runs, platforms and Node versions. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

/** Every YYYY-MM-DD from `from` to `to`, inclusive; empty when `to` precedes `from`. */
function eachDay(from: string, to: string): string[] {
  const days: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return days;
  const cursor = new Date(`${from}T12:00:00.000Z`);
  const end = new Date(`${to}T12:00:00.000Z`);
  while (cursor <= end) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}
