import { describe, expect, it } from "vitest";
import { evaluateAccount, evaluateClosedMonth, type EvaluateAccountInput, type EvaluateDayInput } from "@/agent/evaluate";
import type { FreshnessDecision } from "@/agent/freshness";
import { sourceAlertDraft } from "@/agent/source-alerts";
import { AGENT_ALERT_KIND_LABELS, AGENT_ALERT_KINDS } from "@/data/enums";

const NOW = new Date("2026-12-11T08:30:00-03:00");
const ACCOUNT = { id: "conta-1", name: "Conta Principal" };
type Blocked = Extract<FreshnessDecision, { state: "stale" | "failed" }>;

function draftFor(decision: Blocked, now: Date = NOW) {
  return sourceAlertDraft(ACCOUNT, decision, now);
}

describe("sourceAlertDraft", () => {
  it("is an attention alert titled 'Dados atrasados' that names the last sync, for a source that synced before today", () => {
    const draft = draftFor({ state: "stale", reason: "before_today", at: new Date("2026-12-10T06:04:51-03:00") });
    expect(draft).toMatchObject({
      kind: "source_stale",
      severity: "warning",
      title: "Dados atrasados — Conta Principal",
      dataAsOf: null,
      dedupeKey: "conta-1:source_stale:2026-12-11",
      metrics: { syncedAt: "2026-12-10T09:04:51.000Z" },
    });
    expect(draft.detail).toBe(
      "Os dados da conta Conta Principal na Nekt estão atrasados: a última sincronização foi em 10/12 às 06:04, antes de hoje. " +
        "A conta não foi avaliada na rodada de 11 de dez., para não julgar o mês com dados velhos; os avisos de verba e ritmo ficam como estavam. " +
        "Fonte: Nekt, sincronizado em 10/12 às 06:04. " +
        "Confira a sincronização da fonte na Nekt e avise o responsável se o atraso continuar.",
    );
  });

  it("is a critical alert titled 'Fonte com falha' when the last run failed", () => {
    const draft = draftFor({ state: "failed", reason: "run_failed", at: new Date("2026-12-11T06:03:10-03:00") });
    expect(draft).toMatchObject({
      kind: "source_failed",
      severity: "critical",
      title: "Fonte com falha — Conta Principal",
      dedupeKey: "conta-1:source_failed:2026-12-11",
      metrics: {},
    });
    expect(draft.detail).toContain("A última execução da fonte da conta Conta Principal na Nekt falhou (11/12 às 06:03).");
    expect(draft.detail).toContain("Fonte: Nekt, última execução em 11/12 às 06:03.");
    expect(draft.detail).toContain("Confira a fonte na Nekt (a conexão com o Meta Ads e as permissões) e avise o responsável.");
  });

  it("says what it can when there is no instant to name", () => {
    expect(draftFor({ state: "failed", reason: "inactive", at: null }).detail).toContain(
      "A fonte da conta Conta Principal na Nekt está desativada. ",
    );
    expect(draftFor({ state: "failed", reason: "inactive", at: null }).detail).toContain("Fonte: Nekt, sem sincronização de hoje.");
    expect(draftFor({ state: "stale", reason: "never_synced", at: null }).detail).toContain("Fonte: Nekt, sem sincronização registrada.");
    expect(draftFor({ state: "stale", reason: "not_completed", at: null }).detail).toContain("não foi concluída, então não há sincronização de hoje");
    expect(draftFor({ state: "stale", reason: "still_running", at: null }).detail).toContain("ainda não tinha terminado, mesmo depois de uma segunda olhada");
    expect(draftFor({ state: "stale", reason: "still_running", at: null }).metrics).toEqual({});
  });

  it("keys the alert by account, kind and the day of the round in São Paulo", () => {
    const stale: Blocked = { state: "stale", reason: "never_synced", at: null };
    expect(draftFor(stale, new Date("2026-12-11T02:59:00Z")).dedupeKey).toBe("conta-1:source_stale:2026-12-10");
    expect(draftFor(stale, new Date("2026-12-11T03:00:00Z")).dedupeKey).toBe("conta-1:source_stale:2026-12-11");
    expect(sourceAlertDraft({ id: "conta-2", name: "Outra" }, stale, NOW).dedupeKey).toBe("conta-2:source_stale:2026-12-11");
  });

  it("uses the labels of the kinds as the lead of its titles", () => {
    expect(draftFor({ state: "stale", reason: "never_synced", at: null }).title.startsWith(AGENT_ALERT_KIND_LABELS.source_stale)).toBe(true);
    expect(draftFor({ state: "failed", reason: "inactive", at: null }).title.startsWith(AGENT_ALERT_KIND_LABELS.source_failed)).toBe(true);
  });
});

describe("the labels of the alert kinds", () => {
  it("name every kind in Portuguese, the new ones included", () => {
    expect(Object.keys(AGENT_ALERT_KIND_LABELS).sort()).toEqual([...AGENT_ALERT_KINDS].sort());
    expect(AGENT_ALERT_KIND_LABELS.source_stale).toBe("Dados atrasados");
    expect(AGENT_ALERT_KIND_LABELS.source_failed).toBe("Fonte com falha");
    for (const label of Object.values(AGENT_ALERT_KIND_LABELS)) expect(label).toMatch(/\p{L}/u);
  });
});

describe("the source line of the month alerts", () => {
  const account: EvaluateAccountInput = {
    id: "conta-1",
    name: "Conta Principal",
    monthlyBudgetCents: 100000,
    paceTolerancePct: 10,
    paceMinDiffCents: 20000,
    isPrepaid: false,
  };
  const days: EvaluateDayInput[] = Array.from({ length: 10 }, (_, index) => ({
    day: `2026-12-${String(index + 1).padStart(2, "0")}`,
    spendCents: 20000,
  }));
  const synced = { syncedAt: new Date("2026-12-11T06:05:28-03:00"), partial: false };

  it("names the sync and the day the data covers when the numbers came through Nekt", () => {
    const [draft] = evaluateAccount(account, days, null, NOW, synced);
    expect(draft!.kind).toBe("overspend_month");
    expect(draft!.detail).toContain("Fonte: Nekt, sincronizado em 11/12 às 06:05; dados do Meta Ads até 10 de dez. (1 dia de atraso).");
    expect(draft!.metrics.syncedAt).toBe("2026-12-11T09:05:28.000Z");
  });

  it("keeps the previous line, and no sync instant, without a source", () => {
    const [draft] = evaluateAccount(account, days, null, NOW);
    expect(draft!.detail).toContain("Fonte: Meta Ads, dados até 10 de dez. (1 dia de atraso).");
    expect(draft!.metrics.syncedAt).toBeUndefined();
    expect(evaluateAccount(account, days, null, NOW, null)[0]!.detail).toBe(draft!.detail);
  });

  it("notes a partial sync in the alert, once", () => {
    const [draft] = evaluateAccount(account, days, null, NOW, { ...synced, partial: true });
    expect(draft!.detail).toContain("Observação: a última sincronização da Nekt foi parcial, então os números podem estar incompletos.");
    expect(draft!.detail.match(/Observação/g)).toHaveLength(1);
  });

  it("gives every draft of the evaluation the sync instant, not only the first", () => {
    const quiet: EvaluateDayInput[] = [{ day: "2026-12-01", spendCents: 1000 }];
    const drafts = evaluateAccount({ ...account, monthlyBudgetCents: 1_000_000 }, quiet, null, NOW, synced);
    expect(drafts.length).toBeGreaterThan(0);
    for (const draft of drafts) {
      expect(draft.metrics.syncedAt).toBe("2026-12-11T09:05:28.000Z");
      expect(draft.detail).toContain("sincronizado em 11/12 às 06:05");
    }
  });

  it("writes the closing verdict of a month with the same source line", () => {
    const november = Array.from({ length: 30 }, (_, index) => ({
      day: `2026-11-${String(index + 1).padStart(2, "0")}`,
      spendCents: 5000,
    }));
    const [closing] = evaluateClosedMonth({ id: "conta-1", name: "Conta Principal", monthlyBudgetCents: 100000 }, november, "2026-11", synced);
    expect(closing!.detail).toContain("Fonte: Nekt, sincronizado em 11/12 às 06:05; mês fechado do Meta Ads até 30 de nov. (1 dia de atraso).");
    expect(closing!.metrics.syncedAt).toBe("2026-12-11T09:05:28.000Z");
    const [plain] = evaluateClosedMonth({ id: "conta-1", name: "Conta Principal", monthlyBudgetCents: 100000 }, november, "2026-11");
    expect(plain!.detail).toContain("Fonte: Meta Ads, mês fechado com dados até 30 de nov. (1 dia de atraso).");
  });
});
