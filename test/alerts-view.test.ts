// @vitest-environment happy-dom
// "Alertas" (#176), from the address and the person to the screen, with the database: the phrase made from the open
// alerts, one open at a time, the resolved summed up, the list by state, the last check and who may ask for another.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { eq } from "drizzle-orm";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/auth/session", async (original) => ({
  ...(await original<object>()),
  getCurrentSession: async () => session,
  requireAuth: async () => session,
}));

import { Workspace } from "@/app/_components/workspace/Workspace";
import { Providers } from "@/app/providers";
import { getWorkspaceProps } from "@/app/workspace-props";
import { createClient } from "@/data";
import { getDb } from "@/db/client";
import { adAccounts, agentAlerts, agentRunRequests, agentRuns, clients, tasks, users } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures } from "./fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The alerts are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("alerts_view"), 60_000);
afterAll(() => teardownAgentTestDb());

// Tuesday, 2026-12-15, 10:00 in São Paulo (UTC-3), after the round of 8:30.
const NOW = new Date("2026-12-15T13:00:00Z");

describe("Alertas", { timeout: 60_000 }, () => {
  let host: HTMLElement;
  let root: Root;
  let count = 0;

  beforeEach(async () => {
    // Only the date: the database driver needs the real timers.
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    for (const call of Object.values(router)) call.mockReset();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await getDb().db.insert(agentRuns).values({
      agent: "meta_ads",
      status: "ok",
      startedAt: new Date("2026-12-15T11:30:00Z"),
      finishedAt: new Date("2026-12-15T11:31:00Z"),
    });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    const { db } = getDb();
    for (const table of [agentRunRequests, agentRuns, agentAlerts, tasks, adAccounts, clients]) await db.delete(table);
  });

  async function person(role: "admin" | "member") {
    const { id } = await fx.createUser();
    const [user] = await getDb().db.update(users).set({ role }).where(eq(users.id, id)).returning();
    session.user = user;
    return user!;
  }
  async function account(name: string, clientName: string) {
    const { db } = getDb();
    const [known] = await db.select().from(clients).where(eq(clients.name, clientName));
    const clientId = known?.id ?? (await createClient({ name: clientName, slug: fx.slug() })).id;
    count += 1;
    const [row] = await db
      .insert(adAccounts)
      .values({ clientId, platform: "meta", externalAccountId: `80000${count}`, name })
      .returning();
    return { clientId, adAccountId: row!.id };
  }
  async function add(values: Partial<typeof agentAlerts.$inferInsert>, day: string) {
    count += 1;
    const at = new Date(`${day}T12:00:00Z`);
    await getDb().db.insert(agentAlerts).values({
      agent: "meta_ads",
      kind: "no_spend_active",
      severity: "critical",
      title: "Conta ativa sem gasto recente",
      detail: "A conta está sem gasto.",
      metrics: { daysWithoutSpend: 4 },
      dataAsOf: "2026-12-14",
      dedupeKey: `chave-${count}`,
      createdAt: at,
      updatedAt: at,
      ...values,
    });
  }

  let visit = 0;
  async function open(user: typeof users.$inferSelect, { isPhone = false } = {}) {
    window.matchMedia = ((query: string) => ({
      matches: isPhone && /767|1279/.test(query),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    visit += 1;
    await draw(user);
  }
  /** The page again over what is on the screen, as after an action. */
  async function draw(user: typeof users.$inferSelect) {
    const props = await getWorkspaceProps({ visao: "alertas" }, { userId: user.id, isAdmin: user.role === "admin" });
    await act(async () => root.render(createElement(Providers, null, createElement(Workspace, { key: visit, user, ...props }))));
  }

  const main = () => host.querySelector<HTMLElement>("main, [role=main]")!;
  const heading = () => host.querySelector("h1")?.textContent?.trim();
  const buttons = () => [...main().querySelectorAll<HTMLButtonElement>("button")];
  const button = (name: string, scope: ParentNode = main()) =>
    [...scope.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.trim() === name);
  const click = async (element: HTMLElement | undefined) => {
    expect(element).toBeDefined();
    await act(async () => element!.click());
  };
  const items = () => [...main().querySelectorAll<HTMLElement>("[data-alert-id]")];
  const trigger = (item: HTMLElement) => item.querySelector<HTMLButtonElement>("button")!;
  const opened = () => items().filter((item) => trigger(item).getAttribute("aria-expanded") === "true");
  /** Lets the action reach the database and the screen draw its answer, until the check holds. */
  async function waitFor(check: () => void) {
    for (let tries = 0; ; tries += 1) {
      await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
      try {
        return check();
      } catch (error) {
        if (tries > 200) throw error;
      }
    }
  }

  it.each(["admin", "member"] as const)("says what is wrong and opens the most urgent alert, for %s", async (role) => {
    await add(await account("Girassol Norte", "Clínica Girassol"), "2026-12-12");
    await add(await account("Girassol Centro", "Clínica Girassol"), "2026-12-01");
    await open(await person(role));

    expect(heading()).toBe("Duas contas sem gasto");
    expect(main().textContent).toContain("Do mesmo cliente: Clínica Girassol. Não há outro alerta aberto.");
    expect(document.title).toBe("Alertas Preventivos do Agente · Inout");
    // The oldest of the same severity first, and only that one open.
    expect(items().map((item) => trigger(item).textContent)).toEqual([
      expect.stringMatching(/^Conta sem gasto há 4 dias.*Girassol Centro.*desde 1 dez$/),
      expect.stringMatching(/Girassol Norte.*desde 12 dez$/),
    ]);
    expect(opened()).toEqual([items()[0]]);
    expect(items()[0]!.textContent).toContain("Confira se as campanhas estão ativas");
    await click(trigger(items()[1]!));
    expect(opened()).toEqual([items()[1]]);
    // One main action in the alert that is open.
    expect(button("Criar tarefa corretiva", items()[1]!)).toBeDefined();
    expect(button("Abrir conta", items()[1]!)).toBeDefined();
    expect(button("Marcar como visto", items()[1]!)).toBeDefined();

    // The agent beside it, with the rule of this screen and nothing to click.
    const notice = host.querySelector('[aria-label="Recado do agente"]');
    expect(notice?.textContent).toBe(
      "Nesta telaOs dois alertas abertos são do mesmo cliente, Clínica Girassol. Vale conferir se a causa é a mesma.",
    );
    // Who may ask for another check.
    expect(Boolean(button("Verificar agora"))).toBe(role === "admin");
    expect(main().textContent).toContain("Verificado hoje às 08:31");
    expect(main().textContent).toContain("Dados até 14 dez");
    expect(main().textContent).toContain("Fonte: Nekt");
  });

  it("draws as an error only what failed to be read, and says the severity in words", async () => {
    await add({ ...(await account("Sem gasto", "Clínica Girassol")) }, "2026-12-12");
    await add({ ...(await account("Falhou", "Ótica Farol")), kind: "source_failed", title: "Fonte com falha — Falhou" }, "2026-12-13");
    await open(await person("admin"));
    expect(heading()).toBe("Dois alertas abertos");
    expect(main().textContent).toContain("De Clínica Girassol e Ótica Farol.");
    expect(items().map((item) => item.querySelector("svg")?.hasAttribute("data-failure"))).toEqual([false, true]);
    for (const item of items()) expect(trigger(item).textContent).toContain("Crítico");
    expect(trigger(items()[1]!).textContent).toMatch(/^Fonte com falhaCrítico · Ótica Farol · Falhou/);
  });

  it("moves an alert marked as seen out of the open ones, and keeps the keyboard on the next", async () => {
    await add(await account("Girassol Centro", "Clínica Girassol"), "2026-12-01");
    await add(await account("Girassol Norte", "Clínica Girassol"), "2026-12-12");
    const admin = await person("admin");
    await open(admin);
    const seen = button("Marcar como visto", items()[0]!)!;
    seen.focus();
    await click(seen);
    await waitFor(() => expect(document.body.textContent).toContain("Aviso marcado como visto."));
    await draw(admin);
    expect(heading()).toBe("Uma conta sem gasto");
    expect(opened()).toEqual(items());
    expect(document.activeElement).toBe(trigger(items()[0]!));

    // The seen one is a click away, with its state, and can still become a task.
    await click(button("Ver todos, inclusive os vistos"));
    await waitFor(() => expect(items()).toHaveLength(2));
    const row = items().find((item) => item.textContent!.includes("Girassol Centro"))!;
    expect(trigger(row).textContent).toContain("Visto");
    expect(button("Criar tarefa corretiva", row)).toBeDefined();
    expect(button("Marcar como visto", row)).toBeUndefined();
  });

  it("sums up what was resolved in two lines and opens all of it", async () => {
    for (const name of ["Um", "Dois", "Três", "Quatro"]) {
      await add({ ...(await account(name, name === "Um" ? "Ótica Farol" : "Escola Azul")), kind: "source_stale", severity: "warning", state: "resolved", title: `Dados atrasados — ${name}` }, "2026-12-11");
    }
    await add({ ...(await account("Farol Verba", "Ótica Farol")), kind: "pace_above", state: "resolved", title: "Ritmo de gasto acima do planejado", metrics: {} }, "2026-12-09");
    await add({ kind: "run_missed", state: "resolved", title: "A rotina do agente não rodou" }, "2026-12-02");
    await open(await person("member"));

    expect(heading()).toBe("Nenhum alerta aberto");
    expect(main().textContent).toContain("Nada em aberto por aqui");
    const section = main().querySelector('section[aria-label="Resolvidos"]')!;
    expect([...section.querySelectorAll("li")].map((line) => line.textContent)).toEqual([
      "4 contas com dados atrasadosEscola Azul e Ótica Farol11 dez",
      "Ritmo de gasto acima do planejadoÓtica Farol · Farol Verba9 dez",
    ]);
    await click(button("Ver os 6"));
    await waitFor(() => expect(items()).toHaveLength(6));
    // The history starts closed, with the state of each one, and goes back to the open ones.
    expect(opened()).toEqual([]);
    expect(main().querySelector('[role="combobox"]')?.textContent).toContain("Resolvido");
    await click(button("Voltar aos abertos"));
    expect(main().textContent).toContain("Nada em aberto por aqui");
  });

  it("does not contradict itself when the hour of the round passes with the screen open", async () => {
    // Wednesday, 8:15: the round of Tuesday is the last one there should be.
    vi.setSystemTime(new Date("2026-12-16T11:15:00Z"));
    const admin = await person("admin");
    await open(admin);
    expect(main().textContent).toContain("Nada em aberto por aqui");

    // 8:45, and only the list is drawn again: whether today's round ran was not read yet.
    vi.setSystemTime(new Date("2026-12-16T11:45:00Z"));
    await click(button("Ver todos, inclusive os vistos"));
    await click(button("Voltar aos abertos"));
    expect(main().textContent).toContain("Nada pede atenção nas contas de anúncio.");
    expect(main().textContent).toContain("Nada em aberto por aqui");
    expect(main().textContent).not.toContain("Rodada atrasada");
    expect(main().textContent).not.toContain("com atraso");

    // Read again without a new round, the whole screen says it is late.
    await draw(admin);
    expect(main().textContent).toContain("Os dados podem estar desatualizados.");
    expect(main().textContent).toContain("Rodada atrasada");
    expect(main().textContent).toContain("com atraso");
  });

  it("asks for a check with the same limits: one at a time, then 10 minutes apart", async () => {
    const admin = await person("admin");
    await open(admin);
    await click(button("Verificar agora"));
    await waitFor(() => expect(main().textContent).toContain("Pedido enviado às 10:00. Aguardando o worker rodar."));
    expect(await getDb().db.select().from(agentRunRequests)).toMatchObject([{ status: "pending", requestedBy: admin.id }]);
    expect(button("Verificar agora")).toBeUndefined();
    expect(button("Rodando…")!.getAttribute("aria-disabled") ?? String(button("Rodando…")!.disabled)).toBe("true");

    await getDb().db.update(agentRunRequests).set({ status: "done" });
    await open(admin);
    await click(button("Verificar agora"));
    await waitFor(() => expect(document.body.textContent).toContain("Aguarde 10 minutos entre pedidos de rodada."));
    expect(await getDb().db.select().from(agentRunRequests)).toHaveLength(1);
  });

  it("keeps every action on the phone, where the dock carries the message of the agent", async () => {
    await add(await account("Girassol Centro", "Clínica Girassol"), "2026-12-01");
    await add(await account("Girassol Norte", "Clínica Girassol"), "2026-12-12");
    await open(await person("admin"), { isPhone: true });
    expect(heading()).toBe("Duas contas sem gasto");
    for (const name of ["Criar tarefa corretiva", "Abrir conta", "Marcar como visto"]) expect(button(name, items()[0]!), name).toBeDefined();
    expect(host.textContent).toContain("Os dois alertas abertos são do mesmo cliente");
    expect(buttons().every((item) => item.textContent?.trim() || item.getAttribute("aria-label"))).toBe(true);
  });
});
