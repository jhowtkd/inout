// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { StackItem } from "@astryxdesign/core/Layout";

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@astryxdesign/core/Toast", () => ({ useToast: () => vi.fn() }));
vi.mock("@/app/assistant-actions", () => ({ askAction: vi.fn(), newChatAction: vi.fn() }));
vi.mock("@/app/actions", () => ({
  createActivityTypeAction: vi.fn(async () => ({ ok: true as const })),
  reorderActivityTypesAction: vi.fn(async () => ({ ok: true as const })),
  updateActivityTypeAction: vi.fn(async () => ({ ok: true as const })),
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
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({
    ok: true as const,
    data: { alert: null, task: { code: "IN-101" } },
  })),
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  listTaskEventsAction: vi.fn(async () => ({ ok: true as const, data: { events: [] } })),
  listTaskGroupAction: vi.fn(async () => ({ ok: true as const, data: { tasks: [], hasMore: false } })),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
  getTaskAction: vi.fn(async () => ({ ok: false as const, error: "not mocked", fieldErrors: {} })),
}));

import { Workspace } from "@/app/_components/workspace/Workspace";
import { ActivityTypesShell } from "@/app/configuracoes/tipos-de-atividade/ActivityTypesShell";
import { ActivityTypesManager } from "@/app/configuracoes/tipos-de-atividade/ActivityTypesManager";
import { parseWorkspaceView } from "@/app/workspace-filter";
import { buildClientAlertSeverity } from "@/app/workspace-props";
import type { AuthUser } from "@/auth/users";
import type { ActivityType, AgentAlertListItem, ClientSummary, CompanionSummary } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function stubMatchMedia({ isCompact }: { isCompact: boolean }) {
  window.matchMedia = ((query: string) => ({
    matches: isCompact && query.includes("1279"),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

const adminUser: AuthUser = {
  id: "user-admin",
  email: "admin@agencia.example.test",
  name: "Pessoa Admin",
  avatarUrl: null,
  role: "admin",
};

const sampleClient: ClientSummary = {
  id: "client-1",
  name: "Loja Aurora",
  slug: "loja-aurora",
  channel: "meta_ads",
  healthStatus: "ok",
  slaTargetMinutes: null,
  archivedAt: null,
  createdAt: new Date("2027-01-01T12:00:00.000Z"),
  updatedAt: new Date("2027-01-01T12:00:00.000Z"),
  openTaskCount: 3,
  openRootTaskCount: 2,
  totalTaskCount: 4,
  connectedAdAccountCount: 1,
};

const sampleTypes: ActivityType[] = [
  {
    id: "type-1",
    name: "Briefing",
    area: "service",
    skipsInternalReview: false,
    isUmbrella: false,
    position: 0,
    archivedAt: null,
    createdAt: new Date("2027-01-01T12:00:00.000Z"),
    updatedAt: new Date("2027-01-01T12:00:00.000Z"),
  },
  {
    id: "type-2",
    name: "Planejamento",
    area: "traffic",
    skipsInternalReview: true,
    isUmbrella: false,
    position: 1,
    archivedAt: null,
    createdAt: new Date("2027-01-01T12:00:00.000Z"),
    updatedAt: new Date("2027-01-01T12:00:00.000Z"),
  },
];

const summary: CompanionSummary = {
  openTaskCount: 2,
  openRootTaskCount: 2,
  warnings: [],
  warningCount: 0,
};

describe("parseWorkspaceView and buildClientAlertSeverity", () => {
  it("parses view query parameter safely", () => {
    expect(parseWorkspaceView({ visao: "alertas" })).toBe("alerts");
    expect(parseWorkspaceView({ visao: "diretoria" })).toBe("director");
    expect(parseWorkspaceView({ visao: ["alertas", "diretoria"] })).toBe("alerts");
    expect(parseWorkspaceView({ visao: "desconhecida" })).toBe("today");
    expect(parseWorkspaceView({})).toBe("today");
  });

  it("picks the worst open severity per client and skips closed or accountless alerts", () => {
    const baseAlert = (overrides: Partial<AgentAlertListItem>): AgentAlertListItem => ({
      id: "a1",
      agent: "meta_ads",
      clientId: "c1",
      adAccountId: "acc1",
      kind: "no_spend_active",
      severity: "info",
      state: "open",
      title: "Aviso",
      detail: "Detalhe",
      metrics: {},
      dataAsOf: "2027-01-10",
      dedupeKey: "k1",
      lastNotifiedAt: new Date("2027-01-10T12:00:00.000Z"),
      createdTaskId: null,
      acknowledgedBy: null,
      createdAt: new Date("2027-01-10T12:00:00.000Z"),
      updatedAt: new Date("2027-01-10T12:00:00.000Z"),
      clientName: "Loja Aurora",
      clientSlug: "loja-aurora",
      accountName: "Conta 1",
      ...overrides,
    });

    expect(
      buildClientAlertSeverity([
        baseAlert({ id: "a1", clientId: "c1", severity: "info" }),
        baseAlert({ id: "a2", clientId: "c1", severity: "critical" }),
        baseAlert({ id: "a3", clientId: "c1", severity: "warning" }),
        baseAlert({ id: "a4", clientId: "c2", severity: "critical", state: "acknowledged" }),
        baseAlert({ id: "a5", clientId: null, severity: "critical" }),
      ]),
    ).toEqual({ c1: "critical" });
  });
});

describe("ActivityTypesShell and non-truncating table actions (F-05, F-06)", () => {
  let host: HTMLElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    router.push.mockReset();
    router.replace.mockReset();
    router.refresh.mockReset();
    stubMatchMedia({ isCompact: false });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
  });

  // Below 1280 px, where the menu still is the previous one; test/workspace-frame.test.ts covers the three boxes.
  it("renders Tipos de atividade inside AppShell with active selection, single heading and shell navigation", async () => {
    stubMatchMedia({ isCompact: true });
    await act(async () => {
      root!.render(
        createElement(ActivityTypesShell, {
          user: adminUser,
          types: sampleTypes,
          clients: [sampleClient],
          openTaskCount: 2,
          alertCount: 1,
          clientAlertSeverity: { [sampleClient.id]: "warning" },
          workstreams: [],
          agentRun: null,
          agentRunReadAt: new Date("2027-01-10T12:00:00.000Z"),
          initialChat: null,
          initialQuota: null,
        }),
      );
    });

    const activeNavItem = host!.querySelector('[aria-current="page"]');
    expect(activeNavItem?.textContent).toContain("Tipos de atividade");

    const backLink = [...host!.querySelectorAll("a")].find((link) => link.textContent?.includes("Voltar às tarefas"));
    expect(backLink?.getAttribute("href")).toBe("/?visao=tarefas");

    const pageHeadings = [...host!.querySelectorAll("h1, h2")].filter(
      (heading) => heading.textContent?.trim() === "Tipos de atividade",
    );
    expect(pageHeadings).toHaveLength(1);
    expect(pageHeadings[0]!.tagName).toBe("H1");

    const clickNav = async (label: string) => {
      const target = [...host!.querySelectorAll<HTMLElement>("nav button, nav a, [role='navigation'] button, [role='navigation'] a")].find(
        (element) => element.textContent?.includes(label),
      );
      expect(target, `item "${label}" na sidebar`).toBeDefined();
      await act(async () => {
        target!.click();
      });
    };

    await clickNav("Alertas do Agente");
    expect(router.push).toHaveBeenLastCalledWith("/?visao=alertas");

    await clickNav("Resumo Diretoria");
    expect(router.push).toHaveBeenLastCalledWith("/?visao=diretoria");

    await clickNav("Minhas Tarefas");
    expect(router.push).toHaveBeenLastCalledWith("/?visao=tarefas");

    await clickNav("Loja Aurora");
    expect(router.push).toHaveBeenLastCalledWith("/?cliente=loja-aurora");
  });

  it("wraps Subir, Descer, Editar and Arquivar in static StackItems on desktop table", async () => {
    await act(async () => {
      root!.render(createElement(StackItem, { size: "static" }, "ref"));
    });
    const staticClass = host!.querySelector("div")?.className;
    expect(staticClass).toBeTruthy();

    await act(async () => {
      root!.render(createElement(ActivityTypesManager, { types: sampleTypes }));
    });

    const table = host!.querySelector("table");
    expect(table).not.toBeNull();
    for (const label of ["Subir", "Descer", "Editar", "Arquivar"]) {
      const buttons = [...table!.querySelectorAll("button")].filter((button) => button.textContent?.trim() === label);
      expect(buttons.length).toBeGreaterThan(0);
      for (const button of buttons) {
        expect(button.parentElement?.className).toBe(staticClass);
      }
    }
  });

  it("honors initialView on Workspace when returning from shell links", async () => {
    await act(async () => {
      root!.render(
        createElement(Workspace, {
          user: adminUser,
          clients: [sampleClient],
          tasks: [],
          summary,
          activityTypes: sampleTypes,
          workstreams: [],
          filter: { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null },
          pageClientSlug: null,
          initialView: "director",
        }),
      );
    });
    expect(host!.textContent).toContain("Resumo Executivo · Diretoria");

    await act(async () => root!.unmount());
    root = createRoot(host!);
    await act(async () => {
      root!.render(
        createElement(Workspace, {
          user: adminUser,
          clients: [sampleClient],
          tasks: [],
          summary,
          activityTypes: sampleTypes,
          workstreams: [],
          filter: { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null },
          pageClientSlug: null,
          initialView: "alerts",
        }),
      );
    });
    expect(host!.textContent).toContain("Alertas Preventivos do Agente");
  });
});
