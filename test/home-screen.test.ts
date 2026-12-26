// @vitest-environment happy-dom
// From the address and the signed-in person to the screen, with the database: what "/" opens (#166).
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const auth = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  redirect: (url: string): never => {
    throw new Error(`redirected to ${url}`);
  },
}));
vi.mock("@/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/auth/session")>()),
  getCurrentSession: async () => (auth.user ? { user: auth.user } : null),
}));

import Home from "@/app/page";
import ActivityTypesPage from "@/app/configuracoes/tipos-de-atividade/page";
import { Providers } from "@/app/providers";
import { createClient, createTask } from "@/data";
import { closeSharedDb, getDb } from "@/db/client";
import { users } from "@/db/schema";
import { createFixtures } from "./fixtures";
import { landed } from "./page-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fx = createFixtures();

describe("what an address opens, with the session and the database", { timeout: 30_000 }, () => {
  let host: HTMLElement;
  let root: Root;

  beforeEach(() => {
    // happy-dom's own matchMedia would count its default width as compact.
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    vi.stubEnv("OPENAI_API_KEY", "");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllEnvs();
    await fx.cleanup();
  });
  afterAll(() => closeSharedDb());

  async function signIn(role: "admin" | "member") {
    const [user] = await getDb()
      .db.insert(users)
      .values({ email: `${fx.run}-${role}@example.test`, name: "Pessoa Fictícia", role })
      .returning();
    auth.user = user;
    return user;
  }

  /** One late task of the person, and one of nobody. */
  async function lateTasks(assigneeId: string) {
    const loja = await createClient({ name: fx.name("Loja"), slug: fx.slug("loja") });
    const dueAt = "2026-01-05T15:00:00.000Z";
    await createTask({ clientId: loja.id, title: `${fx.run} da pessoa`, dueAt, assigneeId });
    await createTask({ clientId: loja.id, title: `${fx.run} de ninguém`, dueAt });
    return loja;
  }

  const open = async (params: Record<string, string>) => {
    const page = await Home({ searchParams: Promise.resolve(params) });
    await act(async () => root.render(createElement(Providers, null, await landed(page))));
  };
  const heading = () => host.querySelector("h1")?.textContent?.trim();
  const current = () => [...host.querySelectorAll('nav [aria-current="page"]')].map((item) => item.textContent?.trim());
  const button = (text: string) => [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
  async function profileItems() {
    const profile = host.querySelector<HTMLElement>('button[aria-label="Perfil de Pessoa Fictícia"]')!;
    await act(async () => profile.click());
    return [...host.ownerDocument.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent?.trim());
  }

  it("opens a member on Hoje, with only their own late tasks and no settings", async () => {
    await lateTasks((await signIn("member")).id);
    await open({});
    expect(heading()).toBe("Nada vence hoje");
    expect(current()).toEqual(["Hoje"]);
    expect(host.textContent).toContain("Aqui aparecem só as suas tarefas.");
    expect(host.textContent).toContain(`${fx.run} da pessoa`);
    expect(host.textContent).not.toContain(`${fx.run} de ninguém`);
    expect(await profileItems()).toEqual(["Trocar tema", "Sair"]);
  });

  it("opens an administrator on Hoje, with the whole agency and the settings", async () => {
    await lateTasks((await signIn("admin")).id);
    await open({});
    expect(document.title).toMatch(/^Hoje, /);
    expect(host.textContent).not.toContain("Aqui aparecem só as suas tarefas.");
    expect(await profileItems()).toEqual(["Trocar tema", "Tipos de atividade", "Sair"]);
  });

  it("keeps opening the list from the links shared before, and from ?visao=tarefas", async () => {
    const loja = await lateTasks((await signIn("member")).id);
    // The client alone is the page of the client (#178); any filter beside it keeps the list.
    await open({ cliente: loja.slug });
    expect(heading()).toBe(loja.name);
    expect(current()).toEqual(["Clientes"]);
    await open({ cliente: loja.slug, busca: fx.run });
    expect(heading()).toBe(loja.name);
    expect(current()).toEqual(["Tarefas"]);
    // One group at a time counts only what is with the person; the list by stage still shows the team's.
    expect(host.textContent).toContain(`${fx.run} da pessoa`);
    expect(host.textContent).not.toContain(`${fx.run} de ninguém`);
    await open({ cliente: loja.slug, grupo: "etapa" });
    expect(host.textContent).toContain(`${fx.run} de ninguém`);
    await open({ visao: "tarefas" });
    expect(heading()).toBe("Tarefas");
    expect(current()).toEqual(["Tarefas"]);
  });

  it("opens the activity types to an administrator only, with the agent beside them", async () => {
    await signIn("member");
    await expect(ActivityTypesPage()).rejects.toThrow("redirected to /");
    await fx.cleanup();

    await signIn("admin");
    const page = await ActivityTypesPage();
    await act(async () => root.render(createElement(Providers, null, await landed(page))));
    expect(heading()).toBe("Tipos de atividade");
    expect(host.querySelector('[role="complementary"]')?.textContent).toContain("Assistente não configurado");
    expect(button("Nova tarefa")).toBeDefined();
  });
});
