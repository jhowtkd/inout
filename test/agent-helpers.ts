import { AdsApiError, type AdsPlatformClient, type DailyInsight } from "@/ads";

/** A platform client with scripted rows per account id, failing where told to (or everywhere). */
export function stubClient(options: {
  rows?: Record<string, DailyInsight[]>;
  balances?: Record<string, number | null>;
  currencies?: Record<string, string>;
  failures?: Set<string>;
  balanceFailures?: Set<string>;
  failAll?: boolean;
  requested?: { from: string; to: string }[];
  balanceRequested?: string[];
}): AdsPlatformClient {
  return {
    platform: "meta",
    fetchCurrency: async (accountId) => {
      if (options.failAll || options.failures?.has(accountId)) throw new AdsApiError("Falha simulada.");
      return options.currencies?.[accountId] ?? "BRL";
    },
    fetchDailyInsights: async (accountId, from, to) => {
      options.requested?.push({ from, to });
      if (options.failAll || options.failures?.has(accountId)) throw new AdsApiError("Falha simulada.");
      return (options.rows?.[accountId] ?? []).filter((row) => row.day >= from && row.day <= to);
    },
    fetchBalance: async (accountId) => {
      options.balanceRequested?.push(accountId);
      if (options.failAll || options.failures?.has(accountId) || options.balanceFailures?.has(accountId)) {
        throw new AdsApiError("Falha simulada.");
      }
      const balance = options.balances?.[accountId];
      return balance === undefined || balance === null ? null : { balanceCents: balance };
    },
  };
}

export function row(day: string, spendCents: number): DailyInsight {
  return { day, spendCents, impressions: 100, clicks: 10, leads: null };
}
