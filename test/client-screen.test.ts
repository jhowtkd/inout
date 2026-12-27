// @vitest-environment happy-dom
// The page of a client (#178), from the address and the person to the screen, with the database: the way in and out,
// whose numbers they are, every number opening a list with exactly that many tasks, and what stands in for no page.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { eq } from "drizzle-orm";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import * as actions from "@/app/actions";
import { registerClientChase } from "@/data";
import { taskEvents } from "@/db/schema";
import { Workspace } from "@/app/_components/workspace/Workspace";
import { Providers } from "@/app/providers";
import { getWorkspaceProps } from "@/app/workspace-props";
import { createActivityType, createAdAccount, createClient, listActivityTypes, updateClient, type PriorityViewer } from "@/data";
import { getDb } from "@/db/client";
import { adAccountDaily, adAccounts, agentAlerts, clients, tasks, users } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The admin numbers are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("client_screen"), 60_000);
afterAll(() => teardownAgentTestDb());

// Friday, 2026-12-18, 10:00 in São Paulo (UTC-3).
const NOW = new Date("2026-12-18T13:00:00Z");
const PAGE = "/?cliente=clinica-girassol";
type Person = PriorityViewer & { user: typeof users.$inferSelect };

describe("Página do cliente", { timeout: 60_000 }, () => {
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
    vi.restoreAllMocks();
    host.remove();
    vi.useRealTimers();
    const { db } = getDb();
    await db.delete(agentAlerts);
    await db.delete(adAccountDaily);
    await db.delete(adAccounts);
    await db.delete(tasks);
    await db.delete(clients);
  });

  async function person(isAdmin: boolean): Promise<Person> {
    const { id } = await fx.createUser();
    const role = isAdmin ? "admin" : "member";
    const [user] = await getDb().db.update(users).set({ role }).where(eq(users.id, id)).returning();
    return { userId: id, isAdmin, user };
  }
  async function add(clientId: string, title: string, day: string | null, values: Partial<typeof tasks.$inferInsert> = {}) {
    const row = await insertTaskRow({ clientId, title, dueAt: day && `${day}T15:00:00Z`, status: "todo" });
    if (Object.keys(values).length > 0) await getDb().db.update(tasks).set(values).where(eq(tasks.id, row.id));
    return row;
  }

  /** Two late with the agency, four with the client in two topics, one open without a deadline; and another client. */
  async function agency(assigneeId?: string) {
    const girassol = await createClient({ name: "Clínica Girassol", slug: "clinica-girassol" });
    const escola = await createClient({ name: "Escola Monte Azul", slug: "escola-monte-azul" });
    await add(girassol.id, "Campanha de março", "2026-12-15", { priority: "urgent", status: "in_progress", ...(assigneeId ? { assigneeId } : {}) });
    await add(girassol.id, "Relatório", "2026-12-10");
    const semana = await add(girassol.id, "Semana da Saúde", null);
    for (const title of ["Banner", "Vídeo", "Legenda"]) {
      await add(girassol.id, title, "2026-11-12", { status: "awaiting_client", parentId: semana.id });
    }
    await add(girassol.id, "Fachada", "2026-10-28", { status: "client_review" });
    await add(escola.id, "Da escola", "2026-11-02", { status: "awaiting_client" });
    return { girassol, escola, semana };
  }
  const alertOf = (clientId: string) =>
    getDb().db.insert(agentAlerts).values({
      agent: "meta_ads",
      kind: "no_spend_active",
      severity: "critical",
      title: "Conta ativa sem gasto recente",
      detail: "Sem gasto.",
      metrics: {},
      dedupeKey: `${clientId}:no_spend_active`,
      clientId,
      createdAt: new Date("2026-12-10T15:00:00Z"),
    });
  async function account(clientId: string, externalAccountId: string, spendCents?: number) {
    const { id } = await createAdAccount({ clientId, platform: "meta", externalAccountId, name: `Conta ${externalAccountId}` });
    if (spendCents === undefined) return;
    await getDb().db.insert(adAccountDaily).values([
      { adAccountId: id, day: "2026-12-17", spendCents, collectedAt: NOW },
      // Today is partial and never enters
      { adAccountId: id, day: "2026-12-18", spendCents: 900_000, collectedAt: NOW },
    ]);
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
  const text = () => main().textContent!.replaceAll("\u00a0", " ");
  const steps = () => [...main().querySelectorAll<HTMLElement>('[aria-label="Próximos passos"] li')];
  it("opens email in place and brings the whole confirmation into view", async () => {
    const who = await person(true);
    await agency();
    const popup = vi.spyOn(window, "open").mockReturnValue(null);
    const link = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.spyOn(actions, "registerClientChaseAction").mockResolvedValue({ ok: true, data: { eventIds: ["event"], undoWindow: 300000 } });
    await open(PAGE + "&visao=cobranca", who, { isPhone: true });
    await click("E-mail");
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    await click("Abrir no e-mail");
    expect(popup).not.toHaveBeenCalled();
    expect(link.mock.instances[0]).toMatchObject({ href: expect.stringMatching(/^mailto:\?subject=/), target: "" });
    expect(scroll.mock.instances.some((node) => node instanceof HTMLElement && node.textContent?.includes("Desfazer"))).toBe(true);
    expect(document.activeElement?.textContent).toContain("Data registrada");
  });

  it("keeps focus and undo when scrollIntoView is unavailable", async () => {
    const who = await person(true);
    await agency();
    vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    vi.spyOn(actions, "registerClientChaseAction").mockResolvedValue({ ok: true, data: { eventIds: ["event"], undoWindow: 300000 } });
    await open(PAGE + "&visao=cobranca", who);
    const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    try {
      Object.assign(HTMLElement.prototype, { scrollIntoView: undefined });
      await click("Copiar");
      expect(document.activeElement?.textContent).toContain("Data registrada");
      expect(text()).toContain("Desfazer");
    } finally {
      if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll);
      else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  });

  it("keeps a selection made while copying and only offers undo for the recorded message", async () => {
    const who = await person(true);
    await agency();
    const copy = Promise.withResolvers<void>();
    vi.spyOn(navigator.clipboard, "writeText").mockReturnValueOnce(copy.promise).mockResolvedValue(undefined);
    const register = vi.spyOn(actions, "registerClientChaseAction")
      .mockResolvedValue({ ok: true, data: { eventIds: ["event"], undoWindow: 300000 } });
    await open(PAGE + "&visao=cobranca", who);
    await click("Copiar");
    const box = main().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => box.click());
    await act(async () => copy.resolve());
    expect(box.checked).toBe(false);
    expect(text()).not.toContain("Desfazer");
    await click("Copiar");
    expect(register.mock.calls.map(([ids]) => ids.length)).toEqual([2, 1]);
    expect(text()).toContain("Desfazer");
  });

  it("keeps the message, retries only the record, avoids duplicates and undoes", async () => {
    const who = await person(true);
    await agency();
    const write = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(Error()).mockResolvedValue(undefined);
    const register = vi.spyOn(actions, "registerClientChaseAction")
      .mockRejectedValueOnce(Error())
      .mockResolvedValueOnce({ ok: false, error: "Os assuntos mudaram.", fieldErrors: {} })
      .mockResolvedValue({ ok: true, data: { eventIds: ["event"], undoWindow: 300000 } });
    const undo = vi.spyOn(actions, "undoClientChaseAction").mockResolvedValue({ ok: true, data: null });
    const popup = { opener: window, location: { replace: vi.fn() } };
    vi.spyOn(window, "open").mockReturnValueOnce(null).mockReturnValue(popup as unknown as Window);
    await open(PAGE + "&visao=cobranca", who);
    await click("Copiar");
    expect(text()).toContain("Não foi possível copiar");
    await click("Abrir no WhatsApp");
    expect(register).not.toHaveBeenCalled();
    await click("Copiar");
    expect(text()).toContain("Mensagem copiada");
    expect(text()).toContain("data não foi registrada");
    await click("Tentar de novo");
    expect(text()).toContain("Os assuntos mudaram");
    expect(write).toHaveBeenCalledTimes(2);
    await click("Copiar");
    await click("Copiar");
    await click("Abrir no WhatsApp");
    expect(popup.opener).toBeNull();
    expect(popup.location.replace).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/wa.me\/\?text=/));
    expect(register).toHaveBeenCalledTimes(3);
    await click("Desfazer");
    expect(undo).toHaveBeenCalledWith(["event"]);
    expect(text()).toContain("Registro desfeito");
  });

  it.each([true, false])("skips chased topics until midnight in São Paulo (admin: %s)", async (isAdmin) => {
    const who = await person(isAdmin);
    const client = await createClient({ name: "Clínica Girassol", slug: "clinica-girassol" });
    const row = await add(client.id, "Cartaz", "2026-12-01", { status: "awaiting_client", assigneeId: who.userId });
    await getDb().db.update(users).set({ name: null }).where(eq(users.id, who.userId));
    await registerClientChase(who, [row.id], "email", NOW);
    await getDb().db.update(taskEvents).set({ createdAt: NOW }).where(eq(taskEvents.taskId, row.id));
    for (const view of ["assuntos", "cobranca"]) {
      await open(PAGE + "&visao=" + view, who);
      expect(text()).toContain("Já cobrado hoje por " + who.user.email);
      expect(main().querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
    }
    expect(text()).toContain("Todos os assuntos já foram cobrados hoje");
    await act(async () => main().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(text()).toContain("Cartaz (prazo era 01/12)");
    await open(PAGE + "&tarefa=" + row.code, who);
    expect(text()).toContain("Cobrada em 18/12 por " + who.user.email);
    vi.setSystemTime(new Date("2026-12-19T03:00:00Z"));
    await open(PAGE + "&visao=cobranca", who);
    expect(text()).not.toContain("Já cobrado hoje");
    expect(text()).toContain("Cartaz (prazo era 01/12)");
  });


  it.each([true, false])("shows the same three activity labels in the row and the message (admin: %s)", async (isAdmin) => {
    const who = await person(isAdmin);
    const client = await createClient({ name: "Clínica Girassol", slug: "clinica-girassol" });
    const root = await add(client.id, "Campanha", null);
    const mine = { assigneeId: who.userId, status: "awaiting_client" as const };
    const labels = isAdmin ? ["Copy", "Design", "SEO", "Vídeo"] : ["Arte", "Edição", "PDF", "Roteiro"];
    const catalog = await listActivityTypes();
    for (const name of labels) {
      const type = catalog.find((item) => item.name === name) ?? await createActivityType({ name, area: "management" });
      await add(client.id, "Peça", "2026-12-01", { ...mine, parentId: root.id, activityTypeId: type.id });
    }
    await add(client.id, "Ana Paula", "2026-12-02", mine);
    await open(PAGE + "&visao=cobranca", who);
    const list = isAdmin ? "copy, design e SEO" : "arte, edição e PDF";
    const rows = main().querySelector('[aria-label="Assuntos da mensagem"]')!.textContent!;
    const body = main().querySelector('[aria-label="Texto da mensagem"]')!.textContent!;
    expect(rows).toContain(list + " · prazo era 01/12");
    expect(body).toContain("Campanha: " + list + " (prazo era 01/12)");
    expect(rows.match(/Ana Paula/g)).toHaveLength(1);
    expect(body).toContain("Ana Paula (prazo era 02/12)");
    expect(rows + body).not.toMatch(/vídeo|roteiro/i);
  });

  it.each([true, false])("prepares only visible items, and carries choices between screens (admin: %s)", async (isAdmin) => {
    const who = await person(isAdmin);
    const { girassol, semana } = await agency();
    const mine = { assigneeId: who.userId, status: "awaiting_client" as const };
    await add(girassol.id, "Cartaz", "2026-12-01", { ...mine, parentId: semana.id });
    await add(girassol.id, "Vitrine", "2026-12-08", mine);
    await open(PAGE, who);
    await click("Preparar cobrança");
    const address = `${PAGE}&visao=cobranca`;
    expect(pushed()).toBe(address);
    await open(address, who, { isLanding: true });
    const body = () => main().querySelector('[aria-label="Texto da mensagem"]')!.textContent!;
    expect(body()).toContain("Oi, tudo bem?");
    expect(body()).toContain(isAdmin ? "prazo era 12/11" : "Semana da Saúde: Cartaz (prazo era 01/12)");
    expect(body().includes("Banner")).toBe(isAdmin);
    expect(body()).not.toContain("Campanha de março");
    expect(text()).toContain("Copiar");
    expect(text()).toContain("Abrir no WhatsApp");
    expect(text()).not.toContain("Desfazer");
    await click(isAdmin ? "Ver os 3" : "Ver os 2");
    await open(pushed(), who, { isLanding: true });
    await act(async () => main().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await click("Usar na mensagem");
    await open(address, who, { isLanding: true });
    expect(body()).not.toContain("Semana da Saúde");
    expect(body()).toContain("Vitrine");
    await click("E-mail");
    expect(body()).toContain(isAdmin ? "Dois assuntos para vocês responderem" : "Um assunto para vocês responderem");
    await click("Formal");
    expect(body()).toContain("Prezados,");
    await click("Editar mensagem");
    const area = main().querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Minha versão");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("WhatsApp");
    await click("Manter edição", document);
    expect(area.value).toBe("Minha versão");
    await click("Normal");
    await click("Refazer mensagem", document);
    expect(body()).toContain("Olá, tudo bem?");
  });

  it("protects edits to the email subject alone, including on the full topic list", async () => {
    const who = await person(true);
    await agency();
    const address = `${PAGE}&visao=cobranca`;
    await open(address, who);
    await click("E-mail");
    await click("Editar mensagem");
    const subject = () => main().querySelector<HTMLInputElement>('[aria-label="Texto da mensagem"] input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(subject(), "Assunto ajustado");
      subject().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Formal");
    expect(controls(document).map(nameOf)).toContain("Refazer mensagem");
    await open(PAGE, who, { isLanding: true });
    expect(controls(document).map(nameOf)).not.toContain("Refazer mensagem");
    await open(address, who, { isLanding: true });
    expect(controls(document).map(nameOf)).not.toContain("Refazer mensagem");
    expect(subject().value).toBe("Assunto ajustado");
    await click("Ver os 2");
    await open(pushed(), who, { isLanding: true });
    const first = main().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => first.click());
    await click("Manter edição", document);
    expect(first.checked).toBe(true);
    await click("Usar na mensagem");
    await open(pushed(), who, { isLanding: true });
    expect(subject().value).toBe("Assunto ajustado");
    await act(async () => main().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await click("Refazer mensagem", document);
    expect(text()).toContain("Um assunto para vocês responderem");
    expect(text()).not.toContain("Assunto ajustado");
  });

  it.each([true, false])("shows empty chase without message controls (admin: %s)", async (isAdmin) => {
    await createClient({ name: "Lua", slug: "lua" });
    await open("/?cliente=lua&visao=cobranca", await person(isAdmin), { isPhone: true });
    expect(text()).toContain("Nada espera o cliente.");
    expect(text()).not.toMatch(/Editar mensagem|WhatsApp|Usar na mensagem/);
  });

  it.each([true, false])("chooses and counts only this person's topics, across orders (admin: %s)", async (isAdmin) => {
    const who = await person(isAdmin);
    const { girassol, semana } = await agency();
    const mine = { assigneeId: who.userId, status: "awaiting_client" as const };
    for (const title of ["Cartaz", "Folheto"]) {
      await add(girassol.id, title, "2026-12-01", { ...mine, parentId: semana.id });
    }
    for (const title of ["Festival", "Agenda", "Convite"]) await add(girassol.id, title, "2026-10-01", mine);
    await open(PAGE, who);
    await click("Ver assuntos");
    expect(pushed()).toBe(`${PAGE}&visao=assuntos`);
    await open(pushed(), who, { isLanding: true });
    expect(heading()).toBe("Assuntos parados");
    expect(text().includes("Aqui contam só as suas tarefas.")).toBe(!isAdmin);
    expect(text().includes("Fachada")).toBe(isAdmin);
    expect(text()).not.toContain("Da escola");
    const boxes = () => [...main().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes().map((box) => box.checked)).toEqual(isAdmin ? [true, true, true, false, false] : [true, true, true, false]);
    expect(text()).toContain(isAdmin ? "7 das 9 tarefas" : "4 das 5 tarefas");
    await act(async () => boxes()[0].click());
    await click("Mais antigos");
    // Let the segmented control settle before navigation unmounts its animation in happy-dom.
    const order = main().querySelector<HTMLElement>('[role="radiogroup"]')!;
    await vi.waitFor(() => expect(order.getAnimations().some((animation) => animation.playState === "running")).toBe(false));
    expect(boxes().at(-1)?.checked).toBe(false);
    expect(text()).toContain(isAdmin ? "2 das 9 tarefas" : "2 das 5 tarefas");
    await click(`Ver ${isAdmin ? 5 : 2} tarefas de Semana da Saúde`);
    const list = await open(pushed(), who, { isLanding: true });
    expect(list.overdueList).toHaveLength(isAdmin ? 5 : 2);
    expect(list.filter.topicCode).toBe(semana.code);
    await click("Voltar para Assuntos");
  });

  it.each([true, false])("never substitutes another client for an empty or missing one (admin: %s)", async (isAdmin) => {
    const who = await person(isAdmin);
    await agency();
    await createClient({ name: "Lua", slug: "lua" });
    await open("/?cliente=lua&visao=assuntos", who, { isPhone: true });
    expect(text()).toContain("Nada espera o cliente.");
    expect(text()).not.toContain("Usar na mensagem");
    await open("/?cliente=sumiu&visao=assuntos", who);
    expect(heading()).toBe("Cliente não encontrado");
    expect(text()).not.toContain("Nada espera");
  });

  it.each([true, false])("opens the alert of this client, not the first of the screen (admin: %s)", async (isAdmin) => {
    const who = await person(isAdmin);
    const { girassol, escola } = await agency(who.userId);
    await alertOf(escola.id);
    await getDb().db.update(agentAlerts).set({ createdAt: new Date("2026-12-01T15:00:00Z") });
    await alertOf(girassol.id);
    await open(PAGE, who);
    const button = steps()[0].querySelector("button")!;
    expect(button.textContent).toBe("Ver alertas");
    await act(async () => button.click());
    expect(pushed()).toBe("/?visao=alertas");
    const rows = [...main().querySelectorAll("[data-alert-id]")].map((item) => item.querySelector("button")!);
    expect(rows.map((row) => [row.textContent!.includes("Clínica Girassol"), row.getAttribute("aria-expanded")])).toEqual([
      [false, "false"], [true, "true"],
    ]);
  });

  it("opens from the address with the client alone and shows the whole of it", async () => {
    const { girassol } = await agency();
    await alertOf(girassol.id);
    await account(girassol.id, "111111", 310_000);
    await account(girassol.id, "222222");
    await open(PAGE, await person(true));
    expect(heading()).toBe("Clínica Girassol");
    expect(document.title).toBe("Clínica Girassol · Inout");
    expect(text()).toContain("A maior parte do que atrasou espera resposta do cliente.");
    expect(text()).toContain("Com quem estão os 6 atrasos");
    expect(steps().map((step) => step.textContent)).toEqual([
      expect.stringContaining("Conta ativa sem gasto recenteDesde 10 dez"),
      expect.stringContaining("Campanha de marçoEm Fazendo, sem responsável"),
      expect.stringContaining("Semana da Saúde3 tarefas esperam resposta"),
    ]);
    expect(text()).toContain("7 tarefas abertas");
    expect(text()).toContain("2 contas de anúncio no Meta");
    expect(text()).toContain("R$ 3,1 mil em dezembro, até ontem");
    expect(text()).toContain("1 conta sem dados de gasto");
    expect(text()).not.toContain("Comece por aqui");
    expect(text()).not.toContain("só as suas tarefas");
    // Still under Clientes in the menu, and the agent speaks of this client
    expect(host.querySelector('nav [aria-current="page"]')?.textContent).toContain("Clientes");
    expect(host.querySelector('[role="complementary"]')?.textContent).toContain(
      "Fachada é o assunto parado há mais tempo: espera resposta desde 28 out.",
    );
  });

  it.each([true, false])("every number opens a list with that many tasks (admin: %s)", async (isAdmin) => {
    const who = await person(isAdmin);
    const { girassol } = await agency();
    if (!isAdmin) {
      // Part of each side is theirs
      for (const title of ["Relatório", "Banner", "Fachada"]) {
        await getDb().db.update(tasks).set({ assigneeId: who.userId }).where(eq(tasks.title, title));
      }
    }
    await open(PAGE, who);
    const names = controls().map(nameOf).filter((name) => /\d+ atrasadas?/.test(name));
    expect(names).toEqual(
      isAdmin
        ? ["Ver as 6 atrasadas", "2 atrasadas com a agência", "4 atrasadas com o cliente"]
        : ["Ver as 3 atrasadas", "1 atrasada com a agência", "2 atrasadas com o cliente"],
    );
    for (const name of names) {
      await open(PAGE, who);
      await click(name);
      const { overdueList, filter } = await read(pushed(), who);
      expect(overdueList, name).toHaveLength(Number(/\d+/.exec(name)![0]));
      expect(filter).toMatchObject({ clientSlug: girassol.slug, origin: "client" });
    }
    // The open tasks, by the button beside them
    await open(PAGE, who);
    const openTasks = Number(/(\d+) tarefas? (?:abertas?|suas?)/.exec(text())![1]);
    await click("Ver tarefas");
    expect(pushed()).toBe(`${PAGE}&visao=tarefas`);
    const { counts } = (await read(pushed(), who)).taskGroupList!;
    expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(openTasks);
  });

  it("opens the tasks of the topic and leads back to the page, with its client", async () => {
    const { semana } = await agency();
    const admin = await person(true);
    await open(PAGE, admin);
    await act(async () => steps()[1].querySelector("button")!.click());
    expect(pushed()).toBe(`${PAGE}&atraso=todas&com=cliente&assunto=${semana.code}&de=cliente`);
    const address = pushed();
    const { overdueList } = await open(address, admin, { isLanding: true });
    expect(overdueList).toHaveLength(3);
    expect(heading()).toBe("Atrasadas · Clínica Girassol");
    expect(text()).toContain("3 tarefas atrasadas · com o cliente · assunto Semana da Saúde");
    await click("Voltar para Clínica Girassol");
    expect(router.back).toHaveBeenCalledOnce();
    // From a link there is nothing behind to go back to
    await open(address, admin);
    await click("Voltar para Clínica Girassol");
    expect(router.replace).toHaveBeenLastCalledWith(PAGE, { scroll: false });
  });

  const task = () => host.querySelector('[role="region"][aria-label^="Detalhe da tarefa"]')?.textContent;

  it("opens the next task over the page, and closing it stays there", async () => {
    await agency();
    const admin = await person(true);
    await open(PAGE, admin);
    await click("Continuar: Campanha de março");
    const address = pushed();
    expect(address).toMatch(/^\/\?cliente=clinica-girassol&tarefa=IN-\d+$/);
    await open(address, admin, { isLanding: true });
    expect(task()).toContain("Campanha de março");
    // The page is still there, out of sight
    expect(steps()).toHaveLength(2);
    expect(steps()[0].closest("[hidden]")).not.toBeNull();
    await click("Fechar");
    expect(router.back).toHaveBeenCalledOnce();
    // On the phone, from a link: the way back has the name of the client
    await open(address, admin, { isPhone: true });
    expect(task()).toContain("Campanha de março");
    await click("Voltar para Clínica Girassol", host);
    expect(router.replace).toHaveBeenLastCalledWith(PAGE, { scroll: false });
  });

  it("lets the open task speak in place of the page, and the page again once it closes", async () => {
    const { girassol } = await agency();
    const novo = await add(girassol.id, "Site novo", null, { status: "briefing" });
    const admin = await person(true);
    const said = () => host.querySelector('[role="complementary"]')!.textContent;
    const ofThePage = "Fachada é o assunto parado há mais tempo";
    await open(PAGE, admin);
    expect(said()).toContain(ofThePage);
    // A task with nothing to say does not leave the notice of the page behind it
    await click("Continuar: Campanha de março");
    await open(pushed(), admin, { isLanding: true });
    expect(said()).not.toContain(ofThePage);
    await click("Fechar");
    expect(said()).toContain(ofThePage);
    await open(`${PAGE}&tarefa=${novo.code}`, admin);
    expect(said()).toContain("Falta o tipo de atividade");
    expect(said()).not.toContain(ofThePage);
    await click("Fechar");
    expect(said()).toContain(ofThePage);
  });

  it("goes back to Clientes and leaves the client behind for the next screen", async () => {
    await agency();
    const admin = await person(true);
    await open(PAGE, admin);
    await click("Voltar para Clientes");
    expect(router.replace).toHaveBeenLastCalledWith("/?visao=clientes", { scroll: false });
    await open(PAGE, admin);
    await click("Hoje", host.querySelector("nav")!);
    expect(pushed()).toBe("/?visao=hoje");
  });

  it("keeps the actions of the client in one menu and the client in Nova tarefa", async () => {
    await agency();
    await open(PAGE, await person(true));
    expect(controls().map(nameOf)).not.toContain("Editar cliente");
    await click("Mais ações para Clínica Girassol");
    const items = [...main().querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent)).toEqual([
      "Editar cliente",
      "Contas de anúncio",
      "Gerenciar frentes",
      "Arquivar cliente",
      "Excluir cliente",
    ]);
    await act(async () => items[0].click());
    expect(document.querySelector("dialog[open]")?.textContent).toContain("Editar cliente");
    await open(PAGE, await person(true));
    await click("Nova tarefa", host);
    // Without the field to choose one, the task goes to the client of the page
    const form = document.querySelector("dialog[open]")!;
    expect(form.querySelector('input[placeholder="Nova tarefa"]')).not.toBeNull();
    expect([...form.querySelectorAll("label")].map((label) => label.textContent)).not.toContain("Cliente");
  });

  it("counts only what is theirs for a member, and says so", async () => {
    const member = await person(false);
    const { girassol } = await agency(member.userId);
    await alertOf(girassol.id);
    await open(PAGE, member);
    expect(text()).toContain("Aqui contam só as suas tarefas.");
    expect(text()).toContain("A única tarefa atrasada está com a agência.");
    expect(text()).toContain("1 tarefa sua");
    expect(steps().map((step) => step.textContent)).toEqual([
      expect.stringContaining("Conta ativa sem gasto recente"),
      expect.stringContaining("Campanha de marçoEm Fazendo, com você"),
    ]);
    await click("Mais ações para Clínica Girassol");
    expect(main().querySelector('[role="menu"]')!.textContent).not.toContain("Gerenciar frentes");
    // Of a client where they hold nothing: no number of somebody else, no alert
    await open("/?cliente=escola-monte-azul", member);
    expect(text()).toContain("Nenhuma tarefa deste cliente está com você.");
    expect(text()).toContain("Nada pede ação agora.");
  });

  it("says that nothing is late, and that there is no ad account, without a zero of spend", async () => {
    const otica = await createClient({ name: "Ótica Farol", slug: "otica-farol" });
    await add(otica.id, "Vitrine", "2027-02-10");
    await open("/?cliente=otica-farol", await person(true));
    expect(text()).toContain("Nada está atrasado, nem com a agência nem com o cliente.");
    expect(text()).not.toContain("Com quem est");
    expect(text()).toContain("Nenhuma conta de anúncio no Meta");
    expect(text()).not.toContain("R$");
  });

  it.each([
    ["on its page", "/?cliente=cafe-encerrado"],
    ["in its tasks", "/?cliente=cafe-encerrado&visao=tarefas"],
    ["under a filter", "/?cliente=cafe-encerrado&status=todo"],
    ["by stage", "/?cliente=cafe-encerrado&grupo=etapa"],
  ])("says the client is archived, never listing everyone: %s", async (_, address) => {
    await agency();
    const cafe = await createClient({ name: "Café Encerrado", slug: "cafe-encerrado" });
    await add(cafe.id, "Do café", "2026-11-02");
    await updateClient(cafe.id, { archived: true });
    await open(address, await person(true));
    expect(heading()).toBe("Café Encerrado");
    expect(text()).toContain("Este cliente está arquivado.");
    expect(text()).not.toMatch(/Relatório|Da escola|Do café|\d+ tarefa/);
    await click("Ver clientes");
    expect(pushed()).toContain("visao=clientes");
    expect(pushed()).not.toContain("cliente=");
  });

  it.each(["/?cliente=nao-existe", "/?cliente=Nome%20Errado", "/?cliente=nao-existe&visao=tarefas", "/?cliente=Nome%20Errado&busca=banner"])(
    "says there is no such client, never listing everyone: %s",
    async (address) => {
      await agency();
      await open(address, await person(true));
      expect(heading()).toBe("Cliente não encontrado");
      expect(document.title).toBe("Cliente não encontrado · Inout");
      expect(text()).not.toMatch(/Relatório|Da escola|Banner/);
    },
  );

  it.each([
    ["visao=tarefas", "Clínica Girassol"],
    ["status=in_progress", "Clínica Girassol"],
    ["busca=relatorio", "Clínica Girassol"],
    ["grupo=etapa", "Clínica Girassol"],
    ["lista=com-cliente", "Clínica Girassol"],
    ["atraso=todas", "Atrasadas · Clínica Girassol"],
  ])("keeps the list for an old link with a filter: %s", async (query, title) => {
    await agency();
    await open(`${PAGE}&${query}`, await person(true));
    expect(heading()).toBe(title);
    expect(text()).not.toContain("Próximos passos");
    if (!query.startsWith("atraso")) expect(controls().map(nameOf)).toContain("Editar cliente");
  });

  it("leads from the tasks of the client to its page", async () => {
    await agency();
    await open(`${PAGE}&visao=tarefas`, await person(true));
    await click("Voltar para Clínica Girassol");
    expect(router.replace).toHaveBeenLastCalledWith(PAGE, { scroll: false });
  });

  it("counts by the new day, and asks for it when the day turns with the page open", async () => {
    const { girassol } = await agency();
    await add(girassol.id, "Vence hoje", "2026-12-18");
    const admin = await person(true);
    await open(PAGE, admin);
    expect(text()).toContain("Com quem estão os 6 atrasos");
    expect(router.refresh).not.toHaveBeenCalled();
    vi.setSystemTime(new Date("2026-12-19T03:00:01Z"));
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(router.refresh).toHaveBeenCalledOnce();
    await open(PAGE, admin, { isLanding: true });
    expect(text()).toContain("Com quem estão os 7 atrasos");
  });

  it("fits the phone: the same page, with the date under the words", async () => {
    await agency();
    await open(PAGE, await person(true), { isPhone: true });
    expect(steps()[1].textContent!.replaceAll("\u00a0", " ")).toContain("3 tarefas esperam resposta · desde 12 nov");
    expect(controls().map(nameOf)).toContain("Mais ações para Clínica Girassol");
  });
});
