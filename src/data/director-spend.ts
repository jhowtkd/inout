// The month's spend by client, for Diretoria (#179). Pure, so the screen can use it: it only adds up what
// getDirectorSummary read. An account without data is never a zero.
import type { DirectorAccountRow } from "./types";

/** How many clients the split names before adding the rest up. */
export const SPEND_TOP_CLIENTS = 4;

export interface ClientSpend {
  clientId: string;
  clientName: string;
  clientSlug: string;
  /** Sum of the accounts with data; null when none has any. */
  spendCents: number | null;
  accountCount: number;
  accountsWithoutBudget: number;
}

/** A part of the split. `percent` is whole: a part that spent and rounds to 0 is "less than 1%", not nothing. */
export interface SpendPart {
  spendCents: number;
  percent: number;
}

export interface SpendSplit {
  /** Sum of the accounts with data; null when none has any, which is not the same as no spend. */
  totalCents: number | null;
  /** The clients that spent something. */
  clientCount: number;
  /** The clients that spent most, at most SPEND_TOP_CLIENTS. */
  shares: (SpendPart & Pick<ClientSpend, "clientId" | "clientName" | "clientSlug">)[];
  /** The other clients that spent, added up; null when the parts above hold them all. */
  others: (SpendPart & { clientCount: number }) | null;
  /** Accounts left out of the sum because nothing is stored for them this month. */
  accountsWithoutData: number;
}

/** Each client with its accounts added up: most spend first, then by name; the ones without data at the end. */
export function rankClientsBySpend(accounts: readonly DirectorAccountRow[]): ClientSpend[] {
  const byClient = new Map<string, ClientSpend>();
  for (const { clientId, clientName, clientSlug, spendCents, budgetCents } of accounts) {
    const client = byClient.get(clientId) ?? {
      clientId,
      clientName,
      clientSlug,
      spendCents: null,
      accountCount: 0,
      accountsWithoutBudget: 0,
    };
    if (spendCents !== null) client.spendCents = (client.spendCents ?? 0) + spendCents;
    client.accountCount += 1;
    if (budgetCents === null) client.accountsWithoutBudget += 1;
    byClient.set(clientId, client);
  }
  return [...byClient.values()].sort(
    (a, b) =>
      (b.spendCents ?? -1) - (a.spendCents ?? -1) ||
      a.clientName.localeCompare(b.clientName, "pt-BR") ||
      a.clientId.localeCompare(b.clientId),
  );
}

/** Whole percentages that add up to exactly 100: what rounding down leaves goes to the largest remainders. */
function wholePercents(values: readonly number[]): number[] {
  const total = values.reduce((sum, value) => sum + value, 0);
  const percents = values.map((value) => Math.floor((value * 100) / total));
  const left = 100 - percents.reduce((sum, percent) => sum + percent, 0);
  // In cents and whole numbers, so two equal remainders are equal; the first one wins the tie.
  const byRemainder = values
    .map((value, index) => ({ index, remainder: (value * 100) % total }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of byRemainder.slice(0, left)) percents[index] += 1;
  return percents;
}

/** How the month's spend splits: the clients that spent most and the others added up, in shares that make 100%. */
export function splitMonthSpend(accounts: readonly DirectorAccountRow[]): SpendSplit {
  const ranked = rankClientsBySpend(accounts);
  const known = ranked.flatMap(({ spendCents }) => spendCents ?? []);
  const spenders = ranked.filter((client) => (client.spendCents ?? 0) > 0);
  const named = spenders.slice(0, SPEND_TOP_CLIENTS);
  const rest = spenders.slice(SPEND_TOP_CLIENTS);
  const restCents = rest.reduce((sum, client) => sum + client.spendCents!, 0);
  const percents = wholePercents([...named.map((client) => client.spendCents!), ...(rest.length > 0 ? [restCents] : [])]);
  return {
    totalCents: known.length > 0 ? known.reduce((sum, cents) => sum + cents, 0) : null,
    clientCount: spenders.length,
    shares: named.map(({ clientId, clientName, clientSlug, spendCents }, index) => ({
      clientId,
      clientName,
      clientSlug,
      spendCents: spendCents!,
      percent: percents[index],
    })),
    others: rest.length > 0 ? { clientCount: rest.length, spendCents: restCents, percent: percents[named.length] } : null,
    accountsWithoutData: accounts.filter(({ spendCents }) => spendCents === null).length,
  };
}
