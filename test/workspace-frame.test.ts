// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
const actions = vi.hoisted(() => ({
  createTaskAction: vi.fn(),
  logoutAction: vi.fn(),
  searchTasksAction: vi.fn(),
}));
const assistantActions = vi.hoisted(() => ({ askAction: vi.fn(), newChatAction: vi.fn() }));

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

const VIEWS: WorkspaceView[] = ["today", "tasks", "alerts", "director"];

describe("three box frame (#166)", { timeout: 20_000 }, () => {
  const originalMatchMedia = window.matchMedia;
  let host: HTMLElement;
  let root: Root;
  let resize: (width: number) => Promise<void>;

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
    host.remove();
    window.matchMedia = originalMatchMedia;
    document.cookie = "inout-color-mode=; Max-Age=0; Path=/";
  });

  async function render({
    user = member,
    view = "tasks",
    clientSlug = null,
    filter = {},
  }: { user?: AuthUser; view?: WorkspaceView; clientSlug?: string | null; filter?: Partial<WorkspaceFilter> } = {}) {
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
    });
    await act(async () => root.render(createElement(Providers, null, workspace)));
  }

  async function renderActivityTypes(user = admin) {
    const shell = createElement(ActivityTypesShell, {
      user,
      types: [],
      clients: [aurora, vento],
      workstreams: [],
      alertCount: 2,
      clientAlertSeverity: {},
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

  async function openProfile(name: string) {
    await click(control(`Perfil de ${name}`, menu()));
    return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  }

  describe("menu", () => {
    it.each([
      ["today", "Hoje"],
      ["tasks", "Tarefas"],
      ["alerts", "Alertas"],
      ["director", "Diretoria"],
    ] as const)("on %s the only current item is %s", async (view, label) => {
      await render({ view });
      expect(current()).toHaveLength(1);
      expect(current()[0]).toMatch(new RegExp(`^${label}`));
    });

    it("offers the four destinations first, counts the open alerts and keeps every client", async () => {
      await render();
      const names = [...menu().querySelectorAll("button, a")].map(nameOf);
      expect(names.slice(0, 4)).toEqual([
        "Hoje",
        "Tarefas",
        expect.stringMatching(/^Alertas\s*2 abertos$/),
        "Diretoria",
      ]);
      expect(names.filter((name) => name.startsWith("Loja Aurora") || name.startsWith("Clínica Vento Sul"))).toHaveLength(2);
      expect(control("Novo cliente", menu())).toBeDefined();
      expect(menu().textContent).toContain("Inout");
    });

    it("marks the client, and not Tarefas, while the list is of one client", async () => {
      await render({ clientSlug: aurora.slug });
      expect(current()).toHaveLength(1);
      expect(current()[0]).toMatch(/^Loja Aurora/);
    });

    it("writes an address of its own for each destination", async () => {
      await render({ view: "today" });
      for (const [label, address] of [
        ["Tarefas", "/?visao=tarefas"],
        ["Alertas", "/?visao=alertas"],
        ["Diretoria", "/?visao=diretoria"],
        ["Hoje", "/?visao=hoje"],
        ["Loja Aurora", "/?cliente=loja-aurora"],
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

    it("mounts without asking anything", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      await render({ view: "today" });
      await renderActivityTypes();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(assistantActions.askAction).not.toHaveBeenCalled();
      expect(assistantActions.newChatAction).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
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
      ["Alertas", "/?visao=alertas"],
      ["Diretoria", "/?visao=diretoria"],
      ["Loja Aurora", "/?cliente=loja-aurora"],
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
    const drawer = () => document.querySelector<HTMLElement>("dialog[open].astryx-mobile-nav");
    const addresses = () => [...router.push.mock.calls, ...router.replace.mock.calls].map(([url]) => url);

    beforeEach(async () => resize(390));

    it.each([1279, 768, 390, 320])("draws the same frame at %d px", async (width) => {
      await resize(width);
      await render({ user: admin });
      expect(tabs().map((element) => element.dataset.tabValue)).toEqual(["today", "tasks", "alerts", "director"]);
      expect(dock().contains(menu())).toBe(true);
      expect(host.querySelector('[role="complementary"]')).toBeNull();
      expect([...banner().querySelectorAll("button")].map(nameOf)).toEqual([
        "Clientes",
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
      expect(addresses().at(-1)).toBe("/?cliente=loja-aurora");
      await click(tab("Tarefas"));
      expect(addresses().at(-1)).toBe("/?visao=tarefas");
    });

    it("drops the status and the search too when Tarefas is pressed on the list", async () => {
      await render({ clientSlug: aurora.slug, filter: { status: "todo", search: "natal" } });
      await click(tab("Tarefas"));
      expect(addresses().at(-1)).toBe("/?visao=tarefas");
    });

    it("opens the conversation from the line of the agent, asks nothing and gives the focus back", async () => {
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
      expect(assistantActions.askAction).not.toHaveBeenCalled();
      expect(assistantActions.newChatAction).not.toHaveBeenCalled();
    });

    it("keeps every client within reach of the top, with the one on screen marked", async () => {
      await render({ clientSlug: aurora.slug });
      const clients = control("Clientes", banner())!;
      await click(clients);
      expect(drawer()!.querySelector('[aria-current="page"]')?.textContent).toContain("Loja Aurora");
      await click(control("Clínica Vento Sul", drawer()!));
      expect(drawer()).toBeNull();
      expect(addresses().at(-1)).toBe("/?cliente=clinica-vento-sul");
      expect(document.activeElement).toBe(clients);
    });

    it("registers a client from the same list", async () => {
      await render();
      await click(control("Clientes", banner()));
      await click(control("Novo cliente", drawer()!));
      expect(drawer()).toBeNull();
      expect(document.querySelector("dialog[open]")?.textContent).toContain("Novo cliente");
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
      await click(control("Adicionar", document.querySelector("dialog[open]")!));
      expect(actions.createTaskAction).toHaveBeenCalledTimes(1);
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
      await click(control("Clientes", banner()));
      await click(control("Loja Aurora", drawer()!));
      expect(router.push).toHaveBeenLastCalledWith("/?cliente=loja-aurora");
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
});
