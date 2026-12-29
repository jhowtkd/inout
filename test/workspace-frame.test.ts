// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { healthyServer } from "./healthy-server";
import { act, createElement } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
const actions = vi.hoisted(() => ({
  createTaskAction: vi.fn(),
  logoutAction: vi.fn(),
  searchTasksAction: vi.fn(),
}));
const assistantActions = vi.hoisted(() => ({ newChatAction: vi.fn() }));

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/assistant-actions", () => assistantActions);
vi.mock("@/app/actions", () => ({
  ...actions,
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
}));

import { Providers } from "@/app/providers";
import { Workspace } from "@/app/_components/workspace/Workspace";
import { ActivityTypesShell } from "@/app/configuracoes/tipos-de-atividade/ActivityTypesShell";
import { EMPTY_WORKSPACE_FILTER, type WorkspaceFilter, type WorkspaceView } from "@/app/workspace-filter";
import type { AuthUser } from "@/auth/users";
import type { AgentAlertListItem, ClientSummary, CompanionSummary } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const member: AuthUser = {
  id: "user-membro",
  email: "membro@agencia.example.test",
  name: "Pessoa Membro",
  avatarUrl: null,
  role: "member",
};
const admin: AuthUser = { ...member, id: "user-admin", email: "admin@agencia.example.test", name: "Pessoa Admin", role: "admin" };

function client(id: string, name: string, slug: string): ClientSummary {
  return {
    id,
    name,
    slug,
    channel: "meta_ads",
    healthStatus: "ok",
    slaTargetMinutes: null,
    archivedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    openTaskCount: 3,
    openRootTaskCount: 2,
    totalTaskCount: 4,
    connectedAdAccountCount: 1,
  };
}

const aurora = client("client-aurora", "Loja Aurora", "loja-aurora");
const vento = client("client-vento", "Clínica Vento Sul", "clinica-vento-sul");
const summary: CompanionSummary = { openTaskCount: 5, openRootTaskCount: 4, warnings: [], warningCount: 0 };

function openAlert(id: string): AgentAlertListItem {
  return {
    id,
    agent: "meta_ads",
    clientId: aurora.id,
    adAccountId: "conta-aurora",
    kind: "overspend_month",
    severity: "critical",
    state: "open",
    title: "Gasto acima da verba",
    detail: "A conta gastou acima do previsto no mês.",
    metrics: {},
    dataAsOf: "2027-01-09",
    dedupeKey: `conta-aurora:${id}`,
    lastNotifiedAt: new Date("2027-01-10T12:00:00.000Z"),
    createdTaskId: null,
    acknowledgedBy: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    clientName: aurora.name,
    clientSlug: aurora.slug,
    accountName: "Aurora · Meta",
  };
}

/** A viewport that can be resized while the page is open, telling whoever is listening. */
function stubViewport(initial: number) {
  let width = initial;
  const listeners = new Set<() => void>();
  window.matchMedia = ((query: string) => {
    const max = Number(/max-width: (\d+)px/.exec(query)?.[1] ?? NaN);
    return {
      get matches() {
        return width <= max;
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    };
  }) as unknown as typeof window.matchMedia;
  return async (next: number) => {
    width = next;
    await act(async () => listeners.forEach((listener) => listener()));
  };
}

/** The window the style sheets see. */
function setWindow(width: number) {
  (window as unknown as { happyDOM: { setViewport(size: { width: number; height: number }): void } }).happyDOM.setViewport({
    width,
    height: 844,
  });
}

const VIEWS: WorkspaceView[] = ["today", "tasks", "clients", "alerts", "director"];

describe("three box frame (#166)", { timeout: 20_000 }, () => {
  const originalMatchMedia = window.matchMedia;
  let host: HTMLElement;
  let root: Root;
  let resize: (width: number) => Promise<void>;

  beforeEach(healthyServer);
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    actions.createTaskAction.mockResolvedValue({ ok: true, data: null });
    actions.logoutAction.mockResolvedValue({ ok: true, data: null });
    resize = stubViewport(1440);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    host.remove();
    window.matchMedia = originalMatchMedia;
    document.cookie = "inout-color-mode=; Max-Age=0; Path=/";
  });

  interface Screen {
    user?: AuthUser;
    view?: WorkspaceView;
    clientSlug?: string | null;
    filter?: Partial<WorkspaceFilter>;
    withChat?: boolean;
  }

  function screen({ user = member, view = "tasks", clientSlug = null, filter = {}, withChat = false }: Screen = {}) {
    const workspace = createElement(Workspace, {
      user,
      clients: [aurora, vento],
      tasks: [],
      summary,
      activityTypes: [],
      workstreams: [],
      alerts: [openAlert("a1"), openAlert("a2")],
      filter: { ...EMPTY_WORKSPACE_FILTER, clientSlug, ...filter },
      pageClientSlug: clientSlug,
      initialView: view,
      initialChat: withChat ? { id: null, turns: [] } : null,
    });
    return createElement(Providers, null, workspace);
  }

  async function render(props?: Screen) {
    await act(async () => root.render(screen(props)));
  }

  async function renderActivityTypes(user = admin) {
    const shell = createElement(ActivityTypesShell, {
      user,
      types: [],
      clients: [aurora, vento],
      workstreams: [],
      alertCount: 2,
      agentRun: null,
      agentRunReadAt: new Date("2027-01-10T12:00:00.000Z"),
      initialChat: null,
      initialQuota: null,
    });
    await act(async () => root.render(createElement(Providers, null, shell)));
  }

  const menu = () => host.querySelector<HTMLElement>('nav[aria-label="Principal"]')!;
  const main = () => host.querySelector<HTMLElement>('[role="main"]')!;
  const agent = () => host.querySelector<HTMLElement>('[role="complementary"]')!;
  const top = () => host.querySelector<HTMLElement>("header")!;
  const nameOf = (element: Element) => (element.getAttribute("aria-label") ?? element.textContent ?? "").trim();
  const control = (name: string, scope: ParentNode = host) =>
    [...scope.querySelectorAll<HTMLElement>("button, a")].find((element) => nameOf(element).startsWith(name));
  const current = () => [...host.querySelectorAll('[aria-current="page"]')].map((element) => nameOf(element));
  const click = async (element: HTMLElement | undefined) => {
    expect(element).toBeDefined();
    await act(async () => {
      element!.focus();
      element!.click();
    });
  };
  const titleField = () => document.querySelector<HTMLInputElement>('input[placeholder="Nova tarefa"]');

  async function type(field: HTMLInputElement, value: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  describe("task filter connection check", () => {
    const health = vi.fn<typeof fetch>();
    const search = () => host.querySelector<HTMLInputElement>('input[type="search"]')!;
    const advance = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const retry = () => control("Tentar de novo", document);
    beforeEach(() => {
      vi.useFakeTimers();
      health.mockReset().mockImplementation(async () => Response.json({ status: "ok" }));
      vi.stubGlobal("fetch", health);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });

    it.each(["rejected", "503", "timeout"])("keeps the draft and retries once after %s while online", async (failure) => {
      expect(navigator.onLine).toBe(true);
      if (failure === "rejected") health.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      if (failure === "503") health.mockResolvedValueOnce(new Response(null, { status: 503 }));
      if (failure === "timeout") health.mockReturnValueOnce(new Promise(() => {}));
      await render({ clientSlug: aurora.slug });
      await click(control("Nova tarefa", top()));
      await type(titleField()!, "Rascunho guardado");
      await click(control("Fechar", document.querySelector("dialog[open]")!));
      const screen = main();
      await type(search(), "arte");
      await advance(300);
      if (failure === "timeout") await advance(1500);
      expect(router.replace).not.toHaveBeenCalled();
      expect(health).toHaveBeenCalledWith("/api/health", expect.objectContaining({ cache: "no-store" }));
      if (failure === "timeout") expect(health.mock.calls[0][1]?.signal?.aborted).toBe(true);
      expect(document.body.textContent).toContain("Não foi possível falar com o servidor. Tente de novo.");
      expect(main() === screen).toBe(true);
      expect(search().value).toBe("arte");
      await advance(600);
      expect(health).toHaveBeenCalledTimes(1);
      await click(retry());
      await advance(600);
      expect(router.replace).toHaveBeenCalledExactlyOnceWith(`/?cliente=${aurora.slug}&busca=arte`, { scroll: false });
      expect(router.push).not.toHaveBeenCalled();
      await click(control("Nova tarefa", top()));
      expect(titleField()!.value).toBe("Rascunho guardado");
    });

    it("ignores a late success and retries only the latest failed search", async () => {
      const first = Promise.withResolvers<Response>();
      health.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new TypeError());
      await render();
      await type(search(), "antiga");
      await advance(300);
      await type(search(), "nova");
      await advance(300);
      await act(async () => first.resolve(Response.json({})));
      expect(router.replace).not.toHaveBeenCalled();
      expect(health.mock.calls[0][1]?.signal?.aborted).toBe(true);
      await click(retry());
      expect(router.replace).toHaveBeenCalledExactlyOnceWith("/?busca=nova", { scroll: false });
    });

    it("keeps later typing and its retry when an earlier navigation finally lands", async () => {
      await render();
      await type(search(), "a");
      await advance(300);
      health.mockRejectedValueOnce(new TypeError());
      await type(search(), "arte");
      await advance(300);
      await render({ filter: { search: "a" } });
      expect(search().value).toBe("arte");
      await click(retry());
      expect(router.replace).toHaveBeenLastCalledWith("/?busca=arte", { scroll: false });
    });

    it("keeps the applied search when clearing fails and retries the clear", async () => {
      await render({ filter: { search: "arte" } });
      health.mockRejectedValueOnce(new TypeError());
      await click(control("Limpar filtros"));
      expect(search().value).toBe("arte");
      await click(retry());
      expect(search().value).toBe("");
      expect(router.replace).toHaveBeenCalledExactlyOnceWith("/?visao=tarefas", { scroll: false });
    });

    it("drops a failed filter and leaves an open draft untouched when the debounce fires", async () => {
      await render();
      health.mockRejectedValueOnce(new TypeError());
      await click(host.querySelector<HTMLInputElement>('input[role="switch"]')!);
      expect(router.replace).not.toHaveBeenCalled();
      expect(retry()).toBeDefined();
      await type(search(), "texto");
      await click(control("Nova tarefa", top()));
      await type(titleField()!, "Em edição");
      health.mockRejectedValueOnce(new TypeError());
      await advance(300);
      expect(titleField()!.value).toBe("Em edição");
      await click(control("Fechar", document.querySelector("dialog[open]")!));
      await click(retry());
      expect(router.replace).toHaveBeenCalledExactlyOnceWith("/?busca=texto", { scroll: false });
    });

    it("adds only the health round trip to the debounce and keeps the history entry", async () => {
      health.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(Response.json({})), 40)));
      await render();
      await type(search(), "arte");
      await advance(300);
      await advance(39);
      expect(router.replace).not.toHaveBeenCalled();
      await advance(1);
      expect(router.replace).toHaveBeenCalledExactlyOnceWith("/?busca=arte", { scroll: false });
      expect(router.push).not.toHaveBeenCalled();
    });

    it("does not overwrite browser history with a cancelled probe", async () => {
      const first = Promise.withResolvers<Response>();
      health.mockReturnValueOnce(first.promise);
      await render();
      await type(search(), "arte");
      await advance(299);
      expect(health).not.toHaveBeenCalled();
      await advance(1);
      expect(health).toHaveBeenCalledTimes(1);
      await act(async () => { window.dispatchEvent(new PopStateEvent("popstate")); });
      await act(async () => first.resolve(Response.json({})));
      await advance(600);
      expect(router.replace).not.toHaveBeenCalled();
      expect(health).toHaveBeenCalledTimes(1);
      expect(search().value).toBe("");
      await type(search(), "arte");
      await advance(300);
      expect(router.replace).toHaveBeenCalledExactlyOnceWith("/?busca=arte", { scroll: false });
    });

    it("replaces once after a successful probe and ignores an older failure", async () => {
      const first = Promise.withResolvers<Response>();
      health.mockReturnValueOnce(first.promise);
      await render();
      await type(search(), "a");
      await advance(300);
      await type(search(), "arte");
      await advance(300);
      await act(async () => first.resolve(new Response(null, { status: 503 })));
      await advance(600);
      expect(router.replace).toHaveBeenCalledExactlyOnceWith("/?busca=arte", { scroll: false });
      expect(retry()).toBeUndefined();
      expect(health).toHaveBeenCalledTimes(2);
    });
  });

  async function openProfile(name: string) {
    await click(control(`Perfil de ${name}`, menu()));
    return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  }

  describe("menu", () => {
    it.each([
      ["today", "Hoje"],
      ["tasks", "Tarefas"],
      ["clients", "Clientes"],
      ["alerts", "Alertas"],
      ["director", "Diretoria"],
    ] as const)("on %s the only current item is %s", async (view, label) => {
      await render({ view });
      expect(current()).toHaveLength(1);
      expect(current()[0]).toMatch(new RegExp(`^${label}`));
    });

    it("offers the five destinations and counts the open alerts", async () => {
      await render();
      const names = [...menu().querySelectorAll("button, a")].map(nameOf);
      expect(names).toEqual([
        "Hoje",
        "Tarefas",
        "Clientes",
        expect.stringMatching(/^Alertas\s*2 abertos$/),
        "Diretoria",
        expect.stringMatching(/^Perfil de /),
      ]);
      expect(menu().textContent).toContain("Inout");
    });

    it("marks Tarefas while the list is of one client", async () => {
      await render({ clientSlug: aurora.slug });
      expect(current()).toEqual(["Tarefas"]);
    });

    it("writes an address of its own for each destination", async () => {
      await render({ view: "today" });
      for (const [label, address] of [
        ["Tarefas", "/?visao=tarefas"],
        ["Clientes", "/?visao=clientes"],
        ["Alertas", "/?visao=alertas"],
        ["Diretoria", "/?visao=diretoria"],
        ["Hoje", "/?visao=hoje"],
      ]) {
        await click(control(label, menu()));
        const calls = [...router.push.mock.calls, ...router.replace.mock.calls];
        expect(calls.map(([url]) => url)).toContain(address);
      }
    });
  });

  describe("profile menu", () => {
    it("offers theme and sign out to a member, without the settings", async () => {
      await render();
      const items = await openProfile("Pessoa Membro");
      expect(items.map((item) => item.textContent?.trim())).toEqual(["Trocar tema", "Sair"]);
      expect(document.body.textContent).toContain(member.email);
    });

    it("also offers Tipos de atividade to an administrator", async () => {
      await render({ user: admin });
      const items = await openProfile("Pessoa Admin");
      expect(items.map((item) => item.textContent?.trim())).toEqual(["Trocar tema", "Tipos de atividade", "Sair"]);
      expect(items[1].closest("a")?.getAttribute("href") ?? items[1].querySelector("a")?.getAttribute("href")).toBe(
        "/configuracoes/tipos-de-atividade",
      );
    });

    it("is a single stop of the keyboard: nothing inside the button takes the focus", async () => {
      await render();
      expect(control("Perfil de Pessoa Membro", menu())!.querySelectorAll("[tabindex]")).toHaveLength(0);
    });

    it("switches the theme and signs out", async () => {
      await render();
      const [theme] = await openProfile("Pessoa Membro");
      await click(theme);
      expect(document.cookie).toContain("dark");
      const items = await openProfile("Pessoa Membro");
      await click(items.at(-1));
      expect(actions.logoutAction).toHaveBeenCalledTimes(1);
      expect(router.push).toHaveBeenLastCalledWith("/login");
    });
  });

  describe("top of every screen", () => {
    it.each(VIEWS)("on %s offers Buscar and Nova tarefa", async (view) => {
      await render({ view });
      expect([...top().querySelectorAll("button")].map((button) => button.textContent?.trim())).toEqual([
        "Buscar",
        "Nova tarefa",
      ]);
    });

    it("opens the command palette from Buscar", async () => {
      await render({ view: "alerts" });
      await click(control("Buscar", top()));
      expect(document.querySelector('dialog[open][aria-label="Buscar ou executar"]')).not.toBeNull();
    });

    it("opens the quick create form over the current screen, focused, and gives the focus back", async () => {
      await render({ view: "director" });
      expect(titleField()).toBeNull();
      const opener = control("Nova tarefa", top())!;
      await click(opener);
      expect(document.activeElement).toBe(titleField());
      expect(host.querySelector("h1")?.textContent).toContain("Diretoria");
      expect(router.push).not.toHaveBeenCalled();
      expect(router.replace).not.toHaveBeenCalled();

      await type(titleField()!, "Rascunho guardado");
      await click(control("Fechar", document.querySelector("dialog[open]")!));
      expect(titleField()).toBeNull();
      expect(document.activeElement).toBe(opener);

      await click(opener);
      expect(titleField()!.value).toBe("Rascunho guardado");
    });

    it("creates in the client on screen, says so and closes, leaving the form empty", async () => {
      await render({ clientSlug: aurora.slug });
      const opener = control("Nova tarefa", top())!;
      await click(opener);
      await type(titleField()!, "Revisar criativos");
      await click(control("Adicionar", document.querySelector("dialog[open]")!));
      expect(actions.createTaskAction).toHaveBeenCalledWith({
        clientId: aurora.id,
        title: "Revisar criativos",
        priority: "normal",
      });
      expect(titleField()).toBeNull();
      expect(document.activeElement).toBe(opener);
      expect(document.body.textContent).toContain("Tarefa criada: Revisar criativos");
      await click(opener);
      expect(titleField()!.value).toBe("");
    });

    it("keeps the form open with the refusal on the field", async () => {
      actions.createTaskAction.mockResolvedValue({
        ok: false,
        error: "Confira os campos.",
        fieldErrors: { title: "Informe o título." },
      });
      await render({ clientSlug: aurora.slug });
      await click(control("Nova tarefa", top()));
      await click(control("Adicionar", document.querySelector("dialog[open]")!));
      expect(titleField()!.getAttribute("aria-invalid")).toBe("true");
      expect(document.querySelector("dialog[open]")!.textContent).toContain("Informe o título.");
    });

    it("does not close over the next title typed while the first one was on its way", async () => {
      let answer: (result: { ok: true; data: null }) => void = () => undefined;
      actions.createTaskAction.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      await render({ clientSlug: aurora.slug });
      await click(control("Nova tarefa", top()));
      await type(titleField()!, "Primeira");
      await click(control("Adicionar", document.querySelector("dialog[open]")!));
      await type(titleField()!, "Segunda");
      await act(async () => answer({ ok: true, data: null }));
      expect(titleField()!.value).toBe("Segunda");
    });
  });

  describe("agent", () => {
    it.each(VIEWS)("is on %s, with no way to fold it", async (view) => {
      window.localStorage.setItem("inout:desktop-companion-open", "0");
      await render({ view });
      expect(agent().getAttribute("aria-label")).toBe("Agente");
      expect(agent().querySelector("h2")?.textContent).toBe("Agente");
      expect(agent().textContent).toContain("Nunca rodou");
      expect(control("Recolher", agent())).toBeUndefined();
      expect(control("Fechar", agent())).toBeUndefined();
      expect(control("Abrir assistente")).toBeUndefined();
    });

    it("creates a task while the chat is waiting outside the server action queue", async () => {
      const answer = Promise.withResolvers<Response>();
      const post = vi.fn<typeof fetch>(() => answer.promise);
      vi.stubGlobal("fetch", post);
      await render({ clientSlug: aurora.slug, withChat: true });
      await click(control("Tem algum alerta aberto?", agent()));
      expect(post).toHaveBeenCalledWith("/api/assistant/ask", expect.objectContaining({ method: "POST" }));

      await click(control("Nova tarefa", top()));
      await type(titleField()!, "Revisar criativos");
      await click(control("Adicionar", document.querySelector("dialog[open]")!));
      expect(actions.createTaskAction).toHaveBeenCalledTimes(1);
      expect(titleField()).toBeNull();
      expect(agent().textContent).toContain("Preparando resposta…");

      await render({ view: "today", withChat: true });
      await act(async () => answer.resolve(Response.json({ id: "chat", answer: "Tudo certo", error: null })));
      expect(agent().textContent).toContain("Tudo certo");
      expect(post).toHaveBeenCalledTimes(1);
    });

    it("mounts without asking anything", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      await render({ view: "today" });
      await renderActivityTypes();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(assistantActions.newChatAction).not.toHaveBeenCalled();
    });
  });

  it("runs menu, top, content and agent in this order for the keyboard and the landmarks", async () => {
    await render({ view: "alerts" });
    const boxes = [menu(), top(), main(), agent()];
    for (const [index, box] of boxes.entries()) {
      expect(box, `region ${index}`).not.toBeNull();
      const next = boxes[index + 1];
      if (next) {
        expect(box.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING, `region ${index}`).toBeTruthy();
        expect(box.contains(next)).toBe(false);
      }
    }
    expect(host.querySelectorAll('[role="main"]')).toHaveLength(1);
    expect(host.querySelectorAll("h1")).toHaveLength(1);
    expect(main().querySelector("h1")).not.toBeNull();
  });

  it("uses the same frame on the activity types page, with no destination marked", async () => {
    await renderActivityTypes();
    expect(host.querySelector("h1")?.textContent).toBe("Tipos de atividade");
    expect(current()).toEqual([]);
    expect(agent().textContent).toContain("Nunca rodou");
    expect(control("Buscar", top())).toBeDefined();
    await click(control("Nova tarefa", top()));
    expect(document.activeElement).toBe(titleField());
    await click(control("Fechar", document.querySelector("dialog[open]")!));

    for (const [label, address] of [
      ["Hoje", "/?visao=hoje"],
      ["Tarefas", "/?visao=tarefas"],
      ["Clientes", "/?visao=clientes"],
      ["Alertas", "/?visao=alertas"],
      ["Diretoria", "/?visao=diretoria"],
    ]) {
      await click(control(label, menu()));
      expect(router.push).toHaveBeenLastCalledWith(address);
    }
  });

  describe("below 1280 px: top, content and dock (#168)", () => {
    const banner = () => host.querySelector<HTMLElement>('[role="banner"]')!;
    const dock = () => host.querySelector<HTMLElement>(".inout-dock")!;
    const tabs = () => [...menu().querySelectorAll<HTMLElement>("button")];
    const tab = (label: string) => tabs().find((element) => element.textContent?.includes(label));
    const opener = () => control("Abrir o agente", dock())!;
    const agentSheet = () => document.querySelector<HTMLElement>('dialog[open][aria-label="Seu agente"]');
    const addresses = () => [...router.push.mock.calls, ...router.replace.mock.calls].map(([url]) => url);

    beforeEach(async () => resize(390));

    it.each([1279, 768, 390, 320])("draws the same frame at %d px", async (width) => {
      await resize(width);
      await render({ user: admin });
      expect(tabs().map((element) => element.dataset.tabValue)).toEqual(["today", "tasks", "clients", "alerts", "director"]);
      expect(dock().contains(menu())).toBe(true);
      expect(host.querySelector('[role="complementary"]')).toBeNull();
      expect([...banner().querySelectorAll("button")].map(nameOf)).toEqual([
        "Buscar ou executar um comando",
        "Nova tarefa",
        "Perfil de Pessoa Admin",
      ]);
      expect(banner().textContent).toContain("Inout");
      // The keyboard goes through the top, the content and the dock.
      expect(banner().compareDocumentPosition(main()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(main().compareDocumentPosition(dock()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(main().contains(dock())).toBe(false);
      expect(host.querySelectorAll('[role="main"]')).toHaveLength(1);
    });

    it.each([
      ["today", "Hoje"],
      ["tasks", "Tarefas"],
      ["clients", "Clientes"],
      ["alerts", "Alertas"],
      ["director", "Diretoria"],
    ] as const)("on %s the only current tab is %s", async (view, label) => {
      await render({ view });
      expect(tabs().filter((element) => element.hasAttribute("aria-current"))).toEqual([tab(label)]);
    });

    it("writes the address of each tab and counts the open alerts", async () => {
      await render({ view: "today" });
      expect(tab("Alertas")!.textContent).toMatch(/2 abertos$/);
      for (const [label, address] of [
        ["Tarefas", "/?visao=tarefas"],
        ["Clientes", "/?visao=clientes"],
        ["Alertas", "/?visao=alertas"],
        ["Diretoria", "/?visao=diretoria"],
        ["Hoje", "/?visao=hoje"],
      ]) {
        await click(tab(label));
        expect(addresses()).toContain(address);
        expect(tab(label)!.getAttribute("aria-current")).toBe("true");
      }
    });

    it("keeps the client when Tarefas brings the list back, and leaves it on a second press", async () => {
      await render({ view: "alerts", clientSlug: aurora.slug });
      await click(tab("Tarefas"));
      expect(addresses().at(-1)).toBe("/?cliente=loja-aurora&visao=tarefas");
      await click(tab("Tarefas"));
      expect(addresses().at(-1)).toBe("/?visao=tarefas");
    });

    it("drops the status and the search too when Tarefas is pressed on the list", async () => {
      await render({ clientSlug: aurora.slug, filter: { status: "todo", search: "natal" } });
      await click(tab("Tarefas"));
      expect(addresses().at(-1)).toBe("/?visao=tarefas");
    });

    it("keeps a pending reply when the sheet closes", async () => {
      const answer = Promise.withResolvers<Response>();
      vi.stubGlobal("fetch", vi.fn(() => answer.promise));
      await render({ user: admin, withChat: true });
      await click(opener());
      await click(control("Tem algum alerta aberto?", agentSheet()!));
      await click(control("Fechar agente", agentSheet()!));
      expect(agentSheet()).toBeNull();
      await act(async () => answer.resolve(Response.json({ id: "chat", answer: "Resposta guardada", error: null })));
      await click(opener());
      expect(agentSheet()!.textContent).toContain("Resposta guardada");
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("opens the conversation from the line of the agent, asks nothing and gives the focus back", async () => {
      vi.stubGlobal("fetch", vi.fn());
      await render({ view: "director" });
      expect(opener().textContent).toContain("Nunca rodou");
      expect(opener().textContent).toContain("Pergunte ao agente");
      expect(nameOf(opener())).toBe("Abrir o agente: Nunca rodou. Pergunte ao agente");
      // What is read on it is in its name, so a voice command by the words finds it.
      expect(opener().textContent).toContain("Nunca rodou Pergunte ao agente");
      expect(opener().getAttribute("aria-expanded")).toBe("false");
      expect(agentSheet()).toBeNull();

      await click(opener());
      expect(opener().getAttribute("aria-expanded")).toBe("true");
      expect(agentSheet()!.querySelector("h2")?.textContent).toBe("Seu agente");
      expect(agentSheet()!.contains(document.activeElement)).toBe(true);
      expect(tab("Diretoria")!.getAttribute("aria-current")).toBe("true");

      await click(control("Fechar agente", agentSheet()!));
      expect(agentSheet()).toBeNull();
      expect(document.activeElement).toBe(opener());
      expect(fetch).not.toHaveBeenCalled();
      expect(assistantActions.newChatAction).not.toHaveBeenCalled();
    });

    it.each([
      [member, ["Trocar tema", "Sair"]],
      [admin, ["Trocar tema", "Tipos de atividade", "Sair"]],
    ])("offers the account commands to $role", async (user, expected) => {
      await render({ user });
      await click(control("Perfil de", banner()));
      const items = [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent?.trim());
      expect(items).toEqual(expected);
    });

    it.each([390, 768])("opens Nova tarefa over the current screen at %d px and keeps the draft", async (width) => {
      await resize(width);
      await render({ view: "alerts", clientSlug: aurora.slug });
      expect(main().querySelector('input[placeholder="Nova tarefa"]')).toBeNull();
      const button = control("Nova tarefa", banner())!;
      await click(button);
      expect(document.activeElement).toBe(titleField());
      expect(host.querySelector("h1")?.textContent).toBe("Dois alertas abertos");
      expect(addresses()).toEqual([]);
      await type(titleField()!, "Rascunho guardado");
      await click(control("Fechar", document.querySelector("dialog[open]")!));
      expect(titleField()).toBeNull();
      expect(document.activeElement).toBe(button);
      await click(button);
      expect(titleField()!.value).toBe("Rascunho guardado");
      // Alertas is of no client, whatever the filter of the last list: the person picks one
      const form = document.querySelector("dialog[open]")!;
      const label = [...form.querySelectorAll("label")].find((element) => element.textContent?.trim() === "Cliente")!;
      await click(document.getElementById(label.htmlFor)!);
      await click([...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent?.trim() === vento.name));
      await click(control("Adicionar", form));
      expect(actions.createTaskAction).toHaveBeenCalledTimes(1);
      expect(actions.createTaskAction).toHaveBeenCalledWith(expect.objectContaining({ clientId: vento.id, title: "Rascunho guardado" }));
      expect(titleField()).toBeNull();
      expect(document.activeElement).toBe(button);
    });

    it("is on the activity types page too, with no tab marked and the agent within reach", async () => {
      await renderActivityTypes();
      expect(tabs().filter((element) => element.hasAttribute("aria-current"))).toEqual([]);
      await click(opener());
      expect(agentSheet()).not.toBeNull();
      await click(control("Fechar agente", agentSheet()!));
      await click(tab("Hoje"));
      expect(router.push).toHaveBeenLastCalledWith("/?visao=hoje");
    });

    it("starts each screen from its top, where the page itself scrolls", async () => {
      await render({ view: "today" });
      document.documentElement.scrollTop = 400;
      await click(tab("Diretoria"));
      expect(document.documentElement.scrollTop).toBe(0);
    });

    it("crosses 1280 px both ways without mounting the screen again", async () => {
      await resize(1440);
      await render({ view: "alerts" });
      const heading = host.querySelector("h1");
      const content = main();
      host.tabIndex = -1;
      host.focus();
      await resize(1024);
      expect(dock()).not.toBeNull();
      expect(host.querySelector("h1")).toBe(heading);
      expect(main()).toBe(content);
      await resize(1440);
      expect(dock()).toBeNull();
      expect(agent()).not.toBeNull();
      expect(host.querySelector("h1")).toBe(heading);
      expect(document.activeElement).toBe(host);
    });
  });

  describe("the page as the server sends it, until it reads the window (#237)", () => {
    const COMPACT_PARTS = [".inout-frame-bar", ".inout-dock"];
    const WIDE_PARTS = [".inout-frame-menu", ".inout-frame-top", ".inout-frame-agent"];
    let sheet: HTMLStyleElement;
    let logged: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      sheet = document.createElement("style");
      sheet.textContent = readFileSync("src/app/frame.css", "utf8");
      document.head.appendChild(sheet);
      logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    });
    afterEach(() => {
      sheet.remove();
      logged.mockRestore();
      setWindow(1024);
    });

    const isShown = (element: Element | null): boolean =>
      element !== null &&
      (element === document.documentElement ||
        (window.getComputedStyle(element).display !== "none" && isShown(element.parentElement)));
    const shown = (selector: string) => [...host.querySelectorAll(selector)].filter(isShown);

    /** The HTML of the server in a window of that width, before any script. */
    async function land(width: number, props: Screen = { view: "clients" }) {
      await resize(width);
      setWindow(width);
      await act(async () => root.unmount());
      host.innerHTML = renderToString(screen(props));
    }
    const takeOver = (props: Screen = { view: "clients" }) =>
      act(async () => {
        root = hydrateRoot(host, screen(props));
        await Promise.resolve();
      });

    it.each([
      [320, COMPACT_PARTS, WIDE_PARTS],
      [390, COMPACT_PARTS, WIDE_PARTS],
      [1279, COMPACT_PARTS, WIDE_PARTS],
      [1280, WIDE_PARTS, COMPACT_PARTS],
      [1440, WIDE_PARTS, COMPACT_PARTS],
    ])("at %d px shows only its own shape, and keeps it on the screen when the script comes", async (width, own, other) => {
      await land(width);
      const before = own.map((selector) => shown(selector));
      expect(before.map((parts) => parts.length)).toEqual(own.map(() => 1));
      expect(other.flatMap(shown)).toEqual([]);
      const controls = ['nav[aria-label="Principal"]', ".inout-frame-search", ".inout-frame-new", '[aria-label^="Perfil de"]', '[role="main"]', "h1"];
      const landed = controls.map((selector) => shown(selector));
      expect(landed.map((found) => found.length)).toEqual(controls.map(() => 1));

      await takeOver();
      // The very same elements: nothing left the screen to come back.
      expect(own.map((selector) => [...host.querySelectorAll(selector)])).toEqual(before);
      expect(controls.map((selector) => [...host.querySelectorAll(selector)])).toEqual(landed);
      expect(other.flatMap((selector) => [...host.querySelectorAll(selector)])).toEqual([]);
      expect(logged.mock.calls).toEqual([]);
    });

    it("draws the top of the phone without the words from the first moment", async () => {
      await land(390);
      const words = (scope: string) => [...host.querySelectorAll(`${scope} button`)].map((button) => button.textContent?.trim());
      expect(words(".inout-frame-bar").slice(0, 2)).toEqual(["", ""]);
      expect(words(".inout-frame-top")).toEqual(["Buscar", "Nova tarefa"]);
    });

    it.each([
      [390, ".inout-dock-tabs button"],
      [1440, ".inout-frame-menu button"],
    ])("at %d px leaves the focus where it was when the script comes", async (width, selector) => {
      await land(width);
      const button = host.querySelector<HTMLElement>(selector)!;
      button.focus();
      await takeOver();
      expect(document.activeElement).toBe(button);
    });

    it.each([390, 1440])("at %d px opens one search and one form afterwards, and gives the focus back", async (width) => {
      await land(width);
      await takeOver();
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
      });
      expect(document.querySelectorAll('dialog[open][aria-label="Buscar ou executar"]')).toHaveLength(1);
      await act(async () => root.unmount());
      await land(width);
      await takeOver();
      const button = control("Nova tarefa")!;
      await click(button);
      expect(document.querySelectorAll("dialog[open]")).toHaveLength(1);
      await click(control("Fechar", document.querySelector("dialog[open]")!));
      expect(document.activeElement).toBe(button);
    });
  });
});
