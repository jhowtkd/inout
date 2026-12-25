// @vitest-environment happy-dom
// Tarefas by group (#171), from the address and the signed-in person to the screen, with the database: what each
// person counts, the addresses of the tabs and the turn of the day under an open task.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
import { createClient, type ClientSummary } from "@/data";
import { getDb } from "@/db/client";
import { tasks, users } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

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
  async function add(title: string, day: string | null, extra: { status?: "todo" | "awaiting_client"; assigneeId?: string } = {}) {
    const { assigneeId, status = "todo" } = extra;
    const row = await insertTaskRow({ clientId: client.id, title, status, dueAt: day && `${day}T15:00:00Z` });
    if (assigneeId) await getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
    return `IN-${row.number}`;
  }
  const open = async (address: string) => {
    const params = Object.fromEntries(new URL(address, "http://inout.test").searchParams);
    const page = await Home({ searchParams: Promise.resolve(params) });
    await act(async () => root.render(createElement(Providers, null, page)));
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
    return String((router.push.mock.calls.at(-1) ?? router.replace.mock.calls.at(-1))?.[0]);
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
    expect(await press("Ver por etapa")).toBe(`/?${at}&grupo=etapa&lista=com-cliente`);
    await open(`/?${at}&grupo=etapa&lista=com-cliente`);
    expect(tabs()).toEqual([]);
    expect(text()).toContain("A fazer");
    expect(await press("Ver por grupo")).toBe(`/?${at}&lista=com-cliente`);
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
