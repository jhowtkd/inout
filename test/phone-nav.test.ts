// @vitest-environment happy-dom
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const hoisted = vi.hoisted(() => ({ replaced: [] as string[] }));

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: (url: string) => {
      hoisted.replaced.push(url);
    },
    refresh: vi.fn(),
  }),
}));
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
  searchTasksAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  listAdAccountsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  createAdAccountAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateAdAccountAction: vi.fn(async () => ({ ok: true as const, data: null })),
  setAdAccountActiveAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createWorkstreamAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateWorkstreamAction: vi.fn(async () => ({ ok: true as const, data: null })),
}));

import { Workspace } from "@/app/_components/workspace/Workspace";
import { setDesktopCompanionOpen } from "@/app/_components/workspace/useDesktopCompanion";
import type { AuthUser } from "@/auth/users";
import type { AgentAlertListItem, ClientSummary, CompanionSummary, PriorityTaskItem } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const user: AuthUser = {
  id: "user-ficticio",
  email: "equipe@agencia.example.test",
  name: "Equipe Fictícia",
  avatarUrl: null,
  role: "member",
};

const loja: ClientSummary = {
  id: "loja-id",
  name: "Loja Aurora",
  slug: "loja-aurora",
  channel: "meta_ads",
  healthStatus: "ok",
  slaTargetMinutes: null,
  archivedAt: null,
  createdAt: new Date("2026-12-10T12:00:00.000Z"),
  updatedAt: new Date("2026-12-10T12:00:00.000Z"),
  openTaskCount: 1,
  totalTaskCount: 1,
  connectedAdAccountCount: 1,
};

const summary: CompanionSummary = { openTaskCount: 1, warnings: [], warningCount: 0 };

function alert(id: string, title: string): AgentAlertListItem {
  return {
    id,
    agent: "meta_ads",
    clientId: loja.id,
    adAccountId: "conta-aurora",
    kind: "overspend_month",
    severity: "critical",
    state: "open",
    title,
    detail: "Detalhe sintético do alerta.",
    metrics: {},
    dataAsOf: "2026-12-17",
    dedupeKey: `conta-aurora:${id}`,
    lastNotifiedAt: new Date("2026-12-18T12:00:00.000Z"),
    createdTaskId: null,
    acknowledgedBy: null,
    createdAt: new Date("2026-12-18T12:00:00.000Z"),
    updatedAt: new Date("2026-12-18T12:00:00.000Z"),
    clientName: loja.name,
    clientSlug: loja.slug,
    accountName: "Aurora · Meta",
  };
}

const priority: PriorityTaskItem = {
  kind: "task",
  score: 7,
  reasons: ["overdue", "urgent"],
  task: {
    id: "task-1",
    code: "IN-310",
    title: "Revisar criativos",
    status: "in_progress",
    priority: "urgent",
    dueAt: new Date("2026-12-17T15:00:00Z"),
    clientName: loja.name,
    clientSlug: loja.slug,
    rootCode: null,
    rootTitle: null,
  },
};

const EMPTY = { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null };

function stubViewport(phone: boolean, compact: boolean = phone) {
  window.matchMedia = ((query: string) => ({
    matches: (phone && query.includes("767")) || (compact && query.includes("1279")),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

describe("Phone layout (etapa 11)", () => {
  const originalMatchMedia = window.matchMedia;
  let host: HTMLElement | null = null;
  let root: Root | null = null;

  function workspaceElement() {
    return createElement(Workspace, {
      user,
      clients: [loja],
      tasks: [],
      summary,
      activityTypes: [],
      workstreams: [],
      alerts: [alert("a1", "Gasto acima da verba"), alert("a2", "Conta ativa sem gasto")],
      priorities: [priority],
      filter: { ...EMPTY },
      pageClientSlug: null,
    });
  }

  function buttons(scope: ParentNode = document.body): HTMLButtonElement[] {
    return [...scope.querySelectorAll<HTMLButtonElement>("button")];
  }

  function buttonWithText(match: string | RegExp, scope: ParentNode = document.body): HTMLButtonElement | undefined {
    return buttons(scope).find((button) => {
      const text = (button.textContent ?? "").trim();
      return typeof match === "string" ? text === match : match.test(text);
    });
  }

  // Each Tab renders its label twice (visible text and the hidden sizing copy), so match by inclusion
  function tab(name: string, scope: ParentNode = document.body): HTMLButtonElement | undefined {
    return buttons(scope).find((button) => (button.textContent ?? "").includes(name));
  }

  beforeEach(() => {
    hoisted.replaced.length = 0;
    setDesktopCompanionOpen(true);
    window.localStorage.clear();
    stubViewport(true);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ overview: null })));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    if (root) {
      const mounted = root;
      await act(async () => mounted.unmount());
      root = null;
    }
    host?.remove();
    host = null;
    window.localStorage.clear();
    setDesktopCompanionOpen(true);
    window.localStorage.clear();
    window.matchMedia = originalMatchMedia;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("shows the bottom tab bar and the priority cards on the first screen", async () => {
    await act(async () => {
      root!.render(workspaceElement());
    });

    expect(host!.querySelector("h1")?.textContent).toBe("Minhas Tarefas");

    // Bottom bar: Hoje, Tarefas, Alertas and Agente, with the open alert badge on Alertas
    const nav = host!.querySelector('[aria-label="Seções"]');
    expect(nav).not.toBeNull();
    const tabs = buttons(nav!);
    expect(tabs).toHaveLength(4);
    expect(tabs[0].textContent).toContain("Hoje");
    expect(tabs[1].textContent).toContain("Tarefas");
    expect(tabs[2].textContent).toContain("Alertas");
    expect(tabs[2].textContent).toContain("2");
    expect(tabs[3].textContent).toContain("Agente");
    expect(tabs[1].getAttribute("aria-current")).toBe("true");

    // On the phone the header agent button is replaced by the Agente tab
    expect(
      buttons(host!).find((button) => button.hasAttribute("aria-expanded") && (button.textContent ?? "").includes("Assistente")),
    ).toBeUndefined();

    // Quick create starts folded so the priority block stays visible
    const newTask = buttonWithText("Nova tarefa", host!);
    expect(newTask).toBeDefined();
    expect(newTask!.getAttribute("aria-expanded")).toBe("false");
    expect(host!.querySelector('input[placeholder="Nova tarefa"]')).toBeNull();

    // Priority block as cards, with the same actions
    const region = host!.querySelector('[role="region"]');
    expect(region?.textContent).toContain("Comece por aqui");
    expect(region!.querySelectorAll("li")).toHaveLength(0);
    expect(region!.querySelector('[aria-label="Abrir: IN-310 — Revisar criativos"]')).not.toBeNull();

    // Expanding quick create reveals the form
    await act(async () => newTask!.click());
    expect(newTask!.getAttribute("aria-expanded")).toBe("true");
    expect(host!.querySelector<HTMLInputElement>('input[placeholder="Nova tarefa"]')).not.toBeNull();
  });

  it("switches between tasks and alerts from the bottom bar", async () => {
    await act(async () => {
      root!.render(workspaceElement());
    });

    const nav = host!.querySelector('[aria-label="Seções"]')!;
    await act(async () => {
      tab("Alertas", nav)!.click();
    });
    expect(host!.querySelector("h1")?.textContent).toBe("Alertas Preventivos do Agente");
    expect(tab("Alertas", nav)!.getAttribute("aria-current")).toBe("true");

    await act(async () => {
      tab("Tarefas", nav)!.click();
    });
    expect(host!.querySelector("h1")?.textContent).toBe("Minhas Tarefas");
    expect(tab("Tarefas", nav)!.getAttribute("aria-current")).toBe("true");
  });

  it("opens the agent sheet from the Agente tab with only the conversation", async () => {
    await act(async () => {
      root!.render(workspaceElement());
    });

    const nav = host!.querySelector('[aria-label="Seções"]')!;
    await act(async () => {
      tab("Agente", nav)!.click();
    });
    const sheet = document.querySelector<HTMLDialogElement>("dialog");
    expect(sheet).not.toBeNull();
    expect(sheet!.querySelector("h2")?.textContent).toBe("Seu agente");
    expect(sheet!.textContent).not.toContain("Comece por");
    expect(sheet!.textContent).not.toContain("Gasto acima da verba");

    // The Agente tab stays selected while the sheet is open
    expect(tab("Agente", nav)!.getAttribute("aria-current")).toBe("true");
  });

  it("leaves the overdue list from the Tarefas tab", async () => {
    await act(async () => {
      root!.render(
        createElement(Workspace, {
          ...workspaceElement().props,
          filter: { ...EMPTY, overdue: "todas" },
          overdueList: [],
        }),
      );
    });
    expect(host!.querySelector("h1")?.textContent).toBe("Atrasadas");
    await act(async () => {
      tab("Tarefas", host!.querySelector('[aria-label="Seções"]')!)!.click();
    });
    expect(hoisted.replaced.at(-1)).toBe("/");
  });

  it("goes to the Hoje view from the bottom bar and back, writing the address", async () => {
    // A Tuesday: "terça" is the only weekday with "ç", and the title must not depend on the day the suite runs
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T12:00:00-03:00"));
    await act(async () => {
      root!.render(workspaceElement());
    });

    const nav = host!.querySelector('[aria-label="Seções"]')!;
    await act(async () => {
      tab("Hoje", nav)!.click();
    });
    expect(host!.querySelector("h1")?.textContent).toBe("Hoje, terça 22/12");
    expect(tab("Hoje", nav)!.getAttribute("aria-current")).toBe("true");
    expect(hoisted.replaced.at(-1)).toBe("/?visao=hoje");

    await act(async () => {
      tab("Tarefas", nav)!.click();
    });
    expect(host!.querySelector("h1")?.textContent).toBe("Minhas Tarefas");
    expect(hoisted.replaced.at(-1)).toBe("/");
  });

  it.each([true, false])("explains the director summary once, with the way back first (#123, phone: %s)", async (phone) => {
    stubViewport(phone);
    await act(async () => {
      root!.render(createElement(Workspace, { ...workspaceElement().props, initialView: "director" }));
    });
    expect(host!.querySelector("h1")?.textContent).toBe("Resumo Executivo · Diretoria");
    expect((host!.textContent ?? "").split("Consolidado por cliente")).toHaveLength(2);

    // "Voltar às tarefas" comes right after the header, before the indicators.
    const back = buttonWithText("Voltar às tarefas", host!)!;
    expect(back.compareDocumentPosition(host!.querySelector("dl")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => back.click());
    expect(host!.querySelector("h1")?.textContent).toBe("Minhas Tarefas");
  });

  it("opens the agent on demand at intermediate widths, with quick create folded and the desktop preference kept (UX-31)", async () => {
    stubViewport(false, true);
    setDesktopCompanionOpen(true);
    await act(async () => {
      root!.render(workspaceElement());
    });

    // No docked panel at this width: no composer outside the (closed) sheet
    expect(host!.querySelector('input[placeholder="Perguntar ao seu agente..."], textarea[placeholder="Perguntar ao seu agente..."]')).toBeNull();
    const assistente = buttons(host!).find(
      (button) => button.hasAttribute("aria-expanded") && (button.textContent ?? "").includes("Assistente"),
    )!;
    expect(assistente).toBeDefined();

    // Quick create starts folded, so the first priority stays whole above the fold
    const newTask = buttonWithText("Nova tarefa", host!)!;
    expect(newTask.getAttribute("aria-expanded")).toBe("false");
    expect(host!.querySelector('input[placeholder="Nova tarefa"]')).toBeNull();
    const region = host!.querySelector('[role="region"]');
    expect(region!.querySelector('[aria-label="Abrir: IN-310 — Revisar criativos"]')).not.toBeNull();

    // Opening the sheet does not touch the stored desktop preference
    await act(async () => assistente.click());
    const sheet = document.querySelector<HTMLDialogElement>("dialog");
    expect(sheet).not.toBeNull();
    expect(sheet!.querySelector("h2")?.textContent).toBe("Seu agente");
    expect(window.localStorage.getItem("inout:desktop-companion-open")).toBe("1");

    const close = buttons(sheet!).find((button) => button.getAttribute("aria-label") === "Fechar agente")!;
    await act(async () => close.click());
    expect(sheet!.open).toBe(false);
    expect(document.activeElement).toBe(assistente);
    expect(window.localStorage.getItem("inout:desktop-companion-open")).toBe("1");
  });

  it("returns focus to the Agente tab when the sheet closes, even with storage blocked (F-01)", async () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      await act(async () => {
        root!.render(workspaceElement());
      });
      const nav = host!.querySelector('[aria-label="Seções"]')!;
      const agentTab = tab("Agente", nav)!;
      await act(async () => agentTab.click());
      const sheet = document.querySelector<HTMLDialogElement>("dialog");
      expect(sheet).not.toBeNull();

      const close = buttons(sheet!).find((button) => button.getAttribute("aria-label") === "Fechar agente")!;
      await act(async () => close.click());
      expect(sheet!.open).toBe(false);
      expect(document.activeElement).toBe(agentTab);
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });

  it("reserves the bottom bar in the scroll area and folds the filters on short screens (UX-07)", async () => {
    await act(async () => {
      root!.render(workspaceElement());
    });

    expect(host!.querySelector(".inout-phone-scroll")).not.toBeNull();
    expect(host!.querySelector(".inout-phone-filters")).not.toBeNull();

    // With a narrowing filter active the filters stay on screen, so it can be cleared (UX-07)
    await act(async () => {
      root!.render(createElement(Workspace, { ...workspaceElement().props, filter: { ...EMPTY, search: "revisar" } }));
    });
    expect(host!.querySelector(".inout-phone-filters")).toBeNull();
    expect(host!.querySelector('input[placeholder="Buscar tarefa..."]')).not.toBeNull();

    const css = await readFile("src/app/globals.css", "utf8");
    expect(css).toContain(".inout-phone-scroll");
    expect(css).toContain("scroll-padding-bottom");
    expect(css).toContain("env(safe-area-inset-bottom");
    expect(css).toContain("@media (max-height: 480px)");
    expect(css).toContain(".inout-phone-filters");
    expect(css).toContain("display: none");
  });

  it("keeps the desktop layout untouched: inline quick create, header button and no bottom bar", async () => {
    stubViewport(false);
    setDesktopCompanionOpen(false);
    await act(async () => {
      root!.render(workspaceElement());
    });

    expect(host!.querySelector('[aria-label="Seções"]')).toBeNull();
    expect(host!.querySelector<HTMLInputElement>('input[placeholder="Nova tarefa"]')).not.toBeNull();
    const assistente = buttons(host!).find(
      (button) => button.hasAttribute("aria-expanded") && (button.textContent ?? "").includes("Assistente"),
    );
    expect(assistente).toBeDefined();
  });
});
