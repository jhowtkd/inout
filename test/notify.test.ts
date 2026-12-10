import { describe, expect, it } from "vitest";
import { isWorse } from "@/agent/notify";

describe("isWorse", () => {
  it("compares the overspend excess, not the month total", () => {
    // Same R$ 1.200 total, budget corrected from R$ 1.000 to R$ 500: the excess grew R$ 200 → R$ 700.
    expect(
      isWorse(
        "overspend_month",
        { monthTotalCents: 120000, monthlyBudgetCents: 100000, overCents: 20000 },
        { monthTotalCents: 120000, monthlyBudgetCents: 50000, overCents: 70000 },
      ),
    ).toBe(true);
    expect(
      isWorse(
        "overspend_month",
        { monthTotalCents: 120000, monthlyBudgetCents: 100000, overCents: 20000 },
        { monthTotalCents: 120000, monthlyBudgetCents: 100000, overCents: 20000 },
      ),
    ).toBe(false);
  });

  it("compares the balance shortfall, not the raw balance", () => {
    // Same R$ 100 balance, need grew R$ 220 → R$ 250: the shortfall grew R$ 120 → R$ 150.
    expect(
      isWorse(
        "low_balance",
        { balanceCents: 100000, neededCents: 220000 },
        { balanceCents: 100000, neededCents: 250000 },
      ),
    ).toBe(true);
    expect(
      isWorse(
        "low_balance",
        { balanceCents: 100000, neededCents: 220000 },
        { balanceCents: 100000, neededCents: 220000 },
      ),
    ).toBe(false);
  });
});
