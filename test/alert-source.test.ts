import { describe, expect, it } from "vitest";
import { alertSyncedAt, describeAlertSource } from "@/app/_components/workspace/alertSource";
import { ALERT_KIND_LABELS } from "@/app/_components/workspace/labels";
import { AGENT_ALERT_KINDS } from "@/data/enums";

type Input = Parameters<typeof describeAlertSource>[0];
const base: Input = { agent: "meta_ads", kind: "overspend_month", metrics: {}, dataAsOf: "2026-12-09" };

describe("describeAlertSource", () => {
  it("keeps the old text for an alert raised before the Nekt reading", () => {
    expect(describeAlertSource(base)).toBe("Meta Ads · 9 de dez.");
    expect(describeAlertSource({ ...base, dataAsOf: null })).toBe("Sem dados");
    expect(describeAlertSource({ ...base, agent: "outro_agente" as never })).toBe("outro_agente · 9 de dez.");
  });

  it("names the Nekt, the hour of the sync and the day the data covers", () => {
    const alert = { ...base, metrics: { syncedAt: "2026-12-11T09:05:28.000Z" } };
    expect(describeAlertSource(alert)).toBe("Nekt, sincronizado em 11/12 às 06:05 · dados até 9 de dez.");
  });

  it("says the hour of the last sync for a late source, which has no day of data", () => {
    const stale = { ...base, kind: "source_stale" as const, dataAsOf: null, metrics: { syncedAt: "2026-12-10T09:04:51.000Z" } };
    expect(describeAlertSource(stale)).toBe("Nekt, sincronizado em 10/12 às 06:04");
  });

  it("still names the Nekt for a source alert that has no sync to show", () => {
    expect(describeAlertSource({ ...base, kind: "source_failed", dataAsOf: null })).toBe("Nekt · sem dados");
    expect(describeAlertSource({ ...base, kind: "source_stale", dataAsOf: null, metrics: {} })).toBe("Nekt · sem dados");
  });

  it("ignores a sync instant that is not a date", () => {
    for (const syncedAt of ["ontem", "", 42, null, {}]) {
      const alert = { ...base, metrics: { syncedAt } as Input["metrics"] };
      expect(alertSyncedAt(alert)).toBeNull();
      expect(describeAlertSource(alert)).toBe("Meta Ads · 9 de dez.");
    }
  });

  it("writes the hour in São Paulo, whatever zone the machine is in", () => {
    // 02:30 UTC is 23:30 of the day before in São Paulo.
    expect(describeAlertSource({ ...base, metrics: { syncedAt: "2026-12-11T02:30:00.000Z" } })).toContain("sincronizado em 10/12 às 23:30");
  });
});

describe("the interface labels of the alert kinds", () => {
  it("has a Portuguese label for every kind, and the two new ones read as the product names them", () => {
    for (const kind of AGENT_ALERT_KINDS) expect(ALERT_KIND_LABELS[kind], kind).toMatch(/\p{L}{3,}/u);
    expect(ALERT_KIND_LABELS.source_stale).toBe("Dados atrasados");
    expect(ALERT_KIND_LABELS.source_failed).toBe("Fonte com falha");
  });
});
