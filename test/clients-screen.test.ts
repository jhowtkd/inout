// @vitest-environment happy-dom
// "Clientes" (#177), from the address and the person to the screen, with the database: the way in and out, whose
// numbers they are, and every number opening a list with exactly that many tasks.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { eq } from "drizzle-orm";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { Workspace } from "@/app/_components/workspace/Workspace";
import { Providers } from "@/app/providers";
import { getWorkspaceProps } from "@/app/workspace-props";
import { createClient, updateClient, type PriorityViewer } from "@/data";
import { getDb } from "@/db/client";
import { agentAlerts, clients, tasks, users } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The admin numbers are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("clients_screen"), 60_000);
afterAll(() => teardownAgentTestDb());

// Friday, 2026-12-18, 10:00 in São Paulo (UTC-3).
const NOW = new Date("2026-12-18T13:00:00Z");
type Person = PriorityViewer & { user: typeof users.$inferSelect };

describe("Clientes", { timeout: 60_000 }, () => {
  let host: HTMLElement;
  let root: Root;

  beforeEach(() => {
    // Only the date: the database driver needs the real timers.
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    for (const call of Object.values(router)) call.mockReset();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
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
  const newClient = (name: string, slug: string) => createClient({ name, slug });
  async function late(clientId: string, count: number, day: string, assigneeId?: string) {
    for (let index = 0; index < count; index += 1) {
      const row = await insertTaskRow({ clientId, title: "À espera", status: "awaiting_client", dueAt: `${day}T15:00:00Z` });
      if (assigneeId) await getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
    }
  }
  const alertOf = (clientId: string | null, day = "2026-12-18") =>
    getDb().db.insert(agentAlerts).values({
      agent: "meta_ads",
      kind: "no_spend_active",
      severity: "critical",
      title: "Conta ativa sem gasto recente",
      detail: "Sem gasto.",
      metrics: {},
      dedupeKey: `${clientId}:no_spend_active`,
      clientId,
      createdAt: new Date(`${day}T12:00:00Z`),
    });

  const read = (address: string, who: Person) =>
    getWorkspaceProps(Object.fromEntries(new URL(address, "http://inout.test").searchParams), who, new Date());
  let visit = 0;
  async function open(address: string, who: Person, { isPhone = false, isLanding = false } = {}) {
    window.matchMedia = ((query: string) => ({
      matches: isPhone && /767|1279/.test(query),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    if (!isLanding) visit += 1;
    const props = await read(address, who);
    await act(async () => root.render(createElement(Providers, null, createElement(Workspace, { key: visit, user: who.user, ...props }))));
    return props;
  }

  const main = () => host.querySelector<HTMLElement>("main, [role=main]")!;
  const heading = () => host.querySelector("h1")?.textContent?.trim();
  const nameOf = (element: Element) => element.getAttribute("aria-label") ?? element.textContent!.trim();
  const controls = (scope: ParentNode = main()) => [...scope.querySelectorAll<HTMLElement>("button, a")];
  const click = async (name: string, scope?: ParentNode) => {
    const found = controls(scope).find((item) => nameOf(item) === name);
    expect(found, name).toBeDefined();
    await act(async () => found!.click());
  };
  const pushed = () => String(router.push.mock.calls.at(-1)?.[0]);
  const rowsOf = (label: string) => [...main().querySelectorAll(`[aria-label="${label}"] li`)].map((row) => row.textContent);

  async function agency(assigneeId?: string) {
    const girassol = await newClient("Clínica Girassol", "clinica-girassol");
    const escola = await newClient("Escola Monte Azul", "escola-monte-azul");
    const otica = await newClient("Ótica Farol", "otica-farol");
    const cafe = await newClient("Café Encerrado", "cafe-encerrado");
    await alertOf(girassol.id);
    await late(girassol.id, 4, "2026-11-01");
    await late(escola.id, 3, "2026-11-02");
    await late(otica.id, 1, "2026-11-14", assigneeId);
    await updateClient(cafe.id, { archived: true });
    return { girassol, escola, otica };
  }

  it("opens from its address, says how many there are and names the tab", async () => {
    await agency();
    await open("/?visao=clientes", await person(true));
    expect(heading()).toBe("Clientes");
    expect(document.title).toBe("Clientes · Inout");
    expect(main().textContent).toContain("São 3. Comece por este.");
    expect(main().textContent).not.toContain("só as suas tarefas");
    expect(rowsOf("Por onde começar")).toEqual([expect.stringContaining("Clínica GirassolConta ativa sem gasto recente")]);
    expect(rowsOf("Esperando resposta do cliente")).toEqual([
      expect.stringContaining("Escola Monte AzulPrazo mais antigo: 2\u00a0nov"),
      expect.stringContaining("Ótica FarolPrazo mais antigo: 14\u00a0nov"),
    ]);
    // What the agent says counts the client above too, as the whole does
    expect(host.querySelector('[role="complementary"]')?.textContent).toContain(
      "Clínica Girassol, Escola Monte Azul e Ótica Farol somam 8 tarefas atrasadas que esperam resposta.",
    );
  });

  it.each([true, false])("prepares a message for the chosen client only (admin: %s)", async (isAdmin) => {
    const who = await person(isAdmin);
    await agency(who.userId);
    await open("/?visao=clientes", who);
    await click("Preparar cobrança para Ótica Farol");
    expect(pushed()).toBe("/?cliente=otica-farol&visao=cobranca");
    const { topics } = await open(pushed(), who, { isLanding: true });
    expect(heading()).toBe("Cobrança para Ótica Farol");
    expect(topics?.map(({ clientSlug }) => clientSlug)).toEqual(["otica-farol"]);
  });

  it.each([true, false])("every number opens a list with that many tasks (admin: %s)", async (isAdmin) => {
    const who = await person(isAdmin);
    await agency(isAdmin ? undefined : who.userId);
    await open("/?visao=clientes", who);
    const names = controls().map(nameOf).filter((name) => /\d+ tarefas? atrasadas? com o cliente|^Ver a tarefa/.test(name));
    expect(names).toHaveLength(isAdmin ? 3 : 2);
    for (const name of names) {
      await open("/?visao=clientes", who);
      await click(name);
      const { overdueList, filter } = await read(pushed(), who);
      expect(overdueList, name).toHaveLength(Number(/\d+/.exec(name)?.[0] ?? 1));
      expect(filter.origin).toBe("clients");
    }
  });

  it("leads back to Clientes from the list of a number, without its client", async () => {
    await agency();
    const admin = await person(true);
    await open("/?visao=clientes", admin);
    await click("3 tarefas atrasadas com o cliente, Escola Monte Azul");
    expect(pushed()).toBe("/?cliente=escola-monte-azul&atraso=todas&com=cliente&de=clientes");
    await open(pushed(), admin, { isLanding: true });
    expect(heading()).toBe("Atrasadas · Escola Monte Azul");
    await click("Voltar para Clientes");
    expect(router.back).toHaveBeenCalledOnce();
    // From a link there is nothing behind to go back to
    await open("/?cliente=escola-monte-azul&atraso=todas&com=cliente&de=clientes", admin);
    await click("Voltar para Clientes");
    expect(router.replace).toHaveBeenLastCalledWith("/?visao=clientes", { scroll: false });
    expect(heading()).toBe("Clientes");
  });

  it("leads each row to the page of that client, where it can be edited and archived", async () => {
    await agency();
    const admin = await person(true);
    await open("/?visao=clientes", admin);
    await click("Ver todos");
    await act(async () => main().querySelectorAll<HTMLElement>('[aria-label="Clientes ativos"] li button')[2].click());
    expect(pushed()).toBe("/?cliente=otica-farol");
    await open(pushed(), admin, { isLanding: true });
    expect(heading()).toBe("Ótica Farol");
    await click("Mais ações para Ótica Farol");
    const items = [...main().querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);
    expect(items).toEqual(["Editar cliente", "Contas de anúncio", "Gerenciar frentes", "Arquivar cliente", "Excluir cliente"]);
  });

  it("counts only what is theirs for a member, and says so, without hiding a client", async () => {
    const member = await person(false);
    await agency(member.userId);
    await open("/?visao=clientes", member);
    expect(main().textContent).toContain("Aqui contam só as suas tarefas.");
    // The alert is of a client where they hold no task
    expect(rowsOf("Por onde começar")).toEqual([]);
    expect(rowsOf("Esperando resposta do cliente")).toEqual([expect.stringContaining("Ótica Farol")]);
    await click("Ver todos");
    expect(rowsOf("Clientes ativos")).toEqual([
      expect.stringContaining("Clínica GirassolNenhuma tarefa sua"),
      expect.stringContaining("Escola Monte AzulNenhuma tarefa sua"),
      expect.stringContaining("Ótica Farol1 tarefa sua"),
    ]);
    expect(rowsOf("Clientes arquivados")).toEqual([expect.stringContaining("Café Encerrado")]);
  });

  it("opens the form of today beside the title, and only the explanation without any client", async () => {
    const admin = await person(true);
    await open("/?visao=clientes", admin);
    expect(main().textContent).toContain("Nenhum cliente cadastrado ainda.");
    expect(controls().map(nameOf)).not.toContain("Novo cliente");
    await click("Cadastrar cliente");
    expect(document.querySelector("dialog[open]")?.textContent).toContain("Novo cliente");

    await newClient("Ótica Farol", "otica-farol");
    await open("/?visao=clientes", admin, { isPhone: true });
    expect(main().textContent).toContain("É um só. Nenhum pede atenção agora.");
    await click("Novo cliente");
    expect(document.querySelector("dialog[open]")).not.toBeNull();
  });

  it("reaches the archived ones when nothing else is left", async () => {
    const cafe = await newClient("Café Encerrado", "cafe-encerrado");
    await updateClient(cafe.id, { archived: true });
    await open("/?visao=clientes", await person(true));
    expect(main().textContent).toContain("Nenhum cliente ativo: todos estão arquivados.");
    expect(rowsOf("Clientes arquivados")).toEqual([expect.stringContaining("Reativar")]);
  });

  it.each([true, false])("opens the alert of the client whose button was pressed (admin: %s)", async (isAdmin) => {
    const who = await person(isAdmin);
    const { otica } = await agency(who.userId);
    await getDb().db.delete(agentAlerts);
    // First in Alertas: one of every account for the admin and, for the member, one of a client that is not theirs.
    const [first] = await alertOf(isAdmin ? null : (await newClient("Escola Vizinha", "escola-vizinha")).id, "2026-12-01").returning();
    const [own] = await alertOf(otica.id, "2026-12-10").returning();
    await open("/?visao=clientes", who);
    await click("Ver alertas: Ótica Farol");
    expect(pushed()).toBe("/?visao=alertas");
    const items = [...main().querySelectorAll("[data-alert-id]")];
    expect(items.map((item) => item.getAttribute("data-alert-id"))).toEqual([first.id, own.id]);
    expect(items.map((item) => item.querySelector("button")!.getAttribute("aria-expanded"))).toEqual(["false", "true"]);
    expect(main().textContent).not.toContain("Aviso vinculado à tarefa");
  });

  it("asks for new data when the day turns with the screen open", async () => {
    const admin = await person(true);
    await agency();
    await open("/?visao=clientes", admin);
    expect(router.refresh).not.toHaveBeenCalled();
    vi.setSystemTime(new Date("2026-12-19T03:00:01Z"));
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(router.refresh).toHaveBeenCalledOnce();
  });
});
