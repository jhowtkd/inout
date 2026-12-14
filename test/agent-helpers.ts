import { AdsApiError, isSyncInProgress, type AdsPlatformClient, type DailyInsight, type SourceSnapshot } from "@/ads";

/** What a stub client saw of one account call: the source slug the round handed over with it. */
export interface SlugSeen {
  method: "currency" | "insights" | "balance";
  accountId: string;
  slug: string | null | undefined;
}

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
  /**
   * Gives the client a `fetchSource`, like the Nekt one: the snapshot of each source slug, or a function
   * of how many times that slug was really asked (1 for the first look; a cached answer is not an ask), or
   * an error to throw. Without it the client has no data pipeline and its data counts as current.
   */
  sources?: Record<string, SourceSnapshot | ((asked: number) => SourceSnapshot | AdsApiError)>;
  /** Every look at a source, in order, with whether it asked for a fresh answer. */
  sourceRequested?: { slug: string; refresh: boolean }[];
  /** Every account call with the source slug it came with. */
  slugsSeen?: SlugSeen[];
}): AdsPlatformClient {
  const asks = new Map<string, number>();
  const client: AdsPlatformClient = {
    platform: "meta",
    fetchCurrency: async (accountId, slug) => {
      options.slugsSeen?.push({ method: "currency", accountId, slug });
      if (options.failAll || options.failures?.has(accountId)) throw new AdsApiError("Falha simulada.");
      return { code: options.currencies?.[accountId] ?? "BRL", assumed: false };
    },
    fetchDailyInsights: async (accountId, from, to, slug) => {
      options.slugsSeen?.push({ method: "insights", accountId, slug });
      options.requested?.push({ from, to });
      if (options.failAll || options.failures?.has(accountId)) throw new AdsApiError("Falha simulada.");
      return (options.rows?.[accountId] ?? []).filter((row) => row.day >= from && row.day <= to);
    },
    fetchBalance: async (accountId, slug) => {
      options.slugsSeen?.push({ method: "balance", accountId, slug });
      options.balanceRequested?.push(accountId);
      if (options.failAll || options.failures?.has(accountId) || options.balanceFailures?.has(accountId)) {
        throw new AdsApiError("Falha simulada.");
      }
      const balance = options.balances?.[accountId];
      return balance === undefined || balance === null ? null : { balanceCents: balance };
    },
  };
  if (options.sources) {
    // Like the Nekt client: a source is resolved once and kept for the round, a failure included. A fresh answer
    // is asked again only for a source whose kept answer was a sync still running or queued.
    const kept = new Map<string, SourceSnapshot | AdsApiError>();
    client.fetchSource = async (slug, sourceOptions) => {
      const refresh = sourceOptions?.refresh === true;
      options.sourceRequested?.push({ slug, refresh });
      const known = kept.get(slug);
      if (known && (!refresh || known instanceof AdsApiError || !isSyncInProgress(known))) {
        if (known instanceof AdsApiError) throw known;
        return known;
      }
      const asked = (asks.get(slug) ?? 0) + 1;
      asks.set(slug, asked);
      const scripted = options.sources?.[slug];
      const answer =
        scripted === undefined
          ? new AdsApiError("Fonte da Nekt não encontrada.")
          : typeof scripted === "function"
            ? scripted(asked)
            : scripted;
      kept.set(slug, answer);
      if (answer instanceof AdsApiError) throw answer;
      return answer;
    };
  }
  return client;
}

export function row(day: string, spendCents: number): DailyInsight {
  return { day, spendCents, impressions: 100, clicks: 10, leads: null };
}

/** A Nekt source whose last run ended at `endedAt` (ISO with offset), made up like every test value. */
export function source(
  endedAt: string | null,
  overrides: { status?: string; runStatus?: string; active?: boolean; startedAt?: string | null } = {},
): SourceSnapshot {
  const ended = endedAt ? new Date(endedAt) : null;
  // A run that ended is taken to have started five minutes before, unless the test says otherwise.
  let started: Date | null = ended ? new Date(ended.getTime() - 5 * 60_000) : null;
  if (overrides.startedAt !== undefined) started = overrides.startedAt === null ? null : new Date(overrides.startedAt);
  return {
    status: overrides.status ?? "idle",
    active: overrides.active ?? true,
    lastRun: { status: overrides.runStatus ?? "success", startedAt: started, endedAt: ended },
  };
}
