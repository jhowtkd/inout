// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const hoisted = vi.hoisted(() => ({
  listDeadlineWarningsAction: vi.fn(),
}));

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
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
  listDeadlineWarningsAction: (...args: unknown[]) => hoisted.listDeadlineWarningsAction(...(args as [])),
  getTaskAction: vi.fn(async () => ({ ok: false as const, error: "not mocked", fieldErrors: {} })),
}));

import { CompanionPanel } from "@/app/_components/workspace/CompanionPanel";
import { Workspace } from "@/app/_components/workspace/Workspace";
import type { AuthUser } from "@/auth/users";
import type {
  AgentAlertListItem,
  ClientSummary,
  CompanionDeadlineWarning,
  CompanionSummary,
  DeadlineWarningsPage,
} from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const user: AuthUser = {
  id: "user-ficticio",
  email: "equipe@agencia.example.test",
  name: "Equipe Fictícia",
  avatarUrl: null,
  role: "member",
};

const client: ClientSummary = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Cliente Aurora",
  slug: "cliente-aurora",
  channel: "meta_ads",
  healthStatus: "ok",
  slaTargetMinutes: null,
  archivedAt: null,
  createdAt: new Date("2026-12-10T12:00:00.000Z"),
  updatedAt: new Date("2026-12-10T12:00:00.000Z"),
  openTaskCount: 0,
  totalTaskCount: 0,
  connectedAdAccountCount: 1,
};

function makeAlert(id: string): AgentAlertListItem {
  return {
    id,
    agent: "meta_ads",
    clientId: client.id,
    adAccountId: "conta-aurora",
    kind: "overspend_month",
    severity: "critical",
    state: "open",
    title: `Alerta ${id}`,
    detail: "Detalhe sintético do alerta.",
    metrics: {},
    dataAsOf: "2026-12-16",
    dedupeKey: `conta-aurora:${id}`,
    lastNotifiedAt: new Date("2026-12-17T12:00:00.000Z"),
    createdTaskId: null,
    acknowledgedBy: null,
    createdAt: new Date("2026-12-17T12:00:00.000Z"),
    updatedAt: new Date("2026-12-17T12:00:00.000Z"),
    clientName: client.name,
    clientSlug: client.slug,
    accountName: "Aurora · Meta",
  };
}

function makeWarning(index: number, state: "overdue" | "today" = "overdue"): CompanionDeadlineWarning {
  return {
    id: `w-${index}`,
    code: `IN-${100 + index}`,
    title: `Tarefa prazo ${index}`,
    clientName: client.name,
    dueAt: new Date("2026-12-14T15:00:00.000Z"),
    state,
  };
}

describe("Paginated agent notices and clarified assistant trigger (F-10, F-12)", () => {
  const originalMatchMedia = window.matchMedia;
  let container: HTMLElement | null = null;
  let root: Root | null = null;

  function setCompact(compact: boolean) {
    window.matchMedia = ((query: string) => ({
      matches: query === "(max-width: 1023px)" ? compact : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
  }

  function clickButton(scope: ParentNode, match: string | RegExp) {
    const button = [...scope.querySelectorAll("button")].find((el) => {
      const text = (el.textContent ?? "").trim();
      return typeof match === "string" ? text === match : match.test(text);
    });
    expect(button, `button matching ${String(match)}`).toBeDefined();
    button!.click();
  }

  beforeEach(() => {
    setCompact(false);
    hoisted.listDeadlineWarningsAction.mockReset();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ overview: null })));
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
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("shows Assistente header button with aligned combined badge and accessible label (F-12)", async () => {
    setCompact(true);
    const bigSummary: CompanionSummary = {
      openTaskCount: 400,
      openRootTaskCount: 250,
      warnings: [makeWarning(1), makeWarning(2), makeWarning(3)],
      warningCount: 344,
    };

    await act(async () => {
      root!.render(
        createElement(Workspace, {
          user,
          clients: [client],
          tasks: [],
          summary: bigSummary,
          activityTypes: [],
          workstreams: [],
          alerts: [makeAlert("a1"), makeAlert("a2")],
          filter: { clientSlug: null, status: null, workstreamId: null, search: "" },
          pageClientSlug: null,
        }),
      );
    });

    const trigger = [...container!.querySelectorAll("button")].find((button) =>
      button.hasAttribute("aria-expanded") && (button.textContent ?? "").includes("Assistente"),
    );
    expect(trigger).toBeDefined();
    expect(trigger!.textContent).toContain("346");
    expect(trigger!.getAttribute("aria-label")).toBe(
      "Abrir assistente (346 avisos: 2 alertas de mídia e 344 prazos apertados)",
    );

    const zeroSummary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };
    await act(async () => {
      root!.render(
        createElement(Workspace, {
          user,
          clients: [client],
          tasks: [],
          summary: zeroSummary,
          activityTypes: [],
          workstreams: [],
          alerts: [],
          filter: { clientSlug: null, status: null, workstreamId: null, search: "" },
          pageClientSlug: null,
        }),
      );
    });

    const emptyTrigger = [...container!.querySelectorAll("button")].find((button) =>
      button.hasAttribute("aria-expanded") && (button.textContent ?? "").includes("Assistente"),
    );
    expect(emptyTrigger).toBeDefined();
    expect(emptyTrigger!.getAttribute("aria-label")).toBe("Abrir assistente");
    expect((emptyTrigger!.textContent ?? "").trim()).toBe("Assistente");
  });

  it("paginates remaining deadline warnings on click, deduplicates, and supports Mostrar menos (F-10)", async () => {
    const summary: CompanionSummary = {
      openTaskCount: 10,
      warnings: [makeWarning(1), makeWarning(2), makeWarning(3)],
      warningCount: 344,
    };

    await act(async () => {
      root!.render(
        createElement(CompanionPanel, {
          summary,
          alerts: [makeAlert("a1"), makeAlert("a2")],
          lastRun: null,
          today: "2026-12-17",
          onOpenClient: vi.fn(),
        }),
      );
    });

    expect(container!.textContent).toContain("2 alertas de mídia · 344 prazos apertados");
    expect(container!.textContent).toContain("Ver mais (341 tarefas restantes)");

    hoisted.listDeadlineWarningsAction.mockResolvedValueOnce({
      ok: true,
      data: {
        warnings: [makeWarning(3), makeWarning(4), makeWarning(5)],
        total: 5,
        hasMore: false,
      },
    });

    await act(async () => {
      clickButton(container!, /^Ver mais/);
    });

    expect(hoisted.listDeadlineWarningsAction).toHaveBeenCalledWith({
      filter: "all",
      limit: 20,
      offset: 3,
    });
    expect(container!.textContent).toContain("IN-104");
    expect(container!.textContent).toContain("IN-105");
    expect((container!.textContent ?? "").match(/IN-103/g)).toHaveLength(1);
    expect(container!.textContent).toContain("Mostrar menos");

    await act(async () => {
      clickButton(container!, "Mostrar menos");
    });
    expect(container!.textContent).not.toContain("IN-104");
    expect(container!.textContent).toContain("Ver mais (341 tarefas restantes)");
  });

  it("filters warnings, discards stale responses when switching filters, and avoids false quiet state", async () => {
    const summary: CompanionSummary = {
      openTaskCount: 10,
      warnings: [makeWarning(1), makeWarning(2), makeWarning(3)],
      warningCount: 5,
    };

    const staleOverdue = Promise.withResolvers<{ ok: true; data: DeadlineWarningsPage }>();
    const todayEmpty = Promise.withResolvers<{ ok: true; data: DeadlineWarningsPage }>();
    hoisted.listDeadlineWarningsAction
      .mockReturnValueOnce(staleOverdue.promise)
      .mockReturnValueOnce(todayEmpty.promise);

    await act(async () => {
      root!.render(
        createElement(CompanionPanel, {
          summary,
          alerts: [],
          lastRun: null,
          today: "2026-12-17",
          onOpenClient: vi.fn(),
        }),
      );
    });

    await act(async () => {
      clickButton(container!, "Atrasadas");
      clickButton(container!, "Urgentes hoje");
    });

    expect(hoisted.listDeadlineWarningsAction).toHaveBeenNthCalledWith(1, {
      filter: "overdue",
      limit: 20,
      offset: 0,
    });
    expect(hoisted.listDeadlineWarningsAction).toHaveBeenNthCalledWith(2, {
      filter: "today",
      limit: 20,
      offset: 0,
    });

    await act(async () => {
      staleOverdue.resolve({
        ok: true,
        data: { warnings: [makeWarning(99, "overdue")], total: 1, hasMore: false },
      });
    });
    expect(container!.textContent).not.toContain("IN-199");

    await act(async () => {
      todayEmpty.resolve({
        ok: true,
        data: { warnings: [], total: 0, hasMore: false },
      });
    });
    expect(container!.textContent).toContain("Nenhuma tarefa neste filtro.");
    expect(container!.textContent).not.toContain("Tudo dentro do planejado");
    expect(container!.textContent).not.toContain("O agente ainda não rodou");
  });

  it("shows an error state and recovers on retry when listDeadlineWarningsAction fails", async () => {
    const summary: CompanionSummary = {
      openTaskCount: 5,
      warnings: [makeWarning(1), makeWarning(2), makeWarning(3)],
      warningCount: 4,
    };

    hoisted.listDeadlineWarningsAction
      .mockResolvedValueOnce({ ok: false, error: "Falha temporária", fieldErrors: {} })
      .mockResolvedValueOnce({
        ok: true,
        data: { warnings: [makeWarning(4)], total: 4, hasMore: false },
      });

    await act(async () => {
      root!.render(
        createElement(CompanionPanel, {
          summary,
          alerts: [],
          lastRun: null,
          today: "2026-12-17",
          onOpenClient: vi.fn(),
        }),
      );
    });

    await act(async () => {
      clickButton(container!, /^Ver mais/);
    });
    expect(container!.textContent).toContain("Não foi possível carregar os prazos. Tente de novo.");

    await act(async () => {
      clickButton(container!, "Tentar de novo");
    });
    expect(container!.textContent).not.toContain("Não foi possível carregar os prazos.");
    expect(container!.textContent).toContain("IN-104");
  });
});
