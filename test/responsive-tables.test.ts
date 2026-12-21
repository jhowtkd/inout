// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

const router = { refresh: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@astryxdesign/core/Toast", () => ({ useToast: () => vi.fn() }));
vi.mock("@/app/actions", () => ({
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({
    ok: true as const,
    data: { alert: null, task: { code: "IN-201" } },
  })),
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  createActivityTypeAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateActivityTypeAction: vi.fn(async () => ({ ok: true as const, data: null })),
  reorderActivityTypesAction: vi.fn(async () => ({ ok: true as const, data: null })),
}));

import { AgentAlertsView } from "@/app/_components/workspace/AgentAlertsView";
import { DESKTOP_COMPANION_WIDTH } from "@/app/_components/workspace/useDesktopCompanion";
import { DirectorSummary } from "@/app/_components/workspace/DirectorSummary";
import { ActivityTypesManager } from "@/app/configuracoes/tipos-de-atividade/ActivityTypesManager";
import type { ActivityType, AgentAlertListItem, ClientSummary, DirectorSummaryData } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createAlert(overrides: Partial<AgentAlertListItem> = {}): AgentAlertListItem {
  return {
    id: "alerta-1",
    agent: "meta_ads",
    clientId: "cliente-1",
    adAccountId: "conta-1",
    kind: "overspend_month",
    severity: "critical",
    state: "open",
    title: "Gasto acima do planejado",
    detail: "A conta gastou acima do limite mensal previsto.",
    metrics: {},
    dataAsOf: "2027-01-09",
    dedupeKey: "conta-1:overspend_month:2027-01",
    lastNotifiedAt: new Date("2027-01-10T12:00:00.000Z"),
    createdTaskId: null,
    acknowledgedBy: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    clientName: "Cliente Aurora",
    clientSlug: "cliente-aurora",
    accountName: "Aurora · Meta Principal",
    ...overrides,
  };
}

function createClient(overrides: Partial<ClientSummary> = {}): ClientSummary {
  return {
    id: "cliente-1",
    name: "Cliente Aurora",
    slug: "cliente-aurora",
    channel: "meta_ads",
    healthStatus: "warning",
    slaTargetMinutes: 120,
    archivedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    openTaskCount: 1200,
    totalTaskCount: 1500,
    connectedAdAccountCount: 2,
    ...overrides,
  };
}

function createActivityType(overrides: Partial<ActivityType> = {}): ActivityType {
  return {
    id: "tipo-1",
    name: "Planejamento de Mídia",
    area: "traffic",
    skipsInternalReview: true,
    isUmbrella: false,
    position: 0,
    archivedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    ...overrides,
  };
}

describe("Responsive tables on desktop and phone", () => {
  const originalMatchMedia = window.matchMedia;
  let container: HTMLElement | null = null;
  let root: Root | null = null;
  // Inner width of the area the panels leave to the content (audit #78): with the agent open
  // at 768 px the alerts table had 458 px, and the director table 443 px at 768 / 597 px at 1280.
  let containerWidth: number | null = null;

  class FakeResizeObserver {
    constructor(private callback: ResizeObserverCallback) {}
    observe() {
      if (containerWidth !== null) this.callback([{ contentRect: { width: containerWidth } } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    unobserve() {}
    disconnect() {}
  }

  function setViewport(isPhone: boolean) {
    window.matchMedia = ((query: string) => ({
      matches: query === "(max-width: 767px)" || query === "(max-width: 1279px)" ? isPhone : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
  }

  async function mount(element: ReactElement, isPhone: boolean): Promise<HTMLElement> {
    await unmount();
    setViewport(isPhone);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(element);
    });
    return container;
  }

  async function unmount(): Promise<void> {
    if (root) {
      const mounted = root;
      await act(async () => mounted.unmount());
      root = null;
    }
    container?.remove();
    container = null;
  }

  function clickButton(scope: ParentNode, label: string) {
    const button = [...scope.querySelectorAll("button")].find(
      (element) => (element.textContent ?? "").trim() === label,
    );
    expect(button, `button "${label}"`).toBeDefined();
    button!.click();
  }

  beforeEach(() => {
    setViewport(false);
    containerWidth = null;
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
    vi.clearAllMocks();
  });

  afterEach(async () => {
    await unmount();
    document.body.innerHTML = "";
    window.matchMedia = originalMatchMedia;
    delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  });

  describe("AgentAlertsView", () => {
    const alerts = [createAlert()];
    const view = createElement(AgentAlertsView, {
      alerts,
      lastRun: null,
      onBack: vi.fn(),
      onOpenClient: vi.fn(),
      onOpenAccount: vi.fn(),
    });

    it("renders 3 consolidated columns on desktop and preserves SSR rendering", async () => {
      const html = renderToStaticMarkup(view);
      expect(html).toContain("<table");

      const host = await mount(view, false);
      const table = host.querySelector("table");
      expect(table).not.toBeNull();
      const headers = [...table!.querySelectorAll("th")].map((th) => (th.textContent ?? "").trim());
      expect(headers).toEqual(["Aviso", "Cliente e estado", "Ações"]);
      expect(table!.textContent).toContain("Meta Ads · 9 de jan.");
      expect(table!.textContent).toContain("Aberto");
      expect(table!.textContent).toContain("Criar tarefa corretiva");
    });

    it("fits all alert columns at 1280px with the desktop agent open", async () => {
      const host = await mount(view, false);
      const table = host.querySelector("table")!;
      // Measured in Chrome: sidebar, agent, content padding and card borders.
      const available = 1280 - 260 - DESKTOP_COMPANION_WIDTH - 2 * 24 - 2;
      expect(parseFloat(table.style.minWidth)).toBeLessThanOrEqual(available);
      for (const header of table.querySelectorAll("th")) {
        expect(header.style.width).toMatch(/%$/);
        const allocated = available * parseFloat(header.style.width) / 100;
        expect(allocated, header.textContent).toBeGreaterThanOrEqual(parseFloat(header.style.minWidth));
        if (header.dataset.columnKey === "actions") {
          // Widest button in Chrome ("Criar tarefa corretiva") plus cell padding.
          expect(allocated).toBeGreaterThanOrEqual(164 + 2 * 12);
        }
      }
    });

    it("switches to the list when the container leaves less than the table minimum (458 px at 768 px viewport)", async () => {
      containerWidth = 458;
      const host = await mount(view, false);
      expect(host.querySelector("table")).toBeNull();
      const text = host.textContent ?? "";
      expect(text).toContain("Cliente Aurora");
      expect(text).toContain("Aurora · Meta Principal");
      expect(text).toContain("Aberto");
      expect(text).toContain("Criar tarefa corretiva");
      expect(text).toContain("Abrir conta");
    });

    it("keeps the table when the container fits it", async () => {
      containerWidth = 900;
      const host = await mount(view, false);
      expect(host.querySelector("table")).not.toBeNull();
    });

    it("renders a vertical list without table on phone while preserving alert info and actions", async () => {
      const host = await mount(view, true);
      expect(host.querySelector("table")).toBeNull();
      const text = host.textContent ?? "";
      expect(text).toContain("Gasto acima do planejado");
      expect(text).toContain("A conta gastou acima do limite mensal previsto.");
      expect(text).toContain("Cliente Aurora");
      expect(text).toContain("Aurora · Meta Principal");
      expect(text).toContain("Meta Ads · 9 de jan.");
      expect(text).toContain("Aberto");
      expect(text).toContain("Criar tarefa corretiva");
      expect(text).toContain("Marcar como visto");
      expect(text).toContain("Abrir conta");
    });
  });

  describe("DirectorSummary", () => {
    const plain = (value: string) => value.replaceAll("\u00a0", " ");
    const clients = [
      createClient(),
      createClient({
        id: "cliente-2",
        name: "Cliente Brisa",
        slug: "cliente-brisa",
        channel: "google_ads",
        healthStatus: "ok",
        slaTargetMinutes: null,
        openTaskCount: 5,
        totalTaskCount: 10,
        connectedAdAccountCount: 0,
      }),
    ];
    const director: DirectorSummaryData = {
      month: "2026-12",
      through: "2026-12-17",
      elapsedDays: 17,
      monthDays: 31,
      accounts: [
        {
          accountId: "conta-1",
          accountName: "Conta principal",
          clientId: "cliente-1",
          clientName: "Cliente Aurora",
          clientSlug: "cliente-aurora",
          platform: "meta",
          spendCents: 1_475_600,
          asOf: "2026-12-17",
          budgetCents: 2_100_000,
          expectedCents: 1_151_613,
          paceTolerancePct: 10,
          paceMinDiffCents: 20_000,
        },
        {
          accountId: "conta-2",
          accountName: "Reserva",
          clientId: "cliente-2",
          clientName: "Cliente Brisa",
          clientSlug: "cliente-brisa",
          platform: "meta",
          spendCents: null,
          asOf: null,
          budgetCents: null,
          expectedCents: null,
          paceTolerancePct: 10,
          paceMinDiffCents: 20_000,
        },
      ],
    };
    const summaryView = createElement(DirectorSummary, { clients, director, onBack: vi.fn() });

    it("renders the 5-column accounts table with a total row on desktop", async () => {
      const host = await mount(summaryView, false);
      const table = host.querySelector("table");
      expect(table).not.toBeNull();
      const headers = [...table!.querySelectorAll("thead th")].map((th) => (th.textContent ?? "").trim());
      expect(headers).toEqual(["Cliente", "Gasto até 17/12", "Verba mensal", "Ritmo (marca: esperado)", "Situação"]);
      const text = plain(table!.textContent ?? "");
      expect(text).toContain("Cliente Aurora");
      expect(text).toContain("Conta principal");
      expect(text).toContain("R$ 14.756,00");
      expect(text).toContain("R$ 21.000,00");
      expect(text).toContain("R$ 3.239,87 acima");
      expect(text).toContain("Sem dados");
      expect(text).not.toMatch(/Sem verba|Verba a definir/);
      const rows = [...table!.querySelectorAll("tbody tr")].map((tr) =>
        [...tr.querySelectorAll("td, th")].map((cell) => plain(cell.textContent ?? "")),
      );
      expect(rows[0]![1]).toBe("R$ 14.756,00Último registro: 17/12");
      expect(rows[1]!.slice(1, 3)).toEqual(["Sem dadosNenhum registro até 17/12", "Orçamento não informado"]);
      const footer = table!.querySelector("tfoot");
      expect(footer).not.toBeNull();
      const total = plain(footer!.textContent ?? "");
      expect(total).toContain("Total");
      expect(total).toContain("R$ 14.756,00");
      expect(total).toContain("R$ 21.000,00");
      expect(total).toContain("70% da verba, 55% do mês · 1 conta com orçamento não informado");
      expect(plain(host.textContent ?? "")).toContain(
        "Dados até ontem. O dia de hoje chega parcial e nunca entra na avaliação.",
      );
    });

    it("switches to the list and total card when the container leaves less than the table minimum (597 px at 1280 px with the agent)", async () => {
      containerWidth = 597;
      const host = await mount(summaryView, false);
      expect(host.querySelector("table")).toBeNull();
      const text = plain(host.textContent ?? "");
      expect(text).toContain("Cliente Aurora");
      expect(text).toContain("R$ 3.239,87 acima");
      expect(text).toContain("Gasto R$ 14.756,00 · Verba R$ 21.000,00");
      expect(text).toContain("70% da verba, 55% do mês · 1 conta com orçamento não informado");
    });

    it("keeps the table when the container fits it", async () => {
      containerWidth = 1000;
      const host = await mount(summaryView, false);
      expect(host.querySelector("table")).not.toBeNull();
    });

    it("renders a vertical list and the total block on phone without a table", async () => {
      const host = await mount(summaryView, true);
      expect(host.querySelector("table")).toBeNull();
      const text = plain(host.textContent ?? "");
      expect(text).toContain("Cliente Aurora");
      expect(text).toContain("Conta principal");
      expect(text).toContain("R$ 14.756,00");
      expect(text).toContain("R$ 3.239,87 acima");
      expect(text).toContain("Cliente Brisa");
      expect(text).toContain("Sem dados");
      expect(text).toContain("Gasto R$ 14.756,00 · Verba R$ 21.000,00Último registro: 17/12");
      expect(text).toContain("Gasto Sem dados · Orçamento não informadoNenhum registro até 17/12");
      expect(text).not.toMatch(/Sem verba|Verba a definir/);
      expect(text).toContain("Total");
      expect(text).toContain("70% da verba, 55% do mês · 1 conta com orçamento não informado");
      expect(text).toContain("Dados até ontem. O dia de hoje chega parcial e nunca entra na avaliação.");
    });
  });

  describe("DirectorSummary: signals of different days (UX-13, UX-14)", () => {
    const account = {
      accountId: "conta-1",
      accountName: "Conta principal",
      clientId: "cliente-1",
      clientName: "Cliente Aurora",
      clientSlug: "cliente-aurora",
      platform: "meta" as const,
      expectedCents: null,
      paceTolerancePct: 10,
      paceMinDiffCents: 20_000,
    };
    const view = createElement(DirectorSummary, {
      clients: [createClient()],
      director: {
        month: "2026-12",
        through: "2026-12-19",
        elapsedDays: 19,
        monthDays: 31,
        accounts: [
          { ...account, spendCents: null, asOf: null, budgetCents: null },
          { ...account, accountId: "conta-2", spendCents: 0, asOf: "2026-12-12", budgetCents: null },
        ],
      },
      alerts: [
        createAlert({
          kind: "no_spend_active",
          severity: "info",
          metrics: { daysWithoutSpend: 17 },
          dataAsOf: "2026-12-17",
          createdAt: new Date("2026-12-18T12:00:00.000Z"),
        }),
        createAlert({ id: "alerta-2", adAccountId: "conta-2", state: "resolved" }),
      ],
      onBack: vi.fn(),
    });

    it.each([false, true])("tells no data, observed zero and the dated alert apart (phone: %s)", async (isPhone) => {
      const text = (await mount(view, isPhone)).textContent!.replaceAll("\u00a0", " ");
      expect(text).toContain("Nenhum registro até 19/12");
      expect(text).toMatch(/Sem gasto há 17 dias.*Aviso aberto em 18\/12 · dados até 17\/12/);
      expect(text).toMatch(/R\$ 0,00.*Último registro: 12\/12/);
      expect(text.match(/Aviso aberto em/g)).toHaveLength(1);
      expect(text).toContain("2 contas com orçamento não informado");
    });
  });

  describe("ActivityTypesManager", () => {
    const types: ActivityType[] = [
      createActivityType(),
      createActivityType({
        id: "tipo-2",
        name: "Criação de Anúncio",
        area: "creative",
        skipsInternalReview: false,
        isUmbrella: true,
        position: 1,
      }),
      createActivityType({
        id: "tipo-3",
        name: "Formato Legado",
        area: "service",
        position: 2,
        archivedAt: new Date("2027-01-05T12:00:00.000Z"),
      }),
    ];
    const managerView = createElement(ActivityTypesManager, { types });

    it("renders Nome first and Ações last on desktop and preserves SSR rendering", async () => {
      const html = renderToStaticMarkup(managerView);
      expect(html).toContain("<table");

      const host = await mount(managerView, false);
      const table = host.querySelector("table");
      expect(table).not.toBeNull();
      expect(table!.querySelector("th:first-child")?.textContent?.trim()).toBe("Nome");
      expect(table!.querySelector("th:last-child")?.textContent?.trim()).toBe("Ações");
    });

    it("gives Subir and Descer their full width on the wide table", async () => {
      containerWidth = 1200;
      const host = await mount(managerView, false);
      const table = host.querySelector("table")!;
      const orderHeader = [...table.querySelectorAll("th")].find((th) => th.textContent?.trim() === "Ordem");
      expect(orderHeader).toBeDefined();
      expect(parseFloat(orderHeader!.style.width)).toBeGreaterThanOrEqual(200);
    });

    it("switches to the list when the container leaves less than the catalogue minimum", async () => {
      containerWidth = 764;
      const host = await mount(managerView, false);
      expect(host.querySelector("table")).toBeNull();
      const text = host.textContent ?? "";
      expect(text).toContain("Planejamento de Mídia");
      expect(text).toContain("Subir");
      expect(text).toContain("Descer");
    });

    it("renders a vertical list on phone with reorder and edit interactions working", async () => {
      const host = await mount(managerView, true);
      expect(host.querySelector("table")).toBeNull();

      const text = host.textContent ?? "";
      expect(text).toContain("Planejamento de Mídia");
      expect(text).toContain("Tráfego · Dispensa aprovação: Sim · Guarda-chuva: Não");
      expect(text).toContain("Criação de Anúncio");
      expect(text).toContain("Criação · Dispensa aprovação: Não · Guarda-chuva: Sim");
      expect(text).toContain("Subir");
      expect(text).toContain("Descer");
      expect(text).toContain("Editar");
      expect(text).toContain("Arquivar");
      expect(text).not.toContain("Salvar ordem");

      await act(async () => {
        clickButton(host, "Descer");
      });
      expect(host.textContent).toContain("Salvar ordem");

      await act(async () => {
        clickButton(host, "Editar");
      });
      expect(document.body.textContent).toContain("Editar tipo");
    });
  });
});
