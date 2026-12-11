// Development seed of the Meta Ads agent: fictitious accounts with FakeAdsClient days whose budgets
// are derived to trigger every severity, evaluated once through the real rules so the interface has
// alerts to show before the first round with a Nekt key. Idempotent per client: a demo client that
// already has accounts is left alone. On the first day of the month there is no data yet, so the
// accounts are created with an undefined budget and no alerts.
import { FakeAdsClient } from "@/ads";
import { daysInMonth, monthKeyOf, parseDayKey, previousDayKey, toAgentDayKey } from "@/agent/calendar";
import { evaluateAccount } from "@/agent/evaluate";
import { applyDraft } from "@/agent/notify";
import { createAdAccount, listAdAccounts, storeBalance, storeDailyInsights } from "@/data/adAccounts";
import { getClientBySlug } from "@/data/clients";

interface DemoAccount {
  slug: string;
  externalAccountId: string;
  name: string;
  isPrepaid: boolean;
  scenario: "overspend" | "below" | "ontrack" | "nospend";
}

const DEMO_ACCOUNTS: DemoAccount[] = [
  { slug: "demo-padaria-aurora", externalAccountId: "700000000000001", name: "Aurora · Meta Principal", isPrepaid: false, scenario: "overspend" },
  { slug: "demo-clinica-horizonte", externalAccountId: "700000000000002", name: "Horizonte · Meta Principal", isPrepaid: false, scenario: "below" },
  { slug: "demo-loja-vento-sul", externalAccountId: "700000000000003", name: "Vento Sul · Meta Principal", isPrepaid: true, scenario: "ontrack" },
  { slug: "demo-loja-vento-sul", externalAccountId: "700000000000004", name: "Vento Sul · Conta Nova", isPrepaid: false, scenario: "nospend" },
];

export interface SeedNumbers {
  monthlyBudgetCents: number | null;
  /** Stored and evaluated balance (prepaid on-track account only, otherwise null). */
  balanceCents: number | null;
}

/**
 * Pure derivation of the seeded budget (and balance) from the month total, so the scenarios hold
 * whatever day the seed runs: overspend budgets below the total, below-pace budgets far above the
 * run rate, on-track budgets on the run rate with half the needed balance.
 */
const UNDEFINED_BUDGET: SeedNumbers = { monthlyBudgetCents: null, balanceCents: null };

export function deriveSeedNumbers(
  scenario: DemoAccount["scenario"],
  todayKey: string,
  monthTotalCents: number,
): SeedNumbers {
  const { year, month, day } = parseDayKey(todayKey);
  const elapsed = day - 1;
  const monthDays = daysInMonth(year, month);
  if (elapsed < 1) return UNDEFINED_BUDGET;

  switch (scenario) {
    case "nospend":
      // A new account with no spend yet: the budget stays undefined and no_spend_active still applies.
      return UNDEFINED_BUDGET;
    case "overspend":
      if (monthTotalCents <= 0) return UNDEFINED_BUDGET;
      return { monthlyBudgetCents: Math.max(1, Math.floor(monthTotalCents * 0.7)), balanceCents: null };
    case "below":
      if (monthTotalCents <= 0) return UNDEFINED_BUDGET;
      return {
        monthlyBudgetCents: Math.ceil((monthTotalCents * monthDays * 10) / elapsed),
        balanceCents: null,
      };
    case "ontrack": {
      if (monthTotalCents <= 0) return UNDEFINED_BUDGET;
      const budget = Math.max(1, Math.round((monthTotalCents * monthDays) / elapsed));
      const needed = Math.ceil((budget * (monthDays - elapsed)) / monthDays);
      return { monthlyBudgetCents: budget, balanceCents: Math.max(0, Math.floor(needed / 2)) };
    }
  }
}

export async function seedAgentData(now: Date = new Date()): Promise<{ accounts: number; alerts: number }> {
  const fake = new FakeAdsClient();
  const todayKey = toAgentDayKey(now);
  const dataAsOf = previousDayKey(todayKey);
  const monthStart = `${monthKeyOf(todayKey)}-01`;
  const elapsed = parseDayKey(todayKey).day - 1;
  let accounts = 0;
  let alerts = 0;

  for (const demo of DEMO_ACCOUNTS) {
    const client = await getClientBySlug(demo.slug);
    if (!client) continue;
    const existing = await listAdAccounts(client.id);
    if (existing.some((account) => account.externalAccountId === demo.externalAccountId)) continue;

    const rows = demo.scenario === "nospend" || elapsed < 1 ? [] : await fake.fetchDailyInsights(demo.externalAccountId, monthStart, dataAsOf);
    const total = rows.reduce((sum, row) => sum + row.spendCents, 0);
    const numbers = deriveSeedNumbers(demo.scenario, todayKey, total);

    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: demo.externalAccountId,
      name: demo.name,
      // A made-up source: the demo accounts are not backed by any real one.
      nektSourceSlug: "facebook-ads-demo",
      monthlyBudgetCents: numbers.monthlyBudgetCents,
      isPrepaid: demo.isPrepaid,
    });
    accounts += 1;
    // Fake display rows, deliberately not marked as collected: the first real round backfills over them.
    if (rows.length > 0) await storeDailyInsights(account.id, rows, now, { from: monthStart, to: dataAsOf });
    if (numbers.balanceCents !== null) await storeBalance(account.id, numbers.balanceCents, now);

    if (elapsed < 1) continue;
    const drafts = evaluateAccount(
      {
        id: account.id,
        name: account.name,
        monthlyBudgetCents: numbers.monthlyBudgetCents,
        paceTolerancePct: account.paceTolerancePct,
        paceMinDiffCents: account.paceMinDiffCents,
        isPrepaid: account.isPrepaid,
      },
      rows,
      numbers.balanceCents === null ? null : { balanceCents: numbers.balanceCents, collectedDay: todayKey },
      now,
    );
    for (const draft of drafts) {
      const outcome = await applyDraft(draft, { agent: "meta_ads", clientId: client.id, adAccountId: account.id }, now);
      if (outcome === "opened") alerts += 1;
    }
  }
  return { accounts, alerts };
}
