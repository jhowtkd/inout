import { describe, expect, it } from "vitest";
import { formatCentsBRL } from "@/agent/format";
import { alertPace } from "@/app/_components/workspace/alertPace";

/** Intl puts a non-breaking space after R$; tests compare text with ordinary spaces. */
const plain = (value: string) => value.replaceAll("\u00a0", " ");

describe("alertPace", () => {
  it("formats month spend, budget and the expected mark from the alert metrics", () => {
    const pace = alertPace({
      severity: "critical",
      dataAsOf: "2026-12-17",
      metrics: { monthTotalCents: 1475600, monthlyBudgetCents: 2100000, expectedCents: 1151600 },
    });
    expect(pace).toMatchObject({
      spentCents: 1475600,
      budgetCents: 2100000,
      expectedCents: 1151600,
      variant: "error",
    });
    expect(plain(pace!.spentLabel)).toBe("R$ 14.756,00 de R$ 21.000,00");
    expect(plain(pace!.expectedLabel)).toBe("esperado até 17/12: R$ 11.516,00");
    expect(plain(pace!.markLabel)).toBe("Esperado até 17/12: R$ 11.516,00");
    expect(plain(pace!.label)).toBe(
      "Gasto R$ 14.756,00 de R$ 21.000,00, esperado até 17/12: R$ 11.516,00",
    );
    expect(pace!.spentLabel).toBe(`${formatCentsBRL(1475600)} de ${formatCentsBRL(2100000)}`);
  });

  it("maps the alert severity to the bar variant", () => {
    const metrics = { monthTotalCents: 1000, monthlyBudgetCents: 10000, expectedCents: 5000 };
    expect(alertPace({ severity: "warning", dataAsOf: "2026-12-10", metrics })?.variant).toBe("warning");
    expect(alertPace({ severity: "info", dataAsOf: "2026-12-10", metrics })?.variant).toBe("accent");
  });

  it("leaves the day out of the expected label when the alert has no data day", () => {
    const pace = alertPace({
      severity: "warning",
      dataAsOf: null,
      metrics: { monthTotalCents: 1000, monthlyBudgetCents: 10000, expectedCents: 500 },
    });
    expect(plain(pace!.expectedLabel)).toBe("esperado: R$ 5,00");
    expect(plain(pace!.markLabel)).toBe("Esperado: R$ 5,00");
  });

  it("returns null without the expected figure or a usable budget", () => {
    expect(
      alertPace({
        severity: "critical",
        dataAsOf: "2026-12-17",
        metrics: { monthTotalCents: 1000, monthlyBudgetCents: 800 },
      }),
    ).toBeNull();
    expect(
      alertPace({
        severity: "info",
        dataAsOf: "2026-12-17",
        metrics: { monthTotalCents: 1000, monthlyBudgetCents: 0, expectedCents: 500 },
      }),
    ).toBeNull();
    expect(alertPace({ severity: "info", dataAsOf: null, metrics: {} })).toBeNull();
  });
});
