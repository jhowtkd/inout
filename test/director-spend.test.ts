// How the month's spend splits between the clients in Diretoria (#179): whole percentages that always add up to 100,
// and an account without data that is counted apart, never as zero.
import { describe, expect, it } from "vitest";
import { rankClientsBySpend, splitMonthSpend } from "@/data/director-spend";
import type { DirectorAccountRow } from "@/data/types";

let sequence = 0;
/** One account; the client is known by its name. */
const account = (client: string, spendCents: number | null, budgetCents: number | null = 100_000): DirectorAccountRow => ({
  accountId: `conta-${++sequence}`,
  accountName: `Conta ${sequence}`,
  clientId: `id-${client}`,
  clientName: client,
  clientSlug: client.toLowerCase().replaceAll(" ", "-"),
  platform: "meta",
  spendCents,
  asOf: spendCents === null ? null : "2026-12-17",
  budgetCents,
  expectedCents: null,
  paceTolerancePct: 10,
  paceMinDiffCents: 20_000,
});

const percents = (accounts: DirectorAccountRow[]) => {
  const { shares, others } = splitMonthSpend(accounts);
  return [...shares.map((share) => share.percent), ...(others ? [others.percent] : [])];
};
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

describe("splitMonthSpend", () => {
  it("names the four clients that spend most and adds up the rest", () => {
    const split = splitMonthSpend([
      account("Ótica Farol", 1_020_000),
      account("Livraria Capivara", 1_000_000),
      account("Clínica Girassol", 310_000),
      account("Móveis Jatobá", 1_150_000),
      account("Livraria Capivara", 800_000),
      account("Padaria Três Trigos", 780_000),
      account("Pet Shop Focinho", 1_340_000),
    ]);
    expect(split).toMatchObject({ totalCents: 6_400_000, clientCount: 6, accountsWithoutData: 0 });
    expect(split.shares.map(({ clientName, spendCents, percent }) => [clientName, spendCents, percent])).toEqual([
      ["Livraria Capivara", 1_800_000, 28],
      ["Pet Shop Focinho", 1_340_000, 21],
      ["Móveis Jatobá", 1_150_000, 18],
      ["Ótica Farol", 1_020_000, 16],
    ]);
    expect(split.others).toEqual({ clientCount: 2, spendCents: 1_090_000, percent: 17 });
  });

  it.each([
    ["thirds", [100, 100, 100], [34, 33, 33]],
    ["six equal clients", [1, 1, 1, 1, 1, 1], [17, 17, 17, 16, 33]],
    ["sevenths", [1, 1, 1, 1, 1, 1, 1], [15, 14, 14, 14, 43]],
    ["one that is almost everything", [99_990, 5, 5], [100, 0, 0]],
    ["halves of a percent", [995, 5], [100, 0]],
  ])("adds up to 100 after rounding: %s", (_, spends, expected) => {
    expect(percents(spends.map((spend, index) => account(`Cliente ${index}`, spend)))).toEqual(expected);
    expect(sum(expected)).toBe(100);
  });

  it("adds up to 100, and never shows a larger spend as a smaller share, whatever the values", () => {
    // A fixed pseudo-random sequence, so a failure can be repeated.
    let seed = 179;
    const next = () => (seed = (seed * 48_271) % 2_147_483_647);
    for (let round = 0; round < 500; round += 1) {
      const spends = Array.from({ length: 1 + (next() % 9) }, () => 1 + (next() % 5_000_000));
      const values = percents(spends.map((spend, index) => account(`Cliente ${index}`, spend)));
      expect(sum(values), String(spends)).toBe(100);
      const named = values.slice(0, 4);
      expect([...named].sort((a, b) => b - a)).toEqual(named);
    }
  });

  it.each([1, 2, 3, 4])("has no line for the others with %i clients", (count) => {
    const split = splitMonthSpend(Array.from({ length: count }, (_, index) => account(`Cliente ${index}`, 1_000 + index)));
    expect(split.shares).toHaveLength(count);
    expect(split.others).toBeNull();
    expect(sum(split.shares.map(({ percent }) => percent))).toBe(100);
  });

  it("keeps an account without data out of the sum, and says how many there are", () => {
    const split = splitMonthSpend([
      account("Livraria Capivara", 3_000),
      account("Livraria Capivara", null),
      account("Pet Shop Focinho", 1_000),
      account("Ótica Farol", null),
    ]);
    expect(split).toMatchObject({ totalCents: 4_000, clientCount: 2, accountsWithoutData: 2, others: null });
    expect(split.shares.map(({ clientName, percent }) => [clientName, percent])).toEqual([
      ["Livraria Capivara", 75],
      ["Pet Shop Focinho", 25],
    ]);
  });

  it("tells a month without any data from a month without spend", () => {
    const nothing = { clientCount: 0, shares: [], others: null };
    expect(splitMonthSpend([account("Ótica Farol", null)])).toEqual({ ...nothing, totalCents: null, accountsWithoutData: 1 });
    expect(splitMonthSpend([account("Ótica Farol", 0), account("Pet Shop Focinho", null)])).toEqual({
      ...nothing,
      totalCents: 0,
      accountsWithoutData: 1,
    });
    expect(splitMonthSpend([])).toEqual({ ...nothing, totalCents: null, accountsWithoutData: 0 });
  });
});

describe("rankClientsBySpend", () => {
  it("adds up the accounts of each client, the largest spend first and a tie by name, and counts the missing budgets", () => {
    const ranked = rankClientsBySpend([
      account("Sorveteria Brisa", null, null),
      account("Pet Shop Focinho", 500, null),
      account("Ótica Farol", 500),
      account("Livraria Capivara", 400, null),
      account("Livraria Capivara", 300),
      account("Livraria Capivara", null, null),
    ]);
    expect(ranked.map((row) => [row.clientName, row.spendCents, row.accountCount, row.accountsWithoutBudget])).toEqual([
      ["Livraria Capivara", 700, 3, 2],
      ["Ótica Farol", 500, 1, 0],
      ["Pet Shop Focinho", 500, 1, 1],
      ["Sorveteria Brisa", null, 1, 1],
    ]);
  });
});
