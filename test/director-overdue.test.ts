// @vitest-environment happy-dom
// The overdue block of Diretoria (#169), from the address and the person to the screen, with the database: every
// number on it opens a list with exactly that many tasks, and the two holders add up to the total of "Hoje".
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { eq } from "drizzle-orm";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { overdueShare } from "@/app/_components/workspace/DirectorOverdue";
import { Workspace } from "@/app/_components/workspace/Workspace";
import { Providers } from "@/app/providers";
import { getWorkspaceProps } from "@/app/workspace-props";
import {
  createActivityType,
  createClient,
  getOverdueOverview,
  listOverdueTasks,
  updateClient,
  type PriorityViewer,
  type TaskStatus,
} from "@/data";
import { getDb } from "@/db/client";
import { clients, tasks, users } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The admin numbers are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("director_overdue"), 60_000);
afterAll(() => teardownAgentTestDb());

// A fixed Friday morning in São Paulo (UTC-3): today is 2026-12-18.
const NOW = new Date("2026-12-18T13:00:00Z");
const noon = (day: string) => `${day}T15:00:00Z`;
const YESTERDAY = noon("2026-12-17");
const TWO_WEEKS = noon("2026-12-04");
const LONG_AGO = noon("2026-10-05");

type Person = PriorityViewer & { user: typeof users.$inferSelect };
async function person(isAdmin: boolean): Promise<Person> {
  const { id } = await fx.createUser();
  const [user] = await getDb()
    .db.update(users)
    .set({ role: isAdmin ? "admin" : "member" })
    .where(eq(users.id, id))
    .returning();
  return { userId: id, isAdmin, user };
}

const newClient = (name: string) => createClient({ name, slug: fx.slug() });

async function add(
  clientId: string,
  status: TaskStatus,
  dueAt: string | null,
  extra: Partial<Parameters<typeof insertTaskRow>[0]> & { assigneeId?: string; times?: number } = {},
) {
  const { assigneeId, times = 1, ...values } = extra;
  let row = null;
  for (let index = 0; index < times; index++) {
    row = await insertTaskRow({ clientId, title: "Tarefa fictícia", dueAt, status, ...values });
    if (assigneeId) await getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
  }
  return row!;
}

/** Six clients with late tasks of the two holders, plus work that must stay out of the numbers. */
async function agency(assigneeId?: string) {
  const [a, b, c, d, e, f] = await Promise.all(
    ["Cliente A", "Cliente B", "Cliente C", "Cliente D", "Cliente E", "Cliente F"].map(newClient),
  );
  await add(a.id, "awaiting_client", LONG_AGO, { times: 4, assigneeId });
  await add(a.id, "todo", YESTERDAY, { times: 2 });
  await add(b.id, "in_progress", TWO_WEEKS, { times: 4 });
  await add(c.id, "client_review", YESTERDAY, { times: 3 });
  // D, E and F tie: who is named and who goes to "Outros" must be the same in the number and in its list.
  for (const client of [d, e, f]) {
    await add(client.id, "todo", LONG_AGO);
    await add(client.id, "awaiting_client", YESTERDAY);
  }
  await add(f.id, "todo", noon("2026-12-19"));
  await add(a.id, "awaiting_client", null);
  await add(a.id, "client_review", noon("2027-01-20"));
  await add(a.id, "done", YESTERDAY);
  const umbrella = await createActivityType({ name: fx.name("Campanha"), area: "management", isUmbrella: true });
  await add(b.id, "client_review", YESTERDAY, { activityTypeId: umbrella.id });
  const archived = await newClient("Cliente Arquivado");
  await add(archived.id, "todo", YESTERDAY);
  await updateClient(archived.id, { archived: true });
  return { a, b, c, d, e, f };
}

describe("overdue tasks in Diretoria", { timeout: 60_000 }, () => {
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
    await db.delete(clients);
  });

  function viewport(isPhone: boolean) {
    window.matchMedia = ((query: string) => ({
      matches: isPhone && /767|1279/.test(query),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  }

  const read = (address: string, who: Person, now = NOW) =>
    getWorkspaceProps(Object.fromEntries(new URL(address, "http://inout.test").searchParams), who, now);

  let visit = 0;
  /** Opens an address as a new page or, with `isLanding`, as the answer to a navigation of the page already open. */
  async function open(address: string, who: Person, { isPhone = false, now = NOW, isLanding = false } = {}) {
    viewport(isPhone);
    if (!isLanding) visit += 1;
    const props = await read(address, who, now);
    await act(async () => root.render(createElement(Providers, null, createElement(Workspace, { key: visit, user: who.user, ...props }))));
    return props;
  }

  const block = () => host.querySelector<HTMLElement>('section[aria-label="Tarefas atrasadas"]')!;
  const nameOf = (element: Element) => element.getAttribute("aria-label") ?? element.textContent!.trim();
  /** The numbers that open something; an age without tasks is a disabled card. */
  const numbers = () =>
    [...block().querySelectorAll("button")].filter(
      (item) => /\d/.test(nameOf(item)) && item.getAttribute("aria-disabled") !== "true" && !item.disabled,
    );

  /** Clicks every number and checks that the address it opens lists exactly that many tasks. */
  async function checkEveryNumber(who: Person, isPhone: boolean) {
    const names = numbers().map(nameOf);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      await open("/?visao=diretoria", who, { isPhone });
      router.push.mockClear();
      const target = numbers().find((item) => nameOf(item) === name)!;
      await act(async () => target.click());
      const address = String(router.push.mock.calls.at(-1)?.[0]);
      const { overdueList } = await read(address, who);
      expect(overdueList, `${name} → ${address}`).toHaveLength(Number(/\d+/.exec(name)![0]));
    }
    return names;
  }

  it.each([false, true])("opens from each number the list it counts, for the whole agency (phone: %s)", async (isPhone) => {
    await agency();
    const admin = await person(true);
    const props = await open("/?visao=diretoria", admin, { isPhone });
    expect(props.todayOverview!.totals.overdue).toBe(20);
    expect(block().querySelector("h2")?.textContent).toBe("Nove em cada dez tarefas abertas estão atrasadas");
    expect(block().textContent).toContain("20 de 23: 10 com a agência e 10 com o cliente");
    expect(block().textContent).toContain("Na agência toda, contando subtarefas");
    // The phone has the same numbers without a table.
    expect(block().querySelector("table") === null).toBe(isPhone);

    const names = await checkEveryNumber(admin, isPhone);
    expect(names).toEqual([
      "10 atrasadas com a agência",
      "10 atrasadas com o cliente",
      "Ver as 20 atrasadas",
      "9 há até 7 dias: abrir a lista de atrasadas",
      "4 de 8 a 30 dias: abrir a lista de atrasadas",
      "7 há mais de 30 dias: abrir a lista de atrasadas",
      "2 atrasadas com a agência, Cliente A",
      "4 atrasadas com o cliente, Cliente A",
      "5 atrasadas com a agência, Cliente B",
      "3 atrasadas com o cliente, Cliente C",
      "1 atrasada com a agência, Cliente F",
      "1 atrasada com o cliente, Cliente F",
      "2 atrasadas com a agência, Outros 2 clientes",
      "2 atrasadas com o cliente, Outros 2 clientes",
    ]);
  });

  it("shows a member only their own tasks, and says so", async () => {
    const member = await person(false);
    await agency(member.userId);
    await open("/?visao=diretoria", member);
    expect(block().textContent).toContain("4 de 4: 0 com a agência e 4 com o cliente");
    expect(block().textContent).toContain("Só as atribuídas a você, contando subtarefas");
    expect(block().querySelector("h2")?.textContent).toBe("Todas as tarefas abertas estão atrasadas");
    expect(await checkEveryNumber(member, false)).toEqual([
      "4 atrasadas com o cliente",
      "Ver as 4 atrasadas",
      "4 há mais de 30 dias: abrir a lista de atrasadas",
      "4 atrasadas com o cliente, Cliente A",
    ]);
    // Zero has nothing to open and no place in the bar, but a screen reader still hears it with its measure.
    await open("/?visao=diretoria", member);
    expect(block().textContent).toContain("0 atrasadas com a agência");
    const parts = [...block().querySelectorAll(".inout-overdue-bar-part")];
    expect(parts.map((part) => part.querySelector("[aria-hidden]")!.textContent)).toEqual(["4Com o cliente"]);
  });

  it("turns the day at midnight in São Paulo, in the numbers and in the lists", async () => {
    const client = await newClient("Cliente A");
    const admin = await person(true);
    await add(client.id, "todo", noon("2026-12-18"));
    // 23:00 of the 18th in São Paulo, already the 19th in UTC.
    await add(client.id, "awaiting_client", "2026-12-19T02:00:00Z");

    const evening = new Date("2026-12-19T02:59:59Z"); // 23:59:59 of the 18th
    await open("/?visao=diretoria", admin, { now: evening });
    expect(block().textContent).toContain("Nenhuma tarefa aberta está atrasada");
    expect(numbers()).toEqual([]);
    expect((await read("/?atraso=todas&com=cliente", admin, evening)).overdueList).toEqual([]);

    const midnight = new Date("2026-12-19T03:00:00Z");
    await open("/?visao=diretoria", admin, { now: midnight });
    expect(numbers().slice(0, 3).map(nameOf)).toEqual(["1 atrasada com a agência", "1 atrasada com o cliente", "Ver as 2 atrasadas"]);
    expect((await read("/?atraso=todas&com=cliente", admin, midnight)).overdueList).toHaveLength(1);
    expect((await read("/?atraso=todas&com=agencia", admin, midnight)).overdueList).toHaveLength(1);
  });

  it("asks for the numbers again when the day turns with Diretoria on the screen", async () => {
    const admin = await person(true);
    await open("/?visao=diretoria", admin);
    expect(router.refresh).not.toHaveBeenCalled();
    vi.setSystemTime(new Date("2026-12-19T13:00:00Z"));
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("goes back to Diretoria from a list it opened, also after a reload, and to Hoje from the others", async () => {
    const { a } = await agency();
    const admin = await person(true);
    await open("/?visao=diretoria", admin);
    await act(async () => numbers().find((item) => nameOf(item) === "4 atrasadas com o cliente, Cliente A")!.click());
    const address = String(router.push.mock.calls.at(-1)?.[0]);
    expect(address).toBe(`/?cliente=${a.slug}&atraso=todas&com=cliente&de=diretoria`);

    await open(address, admin, { isLanding: true });
    expect(host.querySelector("h1")?.textContent).toBe("Atrasadas · Cliente A");
    expect(host.textContent).toContain("4 tarefas atrasadas · com o cliente · de toda a equipe, contando subtarefas");
    const back = () => [...host.querySelectorAll("button")].find((item) => /^Voltar/.test(item.textContent ?? ""))!;
    expect(back().textContent).toBe("Voltar para Diretoria");
    await act(async () => back().click());
    expect(router.back).toHaveBeenCalledTimes(1);

    // Reloaded, there is no entry of ours behind: the address still says where the list came from.
    router.back.mockClear();
    await open(address, admin);
    await act(async () => back().click());
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenLastCalledWith("/?visao=diretoria", { scroll: false });

    await open("/?atraso=todas", admin);
    expect(back().textContent).toBe("Voltar para Hoje");
  });
});

describe("overdueShare", () => {
  it.each([
    [0, 0, "Nenhuma tarefa aberta está atrasada"],
    [0, 12, "Nenhuma tarefa aberta está atrasada"],
    [1, 1, "A única tarefa aberta está atrasada"],
    [1, 3, "1 das 3 tarefas abertas está atrasada"],
    [2, 3, "2 das 3 tarefas abertas estão atrasadas"],
    [3, 3, "Todas as tarefas abertas estão atrasadas"],
    [1, 200, "Menos de uma em cada dez tarefas abertas está atrasada"],
    [1, 10, "Uma em cada dez tarefas abertas está atrasada"],
    [72, 171, "Quatro em cada dez tarefas abertas estão atrasadas"],
    [199, 200, "Quase todas as tarefas abertas estão atrasadas"],
  ])("%i of %i: %s", (overdue, open, words) => {
    expect(overdueShare(overdue, open)).toBe(words);
  });
});

describe("getOverdueOverview", () => {
  afterEach(async () => {
    await getDb().db.delete(tasks);
    await getDb().db.delete(clients);
  });

  it("adds up to the total of Hoje by age, by holder and by client, from one snapshot", async () => {
    await agency();
    const admin = await person(true);
    const spy = vi.spyOn(getDb().db, "transaction");
    const { today, overdue } = await getOverdueOverview(admin, NOW);
    const opened = spy.mock.calls.map(([, config]) => config);
    spy.mockRestore();
    expect(opened).toEqual([{ isolationLevel: "repeatable read", accessMode: "read only" }]);

    const { ages, totals, others } = overdue;
    expect(totals.withAgency + totals.withClient).toBe(today.totals.overdue);
    expect(ages.upToWeek + ages.upToMonth + ages.older).toBe(today.totals.overdue);
    for (const key of ["withAgency", "withClient"] as const) {
      expect(overdue.clients.reduce((sum, row) => sum + row[key], others![key])).toBe(totals[key]);
    }
    // The same names as the table of "Hoje", tie included.
    expect(overdue.clients.map((row) => row.clientName)).toEqual(today.clients.map((row) => row.clientName));
    expect(others!.clientCount).toBe(2);
  });

  describe("the clients to decide about", () => {
    const names = async (who: PriorityViewer, now = NOW) => {
      const { waitingClient, longOverdueClient } = (await getOverdueOverview(who, now)).overdue;
      return [waitingClient, longOverdueClient].map(
        (client) => client && [client.clientName, client.withAgency, client.withClient],
      );
    };

    it("are the one with most late tasks where half or more wait on it, and the one where all of it is over 30 days late", async () => {
      const [most, waiting, waitingLess, old, oldLess] = await Promise.all(
        ["Mais atrasos", "Metade espera", "Todas esperam", "Tudo antigo", "Antigo menor"].map(newClient),
      );
      // The most late tasks of all, but less than half wait on the client, and one is recent.
      await add(most.id, "todo", LONG_AGO, { times: 4 });
      await add(most.id, "awaiting_client", YESTERDAY, { times: 3 });
      await add(waiting.id, "todo", YESTERDAY, { times: 2 });
      await add(waiting.id, "client_review", YESTERDAY, { times: 2 });
      await add(waitingLess.id, "client_review", YESTERDAY, { times: 3 });
      await add(old.id, "todo", LONG_AGO, { times: 2 });
      await add(oldLess.id, "todo", LONG_AGO);
      expect(await names(await person(true))).toEqual([
        ["Metade espera", 2, 2],
        ["Tudo antigo", 2, 0],
      ]);
    });

    it("are never the same client twice, and a tie falls to the name", async () => {
      const [b, a, c] = await Promise.all(["Cliente B", "Cliente A", "Cliente C"].map(newClient));
      for (const client of [b, a]) await add(client.id, "awaiting_client", LONG_AGO, { times: 2 });
      expect(await names(await person(true))).toEqual([
        ["Cliente A", 0, 2],
        ["Cliente B", 0, 2],
      ]);
      await getDb().db.delete(tasks).where(eq(tasks.clientId, b.id));
      await add(c.id, "todo", noon("2026-12-19"));
      expect(await names(await person(true))).toEqual([["Cliente A", 0, 2], null]);
    });

    it("turn with the day: 30 days late is not over 30 days", async () => {
      const client = await newClient("Cliente A");
      await add(client.id, "todo", noon("2026-11-18"));
      const admin = await person(true);
      expect(await names(admin, new Date("2026-12-19T02:59:59Z"))).toEqual([null, null]);
      expect(await names(admin, new Date("2026-12-19T03:00:00Z"))).toEqual([null, ["Cliente A", 1, 0]]);
    });

    it("count for a member only their own tasks", async () => {
      const member = await person(false);
      const client = await newClient("Cliente A");
      await add(client.id, "todo", LONG_AGO, { times: 3 });
      expect(await names(member)).toEqual([null, null]);
      await add(client.id, "awaiting_client", YESTERDAY, { assigneeId: member.userId });
      expect(await names(member)).toEqual([["Cliente A", 0, 1], null]);
      expect(await names(await person(true))).toEqual([null, null]);
    });
  });

  it("refuses a holder that does not exist", async () => {
    const admin = await person(true);
    await expect(listOverdueTasks(admin, { slice: "todas", holder: "todos" as "client" }, NOW)).rejects.toMatchObject({
      code: "invalid_input",
    });
  });
});
