import { describe, expect, it } from "vitest";
import { alertSyncedAt, describeAlertSource } from "@/app/_components/workspace/alertSource";
import * as workspaceLabels from "@/app/_components/workspace/labels";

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
  it("keeps no copy of the kind labels: the wording lives in the data enums, where the agent writes its titles from", () => {
    // The interface shows the title the agent wrote ("Dados atrasados — <conta>"); the checks of that wording are in
    // source-alerts.test.ts (the draft) and agent-ui.test.ts (what the screens show). A second table here would
    // be a copy nothing reads.
    expect(Object.keys(workspaceLabels)).not.toContain("ALERT_KIND_LABELS");
    expect(Object.keys(workspaceLabels)).not.toContain("AGENT_ALERT_KIND_LABELS");
  });
});
