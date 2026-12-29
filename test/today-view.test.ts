// @vitest-environment happy-dom
// "Hoje" (#170), from the address and the person to the screen, with the database: the phrase of the day, the week,
// what to start by, and every number opening a list with exactly that many tasks.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { eq } from "drizzle-orm";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/actions", async (original) => ({
  ...await original<typeof import("@/app/actions")>(),
  listOverdueTasksAction: vi.fn(),
}));

import { listOverdueTasksAction } from "@/app/actions";
import { Workspace } from "@/app/_components/workspace/Workspace";
import { Providers } from "@/app/providers";
import { getWorkspaceProps } from "@/app/workspace-props";
import { createClient, listOverdueTasks, updateClient, type PriorityViewer } from "@/data";
import { getDb } from "@/db/client";
import { agentAlerts, clients, tasks, users } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The admin numbers are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("today_view"), 60_000);
afterAll(() => teardownAgentTestDb());

// Tuesday, 2026-12-15, 10:00 in São Paulo (UTC-3): the week goes from Monday 14 to Sunday 20.
const NOW = new Date("2026-12-15T13:00:00Z");
type Person = PriorityViewer & { user: typeof users.$inferSelect };

describe("Hoje", { timeout: 60_000 }, () => {
  let host: HTMLElement;
  let root: Root;
  let clientId: string;

  beforeEach(async () => {
    // Only the date: the database driver needs the real timers.
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    for (const call of Object.values(router)) call.mockReset();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    clientId = (await createClient({ name: "Padaria Fictícia", slug: fx.slug() })).id;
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

  type Extra = Partial<Parameters<typeof insertTaskRow>[0]> & { assigneeId?: string };
  async function add(title: string, day: string | null, { assigneeId, ...values }: Extra = {}) {
    const row = await insertTaskRow({ clientId, title, status: "todo", dueAt: day && `${day}T15:00:00Z`, ...values });
    if (assigneeId) await getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
    return row;
  }
  const times = async (count: number, title: string, day: string | null, extra?: Extra) => {
    for (let index = 1; index <= count; index += 1) await add(`${title} ${index}`, day, extra);
  };

  const read = (address: string, who: Person, now = new Date()) =>
    getWorkspaceProps(Object.fromEntries(new URL(address, "http://inout.test").searchParams), who, now);

  let visit = 0;
  async function open(address: string, who: Person, { isPhone = false, isLanding = false } = {}) {
    window.matchMedia = ((query: string) => ({
      matches: isPhone && /767|1279/.test(query),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    if (!isLanding) visit += 1;
    vi.mocked(listOverdueTasksAction).mockReset().mockImplementation(async (input) => ({
      ok: true, data: await listOverdueTasks(who, input),
    }));
    const props = await read(address, who);
    await act(async () => root.render(createElement(Providers, null, createElement(Workspace, { key: visit, user: who.user, ...props }))));
    return props;
  }

  const main = () => host.querySelector<HTMLElement>("main, [role=main]")!;
  const heading = () => host.querySelector("h1")?.textContent?.trim();
  const nameOf = (element: Element) => element.getAttribute("aria-label") ?? element.textContent!.trim();
  const buttons = () => [...main().querySelectorAll("button")];
  const button = (name: string | RegExp) =>
    buttons().find((item) => (typeof name === "string" ? nameOf(item) === name : name.test(nameOf(item))));
  const click = async (name: string | RegExp) => {
    const found = button(name);
    expect(found, String(name)).toBeDefined();
    await act(async () => found!.click());
    return String((router.push.mock.calls.at(-1) ?? router.replace.mock.calls.at(-1))?.[0]);
  };
  const rows = () => [...main().querySelectorAll("ul li")].map((row) => row.textContent);
  const week = () => [...main().querySelectorAll('ol[aria-label="Prazos da semana"] > li')];

  /** Clicks every number of the screen and checks that the address it opens lists exactly that many tasks. */
  async function checkEveryNumber(who: Person) {
    await open("/", who);
    const names = buttons().map(nameOf).filter((name) => /^(Mais |Ver as )?\d|: abrir a lista$/.test(name));
    for (const name of names) {
      await open("/", who);
      router.push.mockClear();
      // A whole group is a tab of Tarefas (#171); a part of one is a list of its own.
      const { linesBehind, taskGroupList } = await read(await click(name), who);
      expect(linesBehind?.length ?? taskGroupList?.counts[taskGroupList.group], name).toBe(Number((/(\d+) prazo/.exec(name) ?? /(\d+)/.exec(name))![1]));
    }
    return names;
  }

  it("says nothing is due, names the next deadline and offers what to resume, with the first to continue", async () => {
    await add("Vitrine de outono", "2026-12-17");
    await add("Campanha antiga", "2026-03-09", { status: "in_progress", priority: "urgent" });
    await add("Relatório parado", "2026-11-03");
    await times(3, "Outra atrasada", "2026-12-01");
    await times(2, "Com o cliente", null, { status: "awaiting_client" });
    await add("Ideia solta", null);
    const admin = await person(true);
    await open("/", admin);

    expect(heading()).toBe("Nada vence hoje");
    expect(document.title).toBe("Hoje, terça 15/12 · Inout");
    expect(main().textContent).toContain("O próximo prazo é na quinta: Vitrine de outono (Padaria Fictícia).");
    expect(main().textContent).not.toContain("Aqui aparecem só as suas tarefas");
    expect(main().querySelector("h2")?.textContent).toBe("Bom momento para retomar uma destas");
    expect(rows()).toEqual([
      "Campanha antigaPadaria Fictícia · Urgenteera para 9 marContinuar",
      "Relatório paradoPadaria Fictíciaera para 3 nov",
      "Outra atrasada 1Padaria Fictíciaera para 1 dez",
    ]);
    const startRows = [...main().querySelectorAll("ul li")];
    expect(startRows[0]?.querySelector(".inout-row-open")).toBeNull();
    expect(startRows[1]?.querySelector(".inout-row-open")).not.toBeNull();
    expect(startRows[2]?.querySelector(".inout-row-open")).not.toBeNull();
    // The week, with today marked and the next deadline named.
    expect(week().map((day) => day.textContent)).toEqual([
      "seg 14 sem prazo", "ter 15 sem prazo", "qua 16 sem prazo", "qui 17 1 prazo", "sex 18 sem prazo", "sáb 19 sem prazo", "dom 20 sem prazo",
    ]);
    expect(week().map((day) => day.getAttribute("aria-current"))).toEqual([null, "date", null, null, null, null, null]);
    // Neither the table by client nor the ages: they live in Diretoria.
    expect(main().querySelector("table")).toBeNull();
    expect(main().textContent).not.toContain("há até 7 dias");

    expect(await checkEveryNumber(admin)).toEqual([
      "qui 17, 1 prazo: abrir a lista", "2 outras atrasadas", "2 com o cliente", "1 sem prazo",
    ]);
    await open("/", admin);
    expect(await click("Ver o atraso por cliente na Diretoria")).toBe("/?visao=diretoria");
    await open("/", admin);
    expect(await click("Ver todas")).toBe("/?visao=tarefas");
    await open("/", admin);
    router.push.mockClear();
    expect(await click("Continuar: Campanha antiga")).toMatch(/^\/\?tarefa=IN-\d+&visao=hoje$/);
  });

  it("does not promise tasks to resume when the queue has none", async () => {
    await add("Vitrine de outono", "2026-12-17");
    await open("/", await person(true));
    expect(heading()).toBe("Nada vence hoje");
    expect(main().querySelector("h2")?.textContent).toBe("Comece por aqui");
    expect(main().textContent).toContain("Nenhuma tarefa pede prioridade agora.");
    expect(main().textContent).toContain("Nada atrasado, sem prazo ou com o cliente.");
  });

  it("says nothing else is left when the suggestion is the only late task", async () => {
    await add("Relatório parado", "2026-11-03");
    await open("/", await person(true));
    expect(rows()).toEqual(["Relatório paradoPadaria Fictíciaera para 3 novComeçar"]);
    expect(main().textContent).toContain("Nada mais atrasado, sem prazo ou com o cliente.");
  });

  it.each([
    [1, "Um prazo hoje"],
    [3, "Três prazos hoje"],
  ])("says how many are due with %i, and what comes after today", async (count, title) => {
    await times(count, "De hoje", "2026-12-15");
    await add("Da outra semana", "2027-01-04");
    const admin = await person(true);
    await open("/", admin);
    expect(heading()).toBe(title);
    expect(main().textContent).toContain("Depois de hoje, o próximo é em 4 jan 2027: Da outra semana (Padaria Fictícia).");
    // Due today alone does not reach the queue: the line under it leads there.
    expect(main().textContent).toContain("Nenhuma tarefa pede prioridade agora.");
    const words = count === 1 ? "1 prazo" : `${count} prazos`;
    expect(await checkEveryNumber(admin)).toEqual([`ter 15, ${words}: abrir a lista`, `${count} para hoje`]);
  });

  it("keeps a full day to what is due today, names the next free day and counts what is left", async () => {
    await add("Atrasada urgente", "2026-12-01", { priority: "urgent" });
    await add("Quarta", "2026-12-16");
    await times(8, "De hoje", "2026-12-15");
    await add("De hoje, alta", "2026-12-15", { priority: "high" });
    const admin = await person(true);
    await open("/", admin);
    expect(heading()).toBe("Hoje está cheio");
    expect(main().textContent).toContain("São 9 prazos, e quinta está livre.");
    expect(main().querySelector("h2")?.textContent).toBe("Comece por estas três");
    expect(rows()).toEqual([
      "De hoje, altaPadaria Fictícia · Prioridade altavence hojeComeçar",
      "De hoje 1Padaria Fictíciavence hoje",
      "De hoje 2Padaria Fictíciavence hoje",
    ]);
    expect(week()[3].textContent).toBe("qui 17 livre");
    expect(week()[4].textContent).toBe("sex 18 sem prazo");
    expect(main().textContent).not.toContain("atrasada");
    expect(await checkEveryNumber(admin)).toEqual([
      "ter 15, 9 prazos: abrir a lista", "qua 16, 1 prazo: abrir a lista", "Mais 6 para hoje", "Ver as 9 de hoje",
    ]);
  });

  it("says only the first reason of each suggestion on a phone, and every one from a tablet up", async () => {
    await getDb().db.insert(agentAlerts).values({
      agent: "meta_ads", clientId, kind: "pace_above", severity: "critical", state: "open", title: "Conta parada", detail: "Fictício.", metrics: {},
      dedupeKey: `${fx.run}-reasons`,
    });
    const { id } = await add("Campanha antiga", "2026-03-09", { status: "in_progress", priority: "urgent" });
    await getDb().db.update(tasks).set({ source: "agent" }).where(eq(tasks.id, id));
    await add("Relatório parado", "2026-11-03", { priority: "high" });
    await add("Ideia solta", null);
    const admin = await person(true);

    await open("/", admin);
    expect(rows()).toEqual([
      "Campanha antigaPadaria Fictícia · Urgente · Cliente com alerta crítico · Criada pelo agenteera para 9 marContinuar",
      "Relatório paradoPadaria Fictícia · Prioridade alta · Cliente com alerta críticoera para 3 nov",
      "Ideia soltaPadaria Fictícia · Cliente com alerta críticosem prazo",
    ]);

    // The whole text of the row, hidden parts included: a screen reader hears what is on the screen.
    await open("/", admin, { isPhone: true });
    expect(rows()).toEqual([
      "Campanha antigaPadaria Fictícia · Urgente · era para 9 marContinuar",
      "Relatório paradoPadaria Fictícia · Prioridade alta · era para 3 nov",
      "Ideia soltaPadaria Fictícia · Cliente com alerta crítico · sem prazo",
    ]);
  });

  it("promises no free day when the week has none", async () => {
    await times(4, "De hoje", "2026-12-15");
    for (const day of ["2026-12-16", "2026-12-17", "2026-12-18"]) await add("Outro dia", day);
    const admin = await person(true);
    await open("/", admin);
    expect(main().textContent).toContain("São 4 prazos, e nenhum outro dia útil desta semana está livre.");
    expect(main().textContent).not.toContain("livre.livre");

    // On Friday there is no business day left to talk about.
    vi.setSystemTime(new Date("2026-12-18T13:00:00Z"));
    await times(3, "De sexta", "2026-12-18");
    await open("/", admin);
    expect(main().textContent).toContain("São 4 prazos.");
  });

  it("shows a member only their own work, and says so", async () => {
    const member = await person(false);
    await add("Minha", "2026-12-16", { assigneeId: member.userId });
    await add("Minha atrasada", "2026-12-01", { assigneeId: member.userId });
    await times(5, "Da equipe", "2026-12-15");
    await open("/", member);
    expect(heading()).toBe("Nada vence hoje");
    expect(main().textContent).toContain("O próximo prazo é amanhã: Minha (Padaria Fictícia).");
    expect(main().textContent).toContain("Aqui aparecem só as suas tarefas.");
    expect(main().querySelector("h2")?.textContent).toBe("Bom momento para retomar esta");
    expect(await checkEveryNumber(member)).toEqual(["qua 16, 1 prazo: abrir a lista"]);
  });

  it("explains itself to a person without any task and leads to Tarefas", async () => {
    await times(4, "Da equipe", "2026-12-15");
    await open("/", await person(false));
    expect(heading()).toBe("Nada vence hoje");
    expect(main().textContent).toContain("Nenhuma tarefa aberta está com você.");
    expect(main().querySelector("h2")?.textContent).toBe("Nenhuma tarefa está com você");
    expect(week()).toEqual([]);
    // The groups would be just as empty: the list by stage has the team's.
    expect(main().textContent).toContain("veja as da equipe na lista por etapa");
    expect(await click("Ver tarefas")).toBe("/?grupo=etapa");
  });

  it("opens the list of a number with its own title, back to Hoje, without the late work in red", async () => {
    await times(5, "Atrasada", "2026-12-01");
    const admin = await person(true);
    await open("/", admin);
    const address = await click("2 outras atrasadas");
    expect(address).toMatch(/^\/\?lista=atrasadas&exceto=IN-\d+%2CIN-\d+%2CIN-\d+&visao=tarefas$/);
    expect(heading()).toBe("Atrasadas");

    await open(address, admin, { isLanding: true });
    expect(main().textContent).toContain("2 tarefas · com a agência · sem as 3 que Hoje já mostra · na agência toda, contando subtarefas");
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toContain("era para 1 dez");
    expect(main().querySelector('[data-variant="error"]')).toBeNull();
    expect(host.querySelector('input[placeholder="Buscar tarefa..."]')).toBeNull();
    await click("Voltar para Hoje");
    expect(router.back).toHaveBeenCalledTimes(1);

    // Reloaded, there is no entry of ours behind.
    await open(address, admin);
    router.push.mockClear();
    expect(await click("Voltar para Hoje")).toBe("/?visao=hoje");
    expect(router.replace).toHaveBeenLastCalledWith("/?visao=hoje", { scroll: false });
  });

  it("opens the whole group when the tasks it shows are of another one, and leaves none out later", async () => {
    const shown = await add("Atrasada sugerida", "2026-12-01");
    await add("Ideia solta", null);
    const admin = await person(true);
    await open("/", admin);
    expect(rows()).toHaveLength(1);
    const address = await click("1 sem prazo");
    expect(address).toBe("/?lista=sem-prazo&visao=tarefas");
    expect((await read(address, admin)).taskGroupList).toMatchObject({ group: "undated", counts: { undated: 1 } });

    // Without its deadline, the task that was suggested is one more of the group.
    await getDb().db.update(tasks).set({ dueAt: null }).where(eq(tasks.id, shown.id));
    expect((await read(address, admin)).taskGroupList!.lines.map(({ title }) => title).sort()).toEqual(["Atrasada sugerida", "Ideia solta"]);
  });

  it("leaves out of a list only the tasks of that group it shows, and says how many", async () => {
    await add("Atrasada sugerida", "2026-12-01");
    const undated = await add("Urgente sem prazo", null, { priority: "urgent" });
    const waiting = await add("Urgente com o cliente", "2026-12-01", { priority: "urgent", status: "client_review" });
    await times(2, "Ideia solta", null);
    await times(2, "Em aprovação", null, { status: "client_review" });
    const admin = await person(true);
    await open("/", admin);
    expect(rows()).toHaveLength(3);
    expect(await checkEveryNumber(admin)).toEqual(["2 com o cliente", "2 sem prazo"]);

    for (const [name, group, { number }] of [["2 sem prazo", "sem-prazo", undated], ["2 com o cliente", "com-cliente", waiting]] as const) {
      await open("/", admin);
      router.push.mockClear();
      const address = await click(name);
      expect(address).toBe(`/?lista=${group}&exceto=IN-${number}&visao=tarefas`);
      await open(address, admin);
      expect(main().textContent).toContain("sem a que Hoje já mostra");
      expect(rows()).toHaveLength(2);
    }
  });

  it("asks for a client first when there is none, and only then for a task", async () => {
    await getDb().db.delete(clients);
    const admin = await person(true);
    await open("/", admin);
    expect(main().textContent).not.toContain('Crie uma em "Nova tarefa"');
    expect(main().querySelector("[role=status] h3, h2, h3")?.textContent).toBe("Cadastre o primeiro cliente");
    await click("Cadastrar cliente");
    expect(document.querySelector("dialog[open]")?.textContent).toContain("Novo cliente");

    await createClient({ name: "Padaria Fictícia", slug: fx.slug() });
    await open("/", admin);
    expect(main().textContent).toContain('Crie uma em "Nova tarefa"');
  });

  it("leads to Clientes when every client is archived", async () => {
    await updateClient(clientId, { archived: true });
    await open("/", await person(true));
    expect(main().textContent).not.toContain('Crie uma em "Nova tarefa"');
    expect(main().querySelector("h2")?.textContent).toBe("Nenhum cliente ativo");
    expect(await click("Ver clientes")).toBe("/?visao=clientes");
  });

  it("shows a long list 50 at a time, with the focus on the first new line and the count announced", async () => {
    await times(55, "Atrasada", "2026-12-01");
    const admin = await person(true);
    await open("/?atraso=todas", admin);
    expect(rows()).toHaveLength(50);
    await click("Mostrar mais (5)");
    await waitForBatch(1);
    expect(rows()).toHaveLength(55);
    expect(main().querySelectorAll("ul li")[50].contains(document.activeElement)).toBe(true);
    expect(main().textContent).toContain("5 tarefas carregadas");
    expect(button(/^Mostrar mais/)).toBeUndefined();
  });

  async function waitForBatch(count: number) {
    await act(async () => {
      await vi.waitFor(() => expect(vi.mocked(listOverdueTasksAction).mock.settledResults[count - 1]?.type).toBe("fulfilled"));
    });
  }

  it("filters the 351 overdue tasks of Hoje before paging and restores the first 50 on clear", async () => {
    const member = await person(false);
    const suggested = await add("Já mostrada", "2026-12-12", { assigneeId: member.userId });
    const list = await getDb().db.insert(tasks).values(Array.from({ length: 351 }, (_, index) => ({
      title: `Atrasada ${index}`, clientId, dueAt: new Date("2026-12-03"), assigneeId: member.userId,
    }))).returning({ code: tasks.code });
    await open(`/?visao=tarefas&lista=atrasadas&exceto=${suggested.code}`, member, { isPhone: true });
    expect(rows()).toHaveLength(50);
    expect(main().textContent).toContain("351 tarefas encontradas");
    vi.mocked(listOverdueTasksAction).mockResolvedValueOnce({ ok: false, error: "Falhou", fieldErrors: {} });
    await click("Mostrar mais (301)");
    await waitForBatch(1);
    expect(rows()).toHaveLength(50);
    expect(document.activeElement).toBe(button("Tentar de novo"));
    await click("Tentar de novo");
    await waitForBatch(2);
    expect(rows()).toHaveLength(100);
    expect(main().querySelectorAll("ul li")[50].contains(document.activeElement)).toBe(true);
    const field = main().querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, list[350].code);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await waitForBatch(3);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain(list[350].code);
    expect(main().textContent).toContain("1 tarefa encontrada");
    await click("Limpar filtros");
    expect(rows()).toHaveLength(50);
    expect(main().textContent).toContain("351 tarefas encontradas");
    expect(button("Mostrar mais (301)")).toBeDefined();
  });

  it("asks for the day again when it turns with Hoje open, and then shows the new one", async () => {
    await add("De quarta", "2026-12-16");
    const admin = await person(true);
    await open("/", admin);
    expect(router.refresh).not.toHaveBeenCalled();
    // 00:00 of Wednesday in São Paulo.
    vi.setSystemTime(new Date("2026-12-16T03:00:00Z"));
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(heading()).toBe("Nada vence hoje");
    await open("/", admin, { isLanding: true });
    expect(heading()).toBe("Um prazo hoje");
    expect(document.title).toBe("Hoje, quarta 16/12 · Inout");
  });

  describe("what the agent says", () => {
    const alert = (title: string, severity: "critical" | "warning", client: string | null) =>
      getDb().db.insert(agentAlerts).values({
        agent: "meta_ads", clientId: client, kind: "pace_above", severity, state: "open", title, detail: "Fictício.", metrics: {},
        dedupeKey: `${fx.run}-${title}`,
      });
    const notices = () => [...host.querySelectorAll('[aria-label="Recado do agente"]')];

    it("shows the most severe open alert beside Hoje, with the chat off, and leads to the alerts", async () => {
      await alert("Gasto abaixo do ritmo", "warning", clientId);
      await alert("Conta parada", "critical", clientId);
      const admin = await person(true);
      await open("/", admin);
      expect(notices().map((item) => item.textContent)).toEqual(["Nesta telaPadaria Fictícia: Conta paradaVer alertas"]);
      expect(host.textContent).toContain("Assistente não configurado");
      await act(async () => notices()[0].querySelector("button")!.click());
      expect(router.push).toHaveBeenLastCalledWith("/?visao=alertas", { scroll: false });
      // Each screen has a rule of its own: the alerts say what they have in common, with nothing to click.
      expect(notices().map((item) => item.textContent)).toEqual([expect.stringMatching(/^Nesta telaOs dois alertas abertos são do mesmo cliente, Padaria Fictícia\./)]);
    });

    it.each([true, false])("opens the alert it talks about, not the first of the screen (admin: %s)", async (isAdmin) => {
      const who = await person(isAdmin);
      await add("Minha", null, { assigneeId: who.userId });
      const other = await createClient({ name: "Escola Vizinha", slug: fx.slug() });
      await alert("Gasto acima do ritmo", "critical", other.id);
      await alert("Conta parada", isAdmin ? "critical" : "warning", clientId);
      // Alertas begins with the oldest of a severity; the message, with the one last seen.
      const days = { "Gasto acima do ritmo": "2026-12-01", "Conta parada": "2026-12-10" };
      for (const [title, day] of Object.entries(days)) {
        const at = new Date(`${day}T12:00:00Z`);
        await getDb().db.update(agentAlerts).set({ createdAt: at, lastNotifiedAt: at }).where(eq(agentAlerts.title, title));
      }
      await open("/", who);
      expect(notices().map((item) => item.textContent)).toEqual(["Nesta telaPadaria Fictícia: Conta paradaVer alertas"]);
      await act(async () => notices()[0].querySelector("button")!.click());
      const items = [...main().querySelectorAll("[data-alert-id]")];
      expect(items.map((item) => [item.querySelector("button")!.textContent!.includes("Padaria Fictícia"), item.querySelector("button")!.getAttribute("aria-expanded")])).toEqual([
        [false, "false"], [true, "true"],
      ]);
    });

    it("says it in the dock on a phone, and invites to ask when there is nothing to say", async () => {
      const admin = await person(true);
      await open("/", admin, { isPhone: true });
      const line = () => host.querySelector(".inout-dock-agent")!;
      expect(line().textContent).toContain("Pergunte ao agente");
      await alert("Conta parada", "critical", clientId);
      await open("/", admin, { isPhone: true });
      expect(line().textContent).toContain("Padaria Fictícia: Conta parada");
      expect(line().getAttribute("aria-label")).toBe("Abrir o agente: Nunca rodou. Padaria Fictícia: Conta parada");
    });

    it("keeps from a member the alerts of clients that are not theirs", async () => {
      await alert("Conta parada", "critical", clientId);
      const member = await person(false);
      await open("/", member);
      expect(notices()).toEqual([]);
      await add("Minha", null, { assigneeId: member.userId });
      await open("/", member);
      expect(notices()).toHaveLength(1);
    });
  });
});
