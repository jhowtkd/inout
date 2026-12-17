// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DetachedWindowAPI } from "happy-dom";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

const router = { refresh: vi.fn(), replace: vi.fn() };
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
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

import { Workspace } from "@/app/_components/workspace/Workspace";
import {
  DESKTOP_COMPANION_STORAGE_KEY,
  setDesktopCompanionOpen,
} from "@/app/_components/workspace/useDesktopCompanion";
import type { AuthUser } from "@/auth/users";
import type { AgentAlertListItem, ClientSummary, CompanionSummary } from "@/data/types";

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
  createdAt: new Date("2027-01-10T12:00:00.000Z"),
  updatedAt: new Date("2027-01-10T12:00:00.000Z"),
  openTaskCount: 0,
  totalTaskCount: 0,
  connectedAdAccountCount: 1,
};

const summary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };

const openAlert: AgentAlertListItem = {
  id: "alerta-aurora",
  agent: "meta_ads",
  clientId: client.id,
  adAccountId: "conta-aurora",
  kind: "overspend_month",
  severity: "critical",
  state: "open",
  title: "Gasto acima da verba",
  detail: "A conta gastou acima do previsto no mês.",
  metrics: {},
  dataAsOf: "2027-01-09",
  dedupeKey: "conta-aurora:overspend_month:2027-01",
  lastNotifiedAt: new Date("2027-01-10T12:00:00.000Z"),
  createdTaskId: null,
  acknowledgedBy: null,
  createdAt: new Date("2027-01-10T12:00:00.000Z"),
  updatedAt: new Date("2027-01-10T12:00:00.000Z"),
  clientName: client.name,
  clientSlug: client.slug,
  accountName: "Aurora · Meta",
};

const { happyDOM } = window as typeof window & { happyDOM: DetachedWindowAPI };
const collapseSelector = 'button[aria-label="Recolher painel do agente"]';

async function nextFrame() {
  await act(async () => {
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  });
}

function findHeaderAgentButton(scope: HTMLElement): HTMLButtonElement | undefined {
  return [...scope.querySelectorAll("button")].find(
    (button) => (button.textContent ?? "").includes("Assistente") && button.hasAttribute("aria-expanded"),
  ) as HTMLButtonElement | undefined;
}

function buildWorkspaceElement() {
  return createElement(Workspace, {
    user,
    clients: [client],
    tasks: [],
    summary,
    activityTypes: [],
    workstreams: [],
    alerts: [openAlert],
    filter: { clientSlug: null, status: null, workstreamId: null, search: "" },
    pageClientSlug: null,
  });
}

describe("Desktop collapsible Companion panel", () => {
  const originalWidth = window.innerWidth;
  const originalFetch = globalThis.fetch;
  let container: HTMLElement | null = null;
  let root: Root | null = null;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    window.localStorage.clear();
    setDesktopCompanionOpen(true);
    window.localStorage.clear();
    happyDOM.setViewport({ width: 1280 });
    fetchMock = vi.fn(async () => Response.json({ overview: null }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      const mountedRoot = root;
      await act(async () => mountedRoot.unmount());
      root = null;
    }
    container?.remove();
    container = null;
    window.localStorage.clear();
    setDesktopCompanionOpen(true);
    window.localStorage.clear();
    happyDOM.setViewport({ width: originalWidth });
    globalThis.fetch = originalFetch;
    vi.clearAllMocks();
  });

  it.each([true, false])("preserves focus on mount with desktop open=%s", async (open) => {
    if (!open) setDesktopCompanionOpen(false);
    container!.tabIndex = -1;
    container!.focus();
    await act(async () => root!.render(buildWorkspaceElement()));
    await nextFrame();

    expect(Boolean(container!.querySelector(collapseSelector))).toBe(open);
    expect(document.activeElement).toBe(container);
  });

  it("keeps focus outside the panel when crossing the compact breakpoint both ways", async () => {
    await act(async () => root!.render(buildWorkspaceElement()));
    expect(container!.querySelector(collapseSelector)).not.toBeNull();
    container!.tabIndex = -1;
    container!.focus();

    await act(async () => happyDOM.setViewport({ width: 900 }));
    await nextFrame();
    expect(container!.querySelector(collapseSelector)).toBeNull();
    expect(document.activeElement).toBe(container);

    await act(async () => happyDOM.setViewport({ width: 1280 }));
    await nextFrame();
    expect(container!.querySelector(collapseSelector)).not.toBeNull();
    expect(document.activeElement).toBe(container);
  });

  it("starts open on desktop with collapse button and hides the header trigger", async () => {
    await act(async () => {
      root!.render(buildWorkspaceElement());
    });

    expect(container!.textContent).toContain("Seu Agente Pessoal");
    expect(container!.querySelector(collapseSelector)).not.toBeNull();
    expect(findHeaderAgentButton(container!)).toBeUndefined();
  });

  it("collapses the desktop panel, persists to localStorage, shows trigger, and moves focus", async () => {
    await act(async () => {
      root!.render(buildWorkspaceElement());
    });

    const collapseButton = container!.querySelector<HTMLButtonElement>(collapseSelector);
    expect(collapseButton).not.toBeNull();

    // Synchronous: focus has to move in the click itself, not on a later frame.
    let focused: Element | null = null;
    act(() => {
      collapseButton!.click();
      focused = document.activeElement;
    });

    expect(container!.textContent).not.toContain("Seu Agente Pessoal");
    expect(window.localStorage.getItem(DESKTOP_COMPANION_STORAGE_KEY)).toBe("0");
    const triggerButton = findHeaderAgentButton(container!);
    expect(triggerButton).toBeDefined();
    expect(triggerButton!.getAttribute("aria-label")).toBe("Abrir assistente (1 aviso: 1 alerta de mídia)");
    expect(triggerButton!.textContent).toContain("1");
    expect(triggerButton!.getAttribute("aria-expanded")).toBe("false");
    expect(focused).toBe(triggerButton);
  });

  it("reopens from the header trigger, focuses the collapse button and persists 1", async () => {
    await act(async () => root!.render(buildWorkspaceElement()));
    await act(async () => container!.querySelector<HTMLButtonElement>(collapseSelector)!.click());

    const triggerButton = findHeaderAgentButton(container!)!;
    let focused: Element | null = null;
    act(() => {
      triggerButton.click();
      focused = document.activeElement;
    });

    expect(focused).toBe(container!.querySelector(collapseSelector));
    expect(container!.textContent).toContain("Seu Agente Pessoal");
    expect(window.localStorage.getItem(DESKTOP_COMPANION_STORAGE_KEY)).toBe("1");
    expect(findHeaderAgentButton(container!)).toBeUndefined();
  });

  it("never pulls focus back after the person moves on", async () => {
    await act(async () => root!.render(buildWorkspaceElement()));
    container!.tabIndex = -1;
    for (const next of [collapseSelector, null]) {
      const button = next ? container!.querySelector<HTMLButtonElement>(next)! : findHeaderAgentButton(container!)!;
      act(() => button.click());
      container!.focus();
      await nextFrame();
      expect(document.activeElement).toBe(container);
    }
  });

  it("mounts collapsed when 0 is stored and defers overview fetch until reopened", async () => {
    setDesktopCompanionOpen(false);
    expect(window.localStorage.getItem(DESKTOP_COMPANION_STORAGE_KEY)).toBe("0");

    await act(async () => {
      root!.render(buildWorkspaceElement());
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    expect(container!.textContent).not.toContain("Seu Agente Pessoal");
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/assistant/overview"),
      expect.anything(),
    );

    const triggerButton = findHeaderAgentButton(container!);
    expect(triggerButton).toBeDefined();
    await act(async () => {
      triggerButton!.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    expect(container!.textContent).toContain("Seu Agente Pessoal");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/assistant/overview"),
      expect.anything(),
    );
  });

  it("renders open on SSR even when localStorage has 0", () => {
    setDesktopCompanionOpen(false);
    const html = renderToStaticMarkup(buildWorkspaceElement());
    expect(html).toContain("Seu Agente Pessoal");
  });
});
