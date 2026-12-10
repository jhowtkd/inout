import { describe, expect, it } from "vitest";
import { FakeAdsClient } from "@/ads";
import { evaluateAccount } from "@/agent/evaluate";
import { deriveSeedNumbers } from "@/db/seed-agent";

// The seeded scenarios hold whatever day the seed runs (past the 1st): the same FakeAdsClient days
// the seed stores, derived budgets, and the real rules must yield every severity.
describe.each(["2026-02-15", "2026-04-15", "2026-12-10", "2026-12-31"])("seed scenarios on %s", (todayKey) => {
  const today = new Date(`${todayKey}T12:00:00-03:00`);
  const monthStart = `${todayKey.slice(0, 8)}01`;
  const yesterday = new Date(new Date(`${todayKey}T12:00:00.000Z`).getTime() - 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);

  async function draftsOf(scenario: "overspend" | "below" | "ontrack" | "nospend", externalId: string) {
    const fake = new FakeAdsClient();
    const rows = scenario === "nospend" ? [] : await fake.fetchDailyInsights(externalId, monthStart, yesterday);
    const total = rows.reduce((sum, row) => sum + row.spendCents, 0);
    const numbers = deriveSeedNumbers(scenario, todayKey, total);
    return evaluateAccount(
      {
        id: externalId,
        name: `Conta ${externalId}`,
        monthlyBudgetCents: numbers.monthlyBudgetCents,
        paceTolerancePct: 10,
        paceMinDiffCents: 20000,
        isPrepaid: scenario === "ontrack",
      },
      rows,
      numbers.balanceCents === null ? null : { balanceCents: numbers.balanceCents, collectedDay: todayKey },
      today,
    );
  }

  it("covers critical, warning and info", async () => {
    const overspend = await draftsOf("overspend", "700000000000001");
    expect(overspend.map((draft) => draft.kind)).toContain("overspend_month");
    expect(overspend.find((draft) => draft.kind === "overspend_month")?.severity).toBe("critical");

    const below = await draftsOf("below", "700000000000002");
    expect(below.map((draft) => draft.kind)).toContain("pace_below");

    const ontrack = await draftsOf("ontrack", "700000000000003");
    expect(ontrack.map((draft) => draft.kind)).toContain("low_balance");
    expect(ontrack.map((draft) => draft.kind)).not.toContain("pace_above");
    expect(ontrack.map((draft) => draft.kind)).not.toContain("pace_below");

    const nospend = await draftsOf("nospend", "700000000000004");
    expect(nospend.map((draft) => draft.kind)).toContain("no_spend_active");
    expect(nospend.find((draft) => draft.kind === "no_spend_active")?.severity).toBe("info");
  });
});

describe("deriveSeedNumbers", () => {
  it("leaves budgets undefined on the first day of the month: no data yet", () => {
    expect(deriveSeedNumbers("overspend", "2026-12-01", 0)).toEqual({ monthlyBudgetCents: null, balanceCents: null });
    expect(deriveSeedNumbers("below", "2026-12-01", 0)).toEqual({ monthlyBudgetCents: null, balanceCents: null });
  });
});
