// @vitest-environment happy-dom
// One part of the page fails and the others stay whole (#167): from the address and the signed-in person to the screens,
// with the database. The failure is a real one: the read of the part gets an error from Postgres.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { eq, sql } from "drizzle-orm";

const auth = vi.hoisted(() => ({ user: null as unknown }));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
/** The reads that fail, by the name of the function. */
const broken = vi.hoisted(() => new Set<string>());
/** The calls that wait before they go, by the name of the function. */
const held = vi.hoisted(() => new Map<string, Promise<void>>());
const redirect = vi.hoisted(() =>
  vi.fn((url: string): never => {
    throw new Error(`redirected to ${url}`);
  }),
);
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  connection: async () => undefined,
}));
vi.mock("next/navigation", () => ({ useRouter: () => router, redirect }));
vi.mock("@/auth/session", async (original) => ({
  ...(await original<typeof import("@/auth/session")>()),
  getCurrentSession: async () => (auth.user ? { user: auth.user } : null),
  requireAuth: async () => ({ user: auth.user }),
}));
/** The real module, except that a broken read asks Postgres for something it refuses, with client data in the query. */
const breakable = vi.hoisted(() => (module: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(module).map(([name, value]) => [
      name,
      typeof value !== "function" || /^[A-Z]/.test(name)
        ? value
        : (...args: unknown[]) => {
            const call = () => (value as (...args: unknown[]) => unknown)(...args);
            return broken.has(name) ? failInPostgres() : held.has(name) ? held.get(name)!.then(call) : call();
          },
    ]),
  ),
);
async function failInPostgres() {
  const { getDb } = await import("@/db/client");
  return getDb().db.execute(sql`select ${"Cliente Sigiloso"}::text, 1 / 0`);
}
vi.mock("@/data", async (original) => breakable(await original<Record<string, unknown>>()));
vi.mock("@/assistant/history", async (original) => breakable(await original<Record<string, unknown>>()));

import Home from "@/app/page";
import ActivityTypesPage from "@/app/configuracoes/tipos-de-atividade/page";
import { Providers } from "@/app/providers";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import { createAdAccount, createClient, listActivityTypes, setAccountBudgetForMonth, setTaskStatus, updateTask } from "@/data";
import { getDb } from "@/db/client";
import { adAccountDaily, adAccounts, agentAlerts, agentRuns, clients, tasks, users } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";
import { fallbackOf, landed } from "./page-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Astryx's fallback ToastViewport updates on a root the test's `act()` does not wrap. */
function isToastViewportActWarning(call: unknown[]) {
  const [message, name] = call;
  return typeof message === "string" && message.includes("was not wrapped in act") && name === "ToastViewport";
}

// The numbers are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("partial_failure"), 60_000);
afterAll(() => teardownAgentTestDb());

// Friday, 2026-12-18, 10:00 in São Paulo, after the round of 8:30.
const NOW = new Date("2026-12-18T13:00:00Z");
const RETRY = "Tentar de novo";

let host: HTMLElement;
let root: Root;
let logged: ReturnType<typeof vi.spyOn>;
let slug: string;
let code: string;

function screenWidth(isPhone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: isPhone && /767|1279/.test(query),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

beforeEach(async () => {
  // Only the date: the database driver needs the real timers.
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubEnv("OPENAI_API_KEY", "chave-ficticia");
  for (const call of Object.values(router)) call.mockReset();
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  screenWidth(false);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  broken.clear();
  held.clear();
  await act(async () => root.unmount());
  clearAllEditorDrafts();
  host.remove();
  logged.mockRestore();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  const { db } = getDb();
  for (const table of [agentRuns, agentAlerts, tasks, adAccountDaily, adAccounts, clients, users]) await db.delete(table);
});

/** An agency with something in every screen; of its tasks, the person has one late and one with the client. */
async function agency(role: "admin" | "member") {
  const { db } = getDb();
  const { id } = await fx.createUser();
  [auth.user] = await db.update(users).set({ role, name: "Pessoa Fictícia" }).where(eq(users.id, id)).returning();
  const client = await createClient({ name: "Padaria Fictícia", slug: fx.slug() });
  slug = client.slug;
  const account = await createAdAccount({
    clientId: client.id,
    platform: "meta",
    externalAccountId: "10000001",
    name: "Conta Fictícia",
  });
  await setAccountBudgetForMonth(account.id, "2026-12", 100_000);
  // On the pace of the plan, so that only the alert makes the account more than "No plano".
  await db.insert(adAccountDaily).values({ adAccountId: account.id, day: "2026-12-10", spendCents: 54_839, collectedAt: NOW });
  const at = new Date("2026-12-16T12:00:00Z");
  const alert = { agent: "meta_ads", kind: "no_spend_active", severity: "critical", detail: "A conta está sem gasto." } as const;
  const about = { clientId: client.id, adAccountId: account.id, dataAsOf: "2026-12-15", createdAt: at, updatedAt: at };
  await db.insert(agentAlerts).values([
    { ...alert, ...about, title: "Conta ativa sem gasto recente", metrics: { daysWithoutSpend: 4 }, dedupeKey: "aberto" },
    { ...alert, ...about, title: "Conta ativa sem gasto recente", metrics: {}, dedupeKey: "resolvido", state: "resolved" },
  ]);
  await db.insert(agentRuns).values({
    agent: "meta_ads",
    status: "ok",
    startedAt: new Date("2026-12-18T11:30:00Z"),
    finishedAt: new Date("2026-12-18T11:31:00Z"),
  });
  const add = async (title: string, day: string, status: "todo" | "awaiting_client", assigneeId: string | null) => {
    const row = await insertTaskRow({ clientId: client.id, title, status, dueAt: `${day}T15:00:00Z` });
    await db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
    return `IN-${row.number}`;
  };
  code = await add("Tarefa da pessoa", "2026-12-10", "todo", id);
  await add("Tarefa parada da pessoa", "2026-12-09", "awaiting_client", id);
  await add("Tarefa de ninguém", "2026-12-11", "todo", null);
}

async function draw(page: Promise<ReactElement>) {
  const element = await landed(await page);
  await act(async () => root.render(createElement(Providers, null, element)));
}
const open = (address: string) =>
  draw(Home({ searchParams: Promise.resolve(Object.fromEntries(new URL(address, "http://inout.test").searchParams)) }));

const words = (element: Element | null | undefined) => (element?.textContent ?? "").replaceAll("\u00a0", " ");
const main = () => host.querySelector<HTMLElement>("main, [role=main]")!;
/** The open task, which takes the place of the content. */
const sheet = () => host.querySelector<HTMLElement>(".inout-task");
const agent = () => host.querySelector<HTMLElement>('[role="complementary"]')!;
const menu = () => host.querySelector<HTMLElement>('nav[aria-label="Principal"]')!;
/** The places of the screen that say they failed, each with a way to try again. */
const failures = (scope: ParentNode = document) =>
  [...scope.querySelectorAll<HTMLElement>('[role="alert"].inout-part-failure')].map((item) => {
    expect(words(item)).toContain(RETRY);
    return item;
  });
const button = (name: string, scope: ParentNode = document) =>
  [...scope.querySelectorAll<HTMLElement>("button")].find((item) => (item.getAttribute("aria-label") ?? words(item).trim()) === name);

async function type(field: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const screens = () => ({
  hoje: "/",
  tarefas: "/?visao=tarefas",
  etapa: "/?visao=tarefas&grupo=etapa",
  numero: "/?visao=tarefas&atraso=todas&de=diretoria",
  clientes: "/?visao=clientes",
  cliente: `/?cliente=${slug}`,
  alertas: "/?visao=alertas",
  diretoria: "/?visao=diretoria",
  tarefa: `/?tarefa=${code}`,
});
type Screen = keyof ReturnType<typeof screens>;

/** What every screen says, part by part, so two states of the page can be compared. */
async function readScreens() {
  const seen = {} as Record<Screen, { main: string; agent: string; menu: string }>;
  for (const [name, address] of Object.entries(screens())) {
    // Each address is a visit of its own.
    await act(async () => root.unmount());
    root = createRoot(host);
    await open(address);
    seen[name as Screen] = { main: words(sheet()) + words(main()), agent: words(agent()), menu: words(menu()) };
  }
  return seen;
}

/** Each part: the read that fails and, in every screen it changes, the words that say so. Any other screen is untouched. */
const CASES: {
  part: string;
  read: string;
  main: Partial<Record<Screen, string>>;
  agent?: Partial<Record<Screen, string>> | string;
  menu?: string;
}[] = [
  { part: "today", read: "getTodayAgenda", main: { hoje: "Não foi possível carregar o seu dia", tarefa: "Não foi possível carregar o seu dia" } },
  {
    part: "tasks",
    read: "listTaskGroupLines",
    // The lists of Tarefas are one part, read together: the one behind a number goes with the groups it leads back to.
    main: { tarefas: "Não foi possível carregar as tarefas", numero: "Não foi possível carregar as tarefas" },
  },
  { part: "tasks", read: "listWorkspaceTaskGroups", main: { etapa: "Não foi possível carregar as tarefas" } },
  { part: "tasks", read: "listOverdueTasks", main: { numero: "Não foi possível carregar as tarefas" } },
  { part: "summary", read: "getCompanionSummary", main: { etapa: "total de abertas não carregado" } },
  { part: "clients", read: "getClientsOverview", main: { clientes: "Não foi possível carregar os clientes" }, agent: { clientes: "" } },
  { part: "client", read: "getClientPage", main: { cliente: "Não foi possível carregar este cliente" }, agent: { cliente: "" } },
  {
    part: "alerts",
    read: "listAgentAlerts",
    main: {
      alertas: "Não foi possível carregar os alertas abertos",
      diretoria: "Alertas não carregados",
      etapa: "alertas não carregados",
    },
    menu: "quantidade não carregada",
  },
  { part: "resolvedAlerts", read: "getResolvedAlerts", main: { alertas: "Não foi possível carregar os alertas resolvidos" } },
  {
    part: "agent",
    read: "getLastAgentRun",
    main: { alertas: "Não foi possível carregar a última verificação" },
    agent: "Estado não carregado",
  },
  {
    part: "director",
    read: "getDirectorSummary",
    main: { diretoria: "Não foi possível carregar o gasto", cliente: "Contas e gasto não carregados" },
  },
  { part: "overdue", read: "getOverdueOverview", main: { diretoria: "Não foi possível carregar as tarefas atrasadas" } },
  { part: "task", read: "getTaskByCode", main: { tarefa: "Não foi possível abrir esta tarefa" } },
  { part: "people", read: "listPeople", main: { tarefa: "Não foi possível carregar o responsável" } },
  {
    part: "todayNotice",
    read: "getWorstOpenAlert",
    main: {},
    agent: { hoje: "Os alertas não carregaram. Atualize a página." },
  },
  { part: "assistant", read: "currentChat", main: {}, agent: "Não foi possível carregar a conversa" },
  {
    part: "catalog",
    read: "listActivityTypes",
    main: {
      tarefas: "Não foi possível carregar as tarefas",
      etapa: "Não foi possível carregar as tarefas",
      diretoria: "Não foi possível contar os clientes e as tarefas",
      tarefa: "Não foi possível abrir esta tarefa",
      // Its page opens; only the commands that need the record of the client are out.
      cliente: "Próximos passos",
    },
  },
];

describe.each(["admin", "member"] as const)("one part fails, signed in as %s", { timeout: 120_000 }, (role) => {
  it("keeps the task editable when only its chase cannot be checked", async () => {
    await agency(role);
    broken.add("getTaskChases");
    await open("/?tarefa=" + code);
    expect(words(sheet())).toContain("Tarefa da pessoa");
    expect(sheet()?.querySelector("input")).toBeTruthy();
    expect(words(sheet())).not.toContain("Cobrada em");
    expect(failures().map(words)).toEqual([expect.stringContaining("Não foi possível conferir")]);
  });

  it.each(["assuntos", "cobranca"])("keeps %s selectable without guessing who was chased", async (view) => {
    await agency(role);
    broken.add("getTopicChases");
    await open(`/?cliente=${slug}&visao=${view}`);
    expect(words(main())).toContain("Tarefa parada da pessoa");
    expect(words(main())).not.toMatch(/Já cobrado hoje|Todos os assuntos já/);
    expect(failures(main()).map(words)).toEqual([expect.stringContaining("Não foi possível conferir as cobranças de hoje")]);
    const box = main().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(box.checked).toBe(false);
    await act(async () => box.click());
    expect(box.checked).toBe(true);
  });

  it("shows a retry instead of an empty choice when topics fail", async () => {
    await agency(role);
    broken.add("listCollectionTopics");
    await open(`/?cliente=${slug}&visao=assuntos`);
    expect(failures(main()).map(words)).toEqual([expect.stringContaining("Não foi possível carregar os assuntos")]);
    expect(words(main())).not.toContain("Nada espera");
    expect(words(main())).not.toContain("0 assuntos");
    expect(failures(agent())).toEqual([]);
  });

  it("does not prepare a message when topics cannot be read", async () => {
    await agency(role);
    broken.add("listCollectionTopics");
    await open(`/?cliente=${slug}&visao=cobranca`);
    expect(failures(main()).map(words)).toEqual([expect.stringContaining("Não foi possível carregar os assuntos")]);
    expect(words(main())).not.toMatch(/Nada espera|Nenhum assunto|Editar mensagem/);
    expect(failures(agent())).toEqual([]);
  });

  it("says so in its place, and every other screen is word for word the same", async () => {
    await agency(role);
    const whole = await readScreens();
    expect(whole.hoje.main).toContain("Tarefa da pessoa");
    expect(whole.diretoria.main).toContain("Sem gasto há 4 dias");
    expect(failures()).toEqual([]);
    expect(logged.mock.calls).toEqual([]);

    for (const { part, read, main: inMain, agent: inAgent, menu: inMenu } of CASES) {
      broken.clear();
      broken.add(read);
      logged.mockClear();
      const partial = await readScreens();
      for (const name of Object.keys(whole) as Screen[]) {
        const where = `${read}: ${name}`;
        if (inMain[name]) expect.soft(partial[name].main, where).toContain(inMain[name]);
        // The hidden screen behind an open task is "Hoje".
        else expect.soft(partial[name].main, where).toBe(whole[name].main);

        const said = typeof inAgent === "string" ? inAgent : inAgent?.[name];
        if (said !== undefined) expect.soft(partial[name].agent, where).toContain(said);
        else if (part !== "task" && !(part === "catalog" && name === "tarefa")) expect.soft(partial[name].agent, where).toBe(whole[name].agent);

        if (inMenu) expect.soft(partial[name].menu, where).toContain(inMenu);
        else expect.soft(partial[name].menu, where).toBe(whole[name].menu);

        // What is not of a member never shows, failed or not; the list by stage is of the team for everyone.
        if (role === "member" && name !== "etapa") expect.soft(partial[name].main, where).not.toContain("Tarefa de ninguém");
      }
      // The log has the part and the code of Postgres (division by zero), and never what the query carried.
      const lines = logged.mock.calls.map((call: unknown[]) => call.join(" "));
      expect.soft(lines, read).toContain(`page read failed: ${part} 22012`);
      expect.soft(lines.join("\n"), read).not.toMatch(/Sigiloso|Fictícia|select/);
    }
  });
});

describe("a part that failed", { timeout: 60_000 }, () => {
  it("never shows a zero, an empty list or good news in its place", async () => {
    await agency("admin");
    for (const read of ["listAgentAlerts", "getLastAgentRun", "listTaskGroupLines", "listWorkspaceTaskGroups", "getDirectorSummary", "listClients"]) broken.add(read);
    const seen = await readScreens();
    for (const { main, agent, menu } of Object.values(seen)) {
      expect(main).not.toMatch(/Nenhum alerta aberto|Nada em aberto|Nenhuma tarefa|Crie a primeira tarefa|Cadastre o primeiro|Nenhuma conta|No plano|\b0 (alertas|abertas|tarefas)/);
      expect(agent).not.toContain("Nunca rodou");
      expect(menu).not.toMatch(/Alertas\s*0/);
    }
    // The name of the client in the address could not be looked up, which is not the same as there being none.
    expect(seen.cliente.main).not.toContain("não encontrado");
    expect(seen.cliente.main).toContain("Padaria Fictícia");
  });

  it("keeps the title of Tarefas as it is when the list comes", async () => {
    await agency("admin");
    await open("/?visao=tarefas");
    const title = () => main().querySelector("h1")!.cloneNode(true) as HTMLElement;
    const whole = title().outerHTML;
    broken.add("listTaskGroupLines");
    await open("/?visao=tarefas");
    expect(title().outerHTML).toBe(whole);
  });

  it("does not list every client for an address no client can have", async () => {
    await agency("admin");
    broken.add("listClients");
    await open("/?visao=tarefas&atraso=todas&cliente=Padaria%20!");
    expect(words(main())).toContain("Não foi possível carregar as tarefas");
    expect(words(main())).not.toContain("Tarefa da pessoa");
  });

  it("does not take the late work of everyone for the one of the other clients", async () => {
    await agency("admin");
    broken.add("getOverdueOverview");
    await open("/?visao=tarefas&atraso=todas&clientes=outros");
    expect(words(main())).toContain("Não foi possível carregar as tarefas");
    expect(words(main())).not.toContain("Tarefa da pessoa");
  });

  it("does not list every client when the one of the address could not be read", async () => {
    await agency("admin");
    broken.add("listClients");
    await open(`/?cliente=${slug}&visao=tarefas&atraso=todas`);
    expect(words(main())).toContain("Não foi possível carregar as tarefas");
    expect(words(main())).not.toContain("Tarefa da pessoa");
  });

  it("tries again on request, says it when it fails again, and gives the keyboard to what comes", async () => {
    await agency("member");
    broken.add("getTodayAgenda");
    await open("/");
    const [notice] = failures(main());
    const retry = button(RETRY, notice)!;
    retry.focus();

    // The page is asked for again and the answer fails once more.
    await act(async () => retry.click());
    expect(router.refresh).toHaveBeenCalledTimes(1);
    await open("/");
    expect(failures(main())[0]).toBe(notice);
    expect(words(notice)).toContain("Ainda não deu certo. Espere um pouco e tente de novo.");
    expect(document.activeElement).toBe(button(RETRY, notice));

    broken.clear();
    await open("/");
    expect(failures()).toEqual([]);
    expect(words(main())).toContain("Tarefa da pessoa");
    expect(document.activeElement).not.toBe(document.body);
    expect(main().contains(document.activeElement)).toBe(true);
  });

  it("leaves the keyboard alone when the person had already moved on", async () => {
    await agency("admin");
    broken.add("getTodayAgenda");
    await open("/");
    const elsewhere = button("Nova tarefa")!;
    elsewhere.focus();
    broken.clear();
    await open("/");
    expect(document.activeElement).toBe(elsewhere);
  });

  it("holds the draft of a new task while the clients cannot be read", async () => {
    await agency("admin");
    await open("/?visao=tarefas");
    await act(async () => button("Nova tarefa")!.click());
    await type(document.querySelector<HTMLInputElement>('input[placeholder="Nova tarefa"]')!, "Rascunho da pessoa");

    broken.add("listClients");
    await open("/?visao=tarefas");
    const dialog = document.querySelector<HTMLElement>("dialog[open]")!;
    expect(failures(dialog)).toHaveLength(1);
    expect(words(dialog)).toContain("Não foi possível carregar os clientes");

    broken.clear();
    await open("/?visao=tarefas");
    expect(document.querySelector<HTMLInputElement>('input[placeholder="Nova tarefa"]')!.value).toBe("Rascunho da pessoa");
  });

  it("holds what was being typed in an open task while it cannot be read again", async () => {
    await agency("member");
    await open(`/?tarefa=${code}`);
    const title = () => [...sheet()!.querySelectorAll("input")].find((item) => /^Tarefa da pessoa/.test(item.value));
    await type(title()!, "Tarefa da pessoa, editada");
    broken.add("getTaskByCode");
    await open(`/?tarefa=${code}`);
    expect(failures(sheet()!)).toHaveLength(1);
    expect(words(sheet())).not.toContain("não encontrada");
    broken.clear();
    await open(`/?tarefa=${code}`);
    expect(title()!.value).toBe("Tarefa da pessoa, editada");
  });

  it("brings the conversation back once it can be read", async () => {
    await agency("admin");
    broken.add("assistantQuota");
    await open("/");
    expect(words(agent())).toContain("Não foi possível carregar a conversa");
    expect(words(agent())).not.toContain("Assistente não configurado");
    expect(agent().querySelector('[contenteditable="true"], textarea')).toBeNull();
    broken.clear();
    await open("/");
    expect(failures()).toEqual([]);
    expect(words(agent())).toContain("Pergunte sobre tarefas");
  });

  it("is told apart from a zero in the dock too", async () => {
    screenWidth(true);
    await agency("member");
    broken.add("listAgentAlerts");
    broken.add("getLastAgentRun");
    await open("/");
    const dock = host.querySelector(".inout-dock")!;
    expect(words(dock)).toContain("quantidade não carregada");
    expect(words(dock)).toContain("Estado não carregado");
  });

  it("does not take the settings screen with it", async () => {
    await agency("admin");
    broken.add("listAgentAlerts");
    broken.add("getLastAgentRun");
    broken.add("listClients");
    await draw(ActivityTypesPage());
    expect(failures(main())).toEqual([]);
    const types = words(main());
    broken.clear();
    broken.add("listActivityTypes");
    await draw(ActivityTypesPage());
    expect(words(main())).toContain("Não foi possível carregar os tipos de atividade");
    broken.clear();
    await draw(ActivityTypesPage());
    expect(words(main())).toBe(types);
  });
});

describe("what does not exist", { timeout: 60_000 }, () => {
  const missing = () => ({ task: "/?tarefa=IN-999999", client: "/?cliente=nao-existe", topic: "/?visao=tarefas&atraso=todas&assunto=IN-999999" });

  it("is never told as a failure, nor a failure as something that does not exist", async () => {
    await agency("admin");
    await open(missing().task);
    expect(words(sheet())).toContain("Tarefa não encontrada");
    expect(failures()).toEqual([]);
    await open(missing().client);
    expect(words(main())).toContain("Cliente não encontrado");
    expect(failures()).toEqual([]);
    await open(missing().topic);
    expect(words(main())).toContain("Nenhuma tarefa atrasada neste recorte.");
    expect(failures()).toEqual([]);
    expect(logged.mock.calls).toEqual([]);

    for (const read of ["getTaskByCode", "getClientPage", "listOverdueTasks"]) broken.add(read);
    await open(missing().task);
    expect(words(sheet())).toContain("Não foi possível abrir esta tarefa");
    expect(words(sheet())).not.toMatch(/não encontrada|Não existe/);
    await open(missing().client);
    expect(words(main())).toContain("Não foi possível carregar este cliente");
    expect(words(main())).not.toContain("não encontrado");
    await open(missing().topic);
    expect(words(main())).toContain("Não foi possível carregar as tarefas");
    expect(words(main())).not.toContain("Nenhuma tarefa");
  });
});

describe("the log of the server", { timeout: 60_000 }, () => {
  it("gets each failed part once per page, with nothing of a task or a client", async () => {
    await agency("admin");
    for (const { read } of CASES) broken.add(read);
    broken.add("listClients");
    await open(`/?visao=diretoria&tarefa=${code}`);
    const lines = logged.mock.calls.map((call: unknown[]) => call.join(" "));
    expect(new Set(lines).size).toBe(lines.length);
    expect(lines).toEqual(expect.arrayContaining(["alerts", "agent", "director", "overdue", "today", "clients", "assistant", "catalog"].map((part) => `page read failed: ${part} 22012`)));
    for (const line of lines) expect(line).toMatch(/^page read failed: \w+ 22012$/);
  });
});

/** What makes the open task come back as a failure: its own read, and the types and fronts it is edited with. */
const TASK_READS = ["getTaskByCode", "listActivityTypes"];

describe.each(["admin", "member"] as const)("the open task saves by itself while a part fails, as %s", { timeout: 60_000 }, (role) => {
  const field = (name: string) => sheet()!.querySelector<HTMLInputElement>(`[data-task-field="${name}"] :is(input, textarea)`)!;
  const place = (name: string) => sheet()!.querySelector<HTMLElement>(`[data-task-field="${name}"]`)!;
  const summary = () => words(sheet()?.querySelector(".inout-save-state"));
  const click = (name: string, scope?: ParentNode) =>
    act(async () => {
      expect(button(name, scope), name).toBeDefined();
      button(name, scope)!.focus();
      button(name, scope)!.click();
    });
  const leave = (name: string) => act(async () => field(name).blur());
  const eventually = (check: () => void | Promise<void>) =>
    vi.waitFor(async () => {
      await act(async () => {});
      await check();
    });
  const stored = async (of = code) =>
    (await getDb().db.select().from(tasks).where(eq(tasks.number, Number(of.slice(3)))))[0]!;
  const address = () => `/?tarefa=${code}`;
  /** Another person, on another computer. */
  const elsewhere = async () => ({ type: "user", userId: (await fx.createUser()).id }) as const;

  beforeEach(() => agency(role));

  it.each(TASK_READS)("keeps the field on the screen, with the focus, and saves it: %s", async (read) => {
    await open(address());
    const title = field("title");
    await act(async () => title.focus());
    await type(title, "Título que a pessoa digita");
    broken.add(read);
    await open(address());

    expect(failures(sheet()!)).toHaveLength(1);
    expect(words(sheet())).toContain("Não foi possível atualizar esta tarefa");
    expect(field("title")).toBe(title);
    expect(document.activeElement).toBe(title);
    expect(title.value).toBe("Título que a pessoa digita");
    // It saves with the page still failing.
    await leave("title");
    await eventually(async () => expect((await stored()).title).toBe("Título que a pessoa digita"));
    await eventually(() => expect(summary()).toBe("Salvo"));

    // "Tentar de novo", with something else half typed.
    await type(title, "Título que a pessoa digita, de novo");
    await click(RETRY, failures(sheet()!)[0]);
    expect(router.refresh).toHaveBeenCalledOnce();
    broken.clear();
    await open(address());
    expect(failures()).toEqual([]);
    expect(field("title")).toBe(title);
    expect(title.value).toBe("Título que a pessoa digita, de novo");
  });

  it.each(TASK_READS)("lets a save on its way arrive, and says so: %s", async (read) => {
    await open(address());
    let release!: () => void;
    held.set("updateTask", new Promise((resolve) => (release = resolve)));
    await type(field("title"), "Título a caminho");
    await act(async () => field("title").focus());
    await leave("title");
    expect(summary()).toBe("Salvando…");
    broken.add(read);
    await open(address());
    expect(summary()).toBe("Salvando…");
    broken.clear();
    // The page that comes now still has the old title.
    await open(address());
    expect(summary()).toBe("Salvando…");
    expect(field("title").value).toBe("Título a caminho");
    release();
    await eventually(() => expect(summary()).toBe("Salvo"));
    expect((await stored()).title).toBe("Título a caminho");
    expect(field("title").value).toBe("Título a caminho");
  });

  it.each(TASK_READS)("keeps the conflict and both ways out of it: %s", async (read) => {
    await open(address());
    await updateTask((await stored()).id, { title: "Título de outra pessoa" }, await elsewhere());
    await act(async () => field("title").focus());
    await type(field("title"), "Título da pessoa");
    await leave("title");
    await eventually(() => expect(words(place("title"))).toContain("mudou em outro lugar para “Título de outra pessoa”"));
    // The refusal asks for the page, which is what fails now.
    expect(router.refresh).toHaveBeenCalled();
    for (const isFailing of [true, false]) {
      broken.clear();
      if (isFailing) broken.add(read);
      await open(address());
      expect(failures(sheet()!)).toHaveLength(isFailing ? 1 : 0);
      expect(words(place("title"))).toContain("mudou em outro lugar para “Título de outra pessoa”");
      expect(button("Ficar com o atual: Título")).toBeDefined();
      expect(field("title").value).toBe("Título da pessoa");
      expect((await stored()).title).toBe("Título de outra pessoa");
    }
    await click("Gravar o meu: Título");
    await eventually(async () => expect((await stored()).title).toBe("Título da pessoa"));
  });

  it.each([
    { read: "listAgentAlerts", isTaskCurrent: true },
    { read: "listActivityTypes", isTaskCurrent: false },
  ])("is refused by an old tab, and only what failed with the page says so: $read", async ({ read, isTaskCurrent }) => {
    const { id } = await stored();
    await updateTask(id, { activityTypeId: (await listActivityTypes()).find((type) => !type.isUmbrella)!.id }, await elsewhere());
    await open(address());
    await setTaskStatus(id, "in_progress", await elsewhere());
    broken.add(read);
    await click("Avançar para Fazendo");
    await eventually(() => expect(words(document.body)).toContain("Esta tarefa já mudou de etapa"));
    // The page that comes with the refusal.
    await open(address());
    expect((await stored()).status).toBe("in_progress");
    expect(failures(sheet()!)).toHaveLength(isTaskCurrent ? 0 : 1);
    expect(words(sheet())).toContain(isTaskCurrent ? "etapa 4 de 8" : "etapa 3 de 8");
    expect(words(menu()).includes("quantidade não carregada")).toBe(isTaskCurrent);
    expect(field("title").value).toBe("Tarefa da pessoa");

    // Until the page comes, the server still says no; then the step is the one of now.
    broken.clear();
    await open(address());
    expect(failures()).toEqual([]);
    expect(words(sheet())).toContain("etapa 4 de 8");
  });

  it("shows nothing of one task in the place of another that could not be read", async () => {
    await open(address());
    const other = await insertTaskRow({ clientId: (await stored()).clientId, title: "Outra tarefa", status: "todo" });
    broken.add("getTaskByCode");
    await open(`/?tarefa=IN-${other.number}`);
    expect(words(sheet())).toContain("Não foi possível abrir esta tarefa");
    expect(words(sheet())).not.toContain("Tarefa da pessoa");
    // Closed, there is nothing left of it either.
    broken.clear();
    await open(address());
    await open("/");
    broken.add("getTaskByCode");
    await open(address());
    expect(words(sheet())).toContain("Não foi possível abrir esta tarefa");
    expect(field("title")).toBeNull();
  });

  it("saves what was typed in a row of the list that could not be read again", async () => {
    await open("/?visao=tarefas&grupo=etapa");
    await click(`Editar tarefa ${code} — Tarefa da pessoa`, main());
    const title = () => main().querySelector<HTMLInputElement>('[data-task-field="title"] input');
    await eventually(() => expect(title()).not.toBeNull());
    await type(title()!, "Título digitado na linha");
    broken.add("listWorkspaceTaskGroups");
    await open("/?visao=tarefas&grupo=etapa");
    expect(words(main())).toContain("Não foi possível carregar as tarefas");
    await eventually(async () => expect((await stored()).title).toBe("Título digitado na linha"));
  });

  it("keeps the client chosen for a new task while the clients fail and come back", async () => {
    const other = await createClient({ name: "Livraria Fictícia", slug: fx.slug() });
    const form = () => document.querySelector<HTMLElement>("dialog[open]")!;
    const titleField = () => form().querySelector<HTMLInputElement>('input[placeholder="Nova tarefa"]')!;
    const failAndComeBack = async (where: string) => {
      broken.add("listClients");
      await open(where);
      expect(failures(form())).toHaveLength(1);
      broken.clear();
      await open(where);
    };
    // Chosen by the person, on a screen of every client.
    await open("/?visao=clientes");
    await click("Nova tarefa");
    await type(titleField(), "Tarefa da livraria");
    await act(async () => [...form().querySelectorAll<HTMLElement>('[role="option"]')].find((item) => words(item).trim() === other.name)!.click());
    await failAndComeBack("/?visao=clientes");
    expect(titleField().value).toBe("Tarefa da livraria");
    await click("Adicionar", form());
    const created = async (title: string) => (await getDb().db.select().from(tasks).where(eq(tasks.title, title)))[0]?.clientId;
    await eventually(async () => expect(await created("Tarefa da livraria")).toBe(other.id));

    // The one of the screen, on the list of a client.
    const list = `/?cliente=${other.slug}&visao=tarefas`;
    await open(list);
    await click("Nova tarefa");
    expect(words(form())).toContain(`Cliente: ${other.name}`);
    await type(titleField(), "Outra da livraria");
    await failAndComeBack(list);
    expect(words(form())).toContain(`Cliente: ${other.name}`);
    expect(titleField().value).toBe("Outra da livraria");
    await click("Adicionar", form());
    await eventually(async () => expect(await created("Outra da livraria")).toBe(other.id));
  });
});

describe("before the data comes", { timeout: 60_000 }, () => {
  const home = (params: Record<string, string> = {}) => Home({ searchParams: Promise.resolve(params) });

  it("shows the frame and says it is loading, with nothing to click and nothing of anyone", async () => {
    await agency("member");
    const element = createElement(Providers, null, fallbackOf(await home({ visao: "clientes" })));
    // As the browser gets it: the words are there before any script runs.
    const html = renderToString(element);
    await act(async () => root.unmount());
    host.innerHTML = html;
    expect(words(host.querySelector('[role="status"]'))).toBe("Carregando a página…");
    expect(words(host.querySelector("h1"))).toBe("Clientes");
    expect(words(host.querySelector("[inert]"))).toContain("Carregando…");
    expect(words(host)).not.toMatch(/Tarefa da pessoa|Tarefa de ninguém|Padaria|Nunca rodou|não configurado/);
    for (const control of host.querySelectorAll("button, a[href], input")) expect(control.closest("[inert]")).not.toBeNull();
    await act(async () => {
      root = hydrateRoot(host, element);
    });
    // ProfileMenu calls useToast on this tree. Without LayerProvider, Astryx mounts ToastViewport
    // on a second root after hydration; React logs that as console.error even though the page is fine.
    await act(async () => {
      await Promise.resolve();
    });
    expect(logged.mock.calls.filter((call: unknown[]) => !isToastViewportActWarning(call))).toEqual([]);
    // No script chooses a shape here, so the one of the phone comes too, with its top and its dock.
    const phone = host.querySelector(".inout-loading-compact")!;
    expect(phone.querySelector(".inout-dock")).not.toBeNull();
    expect(words(phone.querySelector(".inout-frame-bar"))).toContain("Inout");
    expect(phone.querySelector("nav.astryx-side-nav, .inout-frame-menu")).toBeNull();
    expect(host.querySelector(".inout-loading-wide .inout-dock")).toBeNull();
  });

  it("names the task a direct link opens", async () => {
    await agency("admin");
    expect(renderToString(createElement(Providers, null, fallbackOf(await home({ tarefa: code }))))).toContain(`Tarefa ${code}`);
  });

  it("keeps the title of Tipos de atividade in the size it has when the data comes", async () => {
    await agency("admin");
    const page = await ActivityTypesPage();
    const waiting = document.createElement("div");
    waiting.innerHTML = renderToString(createElement(Providers, null, fallbackOf(page)));
    const titles = [...waiting.querySelectorAll("h1")].map((title) => title.className);
    await draw(Promise.resolve(page));
    const { className } = main().querySelector("h1")!;
    expect(titles).toEqual([className, className]);
  });

  it("is never what somebody without a session gets: they go to the login before any read", async () => {
    await agency("admin");
    auth.user = null;
    for (const read of ["listClients", "getTodayAgenda", "listAgentAlerts"]) broken.add(read);
    await expect(home()).rejects.toThrow("redirected to /login");
    await expect(home({ tarefa: code })).rejects.toThrow("redirected to /login");
    await expect(ActivityTypesPage()).rejects.toThrow("redirected to /login");
    expect(logged.mock.calls).toEqual([]);
  });
});
