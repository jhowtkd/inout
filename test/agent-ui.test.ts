// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

const hoisted = vi.hoisted(() => ({
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({
    ok: true as const,
    data: { alert: null, task: { code: "IN-101" } },
  })),
}));
vi.mock("@/app/actions", () => ({
  createTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createClientAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateClientAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteClientAction: vi.fn(async () => ({ ok: true as const, data: null })),
  setClientArchivedAction: vi.fn(async () => ({ ok: true as const, data: null })),
  logoutAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createSubtaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateSubtaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteSubtaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  setTaskStatusAction: vi.fn(async () => ({ ok: true as const, data: null })),
  setTaskPriorityAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createAdAccountAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateAdAccountAction: vi.fn(async () => ({ ok: true as const, data: null })),
  setAdAccountActiveAction: vi.fn(async () => ({ ok: true as const, data: null })),
  acknowledgeAlertAction: hoisted.acknowledgeAlertAction,
  createCorrectiveTaskAction: hoisted.createCorrectiveTaskAction,
}));

import { AgentAlertsView } from "@/app/_components/workspace/AgentAlertsView";
import { AppSideNav } from "@/app/_components/workspace/AppSideNav";
import { CompanionPanel } from "@/app/_components/workspace/CompanionPanel";
import type { AuthUser } from "@/auth/users";
import type { AgentAlertListItem, AgentRun, ClientSummary, CompanionSummary } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

const SUMMARY: CompanionSummary = { openTaskCount: 2, warnings: [], warningCount: 0 };

function alert(overrides: Partial<AgentAlertListItem> = {}): AgentAlertListItem {
  return {
    id: "alerta-1",
    agent: "meta_ads",
    clientId: "cliente-1",
    adAccountId: "conta-1",
    kind: "overspend_month",
    severity: "critical",
    state: "open",
    title: "Gasto de dezembro acima da verba",
    detail: "A conta Aurora gastou R$ 600,00. Fonte: Meta Ads, dados até 9 de dez.",
    metrics: {},
    dataAsOf: "2026-12-09",
    dedupeKey: "conta-1:overspend_month:2026-12",
    lastNotifiedAt: new Date("2026-12-10T12:00:00.000Z"),
    createdTaskId: null,
    acknowledgedBy: null,
    createdAt: new Date("2026-12-10T12:00:00.000Z"),
    updatedAt: new Date("2026-12-10T12:00:00.000Z"),
    clientName: "Padaria Aurora",
    clientSlug: "padaria-aurora",
    accountName: "Aurora · Meta Principal",
    ...overrides,
  };
}

function run(overrides: Partial<AgentRun> = {}): AgentRun {
  const startedAt = new Date(Date.now() - 10 * 60 * 1000);
  return {
    id: "rodada-1",
    agent: "meta_ads",
    startedAt,
    finishedAt: startedAt,
    status: "ok",
    trigger: "scheduled",
    accountsRead: 1,
    alertsOpened: 1,
    error: null,
    ...overrides,
  };
}

function client(overrides: Partial<ClientSummary> = {}): ClientSummary {
  return {
    id: "cliente-1",
    name: "Padaria Aurora",
    slug: "padaria-aurora",
    channel: "meta_ads",
    healthStatus: "ok",
    slaTargetMinutes: null,
    archivedAt: null,
    createdAt: new Date("2026-12-01T12:00:00.000Z"),
    updatedAt: new Date("2026-12-01T12:00:00.000Z"),
    openTaskCount: 2,
    totalTaskCount: 3,
    ...overrides,
  };
}

const USER: AuthUser = { id: "user-1", email: "equipe@agencia.example.test", name: "Equipe", avatarUrl: null };

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  vi.clearAllMocks();
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  host?.remove();
  root = null;
  host = null;
});

function click(label: string) {
  const button = [...host!.querySelectorAll("button")].find((element) => element.textContent === label);
  expect(button, `botão "${label}"`).toBeDefined();
  button!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

describe("CompanionPanel", () => {
  it("shows open alerts with one row of actions each, and the online round age", async () => {
    await act(async () => {
      root!.render(
        createElement(CompanionPanel, {
          summary: SUMMARY,
          alerts: [alert(), alert({ id: "alerta-2", severity: "info", kind: "no_spend_active", title: "Conta ativa sem gasto recente" })],
          lastRun: run(),
          today: "2026-12-10",
          onOpenClient: () => undefined,
        }),
      );
    });
    const text = host!.textContent ?? "";
    expect(text).toContain("Gasto de dezembro acima da verba");
    expect(text).toContain("Conta ativa sem gasto recente");
    expect(text).toContain("Fonte: Meta Ads, dados até 9 de dez.");
    expect(text).toContain("Online · rodada há");
    expect(text).toContain("Conversa com o agente em breve");
    expect(text).not.toContain("Desconectado");
    expect(text).not.toContain("Conecte Meta Ads no próximo passo");
    expect(host!.querySelectorAll("button").length).toBeGreaterThan(0);
  });

  it("marks an alert as seen through its banner action", async () => {
    await act(async () => {
      root!.render(
        createElement(CompanionPanel, { summary: SUMMARY, alerts: [alert()], lastRun: run(), today: "2026-12-10", onOpenClient: () => undefined }),
      );
    });
    await act(async () => {
      click("Marcar como visto");
    });
    expect(hoisted.acknowledgeAlertAction).toHaveBeenCalledWith("alerta-1");
  });

  it("files the corrective task through its banner action", async () => {
    await act(async () => {
      root!.render(
        createElement(CompanionPanel, { summary: SUMMARY, alerts: [alert()], lastRun: run(), today: "2026-12-10", onOpenClient: () => undefined }),
      );
    });
    await act(async () => {
      click("Criar tarefa corretiva");
    });
    expect(hoisted.createCorrectiveTaskAction).toHaveBeenCalledWith("alerta-1");
  });

  it("reflects a collection failure and a missing round in the status", async () => {
    await act(async () => {
      root!.render(
        createElement(CompanionPanel, {
          summary: SUMMARY,
          alerts: [alert({ kind: "collection_failed", severity: "warning", title: "Falha na coleta — Aurora" })],
          lastRun: run({ status: "failed", error: "Token do Meta Ads não configurado." }),
          today: "2026-12-10",
          onOpenClient: () => undefined,
        }),
      );
    });
    expect(host!.textContent).toContain("Falha na coleta");

    await act(async () => {
      root!.render(
        createElement(CompanionPanel, { summary: SUMMARY, alerts: [], lastRun: null, today: "2026-12-10", onOpenClient: () => undefined }),
      );
    });
    expect(host!.textContent).toContain("Nunca rodou");
    expect(host!.textContent).toContain("O agente ainda não rodou");
  });
});

describe("AgentAlertsView", () => {
  const props = {
    lastRun: run(),
    onBack: () => undefined,
    onOpenClient: () => undefined,
  };

  it("lists open alerts with severity, client, source and data date, and the same actions", async () => {
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [alert()] }));
    });
    const text = host!.textContent ?? "";
    expect(text).toContain("Gasto de dezembro acima da verba");
    expect(text).toContain("Padaria Aurora");
    expect(text).toContain("Aurora · Meta Principal");
    expect(text).toContain("Meta Ads · 9 de dez.");
    expect(text).toContain("Criar tarefa corretiva");
    expect(text).toContain("Marcar como visto");
    expect(text).toContain("Abrir conta");
  });

  it("shows only open alerts by default and reveals the rest through Mostrar todos", async () => {
    await act(async () => {
      root!.render(
        createElement(AgentAlertsView, {
          ...props,
          alerts: [alert({ id: "visto-1", state: "acknowledged", title: "Ritmo abaixo do planejado" })],
        }),
      );
    });
    expect(host!.textContent).toContain("Nenhum aviso neste estado");
    await act(async () => {
      click("Mostrar todos");
    });
    expect(host!.textContent).toContain("Ritmo abaixo do planejado");
  });

  it("explains the quiet states: all clear with the latest round, or never ran", async () => {
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [] }));
    });
    expect(host!.textContent).toContain("Tudo dentro do planejado");
    expect(host!.textContent).toContain("Última rodada");

    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [], lastRun: null }));
    });
    expect(host!.textContent).toContain("O agente ainda não rodou");
  });
});

describe("agent counts in the side navigation", () => {
  function sideNavHtml(alertCount: number, severity: AgentAlertListItem["severity"] | null) {
    return renderToStaticMarkup(
      createElement(AppSideNav, {
        user: USER,
        clients: [client()],
        openTaskCount: 2,
        alertCount,
        clientAlertSeverity: severity ? { "cliente-1": severity } : {},
        navView: "tasks",
        selectedSlug: null,
        onNavigate: () => undefined,
        onSelectClient: () => undefined,
        onCreateClient: () => undefined,
      }),
    );
  }

  it("counts open alerts and paints the client dot with the worst severity", () => {
    const html = sideNavHtml(3, "critical");
    expect(html).toContain("Alertas do Agente");
    expect(html).toContain(">3</span>");
    expect(html).toContain('aria-label="Alerta Crítico do agente"');
    expect(html).not.toContain("Saúde: Saudável");
  });

  it("keeps the stored health dot without open alerts", () => {
    const html = sideNavHtml(0, null);
    expect(html).toContain('aria-label="Saúde: Saudável"');
  });
});
