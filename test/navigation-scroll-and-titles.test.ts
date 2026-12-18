// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
const showToast = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@astryxdesign/core/Toast", () => ({ useToast: () => showToast }));
vi.mock("@/app/assistant-actions", () => ({ askAction: vi.fn(), newChatAction: vi.fn() }));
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

import { CompanionPanel } from "@/app/_components/workspace/CompanionPanel";
import { Workspace } from "@/app/_components/workspace/Workspace";
import type { useOverview } from "@/app/_components/workspace/useOverview";
import { ActivityTypesManager } from "@/app/configuracoes/tipos-de-atividade/ActivityTypesManager";
import type { AuthUser } from "@/auth/users";
import type { ClientSummary, CompanionSummary } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function stubMatchMedia(isCompact = false) {
  window.matchMedia = ((query: string) => ({
    matches: isCompact && (query.includes("1023") || query.includes("767")),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

const sampleUser: AuthUser = {
  id: "user-1",
  email: "equipe@agencia.example.test",
  name: "Pessoa Teste",
  avatarUrl: null,
  role: "admin",
};

const lojaAurora: ClientSummary = {
  id: "client-1",
  name: "Loja Aurora",
  slug: "loja-aurora",
  channel: "meta_ads",
  healthStatus: "ok",
  slaTargetMinutes: null,
  archivedAt: null,
  createdAt: new Date("2027-01-10T12:00:00.000Z"),
  updatedAt: new Date("2027-01-10T12:00:00.000Z"),
  openTaskCount: 1,
  openRootTaskCount: 1,
  totalTaskCount: 1,
  connectedAdAccountCount: 0,
};

const summary: CompanionSummary = {
  openTaskCount: 1,
  openRootTaskCount: 1,
  warnings: [],
  warningCount: 0,
};

describe("Navigation scroll reset and heading/title hierarchy (F-07, F-22)", () => {
  let host: HTMLElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    router.replace.mockReset();
    router.refresh.mockReset();
    showToast.mockReset();
    document.title = "Inout";
    stubMatchMedia(false);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          overview: {
            generatedAt: new Date("2027-01-10T12:00:00.000Z"),
            answer: "# Prazos\nTudo em dia",
          },
        }),
      ),
    );
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    if (root) {
      await act(async () => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
  });

  it("sets H1 + document.title and resets LayoutContent scroll on view and client switches", async () => {
    const renderWorkspace = async (clientSlug: string | null) => {
      await act(async () => {
        root!.render(
          createElement(Workspace, {
            user: sampleUser,
            clients: [lojaAurora],
            tasks: [],
            summary,
            activityTypes: [],
            workstreams: [],
            filter: { clientSlug, status: null, workstreamId: null, search: "" },
            pageClientSlug: clientSlug,
          }),
        );
      });
    };

    await renderWorkspace(null);

    const h1s = host!.querySelectorAll("h1");
    expect(h1s).toHaveLength(1);
    expect(h1s[0]!.textContent?.trim()).toBe("Minhas Tarefas");
    expect(document.title).toBe("Minhas Tarefas · Inout");

    const outerMain = host!.querySelector<HTMLElement>('[role="main"]');
    const scrollContainer = outerMain?.querySelector<HTMLElement>(".astryx-layout-content") ?? null;
    expect(outerMain).not.toBeNull();
    expect(scrollContainer).not.toBeNull();
    const scrollToSpy = vi.fn();
    scrollContainer!.scrollTo = scrollToSpy;

    const clickNavItem = async (label: string) => {
      const btn = [...host!.querySelectorAll<HTMLElement>("button")].find((element) =>
        element.textContent?.includes(label),
      );
      expect(btn, `botão "${label}"`).toBeDefined();
      await act(async () => {
        btn!.click();
      });
    };

    scrollContainer!.scrollTop = 900;
    outerMain!.scrollTop = 120;
    await clickNavItem("Resumo Diretoria");
    expect(scrollContainer!.scrollTop).toBe(0);
    expect(outerMain!.scrollTop).toBe(0);
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0 });
    expect(host!.querySelector("h1")?.textContent?.trim()).toBe("Resumo Executivo · Diretoria");
    expect(document.title).toBe("Resumo Executivo · Diretoria · Inout");

    scrollContainer!.scrollTop = 750;
    await clickNavItem("Alertas do Agente");
    expect(scrollContainer!.scrollTop).toBe(0);
    expect(host!.querySelector("h1")?.textContent?.trim()).toBe("Alertas Preventivos do Agente");
    expect(document.title).toBe("Alertas Preventivos do Agente · Inout");

    scrollContainer!.scrollTop = 600;
    await clickNavItem("Loja Aurora");
    await renderWorkspace(lojaAurora.slug);
    expect(scrollContainer!.scrollTop).toBe(0);
    expect(host!.querySelector("h1")?.textContent?.trim()).toBe("Loja Aurora");
    expect(document.title).toBe("Loja Aurora · Inout");

    scrollContainer!.scrollTop = 450;
    await renderWorkspace(null);
    expect(scrollContainer!.scrollTop).toBe(0);
    expect(host!.querySelector("h1")?.textContent?.trim()).toBe("Minhas Tarefas");
    expect(document.title).toBe("Minhas Tarefas · Inout");
  });

  it("keeps sequential H2 -> H3 -> H4 levels inside CompanionPanel without skipping levels", async () => {
    const overview: ReturnType<typeof useOverview> = {
      snapshot: {
        generatedAt: new Date("2027-01-10T12:00:00.000Z"),
        answer: "# Prazos\nNenhum atraso.",
      },
      busy: false,
      error: null,
      refresh: vi.fn(async () => {}),
    };

    await act(async () => {
      root!.render(
        createElement(CompanionPanel, {
          overview,
          summary,
          alerts: [],
          lastRun: null,
          today: "2027-01-10",
          onOpenClient: () => undefined,
        }),
      );
    });

    expect(host!.querySelector("h1")).toBeNull();
    expect(host!.querySelector("h2")?.textContent?.trim()).toBe("Seu Agente Pessoal");
    expect(host!.querySelector("h3")?.textContent?.trim()).toBe("Resumo do dia");
    expect([...host!.querySelectorAll("h4")].some((h) => h.textContent?.trim() === "Prazos")).toBe(true);
  });

  it("uses a single H1 in ActivityTypesManager", async () => {
    await act(async () => {
      root!.render(createElement(ActivityTypesManager, { types: [] }));
    });
    const h1s = host!.querySelectorAll("h1");
    expect(h1s).toHaveLength(1);
    expect(h1s[0]!.textContent?.trim()).toBe("Tipos de atividade");
  });
});
