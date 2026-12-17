// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@astryxdesign/core/Toast", () => ({ useToast: () => vi.fn() }));
vi.mock("@/app/actions", () => ({
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({
    ok: true as const,
    data: { alert: null, task: { code: "IN-301" } },
  })),
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
}));

import { AgentAlertsView } from "@/app/_components/workspace/AgentAlertsView";
import { CompanionPanel } from "@/app/_components/workspace/CompanionPanel";
import { presentAlert } from "@/app/_components/workspace/alertCopy";
import type { AgentAlertKind, AgentAlertListItem, CompanionSummary } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeAlert(overrides: Partial<AgentAlertListItem> = {}): AgentAlertListItem {
  return {
    id: "alerta-1",
    agent: "meta_ads",
    clientId: "cliente-1",
    adAccountId: "conta-1",
    kind: "no_spend_active",
    severity: "info",
    state: "open",
    title: "Conta ativa sem gasto recente",
    detail:
      "A conta Aurora · Meta Principal não registrou gasto nos últimos 12 dias (até 16 de dez.). " +
      "Fonte: Nekt, sincronizado em 17/12 às 01:09; dados do Meta Ads até 16 de dez. (1 dia de atraso). " +
      "Moeda presumida: BRL, porque a fonte não sincroniza a tabela de contas (adaccounts). " +
      "Confira se as campanhas estão ativas e se a conta não está pausada ou sem saldo.",
    metrics: {
      daysWithoutSpend: 12,
      monthTotalCents: 0,
      syncedAt: "2026-12-17T04:09:00.000Z",
      currencyAssumed: true,
    },
    dataAsOf: "2026-12-16",
    dedupeKey: "conta-1:no_spend_active:2026-12",
    lastNotifiedAt: new Date("2026-12-17T11:00:00.000Z"),
    createdTaskId: null,
    acknowledgedBy: null,
    createdAt: new Date("2026-12-17T11:00:00.000Z"),
    updatedAt: new Date("2026-12-17T11:00:00.000Z"),
    clientName: "Cliente Aurora",
    clientSlug: "cliente-aurora",
    accountName: "Aurora · Meta Principal",
    ...overrides,
  };
}

describe("Plain-language alerts and collapsible technical details (F-11)", () => {
  const originalMatchMedia = window.matchMedia;
  let container: HTMLElement | null = null;
  let root: Root | null = null;

  function setViewport(isPhone: boolean) {
    window.matchMedia = ((query: string) => ({
      matches: query === "(max-width: 767px)" || query === "(max-width: 1023px)" ? isPhone : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
  }

  async function mountFresh(isPhone: boolean) {
    if (root) {
      const mounted = root;
      await act(async () => mounted.unmount());
      root = null;
    }
    container?.remove();
    setViewport(isPhone);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }

  beforeEach(() => {
    setViewport(false);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      const mounted = root;
      await act(async () => mounted.unmount());
      root = null;
    }
    container?.remove();
    container = null;
    window.matchMedia = originalMatchMedia;
    vi.clearAllMocks();
  });

  it("rewrites no_spend_active in plain language and moves Nekt/adaccounts/currency jargon into technical details", () => {
    const presented = presentAlert(makeAlert());
    expect(presented.title).toBe("Conta sem gasto há 12 dias");
    expect(presented.summary).toBe("Sem gasto registrado nos últimos 12 dias (até 16 de dez.).");
    expect(presented.action).toBe(
      "Confira se as campanhas estão ativas e se a conta não está pausada ou sem saldo.",
    );

    const visibleCopy = `${presented.title} ${presented.summary} ${presented.action ?? ""}`;
    expect(visibleCopy).not.toMatch(/Nekt|adaccounts|Moeda presumida|Fonte:/i);

    const technicalText = presented.technical.join("\n");
    expect(technicalText).toContain("Nekt, sincronizado em 17/12 às 01:09");
    expect(technicalText).toContain("adaccounts");
    expect(technicalText).toContain("Moeda presumida: BRL");
  });

  it("never leaks Nekt, adaccounts, or Fonte: in visible summary/action across all 11 alert kinds", () => {
    const samples: Array<{ kind: AgentAlertKind; overrides?: Partial<AgentAlertListItem> }> = [
      {
        kind: "overspend_month",
        overrides: {
          title: "Gasto de dezembro acima da verba",
          metrics: { monthTotalCents: 120000, monthlyBudgetCents: 100000, overCents: 20000 },
        },
      },
      {
        kind: "pace_above",
        overrides: {
          title: "Ritmo de gasto acima do planejado",
          metrics: { monthTotalCents: 80000, expectedCents: 50000, diffCents: 30000 },
        },
      },
      {
        kind: "pace_below",
        overrides: {
          title: "Ritmo de gasto abaixo do planejado",
          metrics: { monthTotalCents: 20000, expectedCents: 50000, diffCents: -30000 },
        },
      },
      {
        kind: "low_balance",
        overrides: {
          title: "Saldo pode não cobrir o mês",
          metrics: { balanceCents: 10000, neededCents: 40000, remainingDays: 5 },
        },
      },
      { kind: "no_spend_active", overrides: { metrics: { daysWithoutSpend: 4 } } },
      { kind: "source_stale", overrides: { title: "Dados atrasados — Aurora", dataAsOf: null } },
      { kind: "source_failed", overrides: { title: "Fonte com falha — Aurora", dataAsOf: null } },
      {
        kind: "collection_failed",
        overrides: {
          title: "Conta sem fonte na Nekt — Aurora",
          dedupeKey: "conta-1:collection_failed:source_missing",
          dataAsOf: null,
        },
      },
      {
        kind: "collection_failed",
        overrides: {
          title: "Falha na coleta — Aurora",
          dedupeKey: "conta-1:collection_failed:2026-12",
          dataAsOf: null,
        },
      },
      { kind: "balance_unknown", overrides: { title: "Saldo não conferido — Aurora", dataAsOf: null } },
      { kind: "unsupported_currency", overrides: { title: "Conta em outra moeda — Aurora", metrics: { currency: "USD" }, dataAsOf: null } },
      { kind: "run_missed", overrides: { title: "A rotina do agente não rodou", clientId: null, adAccountId: null, dataAsOf: null } },
    ];

    for (const { kind, overrides } of samples) {
      const presented = presentAlert(makeAlert({ kind, ...overrides }));
      expect(presented.summary.length).toBeGreaterThan(0);
      expect(`${presented.summary} ${presented.action ?? ""}`).not.toMatch(/Nekt|adaccounts|Moeda presumida|Fonte:/i);
    }
  });

  it("splits legacy alerts without structured metrics into plain summary, action, and technical lines", () => {
    const presented = presentAlert(
      makeAlert({
        kind: "overspend_month",
        title: "Gasto de dezembro acima da verba",
        metrics: {},
        detail:
          "A conta Aurora gastou R$ 1.200,00 acima da verba planejada. " +
          "Fonte: Nekt, sincronizado em 17/12 às 06:00; dados do Meta Ads até 16 de dez. (1 dia de atraso). " +
          "Moeda presumida: BRL, porque a fonte não sincroniza a tabela de contas (adaccounts). " +
          "Confira as campanhas antes de aumentar a verba.",
      }),
    );

    expect(presented.summary).toBe("A conta Aurora gastou R$ 1.200,00 acima da verba planejada.");
    expect(presented.action).toBe("Confira as campanhas antes de aumentar a verba.");
    expect(`${presented.summary} ${presented.action ?? ""}`).not.toMatch(/Nekt|adaccounts|Moeda presumida|Fonte:/);
    expect(presented.technical.join("\n")).toContain("Moeda presumida: BRL");
  });

  it("renders collapsed technical details after guidance on desktop and after action buttons on phone and CompanionPanel", async () => {
    const sampleAlert = makeAlert();
    const summary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };

    await act(async () => {
      root!.render(
        createElement(AgentAlertsView, {
          alerts: [sampleAlert],
          lastRun: null,
          onBack: vi.fn(),
          onOpenClient: vi.fn(),
        }),
      );
    });

    expect(container!.textContent).toContain("Conta sem gasto há 12 dias");
    const firstCell = container!.querySelector("tbody td");
    expect(firstCell).not.toBeNull();
    const firstCellText = firstCell!.textContent ?? "";
    expect(firstCellText.indexOf("Confira se as campanhas")).toBeGreaterThan(-1);
    expect(firstCellText.indexOf("Ver detalhes técnicos")).toBeGreaterThan(
      firstCellText.indexOf("Confira se as campanhas"),
    );

    const tableTrigger = [...container!.querySelectorAll("button")].find((btn) =>
      (btn.textContent ?? "").includes("Ver detalhes técnicos"),
    );
    expect(tableTrigger).toBeDefined();
    expect(tableTrigger!.getAttribute("aria-expanded")).toBe("false");

    await act(async () => {
      tableTrigger!.click();
    });
    expect(tableTrigger!.getAttribute("aria-expanded")).toBe("true");

    await mountFresh(true);
    await act(async () => {
      root!.render(
        createElement(AgentAlertsView, {
          alerts: [sampleAlert],
          lastRun: null,
          onBack: vi.fn(),
          onOpenClient: vi.fn(),
        }),
      );
    });
    expect(container!.querySelector("table")).toBeNull();
    const phoneAction = [...container!.querySelectorAll("button")].find((btn) =>
      (btn.textContent ?? "").includes("Criar tarefa corretiva"),
    );
    const phoneTrigger = [...container!.querySelectorAll("button")].find((btn) =>
      (btn.textContent ?? "").includes("Ver detalhes técnicos"),
    );
    expect(phoneAction).toBeDefined();
    expect(phoneTrigger).toBeDefined();
    expect(phoneTrigger!.getAttribute("aria-expanded")).toBe("false");
    expect(Boolean(phoneAction!.compareDocumentPosition(phoneTrigger!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    await act(async () => {
      phoneTrigger!.click();
    });
    expect(phoneTrigger!.getAttribute("aria-expanded")).toBe("true");

    await mountFresh(false);
    await act(async () => {
      root!.render(
        createElement(CompanionPanel, {
          summary,
          alerts: [sampleAlert],
          lastRun: null,
          today: "2026-12-17",
          onOpenClient: vi.fn(),
        }),
      );
    });

    const bannerTrigger = [...container!.querySelectorAll("button")].find((btn) =>
      (btn.textContent ?? "").includes("Ver detalhes técnicos"),
    );
    const bannerAction = [...container!.querySelectorAll("button")].find((btn) =>
      (btn.textContent ?? "").includes("Criar tarefa corretiva"),
    );
    expect(bannerTrigger).toBeDefined();
    expect(bannerTrigger!.getAttribute("aria-expanded")).toBe("false");
    expect(bannerAction).toBeDefined();
    expect(Boolean(bannerAction!.compareDocumentPosition(bannerTrigger!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    await act(async () => {
      bannerTrigger!.click();
    });
    expect(bannerTrigger!.getAttribute("aria-expanded")).toBe("true");
  });
});
