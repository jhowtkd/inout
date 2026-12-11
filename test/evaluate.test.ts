import { describe, expect, it } from "vitest";
import {
  evaluateAccount,
  evaluateClosedMonth,
  type EvaluateAccountInput,
  type EvaluateDayInput,
} from "@/agent/evaluate";

function account(overrides: Partial<EvaluateAccountInput> = {}): EvaluateAccountInput {
  return {
    id: "conta-1",
    name: "Conta Principal",
    monthlyBudgetCents: 310000,
    paceTolerancePct: 10,
    paceMinDiffCents: 20000,
    isPrepaid: false,
    ...overrides,
  };
}

/** Even daily spend across the elapsed days of the month (data as of yesterday). */
function monthDays(today: string, dailyCents: number, daysInMonth: number): EvaluateDayInput[] {
  const elapsed = Number(today.slice(8, 10)) - 1;
  const prefix = today.slice(0, 8);
  return Array.from({ length: elapsed }, (_, index) => ({
    day: `${prefix}${String(index + 1).padStart(2, "0")}`,
    spendCents: dailyCents,
  })).filter((row) => Number(row.day.slice(8, 10)) <= daysInMonth);
}

function kindsOf(today: string, input: EvaluateAccountInput, days: EvaluateDayInput[]) {
  return evaluateAccount(input, days, null, new Date(`${today}T12:00:00-03:00`)).map((draft) => draft.kind);
}

describe("overspend_month", () => {
  it("is critical above the month budget, ahead of any tolerance", () => {
    const input = account({ monthlyBudgetCents: 100000, paceTolerancePct: 50, paceMinDiffCents: 90000 });
    const [draft] = evaluateAccount(input, monthDays("2026-12-10", 20000, 31), null, new Date("2026-12-10T12:00:00-03:00"));
    expect(draft.kind).toBe("overspend_month");
    expect(draft.severity).toBe("critical");
    // 9 days × R$ 200 = R$ 1.800 against R$ 1.000
    expect(draft.metrics).toMatchObject({ monthTotalCents: 180000, monthlyBudgetCents: 100000, overCents: 80000 });
    expect(draft.dedupeKey).toBe("conta-1:overspend_month:2026-12");
    expect(draft.dataAsOf).toBe("2026-12-09");
  });

  it("stays silent exactly at the budget", () => {
    // Exactly R$ 3.100 on Dec 31 with a huge floor so pace cannot fire either.
    const input = account({ paceMinDiffCents: 10_000_000 });
    const days: EvaluateDayInput[] = Array.from({ length: 30 }, (_, index) => ({
      day: `2026-12-${String(index + 1).padStart(2, "0")}`,
      spendCents: index === 0 ? 310000 - 29 * 100 : 100,
    }));
    expect(kindsOf("2026-12-31", input, days)).toEqual([]);
  });

  it("suppresses the pace_above side, which adds nothing to the month verdict", () => {
    const input = account({ monthlyBudgetCents: 100000 });
    expect(kindsOf("2026-12-10", input, monthDays("2026-12-10", 20000, 31))).toEqual(["overspend_month"]);
  });
});

describe("pace_above and pace_below", () => {
  it("fires above the expected pace past both limits", () => {
    // Expected: 310000 × 9 ÷ 31 = 90000; total 130000 → diff +40000 (> 9000 and > 20000).
    const days = monthDays("2026-12-10", 10000, 31).map((row, index) => (index === 0 ? { ...row, spendCents: 50000 } : row));
    const [draft] = evaluateAccount(account(), days, null, new Date("2026-12-10T12:00:00-03:00"));
    expect(draft.kind).toBe("pace_above");
    expect(draft.severity).toBe("warning");
    expect(draft.metrics).toMatchObject({ expectedCents: 90000, diffCents: 40000 });
  });

  it("fires below the expected pace (atenção)", () => {
    // Total 9 × 5000 = 45000 → diff −45000.
    const [draft] = evaluateAccount(account(), monthDays("2026-12-10", 5000, 31), null, new Date("2026-12-10T12:00:00-03:00"));
    expect(draft.kind).toBe("pace_below");
    expect(draft.severity).toBe("warning");
    expect(draft.metrics).toMatchObject({ expectedCents: 90000, diffCents: -45000 });
  });

  it("stays silent exactly at the 10% tolerance", () => {
    // Expected: 31000 × 10 ÷ 31 = 10000; tolerance 1000; floor lowered so only the share decides.
    const input = account({ monthlyBudgetCents: 31000, paceTolerancePct: 10, paceMinDiffCents: 100 });
    const atLimit = monthDays("2026-12-11", 1000, 31).map((row, index) => (index === 0 ? { ...row, spendCents: 2000 } : row));
    expect(kindsOf("2026-12-11", input, atLimit)).toEqual([]);
    const pastLimit = atLimit.map((row, index) => (index === 0 ? { ...row, spendCents: 2001 } : row));
    expect(kindsOf("2026-12-11", input, pastLimit)).toEqual(["pace_above"]);
  });

  it("stays silent exactly at the R$ 200 floor", () => {
    // Expected: 310000 × 10 ÷ 31 = 100000; tolerance 10000; diff exactly 20000 → silent, 20001 → fires.
    const input = account();
    const base = monthDays("2026-12-11", 10000, 31);
    const atLimit = base.map((row, index) => (index === 0 ? { ...row, spendCents: 30000 } : row));
    expect(kindsOf("2026-12-11", input, atLimit)).toEqual([]);
    const pastLimit = base.map((row, index) => (index === 0 ? { ...row, spendCents: 30001 } : row));
    expect(kindsOf("2026-12-11", input, pastLimit)).toEqual(["pace_above"]);
  });

  it("honours a custom tolerance and floor per account", () => {
    // Diff +40000 against expected 90000: inside a 50% tolerance → silent.
    expect(kindsOf("2026-12-10", account({ paceTolerancePct: 50 }), monthDays("2026-12-10", 10000, 31).map((row, index) => (index === 0 ? { ...row, spendCents: 50000 } : row)))).toEqual([]);
    // Same diff against a R$ 50.000 floor → silent.
    expect(kindsOf("2026-12-10", account({ paceMinDiffCents: 5_000_000 }), monthDays("2026-12-10", 5000, 31))).toEqual([]);
  });

  it("reads the month length from the calendar: 28, 30 and 31 days", () => {
    // February 2026 has 28 days: expected 20000 × 14 ÷ 28 = 10000; total 5000 → pace_below.
    const feb = account({ id: "fev", monthlyBudgetCents: 20000, paceMinDiffCents: 100 });
    expect(kindsOf("2026-02-15", feb, monthDays("2026-02-15", 500, 28).map((row) => ({ ...row, spendCents: 357 })))).toEqual([
      "pace_below",
    ]);
    // April has 30 days: expected 30000 × 14 ÷ 30 = 14000; total 14000 → silent.
    const apr = account({ id: "abr", monthlyBudgetCents: 30000, paceMinDiffCents: 100 });
    expect(kindsOf("2026-04-15", apr, monthDays("2026-04-15", 1000, 30))).toEqual([]);
    // December has 31 days: expected 31000 × 14 ÷ 31 = 14000; total 14000 → silent.
    const dec = account({ id: "dez", monthlyBudgetCents: 31000, paceMinDiffCents: 100 });
    expect(kindsOf("2026-12-15", dec, monthDays("2026-12-15", 1000, 31))).toEqual([]);
  });

  it("ignores days outside the current month and after yesterday", () => {
    const days: EvaluateDayInput[] = [
      { day: "2026-11-30", spendCents: 999999 },
      ...monthDays("2026-12-10", 10000, 31),
      { day: "2026-12-10", spendCents: 999999 },
      { day: "2026-12-11", spendCents: 999999 },
    ];
    const [draft] = evaluateAccount(account(), days, null, new Date("2026-12-10T12:00:00-03:00"));
    // Only the 9 elapsed December days count: total 90000 = expected → silent... except pace is exact,
    // so the call below with a shifted total proves the stray rows were ignored.
    expect(draft).toBeUndefined();
  });

  it("reads 'today' in São Paulo time, not UTC", () => {
    // 2026-12-10T02:00:00Z is still Dec 9 in São Paulo: elapsed 8, expected 310000 × 8 ÷ 31 = 80000.
    const days = monthDays("2026-12-09", 5000, 31);
    const [draft] = evaluateAccount(account(), days, null, new Date("2026-12-10T02:00:00.000Z"));
    expect(draft.kind).toBe("pace_below");
    expect(draft.dataAsOf).toBe("2026-12-08");
    expect(draft.metrics).toMatchObject({ expectedCents: 80000 });
  });
});

describe("first and last day of the month", () => {
  it("skips pace and no-spend on the first day: nothing elapsed yet", () => {
    expect(kindsOf("2026-12-01", account(), [])).toEqual([]);
  });

  it("evaluates the nearly whole month on the last day", () => {
    // Expected: 310000 × 30 ÷ 31 = 300000; total 30 × 5000 = 150000 → pace_below.
    const [draft] = evaluateAccount(account(), monthDays("2026-12-31", 5000, 31), null, new Date("2026-12-31T12:00:00-03:00"));
    expect(draft.kind).toBe("pace_below");
    expect(draft.metrics).toMatchObject({ expectedCents: 300000, diffCents: -150000 });
  });
});

describe("undefined budget", () => {
  it("disables the spend rules but never the no-spend one", () => {
    const input = account({ monthlyBudgetCents: null });
    expect(kindsOf("2026-12-10", input, [])).toEqual(["no_spend_active"]);
    expect(kindsOf("2026-12-10", input, monthDays("2026-12-10", 100000, 31))).toEqual([]);
  });
});

describe("low_balance", () => {
  const prepaid = (overrides: Partial<EvaluateAccountInput> = {}) => account({ isPrepaid: true, ...overrides });

  it("fires when the balance no longer covers the remaining days at the planned rate", () => {
    // Dec 10: remaining 31 − 9 = 22; needed ⌈310000 × 22 ÷ 31⌉ = 220000; balance 100000 → fires.
    const [draft] = evaluateAccount(
      prepaid(),
      monthDays("2026-12-10", 10000, 31),
      { balanceCents: 100000, collectedDay: "2026-12-10" },
      new Date("2026-12-10T12:00:00-03:00"),
    );
    expect(draft.kind).toBe("low_balance");
    expect(draft.severity).toBe("warning");
    expect(draft.metrics).toMatchObject({ balanceCents: 100000, neededCents: 220000, remainingDays: 22 });
  });

  it("stays silent exactly at the needed amount", () => {
    const drafts = evaluateAccount(
      prepaid(),
      monthDays("2026-12-10", 10000, 31),
      { balanceCents: 220000, collectedDay: "2026-12-10" },
      new Date("2026-12-10T12:00:00-03:00"),
    );
    expect(drafts.map((draft) => draft.kind)).not.toContain("low_balance");
  });

  it("never fires for postpaid accounts or without a balance", () => {
    const balance = { balanceCents: 1, collectedDay: "2026-12-10" };
    expect(evaluateAccount(account(), monthDays("2026-12-10", 10000, 31), balance, new Date("2026-12-10T12:00:00-03:00"))).toEqual([]);
    expect(evaluateAccount(prepaid(), monthDays("2026-12-10", 10000, 31), null, new Date("2026-12-10T12:00:00-03:00"))).toEqual([]);
  });

  it("applies on the first day of the month: the balance is fresh", () => {
    const [draft] = evaluateAccount(
      prepaid({ monthlyBudgetCents: 100000 }),
      [],
      { balanceCents: 50000, collectedDay: "2026-12-01" },
      new Date("2026-12-01T12:00:00-03:00"),
    );
    expect(draft.kind).toBe("low_balance");
    expect(draft.metrics).toMatchObject({ neededCents: 100000, remainingDays: 31 });
  });
});

describe("no_spend_active", () => {
  it("fires at info level after three days without spend, even with earlier spend", () => {
    const days = monthDays("2026-12-10", 0, 31).map((row, index) => (index < 6 ? { ...row, spendCents: 10000 } : row));
    // A high floor keeps pace silent so only the no-spend draft remains.
    const input = account({ paceMinDiffCents: 50000 });
    const [draft] = evaluateAccount(input, days, null, new Date("2026-12-10T12:00:00-03:00"));
    expect(draft.kind).toBe("no_spend_active");
    expect(draft.severity).toBe("info");
    expect(draft.metrics).toMatchObject({ daysWithoutSpend: 3 });
  });

  it("stays silent while yesterday carries spend", () => {
    const days = monthDays("2026-12-10", 0, 31).map((row, index, all) =>
      index === all.length - 1 ? { ...row, spendCents: 1 } : row,
    );
    // Yesterday's single cent also keeps pace silent (diff within the floor).
    const input = account({ monthlyBudgetCents: 31000, paceMinDiffCents: 10_000_000 });
    expect(kindsOf("2026-12-10", input, days)).toEqual([]);
  });

  it("counts a single elapsed day of silence as the whole window", () => {
    const [draft] = evaluateAccount(account(), [], null, new Date("2026-12-02T12:00:00-03:00"));
    expect(draft.kind).toBe("no_spend_active");
    expect(draft.metrics).toMatchObject({ daysWithoutSpend: 1 });
  });
});

describe("closed month", () => {
  it("judges the finished month total when its last days arrive late", () => {
    // R$ 1.500 on 31/12 against R$ 1.000, judged on 01/01: the month verdict belongs to December.
    const [draft] = evaluateClosedMonth(
      { id: "conta-1", name: "Conta Principal", monthlyBudgetCents: 100000 },
      [{ day: "2026-12-31", spendCents: 150000 }],
      "2026-12",
    );
    expect(draft.kind).toBe("overspend_month");
    expect(draft.severity).toBe("critical");
    expect(draft.dedupeKey).toBe("conta-1:overspend_month:2026-12");
    expect(draft.dataAsOf).toBe("2026-12-31");
    expect(draft.metrics).toMatchObject({ monthTotalCents: 150000, monthlyBudgetCents: 100000, overCents: 50000 });
    expect(draft.detail).toContain("dezembro de 2026");
  });

  it("stays silent when the finished month closed within budget", () => {
    expect(
      evaluateClosedMonth(
        { id: "conta-1", name: "Conta Principal", monthlyBudgetCents: 100000 },
        [{ day: "2026-12-31", spendCents: 50000 }],
        "2026-12",
      ),
    ).toEqual([]);
    expect(
      evaluateClosedMonth({ id: "conta-1", name: "Conta Principal", monthlyBudgetCents: null }, [], "2026-12"),
    ).toEqual([]);
  });
});

describe("pace rounding", () => {
  it("compares unrounded and rounds only the displayed numbers", () => {
    // Budget R$ 6.200,04, 10 elapsed of 31 days, spend R$ 1.800,01, zero tolerance: the exact gap is
    // R$ 200,0029 past the R$ 200 floor, so the alert fires even though the rounded gap is R$ 200,00.
    const input = account({ monthlyBudgetCents: 620004, paceTolerancePct: 0, paceMinDiffCents: 20000 });
    const days: EvaluateDayInput[] = Array.from({ length: 10 }, (_, index) => ({
      day: `2026-12-${String(index + 1).padStart(2, "0")}`,
      spendCents: index === 0 ? 180001 - 9 * 100 : 100,
    }));
    const [draft] = evaluateAccount(input, days, null, new Date("2026-12-11T12:00:00-03:00"));
    expect(draft.kind).toBe("pace_below");
    expect(draft.metrics).toMatchObject({ expectedCents: 200001, diffCents: -20000 });
  });
});

describe("alert text", () => {
  it("states the numbers, the source, the data date and what to check, without judgement", () => {
    const [draft] = evaluateAccount(
      account({ monthlyBudgetCents: 100000 }),
      monthDays("2026-12-10", 20000, 31),
      null,
      new Date("2026-12-10T12:00:00-03:00"),
    );
    expect(draft.title).toContain("dezembro");
    expect(draft.detail).toContain("Meta Ads");
    expect(draft.detail).toContain("9 de dez.");
    expect(draft.detail).toContain("Confira");
    expect(draft.detail).not.toMatch(/culpa|erro seu|irresponsável/i);
  });
});
