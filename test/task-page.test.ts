// @vitest-environment happy-dom
// The open task (#173), from the address and the person to the screen, with the database and a history that walks:
// the task takes the place of the screen it was opened from, and closing gives back that screen, its scroll and the focus.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { healthyServer } from "./healthy-server";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { eq } from "drizzle-orm";

const nav = vi.hoisted(() => {
  const state = { entries: ["/"], index: 0, calls: [] as string[] };
  return {
    state,
    router: {
      push: (url: string) => {
        state.entries = [...state.entries.slice(0, state.index + 1), url];
        state.index += 1;
        state.calls.push("push");
      },
      replace: (url: string) => {
        state.entries[state.index] = url;
        state.calls.push("replace");
      },
      back: () => {
        state.index -= 1;
        state.calls.push("back");
      },
      refresh: () => undefined,
    },
  };
});
const assistant = vi.hoisted(() => ({ quotaAction: vi.fn(), newChatAction: vi.fn() }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav.router }));
vi.mock("@/app/assistant-actions", () => assistant);
// The editor reads and writes through these; the screen itself comes from the database.
vi.mock("@/app/actions", () => ({
  listTaskEventsAction: vi.fn(async () => ({ ok: true as const, data: { events: [], version: null, hasMore: false } })),
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  listTaskGroupLinesAction: vi.fn(),
  searchTasksAction: vi.fn(async () => ({ ok: true as const, data: [] })),
}));

import { listTaskGroupLinesAction } from "@/app/actions";
import { Workspace } from "@/app/_components/workspace/Workspace";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import { Providers } from "@/app/providers";
import { getWorkspaceProps } from "@/app/workspace-props";
import { createClient, listTaskGroupLines, type PriorityViewer } from "@/data";
import { getDb } from "@/db/client";
import { agentAlerts, clients, tasks, users } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The numbers of the groups are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("task_page"), 60_000);
afterAll(() => teardownAgentTestDb());

const NOW = new Date("2026-12-15T13:00:00Z");
type Person = PriorityViewer & { user: typeof users.$inferSelect };

describe("tarefa aberta", { timeout: 60_000 }, () => {
  let host: HTMLElement;
  let root: Root;
  let clientId: string;
  let who: Person;
  let width = 1440;

  beforeEach(healthyServer);
  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    width = 1440;
    window.matchMedia = ((query: string) => ({
      get matches() {
        return width <= Number(/max-width: (\d+)px/.exec(query)?.[1] ?? NaN);
      },
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    window.HTMLElement.prototype.scrollIntoView = () => undefined;
    clearAllEditorDrafts();
    vi.mocked(listTaskGroupLinesAction).mockImplementation(async (input) => ({
      ok: true as const,
      data: await listTaskGroupLines(who, input),
    }));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    clientId = (await createClient({ name: "Padaria Fictícia", slug: fx.slug() })).id;
    who = await person(true);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    const { db } = getDb();
    await db.delete(agentAlerts);
    await db.delete(tasks);
    await db.delete(clients);
  });

  async function person(isAdmin: boolean): Promise<Person> {
    const { id } = await fx.createUser();
    const role = isAdmin ? "admin" : "member";
    const [user] = await getDb().db.update(users).set({ role }).where(eq(users.id, id)).returning();
    return { userId: id, isAdmin, user };
  }

  type Extra = Partial<Parameters<typeof insertTaskRow>[0]>;
  async function add(title: string, day: string | null, values: Extra = {}) {
    const row = await insertTaskRow({ clientId, title, status: "todo", dueAt: day && `${day}T15:00:00Z`, ...values });
    return { ...row, code: `IN-${row.number}` };
  }

  const address = () => nav.state.entries[nav.state.index];
  /** The server answers whatever the address says now. */
  async function land() {
    const params = Object.fromEntries(new URL(address(), "http://inout.test").searchParams);
    const props = await getWorkspaceProps(params, who, new Date());
    await act(async () => root.render(createElement(Providers, null, createElement(Workspace, { user: who.user, ...props }))));
    return props;
  }
  async function visit(url: string) {
    nav.state.entries = [url];
    nav.state.index = 0;
    nav.state.calls = [];
    return land();
  }

  const isShown = (element: Element) => !element.closest("[hidden]");
  const nameOf = (element: Element) => element.getAttribute("aria-label") ?? element.textContent!.trim();
  const button = (name: string | RegExp, within: ParentNode = host) =>
    [...within.querySelectorAll<HTMLElement>("button, a")].find(
      (item) => isShown(item) && (typeof name === "string" ? nameOf(item) === name : name.test(nameOf(item))),
    );
  async function click(name: string | RegExp, within?: ParentNode) {
    const found = button(name, within);
    expect(found, String(name)).toBeDefined();
    // A real click takes the focus to the button.
    found!.focus();
    await act(async () => found!.click());
  }
  const press = (key: string, target: EventTarget = document.activeElement ?? document.body) =>
    act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

  const main = () => host.querySelector<HTMLElement>('[role="main"]')!;
  const page = () => main().querySelector<HTMLElement>('[role="region"][aria-label^="Detalhe da tarefa"]');
  const headings = () => [...main().querySelectorAll("h1")].filter(isShown).map((heading) => heading.textContent?.trim());
  const rows = () => [...main().querySelectorAll<HTMLElement>("[data-task-row-id]")];
  const scroller = () => (width < 1280 ? document.documentElement : main());

  it("takes the place of the list and gives it back with its lines, its scroll and the focus", async () => {
    for (let index = 1; index <= 9; index += 1) await add(`Atrasada ${index}`, `2026-12-0${index}`);
    await visit("/?visao=tarefas");
    await click(/^Mostrar mais/);
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(rows()).toHaveLength(9);
    });
    main().scrollTop = 420;

    const title = "Atrasada 2";
    await click(new RegExp(title), main());
    // At once, before the server answers: the task is what is on the screen, and it says so.
    expect(rows().filter(isShown)).toHaveLength(0);
    expect(main().textContent).toContain("Carregando tarefa…");
    await land();
    expect(address()).toMatch(/^\/\?tarefa=IN-\d+&visao=tarefas$/);
    expect(headings()).toEqual([title]);
    expect(page()!.textContent).toContain("Padaria Fictícia");
    expect(page()!.textContent).toContain("etapa 3 de 8");
    expect(document.title).toContain(title);
    expect(document.activeElement).toBe(page()!.querySelector("h1"));
    expect(scroller().scrollTop).toBe(0);
    // Neither a dialog nor a side panel: the menu and the agent stay where they were.
    expect(page()!.closest("dialog")).toBeNull();
    expect(host.querySelector('nav[aria-label="Principal"] [aria-current="page"]')?.textContent).toContain("Tarefas");
    expect(host.querySelector('[role="complementary"]')).not.toBeNull();

    await click("Fechar", page()!);
    // The entry behind is the list, so closing walks back to it instead of adding another one.
    expect(nav.state.calls).toEqual(["push", "back"]);
    await land();
    expect(address()).toBe("/?visao=tarefas");
    expect(page()).toBeNull();
    expect(headings()).toEqual(["Tarefas"]);
    expect(rows().filter(isShown)).toHaveLength(9);
    expect(scroller().scrollTop).toBe(420);
    expect(document.activeElement?.closest("[data-task-row-id]")?.textContent).toContain(title);
  });

  it("closes with the browser's back button and opens again with forward", async () => {
    await add("Vitrine de outono", "2026-12-10");
    await visit("/?visao=tarefas");
    main().scrollTop = 90;
    await click(/Vitrine de outono/, main());
    await land();
    nav.state.index -= 1;
    await land();
    expect(page()).toBeNull();
    expect(scroller().scrollTop).toBe(90);
    expect(document.activeElement?.closest("[data-task-row-id]")?.textContent).toContain("Vitrine de outono");
    nav.state.index += 1;
    await land();
    expect(headings()).toEqual(["Vitrine de outono"]);
    expect(document.activeElement).toBe(page()!.querySelector("h1"));
  });

  it("opens by the direct link over the screen of the address, and closing lands there", async () => {
    const task = await add("Vitrine de outono", "2026-12-10");
    await visit(`/?tarefa=${task.code}&visao=hoje`);
    expect(headings()).toEqual(["Vitrine de outono"]);
    expect(document.activeElement).toBe(page()!.querySelector("h1"));
    await click("Fechar", page()!);
    // Nothing of the app is behind a direct link: closing never leaves it.
    expect(nav.state.calls).toEqual(["replace"]);
    await land();
    expect(address()).toBe("/?visao=hoje");
    expect(headings()).toEqual(["Nada vence hoje"]);
    // Nobody opened it here, so the focus goes to the title of the screen.
    expect(document.activeElement?.textContent).toBe("Nada vence hoje");
  });

  it("says the task does not exist and leads back", async () => {
    await visit("/?tarefa=IN-999999&visao=tarefas");
    expect(headings()).toEqual(["Tarefa não encontrada"]);
    expect(main().textContent).toContain("Não existe uma tarefa com o código IN-999999.");
    await click("Voltar para Tarefas", main());
    await land();
    expect(headings()).toEqual(["Tarefas"]);
  });

  it("closes with Escape, but not when Escape closes something over the task", async () => {
    const task = await add("Vitrine de outono", "2026-12-10");
    await visit(`/?tarefa=${task.code}&visao=tarefas`);
    const handled = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    handled.preventDefault();
    await act(async () => void document.body.dispatchEvent(handled));
    expect(page()).not.toBeNull();
    await click(`Mais ações para ${task.code}`, page()!);
    await press("Escape");
    expect(page(), "o menu fecha primeiro").not.toBeNull();
    await press("Escape");
    expect(page()).toBeNull();
  });

  it("goes from a grandchild to the main task and back to where the person was", async () => {
    const root = await add("Campanha principal", null);
    const child = await add("Entrega", "2026-12-20", { parentId: root.id });
    const grandchild = await add("Arte final", "2026-12-10", { parentId: child.id });
    await visit("/?visao=tarefas");
    await click(/Arte final/, main());
    await land();
    expect(address()).toContain(`tarefa=${grandchild.code}`);
    expect(headings()).toEqual(["Arte final"]);
    await click(`Principal ${root.code} — Campanha principal`, page()!);
    await land();
    expect(headings()).toEqual(["Campanha principal"]);
    expect(document.activeElement).toBe(page()!.querySelector("h1"));
    await click("Fechar", page()!);
    await land();
    expect(address()).toBe("/?visao=tarefas");
    expect(document.activeElement?.closest("[data-task-row-id]")?.textContent).toContain("Arte final");
  });

  it("keeps what was typed for the next time the task opens", async () => {
    const task = await add("Vitrine de outono", "2026-12-10");
    await visit(`/?tarefa=${task.code}&visao=tarefas`);
    const field = () => [...page()!.querySelectorAll("input")].find((input) => input.value.startsWith("Vitrine"))!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(field(), "Vitrine de inverno");
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Escape");
    await land();
    expect(page()).toBeNull();
    await click(/Vitrine de outono/, main());
    await land();
    expect(field().value).toBe("Vitrine de inverno");
  });

  it("leaves the focus where the person took it when the menu is what closes the task", async () => {
    const task = await add("Vitrine de outono", "2026-12-10");
    await visit(`/?tarefa=${task.code}&visao=tarefas`);
    main().scrollTop = 300;
    await click("Hoje", host.querySelector('nav[aria-label="Principal"]')!);
    await land();
    expect(headings()).toEqual(["Nada vence hoje"]);
    expect(scroller().scrollTop).toBe(0);
    expect(nameOf(document.activeElement!)).toBe("Hoje");
  });

  it("speaks of the open task, not of the screen behind it, and leads back to its alert", async () => {
    const [alert] = await getDb()
      .db.insert(agentAlerts)
      .values({
        agent: "meta_ads", clientId, kind: "no_spend_active", severity: "critical", title: "Conta sem gasto", detail: "Nada gasto. Fonte: Nekt.",
        metrics: {}, dataAsOf: "2026-12-14", dedupeKey: "conta:no_spend",
      })
      .returning();
    const untyped = await add("Campanha sem tipo", "2026-12-20", { status: "briefing" });
    const corrective = await add("Conferir a conta", "2026-12-20", { status: "in_progress" });
    const plain = await add("Vitrine de outono", "2026-12-10");
    await getDb().db.update(tasks).set({ source: "agent" }).where(eq(tasks.id, corrective.id));
    await getDb().db.update(agentAlerts).set({ createdTaskId: corrective.id, state: "acknowledged" }).where(eq(agentAlerts.id, alert.id));
    const says = () => host.querySelector('[role="complementary"]')!.textContent;

    await visit(`/?tarefa=${untyped.code}&visao=tarefas`);
    expect(says()).toContain("Falta o tipo de atividade para a tarefa avançar.");
    await visit(`/?tarefa=${plain.code}&visao=alertas`);
    expect(says()).not.toContain("alerta");
    await visit(`/?tarefa=${corrective.code}&visao=tarefas`);
    expect(says()).toContain("Esta tarefa veio de um alerta: Conta sem gasto.");
    await click("Ver o alerta", host.querySelector('[role="complementary"]')!);
    await land();
    expect(address()).toBe("/?visao=alertas");
    expect(page()).toBeNull();
    // The alert was already seen: the list goes to its state and marks it.
    expect(main().textContent).toContain("Aviso vinculado à tarefa");
  });

  it("shows a member the same task, opened from their own list", async () => {
    const task = await add("Vitrine de outono", "2026-12-10");
    who = await person(false);
    await getDb().db.update(tasks).set({ assigneeId: who.userId }).where(eq(tasks.id, task.id));
    await visit("/?visao=tarefas");
    await click(/Vitrine de outono/, main());
    await land();
    expect(headings()).toEqual(["Vitrine de outono"]);
    // The member edits it like anyone else, and each field saves by itself.
    expect([...page()!.querySelectorAll("input")].some((input) => input.value === "Vitrine de outono")).toBe(true);
    expect(button("Salvar", page()!)).toBeUndefined();
    await click("Fechar", page()!);
    await land();
    expect(headings()).toEqual(["Tarefas"]);
  });

  // "Filtrar" (#172) and the open task share the screen, the focus and the history.
  const applied = () =>
    [...main().querySelectorAll('[role="group"][aria-label="Filtros aplicados"] button')].filter(isShown).map((item) => item.textContent);
  const focusedRow = () => document.activeElement?.closest("[data-task-row-id]")?.textContent;

  it("gives back the filtered list, with the filters and the focus on the line", async () => {
    await add("Arte de outono", "2026-12-10");
    await add("Arte de verão", "2026-12-12");
    await add("Arte antiga", "2026-10-01");
    await add("Texto", "2026-12-10");
    const list = "/?busca=arte&lista=atrasadas&faixa=ate7";
    await visit(list);
    const names = ["Atraso: Até 7 dias", "Busca: arte", "Limpar filtros"];
    expect(applied()).toEqual(names);
    expect(rows()).toHaveLength(2);
    await click(/Arte de outono/, main());
    await land();
    expect(headings()).toEqual(["Arte de outono"]);
    expect(applied()).toEqual([]);
    await click("Fechar", page()!);
    await land();
    expect(nav.state.calls).toEqual(["push", "back"]);
    expect(address()).toBe(list);
    expect(applied()).toEqual(names);
    expect(rows()).toHaveLength(2);
    expect(focusedRow()).toContain("Arte de outono");
  });

  it('gives back "Paradas há muito tempo", and Back from there still leads to the groups', async () => {
    for (let index = 1; index <= 8; index += 1) await add(`Parada ${index}`, `2026-03-0${index}`, { status: "not_started" });
    await add("Atrasada comum", "2026-12-10");
    await visit("/?visao=tarefas");
    await click(/^Paradas há muito tempo: ver 8 tarefas/, main());
    await land();
    const list = address();
    expect(list).toContain("faixa=paradas");
    await click(/^Mostrar mais/, main());
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(rows()).toHaveLength(8);
    });
    main().scrollTop = 260;
    await click(/Parada 1/, main());
    await land();
    expect(headings()).toEqual(["Parada 1"]);
    await press("Escape");
    await land();
    expect(address()).toBe(list);
    expect(rows().filter(isShown)).toHaveLength(8);
    expect(main().scrollTop).toBe(260);
    expect(focusedRow()).toContain("Parada 1");
    nav.state.index -= 1;
    await land();
    expect(address()).toBe("/?visao=tarefas");
    expect(applied()).toEqual([]);
  });

  it.each(["checking", "failed"])("keeps the search across a task round trip while the probe is %s", async (state) => {
    await add("Arte de outono", "2026-12-10");
    await visit("/?visao=tarefas");
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    const probe = Promise.withResolvers<Response>();
    if (state === "checking") vi.mocked(fetch).mockReturnValueOnce(probe.promise);
    else vi.mocked(fetch).mockRejectedValueOnce(new TypeError());
    const pause = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "arte");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await pause();
    await click(/Arte de outono/, main());
    await land();
    await click("Fechar", page()!);
    await land();
    await act(async () => probe.resolve(Response.json({})));
    await pause();
    if (state === "failed") {
      expect(address()).toBe("/?visao=tarefas");
      await click("Tentar de novo", document);
    }
    expect(input.value).toBe("arte");
    expect(address()).toBe("/?busca=arte");
    await land();
    expect(applied()).toContain("Busca: arte");
  });

  it("closes to the list with the filter that was still loading when the task opened", async () => {
    await add("Arte de outono", "2026-12-10");
    await visit("/?busca=arte&lista=atrasadas&faixa=ate7");
    await click("Remover filtro: Atraso: Até 7 dias", main());
    // Its answer never came: the router gives up on the change of address when the next one starts.
    nav.state.entries = ["/?busca=arte&lista=atrasadas&faixa=ate7"];
    await click(/Arte de outono/, main());
    await land();
    await click("Fechar", page()!);
    await land();
    expect(address()).toBe("/?busca=arte&lista=atrasadas");
    expect(applied()).toEqual(["Busca: arte", "Limpar filtros"]);
  });

  it.each([1440, 390])('closes "Filtrar" when Forward brings the task back, at %d px', async (size) => {
    width = size;
    await add("Vitrine de outono", "2026-12-10");
    await visit("/?visao=tarefas");
    await click(/Vitrine de outono/, main());
    await land();
    nav.state.index -= 1;
    await land();
    await click("Filtrar");
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    const trigger = () => [...host.querySelectorAll("button")].find((item) => nameOf(item) === "Filtrar")!;
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    nav.state.index += 1;
    await land();
    await act(() => new Promise((resolve) => setTimeout(resolve, 1000)));
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('dialog[open][aria-label="Filtrar tarefas"]')).toBeNull();
    expect(document.activeElement).toBe(page()!.querySelector("h1"));
    // The first Escape is of the task: nothing is left open over it.
    await press("Escape");
    await land();
    expect(headings()).toEqual(["Tarefas"]);
  });

  describe.each([1279, 768, 390])("at %d px", (size) => {
    beforeEach(() => {
      width = size;
    });
    const banner = () => host.querySelector<HTMLElement>('[role="banner"]')!;
    const dock = () => host.querySelector<HTMLElement>(".inout-dock")!;

    it("is a whole page with the way back on top, over the dock", async () => {
      await add("Vitrine de outono", "2026-12-10");
      await visit("/?visao=tarefas");
      document.documentElement.scrollTop = 250;
      await click(/Vitrine de outono/, main());
      // Before the entry of the task exists: this is still the one of the list, which the browser would give back at the top.
      expect(nav.state.calls).toEqual(["push"]);
      expect(window.history.scrollRestoration).toBe("manual");
      await land();
      expect(headings()).toEqual(["Vitrine de outono"]);
      expect(page()!.closest("dialog")).toBeNull();
      expect(document.documentElement.scrollTop).toBe(0);
      expect(banner().textContent).not.toContain("Inout");
      expect(button("Clientes", banner())).toBeUndefined();
      expect(button(/^Perfil de/, banner())).toBeUndefined();
      expect(isShown(dock())).toBe(true);
      expect(button("Fechar", page()!)).toBeUndefined();
      await click("Voltar para Tarefas", page()!);
      await land();
      expect(document.documentElement.scrollTop).toBe(250);
      expect(window.history.scrollRestoration).toBe("auto");
      expect(document.activeElement?.closest("[data-task-row-id]")?.textContent).toContain("Vitrine de outono");
      expect(banner().textContent).toContain("Inout");
    });

    it("leaves the scroll to the browser again when the screen goes away with the task open", async () => {
      await add("Vitrine de outono", "2026-12-10");
      await visit("/?visao=tarefas");
      await click(/Vitrine de outono/, main());
      await land();
      expect(window.history.scrollRestoration).toBe("manual");
      await act(async () => root.render(null));
      expect(window.history.scrollRestoration).toBe("auto");
    });

    it("brings the list back as it was with the tab of the dock", async () => {
      const task = await add("Vitrine de outono", "2026-12-10");
      await visit(`/?busca=vitrine&tarefa=${task.code}`);
      await act(async () => dock().querySelector<HTMLElement>('[data-tab-value="tasks"]')!.click());
      await land();
      expect(page()).toBeNull();
      expect(address()).toBe("/?busca=vitrine");
    });

    it("leaves the conversation when one of its tasks opens", async () => {
      const task = await add("Vitrine de outono", "2026-12-10");
      const reply = { question: "O que falta?", answer: `Falta a ${task.code}.`, error: null };
      nav.state.entries = ["/?visao=hoje"];
      nav.state.index = 0;
      const props = await getWorkspaceProps({ visao: "hoje" }, who, new Date());
      const chat = { id: "c1", turns: [reply] };
      await act(async () =>
        root.render(createElement(Providers, null, createElement(Workspace, { user: who.user, ...props, initialChat: chat }))),
      );
      await click(/^Abrir o agente/, dock());
      const sheet = () => host.ownerDocument.querySelector<HTMLElement>('dialog[open][aria-label="Seu agente"]');
      expect(sheet()).not.toBeNull();
      await click(`Abrir tarefa ${task.code}`, sheet()!);
      await land();
      await act(() => new Promise((resolve) => setTimeout(resolve, 1000)));
      expect(sheet()).toBeNull();
      expect(headings()).toEqual(["Vitrine de outono"]);
      expect(document.activeElement).toBe(page()!.querySelector("h1"));
      await click("Voltar para Hoje", page()!);
      await land();
      expect(nameOf(document.activeElement!)).toMatch(/^Abrir o agente/);
    });
  });
});
