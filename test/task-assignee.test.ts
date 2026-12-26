// @vitest-environment happy-dom
// Who is responsible for the open task (#175): from the address and the signed-in person to the row in the database, with
// the real page, the real server actions and a real session. Only the wire and the read of the people can be made to fail.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { desc, eq, sql } from "drizzle-orm";

const cookieJar = vi.hoisted(() => ({ sessionToken: undefined as string | undefined }));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
const people = vi.hoisted(() => ({ isBroken: false }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  connection: async () => undefined,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  redirect: (url: string) => {
    throw new Error(`redirected to ${url}`);
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => {
    const { getAuthConfig } = await import("@/auth/config");
    const name = getAuthConfig()?.sessionCookieName;
    return {
      get: (asked: string) =>
        asked === name && cookieJar.sessionToken ? { name, value: cookieJar.sessionToken } : undefined,
      set: () => undefined,
      delete: () => undefined,
    };
  },
}));
vi.mock("@/data", async (original) => {
  const real = await original<typeof import("@/data")>();
  return {
    ...real,
    listPeople: async () => {
      // A real failure, with a person in the query: nothing of it may reach the log.
      if (people.isBroken) await getDb().db.execute(sql`select ${"Pessoa Sigilosa"}::text, 1 / 0`);
      return real.listPeople();
    },
  };
});
vi.mock("@/app/actions", async (original) => {
  const real = await original<typeof import("@/app/actions")>();
  return { ...real, updateTaskAction: vi.fn(real.updateTaskAction) };
});

import { updateTaskAction } from "@/app/actions";
import Home from "@/app/page";
import { Providers } from "@/app/providers";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import type { WorkspaceProps } from "@/app/workspace-props";
import { UNAUTHENTICATED_MESSAGE } from "@/auth/session";
import { createClient, listTaskEvents, updateTask } from "@/data";
import { getDb } from "@/db/client";
import { clients, taskEvents, tasks, users } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow, stubTestAuthEnv } from "./fixtures";
import { landed } from "./page-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The list has everybody in the table, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("task_assignee"), 60_000);
afterAll(() => teardownAgentTestDb());

const update = vi.mocked(updateTaskAction);
const NOBODY = "Sem responsável";
const FAILED = "Não foi possível carregar o responsável";

let host: HTMLElement;
let root: Root;
let logged: ReturnType<typeof vi.spyOn>;
let viewerId: string;
let id: string;
let code: string;

async function person(name: string | null, more: Partial<typeof users.$inferInsert> = {}) {
  const user = await fx.createUser();
  const [row] = await getDb().db.update(users).set({ name, ...more }).where(eq(users.id, user.id)).returning();
  return row;
}

beforeEach(async () => {
  stubTestAuthEnv();
  // Only the date: the database driver needs the real timers.
  vi.useFakeTimers({ now: new Date("2026-12-18T13:00:00Z"), toFake: ["Date"] });
  // Reset, not only cleared: an answer prepared by a test that failed must not reach the next one.
  update.mockReset().mockImplementation((await vi.importActual<typeof import("@/app/actions")>("@/app/actions")).updateTaskAction);
  for (const call of Object.values(router)) call.mockReset();
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  window.HTMLElement.prototype.scrollIntoView = () => undefined;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  people.isBroken = false;
  await act(async () => root.unmount());
  clearAllEditorDrafts();
  host.remove();
  logged.mockRestore();
  cookieJar.sessionToken = undefined;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  const { db } = getDb();
  for (const table of [tasks, clients, users]) await db.delete(table);
});

/** Somebody signed in, with one late task of their own. */
async function signIn(role: "admin" | "member") {
  const viewer = await person("Ana Exemplo", { role, googleSub: `sub-${randomUUID()}`, avatarUrl: "https://foto.example.test/ana" });
  viewerId = viewer.id;
  cookieJar.sessionToken = await fx.createSession(viewerId);
  const client = await createClient({ name: "Padaria Fictícia", slug: fx.slug() });
  const row = await insertTaskRow({ clientId: client.id, title: "Vitrine de outono", status: "todo", dueAt: "2026-12-10T15:00:00Z" });
  await getDb().db.update(tasks).set({ assigneeId: viewerId }).where(eq(tasks.id, row.id));
  id = row.id;
  code = `IN-${row.number}`;
}

/** The page the server has now, on the screen: also what a refresh does. Gives what it sent to the browser. */
async function open(address = `/?visao=tarefas&tarefa=${code}`) {
  const params = Object.fromEntries(new URL(address, "http://inout.test").searchParams);
  const element = await landed(await Home({ searchParams: Promise.resolve(params) }));
  await act(async () => root.render(createElement(Providers, null, element)));
  return element.props as WorkspaceProps;
}

const words = (element: Element | null | undefined) => (element?.textContent ?? "").replaceAll("\u00a0", " ");
const sheet = () => host.querySelector<HTMLElement>(".inout-task")!;
const place = (field = "assignee") => sheet().querySelector<HTMLElement>(`[data-task-field="${field}"]`)!;
/** The closed field, by the name a screen reader says: the label and who it is with. */
const trigger = () => place().querySelector<HTMLElement>('button[aria-haspopup]')!;
const spoken = () =>
  trigger().getAttribute("aria-labelledby")!.split(" ").map((part) => words(document.getElementById(part)).trim()).join(" ");
const nameOf = (element: Element) => element.getAttribute("aria-label") ?? words(element).trim();
const button = (name: string, scope: ParentNode = document) =>
  [...scope.querySelectorAll<HTMLElement>("button")].find((item) => nameOf(item) === name);
const click = (name: string, scope?: ParentNode) =>
  act(async () => {
    expect(button(name, scope), name).toBeDefined();
    button(name, scope)!.focus();
    button(name, scope)!.click();
  });
const options = () => [...place().querySelectorAll<HTMLElement>('[role="option"]')];
const names = () => options().map((item) => words(item).trim());
const choose = (name: string) =>
  act(async () => {
    const found = options().find((item) => words(item).trim() === name);
    expect(found, name).toBeDefined();
    found!.click();
  });
async function type(field: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const press = (key: string) =>
  act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
const summary = () => words(sheet().querySelector(".inout-save-state"));
const eventually = (check: () => void | Promise<void>) =>
  vi.waitFor(async () => {
    await act(async () => {});
    await check();
  });
const saved = () => eventually(() => expect(summary()).toBe("Salvo"));
const storedAssignee = async () => (await getDb().db.select().from(tasks).where(eq(tasks.id, id)))[0].assigneeId;
const lastEvent = async () =>
  (await getDb().db.select().from(taskEvents).where(eq(taskEvents.taskId, id)).orderBy(desc(taskEvents.createdAt)).limit(1))[0];
/** What the server wrote: the page that failed to be read and the actions that broke. */
const serverLog = () =>
  logged.mock.calls.map((call: unknown[]) => call.join(" ")).filter((line: string) => /^(page read|server action) failed/.test(line));
const failures = () => [...sheet().querySelectorAll<HTMLElement>('[role="alert"].inout-part-failure')];

describe.each(["admin", "member"] as const)("o responsável na tarefa aberta, como %s", { timeout: 60_000 }, (role) => {
  beforeEach(() => signIn(role));

  it("saves the choice by itself, and the history says who made it", async () => {
    const bruno = await person("Bruno Modelo");
    await open();
    expect(spoken()).toBe("Responsável Ana Exemplo");
    expect(names()).toEqual([NOBODY, "Ana Exemplo", "Bruno Modelo"]);

    await choose("Bruno Modelo");
    await saved();
    expect(words(place())).toContain("Salvo");
    expect(update.mock.calls).toEqual([[id, { assigneeId: bruno.id }]]);
    expect(await storedAssignee()).toBe(bruno.id);
    expect(await lastEvent()).toMatchObject({
      kind: "assignee_changed",
      actorType: "user",
      actorUserId: viewerId,
      from: viewerId,
      to: bruno.id,
    });

    await open();
    expect(spoken()).toBe("Responsável Bruno Modelo");
    await click("Histórico", sheet());
    await eventually(() => expect(words(document.getElementById("task-history"))).toContain("Ana ExemploResponsável alterado"));
  });

  it("can leave the task with nobody, and give it to somebody from Adicionar", async () => {
    await open();
    await choose(NOBODY);
    await saved();
    expect(await storedAssignee()).toBeNull();
    expect(await lastEvent()).toMatchObject({ kind: "assignee_changed", actorUserId: viewerId, from: viewerId, to: null });
    await open();
    expect(spoken()).toBe(`Responsável ${NOBODY}`);

    // Opened again, an empty field waits under "Adicionar", as the others do.
    await open("/?visao=tarefas");
    await open();
    expect(place()).toBeNull();
    await click("Adicionar campo");
    await act(async () =>
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => words(item).trim() === "Responsável")!.click());
    await eventually(() => expect(document.activeElement).toBe(trigger()));
    expect(spoken()).toBe(`Responsável ${NOBODY}`);
    await choose("Ana Exemplo");
    await saved();
    expect(await storedAssignee()).toBe(viewerId);
  });

  it("finds a person by name with the keyboard alone, accents or not", async () => {
    const jose = await person("José Amostra");
    await person("Bruno Modelo");
    await open();
    await act(async () => trigger().focus());
    await press("ArrowDown");
    const search = await vi.waitFor(() => {
      const field = place().querySelector<HTMLInputElement>('input[role="combobox"]');
      expect(field?.placeholder).toBe("Buscar por nome");
      return field!;
    });
    await act(async () => search.focus());
    await type(search, "jose");
    expect(names()).toEqual(["José Amostra"]);
    await press("ArrowDown");
    await press("Enter");
    await saved();
    expect(await storedAssignee()).toBe(jose.id);
    expect(spoken()).toBe("Responsável José Amostra");
  });

  it("does not write over a change made elsewhere: the person sees whose it is now and chooses", async () => {
    const bruno = await person("Bruno Modelo");
    const carla = await person("Carla Amostra");
    await open();
    await updateTask(id, { assigneeId: bruno.id }, { type: "user", userId: carla.id });
    await choose("Carla Amostra");
    await eventually(() => expect(words(place())).toContain("mudou em outro lugar para “Bruno Modelo”"));
    expect(await storedAssignee()).toBe(bruno.id);
    expect(update).not.toHaveBeenCalled();
    expect(router.refresh).toHaveBeenCalled();
    await click("Ficar com o atual: Responsável");
    expect(spoken()).toBe("Responsável Bruno Modelo");
    expect(await storedAssignee()).toBe(bruno.id);

    await updateTask(id, { assigneeId: null }, { type: "user", userId: bruno.id });
    await choose("Carla Amostra");
    await eventually(() => expect(words(place())).toContain(`mudou em outro lugar para “${NOBODY}”`));
    await click("Gravar o meu: Responsável");
    await saved();
    expect(await storedAssignee()).toBe(carla.id);
  });

  it("keeps the choice when it could not be saved, and tries it again", async () => {
    const bruno = await person("Bruno Modelo");
    await open();
    update.mockImplementationOnce(async () => {
      throw new TypeError("fetch failed");
    });
    await choose("Bruno Modelo");
    await eventually(() => expect(button("Tentar de novo: Responsável")).toBeDefined());
    expect(spoken()).toBe("Responsável Bruno Modelo");
    expect(summary()).toBe("Não salvo");
    expect(await storedAssignee()).toBe(viewerId);
    await click("Tentar de novo: Responsável");
    await saved();
    expect(await storedAssignee()).toBe(bruno.id);
  });

  it("is refused by the server for somebody who does not exist", async () => {
    const gone = await person("Bruno Modelo");
    await open();
    await getDb().db.delete(users).where(eq(users.id, gone.id));
    await choose("Bruno Modelo");
    await eventually(() => expect(words(place())).toContain("Responsável não encontrado."));
    expect(summary()).toBe("Não salvo");
    expect(await storedAssignee()).toBe(viewerId);
    expect(await updateTaskAction(id, { assigneeId: "ninguém" })).toMatchObject({ ok: false, fieldErrors: { assigneeId: expect.any(String) } });
    expect(await storedAssignee()).toBe(viewerId);
  });

  it("is refused without a session, and with one that is not valid", async () => {
    const bruno = await person("Bruno Modelo");
    for (const token of [undefined, "sessao-inventada"]) {
      cookieJar.sessionToken = token;
      expect(await updateTaskAction(id, { assigneeId: bruno.id })).toEqual({
        ok: false,
        error: UNAUTHENTICATED_MESSAGE,
        fieldErrors: {},
      });
      // The list of people only goes with the page, and there is no page.
      await expect(Home({ searchParams: Promise.resolve({ tarefa: code }) })).rejects.toThrow("redirected to /login");
    }
    expect(await storedAssignee()).toBe(viewerId);
    expect((await listTaskEvents(id)).map((event) => event.kind)).toEqual(["created"]);
  });

  it("stays open, with what is being typed, when the task goes to somebody else", async () => {
    const bruno = await person("Bruno Modelo");
    await open();
    const title = place("title").querySelector("input")!;
    await act(async () => title.focus());
    await type(title, "Vitrine de outono, ainda digitando");
    await choose("Bruno Modelo");
    await eventually(async () => expect(await storedAssignee()).toBe(bruno.id));

    // The page that comes with the save: for a member the task is no longer in the list behind.
    const { taskGroupList } = await open();
    expect(taskGroupList!.lines.map((line) => line.code)).toEqual(role === "admin" ? [code] : []);
    expect(place("title").querySelector("input")).toBe(title);
    expect(title.value).toBe("Vitrine de outono, ainda digitando");
    expect(spoken()).toBe("Responsável Bruno Modelo");
    expect(words(sheet())).not.toMatch(/Não foi possível|não encontrada/);
    expect(document.querySelector('[data-type="error"]')).toBeNull();
    await act(async () => title.focus());
    await act(async () => title.blur());
    await saved();
    expect((await getDb().db.select().from(tasks).where(eq(tasks.id, id)))[0].title).toBe("Vitrine de outono, ainda digitando");
    // And it still changes hands.
    await choose("Ana Exemplo");
    await saved();
    expect(await storedAssignee()).toBe(viewerId);
    expect(serverLog()).toEqual([]);
  });

  it("says that the people did not load, never that there is nobody, and leaves the rest working", async () => {
    people.isBroken = true;
    expect((await open()).failedParts).toEqual(["people"]);
    expect(failures().map(words)).toEqual([expect.stringContaining(FAILED)]);
    expect(place().contains(failures()[0])).toBe(true);
    expect(place().querySelector('[role="option"], button[aria-haspopup]')).toBeNull();
    expect(words(sheet())).not.toContain(NOBODY);
    expect(serverLog()).toEqual(["page read failed: people 22012"]);

    const title = place("title").querySelector("input")!;
    await act(async () => title.focus());
    await type(title, "Vitrine de inverno");
    await act(async () => title.blur());
    await saved();
    expect(await storedAssignee()).toBe(viewerId);

    await click("Tentar de novo", failures()[0]);
    expect(router.refresh).toHaveBeenCalledOnce();
    people.isBroken = false;
    await open();
    expect(failures()).toEqual([]);
    expect(spoken()).toBe("Responsável Ana Exemplo");
    expect(place().contains(document.activeElement)).toBe(true);
  });

  it("does not say there is nobody either when that is so, until the people come", async () => {
    await getDb().db.update(tasks).set({ assigneeId: null }).where(eq(tasks.id, id));
    people.isBroken = true;
    await open();
    expect(words(place())).toContain(FAILED);
    expect(words(sheet())).not.toContain(NOBODY);
    people.isBroken = false;
    await open();
    expect(spoken()).toBe(`Responsável ${NOBODY}`);
  });

  it("keeps the list that had loaded when it cannot be read again", async () => {
    const bruno = await person("Bruno Modelo");
    await open();
    people.isBroken = true;
    await open();
    expect(words(place())).toContain("Não foi possível atualizar a lista de pessoas");
    expect(spoken()).toBe("Responsável Ana Exemplo");
    await choose("Bruno Modelo");
    await saved();
    expect(await storedAssignee()).toBe(bruno.id);
  });

  it("sends the browser ids and names, and an e-mail only where the name does not tell who is who", async () => {
    const secret = (name: string) => ({
      googleSub: `sub-${name}-${randomUUID()}`,
      avatarUrl: `https://foto.example.test/${name}`,
      role: "manager" as const,
    });
    const bruno = await person("  Bruno   Modelo ", secret("bruno"));
    const one = await person("Carla Amostra", { ...secret("carla1"), email: "carla.um@example.test" });
    const two = await person("carla amóstra", { ...secret("carla2"), email: "carla.dois@example.test" });
    const nameless = await person(null, { ...secret("semnome"), email: "sem.nome@example.test" });
    const blank = await person("   ", { ...secret("branco"), email: "em.branco@example.test" });

    const props = await open();
    expect(props.people).toEqual([
      { id: viewerId, name: "Ana Exemplo" },
      { id: bruno.id, name: "Bruno Modelo" },
      ...[
        { id: one.id, name: "Carla Amostra", email: one.email },
        { id: two.id, name: "carla amóstra", email: two.email },
      ].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
      { id: blank.id, name: null, email: blank.email },
      { id: nameless.id, name: null, email: nameless.email },
    ]);
    // The whole page, not only the list; the person's own record is there for the menu.
    const sent = JSON.stringify(props);
    expect(sent).not.toContain(bruno.email);
    for (const { googleSub, avatarUrl } of [bruno, one, two, nameless, blank]) {
      expect(sent).not.toContain(googleSub);
      expect(sent).not.toContain(avatarUrl);
    }
    expect(sent).not.toContain("manager");

    // On the screen: initials in place of a picture, and the e-mail beside the repeated name.
    expect(names()).toContain("Carla Amostracarla.um@example.test");
    expect(names()).toContain("sem.nome@example.test");
    expect(place().querySelector("img")).toBeNull();
    expect(place().querySelectorAll(".astryx-avatar[aria-hidden=true]").length).toBeGreaterThan(0);
    await choose("Carla Amostracarla.um@example.test");
    await saved();
    expect(await storedAssignee()).toBe(one.id);

    // Without an open task nobody needs the list, and it stays on the server.
    expect((await open("/?visao=tarefas")).people).toEqual([]);
  });
});
