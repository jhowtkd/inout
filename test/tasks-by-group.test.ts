// @vitest-environment happy-dom
// Tarefas by group (#171) and its filters (#172), from the address and the signed-in person to the screen, with the database: what each
// person counts, the addresses of the tabs and the turn of the day under an open task.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { healthyServer } from "./healthy-server";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { eq } from "drizzle-orm";

const auth = vi.hoisted(() => ({ user: null as unknown }));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));
vi.mock("next/navigation", () => ({ useRouter: () => router, redirect: vi.fn() }));
vi.mock("@/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/auth/session")>()),
  getCurrentSession: async () => (auth.user ? { user: auth.user } : null),
  requireAuth: async () => ({ user: auth.user }),
}));

import Home from "@/app/page";
import { Providers } from "@/app/providers";
import { createClient, createWorkstream, updateWorkstream, type ClientSummary, type TaskStatus } from "@/data";
import { getDb } from "@/db/client";
import { tasks, users } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";
import { landed } from "./page-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The admin numbers are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("tasks_by_group"), 60_000);
afterAll(() => teardownAgentTestDb());

// Friday, 2026-12-18, 10:00 in São Paulo.
const NOW = new Date("2026-12-18T13:00:00Z");

describe("Tarefas by group", { timeout: 60_000 }, () => {
  let host: HTMLElement;
  let root: Root;
  let client: Pick<ClientSummary, "id" | "slug" | "name">;

  beforeEach(healthyServer);
  beforeEach(async () => {
    // Only the date: the database driver needs the real timers.
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    vi.stubEnv("OPENAI_API_KEY", "");
    for (const call of Object.values(router)) call.mockReset();
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    client = await createClient({ name: fx.name("Padaria"), slug: fx.slug("padaria") });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    await getDb().db.delete(tasks);
    await fx.cleanup();
  });

  async function signIn(role: "admin" | "member") {
    const { id } = await fx.createUser();
    [auth.user] = await getDb().db.update(users).set({ role }).where(eq(users.id, id)).returning();
    return id;
  }
  async function add(title: string, day: string | null, extra: { status?: TaskStatus; assigneeId?: string; clientId?: string; workstreamId?: string } = {}) {
    const { assigneeId, status = "todo", ...rest } = extra;
    const row = await insertTaskRow({ clientId: client.id, title, status, dueAt: day && `${day}T15:00:00Z`, ...rest });
    if (assigneeId) await getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
    return `IN-${row.number}`;
  }
  const open = async (address: string) => {
    const params = Object.fromEntries(new URL(address, "http://inout.test").searchParams);
    const page = await Home({ searchParams: Promise.resolve(params) });
    await act(async () => root.render(createElement(Providers, null, await landed(page))));
  };
  const text = () => host.querySelector("main, [role=main]")!.textContent!;
  const tabs = () =>
    [...host.querySelectorAll('nav[aria-label="Grupos de tarefas"] button')].map((item) => {
      const copy = item.cloneNode(true) as Element;
      for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
      return copy.textContent!.replace(/\d+$/, " $&");
    });
  const rows = () => [...host.querySelectorAll("[data-task-row-id] .inout-group-row, .inout-group-row")].length;
  const button = (name: string) => [...host.querySelectorAll("button")].find((item) => item.textContent!.trim().startsWith(name));
  const press = async (name: string) => {
    expect(button(name), name).toBeDefined();
    await act(async () => button(name)!.click());
    return asked();
  };
  /** The address last asked for. */
  const asked = () => String((router.push.mock.calls.at(-1) ?? router.replace.mock.calls.at(-1))?.[0]);
  /** What "Filtrar" opens; closed, it is still there and hidden. */
  const panel = () => host.querySelector('input[role="switch"]')!.closest("[popover]")!;
  const field = (label: string) =>
    [...panel().querySelectorAll(".astryx-field")].find((item) => item.querySelector("label")?.textContent.trim() === label)!;
  const pick = async (label: string, option: string) => {
    await act(async () => field(label).querySelector<HTMLElement>('[role="combobox"]')!.click());
    const found = [...field(label).querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent.trim() === option);
    expect(found, `${label}: ${option}`).toBeDefined();
    await act(async () => found!.click());
    return asked();
  };
  const toggleStages = async () => {
    await act(async () => panel().querySelector<HTMLElement>('input[role="switch"]')!.click());
    return asked();
  };
  const typeSearch = async (value: string) => {
    const input = panel().querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(asked()).toContain("busca="));
    return asked();
  };
  const applied = () =>
    [...host.querySelectorAll<HTMLElement>('[role="group"][aria-label="Filtros aplicados"] button')].map((item) => item.textContent);
  const remove = async (name: string) => {
    const chip = host.querySelector<HTMLElement>(`button[aria-label="Remover filtro: ${name}"]`);
    expect(chip, name).not.toBeNull();
    await act(async () => chip!.click());
    return asked();
  };

  it("counts the whole agency for an administrator and only their own for a member", async () => {
    const me = await signIn("member");
    await add("Minha atrasada", "2026-12-01", { assigneeId: me });
    await add("Minha sem prazo", null, { assigneeId: me });
    await add("Da equipe", "2026-12-01");
    await add("Da equipe, com o cliente", "2026-12-01", { status: "awaiting_client" });

    await open("/?visao=tarefas");
    expect(tabs()).toEqual(["Atrasadas 1", "A vencer 0", "Sem prazo 1", "Com o cliente 0"]);
    expect(text()).toContain("Aqui aparecem só as suas tarefas.");
    expect(text()).toContain("Minha atrasada");
    expect(text()).not.toContain("Da equipe");

    await signIn("admin");
    await open("/?visao=tarefas");
    expect(tabs()).toEqual(["Atrasadas 2", "A vencer 0", "Sem prazo 1", "Com o cliente 1"]);
    expect(rows()).toBe(2);
    expect(text()).not.toContain("Aqui aparecem só as suas tarefas.");
    expect(text()).not.toContain("Comece por aqui");
  });

  it("tells apart two subtasks of subtasks by the campaign they are in, in both lists", async () => {
    await signIn("admin");
    for (const name of ["Campanha de inverno", "Campanha de verão"]) {
      const campaign = await insertTaskRow({ clientId: client.id, title: name, status: "done" });
      const pieces = await insertTaskRow({ clientId: client.id, title: "Peças", status: "done", parentId: campaign.id });
      await insertTaskRow({ clientId: client.id, title: "Revisar", status: "todo", dueAt: "2026-12-01T15:00:00Z", parentId: pieces.id });
    }
    for (const address of ["/?visao=tarefas", "/?atraso=todas"]) {
      await open(address);
      expect(text(), address).toContain("subtarefa de Peças, em Campanha de inverno");
      expect(text(), address).toContain("subtarefa de Peças, em Campanha de verão");
    }
  });

  it("writes the tab in the address with the filters kept, and leads to the list by stage and back", async () => {
    await signIn("admin");
    await add("Arte de verão", null);
    const at = `cliente=${client.slug}&busca=arte`;
    await open(`/?${at}`);
    // With nothing late, it opens on the first group that has a task.
    expect(tabs()).toEqual(["Atrasadas 0", "A vencer 0", "Sem prazo 1", "Com o cliente 0"]);
    expect(text()).toContain("Arte de verão");
    expect(await press("Com o cliente")).toBe(`/?${at}&lista=com-cliente`);
    router.replace.mockClear();

    await open(`/?${at}&lista=com-cliente`);
    expect(text()).toContain("Nenhuma tarefa deste grupo com esses filtros");
    expect(await toggleStages()).toBe(`/?${at}&grupo=etapa&lista=com-cliente`);
    await open(`/?${at}&grupo=etapa&lista=com-cliente`);
    expect(tabs()).toEqual([]);
    expect(text()).toContain("A fazer");
    expect(await press("Ver por grupo")).toBe(`/?${at}&lista=com-cliente`);
  });

  it("filters by each one alone, and the tabs, their counts and the list follow", async () => {
    await signIn("admin");
    const other = await createClient({ name: fx.name("Oficina"), slug: fx.slug("oficina") });
    const front = await createWorkstream({ clientId: client.id, name: "Lançamento" });
    await add("Arte nova", "2026-12-16", { workstreamId: front.id, status: "in_progress" });
    await add("Texto antigo", "2026-10-01", { clientId: other.id });
    await add("Vídeo", null, { clientId: other.id });

    const at = "/?visao=tarefas";
    const cases: [() => Promise<string>, string, string, number[], string][] = [
      [() => pick("Cliente", other.name), `/?cliente=${other.slug}&visao=tarefas`, `Cliente: ${other.name}`, [1, 0, 1, 0], "Texto antigo"],
      [() => pick("Frente", `Lançamento · ${client.name}`), `/?frente=${front.id}`, `Frente: Lançamento · ${client.name}`, [1, 0, 0, 0], "Arte nova"],
      [() => pick("Etapa", "Fazendo"), "/?status=in_progress", "Etapa: Fazendo", [1, 0, 0, 0], "Arte nova"],
      [() => pick("Atraso", "Mais de 30 dias"), "/?faixa=mais30&visao=tarefas", "Atraso: Mais de 30 dias", [1, 0, 1, 0], "Texto antigo"],
      [() => typeSearch("texto"), "/?busca=texto", "Busca: texto", [1, 0, 0, 0], "Texto antigo"],
    ];
    for (const [choose, address, chip, counts, title] of cases) {
      await open(at);
      expect(applied()).toEqual([]);
      expect(await choose(), chip).toBe(address);
      // The choice shows at once; the list comes with the address, which is also the direct link.
      expect(applied()).toEqual([chip, "Limpar filtros"]);
      await open(address);
      expect(applied()).toEqual([chip, "Limpar filtros"]);
      expect(tabs().map((name) => Number(name.split(" ").at(-1))), chip).toEqual(counts);
      expect(rows(), chip).toBe(1);
      expect(text()).toContain(title);
      expect(await remove(chip)).toBe(at);
      expect(document.activeElement?.textContent, chip).toBe("Filtrar");
      // Back in the browser: the address is the one of before, and the screen follows it.
      await open(at);
      expect(applied()).toEqual([]);
      expect(tabs()).toEqual(["Atrasadas 2", "A vencer 0", "Sem prazo 1", "Com o cliente 0"]);
      for (const call of Object.values(router)) call.mockClear();
    }
  });

  it.each(["admin", "member"] as const)("drops an archived front from a saved link for %s", async (role) => {
    const assigneeId = await signIn(role);
    const front = await createWorkstream({ clientId: client.id, name: "Lançamento" });
    if (role === "member") await createWorkstream({ clientId: client.id, name: "Outra" });
    await add("Na frente", "2026-12-16", { assigneeId, workstreamId: front.id });
    await add("Sem frente", "2026-12-16", { assigneeId });
    const link = `/?cliente=${client.slug}&frente=${front.id}`;
    await open(link);
    expect(rows()).toBe(1);
    await updateWorkstream(front.id, { archived: true });
    await open(link);
    expect(tabs()[0]).toBe("Atrasadas 2");
    expect(rows()).toBe(2);
    expect(applied()).toEqual([`Cliente: ${client.name}`, "Limpar filtros"]);
    await open(link + "&grupo=etapa");
    expect(text()).toContain("Sem frente");
    expect(text()).toContain("Na frente");
  });

  it("combines the filters, takes one off keeping the others and the focus, and clears them all", async () => {
    await signIn("admin");
    const front = await createWorkstream({ clientId: client.id, name: "Lançamento" });
    await add("Arte certa", "2026-12-16", { workstreamId: front.id });
    await add("Arte sem frente", "2026-12-16");
    await add("Arte de outra etapa", "2026-12-16", { workstreamId: front.id, status: "in_progress" });
    await add("Arte de outra faixa", "2026-12-01", { workstreamId: front.id });
    await add("Texto", "2026-12-16", { workstreamId: front.id });

    await open(`/?cliente=${client.slug}&status=todo&frente=${front.id}&busca=arte&lista=atrasadas&faixa=ate7`);
    // The client is already picked, so the front goes by its own name.
    const names = [`Cliente: ${client.name}`, "Frente: Lançamento", "Etapa: A fazer", "Atraso: Até 7 dias", "Busca: arte"];
    expect(applied()).toEqual([...names, "Limpar filtros"]);
    expect(tabs()[0]).toBe("Atrasadas 1");
    expect(rows()).toBe(1);
    expect(text()).toContain("Arte certa");

    const without = `/?cliente=${client.slug}&frente=${front.id}&busca=arte&lista=atrasadas&faixa=ate7`;
    expect(await remove("Etapa: A fazer")).toBe(without);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remover filtro: Atraso: Até 7 dias");
    await open(without);
    expect(tabs()[0]).toBe("Atrasadas 2");
    expect(rows()).toBe(2);

    expect(await remove("Busca: arte")).not.toContain("busca");
    const clear = [...host.querySelectorAll<HTMLElement>('[aria-label="Filtros aplicados"] button')].at(-1)!;
    await act(async () => clear.click());
    expect(asked()).toBe("/?lista=atrasadas&visao=tarefas");
    expect(applied()).toEqual([]);
    expect(document.activeElement?.textContent).toBe("Filtrar");
    await open("/?lista=atrasadas&visao=tarefas");
    expect(panel().querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe("");
    expect(tabs()[0]).toBe("Atrasadas 5");
  });

  it("leaves the front of another client behind, and the tab where nothing can be late", async () => {
    await signIn("admin");
    const other = await createClient({ name: fx.name("Oficina"), slug: fx.slug("oficina") });
    const front = await createWorkstream({ clientId: client.id, name: "Lançamento" });
    await open(`/?frente=${front.id}`);
    expect(await pick("Cliente", client.name)).toBe(`/?cliente=${client.slug}&frente=${front.id}`);
    expect(await pick("Cliente", other.name)).toBe(`/?cliente=${other.slug}&visao=tarefas`);
    await open("/?visao=tarefas&lista=sem-prazo");
    expect(await pick("Atraso", "Até 7 dias")).toBe("/?faixa=ate7&visao=tarefas");
  });

  it('says how many are "Paradas há muito tempo" and opens a list with as many', async () => {
    const me = await signIn("member");
    const old = { status: "not_started" as const };
    await add("Parada minha", "2026-06-20", { ...old, assigneeId: me });
    for (let index = 0; index < 7; index += 1) await add(`Parada ${index}`, "2026-05-01", old);
    await add("No limite dos 180 dias", "2026-06-21", old);
    await add("Parada, mas já começada", "2026-05-01", { status: "in_progress" });

    await open("/?visao=tarefas");
    expect(text()).toContain("Não iniciadas, vencidas há mais de 180 dias");
    expect(button("Ver 1 tarefa")).toBeDefined();

    await signIn("admin");
    await open(`/?cliente=${client.slug}&visao=tarefas`);
    const address = `/?cliente=${client.slug}&lista=atrasadas&faixa=paradas&visao=tarefas`;
    // It is another list, so Back returns to this one.
    expect(await press("Ver 8 tarefas")).toBe(address);
    expect(router.push).toHaveBeenCalledTimes(1);
    await open(address);
    expect(tabs()).toEqual(["Atrasadas 8", "A vencer 0", "Sem prazo 0", "Com o cliente 0"]);
    expect(text()).toContain("8 neste grupo");
    expect(applied()).toContain("Atraso: Paradas há muito tempo");
    expect(button("Ver 8 tarefas")).toBeUndefined();
    await act(async () => button("Mostrar mais (2)")!.click());
    await vi.waitFor(() => expect(rows()).toBe(8));

    await open(`/?cliente=${client.slug}&status=in_progress`);
    expect(text()).not.toContain("Não iniciadas, vencidas");
  });

  it("filters the list of one client without leaving it for the page of the client", async () => {
    await signIn("admin");
    await add("Arte de verão", "2026-12-01");
    const list = `/?cliente=${client.slug}&visao=tarefas`;
    await open(list);
    expect(button(client.name)?.getAttribute("aria-label")).toBe(`Voltar para ${client.name}`);
    expect(await pick("Etapa", "A fazer")).toBe(`/?cliente=${client.slug}&status=todo`);
    await open(`/?cliente=${client.slug}&status=todo`);
    expect(await remove("Etapa: A fazer")).toBe(list);
    await open(list);
    expect(await pick("Cliente", "Todos os clientes")).toBe("/?visao=tarefas");
  });

  it('keeps "Ver por etapa" inside "Filtrar", where a member reaches the tasks of the team and the completed ones', async () => {
    const me = await signIn("member");
    await add("Minha", "2026-12-16", { assigneeId: me });
    await add("Da equipe", "2026-12-16");
    await add("Concluída", "2026-12-16", { status: "done" });
    await open("/?visao=tarefas&faixa=ate7");
    expect(text()).not.toContain("Da equipe");
    // The list by stage has no band of lateness: it leaves with the groups.
    expect(await toggleStages()).toBe("/?grupo=etapa");
    await open("/?grupo=etapa");
    expect(text()).toContain("Da equipe");
    expect(text()).toContain("Minha");
    expect(button("Concluído")).toBeDefined();
    expect(field("Atraso").textContent).toContain("Disponível na lista por grupo.");
    expect(await toggleStages()).toBe("/?visao=tarefas");
    expect(await pick("Etapa", "Concluído")).toBe("/?status=done");
  });

  it("turns the day under an open task without losing what was being typed", async () => {
    await signIn("admin");
    const code = await add("Vence na sexta", "2026-12-18");
    await add("Vence no sábado", "2026-12-19");
    await open(`/?visao=tarefas&lista=a-vencer&tarefa=${code}`);
    expect(tabs().slice(0, 2)).toEqual(["Atrasadas 0", "A vencer 2"]);
    const title = [...document.querySelectorAll("input")].find((input) => input.value === "Vence na sexta")!;
    expect(title, "título no painel").toBeDefined();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Rascunho não salvo");
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // 00:00 of Saturday in São Paulo.
    vi.setSystemTime(new Date("2026-12-19T03:00:00Z"));
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await vi.waitFor(() => expect(tabs().slice(0, 2)).toEqual(["Atrasadas 1", "A vencer 1"]));
    expect(rows()).toBe(1);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(title.isConnected).toBe(true);
    expect(title.value).toBe("Rascunho não salvo");
  });
});
