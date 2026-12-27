// @vitest-environment happy-dom
// "Diretoria" (#179), from the address and the person to the screen, with the database: the month, the way to the
// budgets that are missing, whose late work it is, and every number opening a list with exactly that many tasks.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { eq } from "drizzle-orm";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const session = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("@/auth/session", async (original) => ({
  ...(await original<typeof import("@/auth/session")>()),
  requireAuth: async () => ({ user: session.user }),
}));

import { Workspace } from "@/app/_components/workspace/Workspace";
import { Providers } from "@/app/providers";
import { getWorkspaceProps } from "@/app/workspace-props";
import { createAdAccount, createClient, setAccountBudgetForMonth, type PriorityViewer } from "@/data";
import { getDb } from "@/db/client";
import { adAccountDaily, adAccounts, clients, tasks, users } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The numbers are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("director_screen"), 60_000);
afterAll(() => teardownAgentTestDb());

// Friday, 2026-12-18, 10:00 in São Paulo (UTC-3).
const NOW = new Date("2026-12-18T13:00:00Z");
type Person = PriorityViewer & { user: typeof users.$inferSelect };

describe("Diretoria", { timeout: 60_000 }, () => {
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
    await db.delete(tasks);
    await db.delete(adAccountDaily);
    await db.delete(adAccounts);
    await db.delete(clients);
  });

  async function person(isAdmin: boolean): Promise<Person> {
    const { id } = await fx.createUser();
    const role = isAdmin ? "admin" : "member";
    const [user] = await getDb().db.update(users).set({ role }).where(eq(users.id, id)).returning();
    session.user = user;
    return { userId: id, isAdmin, user };
  }

  let sequence = 0;
  /** A client with one account: what it spent on a day of December and the budget of that month. */
  async function spender(name: string, spendCents: number | null, budgetCents: number | null) {
    sequence += 1;
    const client = await createClient({ name, slug: fx.slug() });
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: String(10_000_000 + sequence),
      name: `${name} Meta`,
    });
    if (budgetCents !== null) await setAccountBudgetForMonth(account.id, "2026-12", budgetCents);
    if (spendCents !== null) {
      await getDb().db.insert(adAccountDaily).values({ adAccountId: account.id, day: "2026-12-10", spendCents, collectedAt: NOW });
    }
    return { client, account };
  }
  async function late(clientId: string, count: number, status: "todo" | "awaiting_client", day: string, assigneeId?: string) {
    for (let index = 0; index < count; index += 1) {
      const row = await insertTaskRow({ clientId, title: "Tarefa fictícia", status, dueAt: `${day}T15:00:00Z` });
      if (assigneeId) await getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
    }
  }
  async function agency(assigneeId?: string) {
    const capivara = await spender("Livraria Capivara", 1_800_000, null);
    const girassol = await spender("Clínica Girassol", 900_000, 2_000_000);
    const jatoba = await spender("Móveis Jatobá", null, null);
    await late(girassol.client.id, 3, "awaiting_client", "2026-12-10");
    await late(girassol.client.id, 1, "todo", "2026-12-10");
    await late(jatoba.client.id, 2, "todo", "2026-10-01", assigneeId);
    return { capivara, girassol, jatoba };
  }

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
  }

  const text = (element: Element | null | undefined) => (element?.textContent ?? "").replaceAll("\u00a0", " ");
  const main = () => host.querySelector<HTMLElement>("main, [role=main]")!;
  const section = (name: string) => main().querySelector<HTMLElement>(`section[aria-label="${name}"]`);
  const nameOf = (element: Element) => element.getAttribute("aria-label") ?? element.textContent!.trim();
  const click = async (name: string, scope: ParentNode = main()) => {
    const found = [...scope.querySelectorAll<HTMLElement>("button, a, [role=radio]")].find((item) => nameOf(item) === name);
    expect(found, name).toBeDefined();
    await act(async () => found!.click());
  };
  const decisions = () => [...section("Para decidir")!.querySelectorAll("li")].map(text);
  const pushed = () => String(router.push.mock.calls.at(-1)?.[0]);
  const accountRows = () => [...main().querySelectorAll('section[aria-label^="Contas de anúncio"] tbody tr')].map(text);

  it("opens on the month so far, with the split, what to decide and the late work", async () => {
    await agency();
    await open("/?visao=diretoria", await person(true));
    expect(text(host.querySelector("h1"))).toBe("Dezembro até aqui");
    expect(document.title).toBe("Resumo Executivo · Diretoria · Inout");
    expect(text(main())).toContain("R$ 27 mil em anúncios no Meta, em 2 clientes.");
    expect(text(section("Divisão do gasto"))).toContain("1 conta sem dados ficou fora desta divisão.");
    expect(decisions()).toEqual([
      "2 contas sem verbaSem ela, não dá para ver o ritmo do mêsDefinir verbas",
      "Clínica Girassol3 dos 4 atrasos esperam o cliente4 atrasos",
      "Móveis JatobáTudo venceu há mais de 30 dias2 atrasos",
    ]);
    const decisionRows = [...section("Para decidir")!.querySelectorAll("li")];
    expect(decisionRows[0]?.querySelector(".inout-row-open")).toBeNull();
    expect(decisionRows[1]?.querySelector(".inout-row-open")).not.toBeNull();
    expect(decisionRows[2]?.querySelector(".inout-row-open")).not.toBeNull();
    expect(text(section("Tarefas atrasadas"))).toContain("6 de 6: 3 com a agência e 3 com o cliente");
    expect(text(main())).not.toContain("só as suas tarefas");
    expect(text(host.querySelector('[role="complementary"]'))).toContain(
      "Livraria Capivara tem o maior gasto de dezembro, R$ 18 mil, e está sem verba definida.",
    );
  });

  it("leads from the number of a client to a list with exactly that many tasks, and from the row to the client", async () => {
    const admin = await person(true);
    const { girassol } = await agency();
    await open("/?visao=diretoria", admin);
    await click("4 atrasos, Clínica Girassol: abrir a lista");
    expect(pushed()).toBe(`/?cliente=${girassol.client.slug}&atraso=todas&de=diretoria`);
    expect((await read(pushed(), admin)).overdueList).toHaveLength(4);

    await open("/?visao=diretoria", admin);
    await act(async () => section("Para decidir")!.querySelectorAll("li")[1].querySelector("button")!.click());
    expect(pushed()).toBe(`/?cliente=${girassol.client.slug}`);
    expect(await read(pushed(), admin)).toMatchObject({ initialView: "client", clientPage: { state: "active", name: girassol.client.name } });
  });

  it("counts for a member only their own late work, says so, and still shows the spend of everyone", async () => {
    const member = await person(false);
    await agency(member.userId);
    await open("/?visao=diretoria", member);
    expect(text(main())).toContain("R$ 27 mil em anúncios no Meta, em 2 clientes.");
    expect(decisions()).toEqual([
      expect.stringContaining("2 contas sem verba"),
      "Móveis JatobáTudo venceu há mais de 30 dias2 atrasos",
    ]);
    expect(text(section("Para decidir"))).toContain("Os atrasos contam só as suas tarefas.");
  });

  it.each([
    ["the row", async () => click("Definir verbas")],
    ["the notice of the agent", async () => click("Definir verbas", host.querySelector('[role="complementary"]')!)],
  ])("goes from %s to the accounts without a budget, and back to all of them", async (_, define) => {
    await agency();
    await open("/?visao=diretoria", await person(true));
    expect(accountRows()).toHaveLength(3);
    await define();
    expect(document.activeElement).toBe(section("Contas de anúncio sem verba"));
    expect(accountRows()).toEqual([expect.stringContaining("Livraria Capivara"), expect.stringContaining("Móveis Jatobá")]);
    // The total is of every account
    expect(section("Contas de anúncio sem verba")!.querySelector("tfoot")).toBeNull();
    expect(router.push).not.toHaveBeenCalled();

    await click("Ver todas as contas");
    expect(document.activeElement).toBe(section("Contas de anúncio"));
    expect(accountRows()).toHaveLength(3);
    expect(section("Contas de anúncio")!.querySelector("tfoot")).not.toBeNull();
  });

  it("opens the account to define its budget, and gives the focus to the accounts once it left the list", async () => {
    const { capivara, jatoba } = await agency();
    const admin = await person(true);
    await open("/?visao=diretoria", admin);
    await click("Definir verbas");
    await click("Definir verba: Livraria Capivara, Livraria Capivara Meta");
    const dialog = () => document.querySelector<HTMLElement>("dialog[open]")!;
    // Real time: the accounts come from the database, and only the date is simulated
    for (let turn = 0; turn < 80 && !dialog().textContent!.includes("Conta escolhida"); turn += 1) {
      await act(() => new Promise((resolve) => setTimeout(resolve, 25)));
    }
    expect(dialog().textContent).toContain("Conta escolhida");
    expect(dialog().textContent).toContain("Livraria Capivara");

    // What the server action brings back after the budget is saved
    await setAccountBudgetForMonth(capivara.account.id, "2026-12", 1_000_000);
    await open("/?visao=diretoria", admin, { isLanding: true });
    await click("Fechar", dialog());
    expect(document.activeElement).toBe(section("Contas de anúncio sem verba"));
    expect(accountRows()).toEqual([expect.stringContaining("Móveis Jatobá")]);

    await setAccountBudgetForMonth(jatoba.account.id, "2026-12", 1_000_000);
    await open("/?visao=diretoria", admin, { isLanding: true });
    expect(text(section("Contas de anúncio sem verba"))).toContain("Todas as contas têm verba em dezembro.");
    expect(decisions()[0]).toContain("Clínica Girassol");
  });

  it("goes from Ver por cliente to the table of the clients", async () => {
    await agency();
    await open("/?visao=diretoria", await person(true));
    await click("Ver por cliente");
    expect(document.activeElement).toBe(section("Atrasadas por cliente"));
  });

  it("starts the month over at midnight in São Paulo: no spend, no budget, nothing said as zero", async () => {
    const admin = await person(true);
    await agency();
    vi.setSystemTime(new Date("2027-01-01T02:59:59Z")); // 23:59:59 of December 31
    await open("/?visao=diretoria", admin);
    expect(text(host.querySelector("h1"))).toBe("Dezembro até aqui");
    vi.setSystemTime(new Date("2027-01-01T03:00:00Z"));
    await open("/?visao=diretoria", admin);
    expect(text(host.querySelector("h1"))).toBe("Janeiro começa hoje");
    expect(text(main())).toContain("O primeiro gasto do mês aparece amanhã.");
    expect(decisions()[0]).toContain("3 contas sem verba");
    expect(text(main())).not.toContain("R$ 0");
    // The late work is not of the month
    expect(host.querySelector('[role="complementary"] section[aria-label="Recado do agente"]')).toBeNull();
  });

  it("explains itself with nothing to show", async () => {
    await open("/?visao=diretoria", await person(true));
    expect(text(main())).toContain("Nenhuma conta de anúncio ativa no Meta.");
    expect(text(section("Para decidir"))).toContain("Nada pede decisão agora.");
    expect(text(section("Tarefas atrasadas"))).toContain("Nenhuma tarefa aberta na agência");
  });

  it.each([false, true])("has one highlighted action (phone: %s)", async (isPhone) => {
    await agency();
    await open("/?visao=diretoria", await person(true), { isPhone });
    const primary = [...main().querySelectorAll('[class*="astryx-button"][data-variant="primary"], .astryx-button.primary')];
    expect(primary.map(text)).toEqual(["Definir verbas"]);
  });
});
