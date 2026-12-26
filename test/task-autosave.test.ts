// @vitest-environment happy-dom
// The open task saves by itself (#174): from what the person does on the screen to the row in the database, through the
// real server actions and a real session. Only the wire is under control here, to make it slow, fail or drop.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ToastViewport } from "@astryxdesign/core/Toast";
import { asc, eq } from "drizzle-orm";

const cookieJar = vi.hoisted(() => ({ sessionToken: undefined as string | undefined }));
const nav = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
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
vi.mock("@/app/actions", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/actions")>();
  return {
    ...real,
    updateTaskAction: vi.fn(real.updateTaskAction),
    getTaskAction: vi.fn(real.getTaskAction),
    setTaskStatusAction: vi.fn(real.setTaskStatusAction),
    revertTaskStatusAction: vi.fn(real.revertTaskStatusAction),
    deleteTaskAction: vi.fn(real.deleteTaskAction),
  };
});

import { getTaskAction, setTaskStatusAction, updateTaskAction } from "@/app/actions";
import { TaskPanel } from "@/app/_components/workspace/TaskPanel";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import { Providers } from "@/app/providers";
import { createClient, getTaskByCode, listActivityTypes, listClients, listWorkstreams, setTaskStatus, updateTask } from "@/data";
import type { TaskStatus } from "@/data/types";
import { getDb } from "@/db/client";
import { clients, taskEvents, tasks, users, workstreams } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { pickDay } from "./due-date-helpers";
import { createFixtures, insertTaskRow, stubTestAuthEnv } from "./fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fx = createFixtures();
beforeAll(() => setupAgentTestDb("task_autosave"), 60_000);
afterAll(() => teardownAgentTestDb());

const update = vi.mocked(updateTaskAction);
const read = vi.mocked(getTaskAction);
const TODAY = "2026-12-18";

describe("salvamento automático", { timeout: 60_000 }, () => {
  let host: HTMLElement;
  let root: Root;
  let clientId: string;
  let userId: string;
  let realUpdate: typeof updateTaskAction;
  let code: string;
  let id: string;

  beforeEach(async () => {
    stubTestAuthEnv();
    realUpdate = (await vi.importActual<typeof import("@/app/actions")>("@/app/actions")).updateTaskAction;
    update.mockReset().mockImplementation(realUpdate);
    read.mockClear();
    vi.mocked(setTaskStatusAction).mockClear();
    nav.refresh.mockClear();
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    window.HTMLElement.prototype.scrollIntoView = () => undefined;
    clearAllEditorDrafts();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    clientId = (await createClient({ name: "Padaria Fictícia", slug: fx.slug() })).id;
    await signIn("admin");
    await add({ title: "Vitrine de outono", status: "todo", description: "Texto antigo", dueAt: "2026-12-20T15:00:00Z" });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    clearAllEditorDrafts();
    host.remove();
    cookieJar.sessionToken = undefined;
    vi.unstubAllEnvs();
    const { db } = getDb();
    await db.delete(tasks);
    await db.delete(clients);
  });

  async function signIn(role: "admin" | "member") {
    userId = (await fx.createUser()).id;
    await getDb().db.update(users).set({ role }).where(eq(users.id, userId));
    cookieJar.sessionToken = await fx.createSession(userId);
  }
  async function add(values: Omit<Parameters<typeof insertTaskRow>[0], "clientId">) {
    const row = await insertTaskRow({ clientId, ...values });
    id = row.id;
    code = `IN-${row.number}`;
  }
  const stored = async () => (await getDb().db.select().from(tasks).where(eq(tasks.id, id)))[0];
  const history = async () =>
    (await getDb().db.select().from(taskEvents).where(eq(taskEvents.taskId, id)).orderBy(asc(taskEvents.createdAt)))
      .map((event) => event.kind)
      .filter((kind) => kind !== "created");

  /** What the server sends now, on the screen: also what a refresh of the page does. */
  async function open({ isOpen = true } = {}) {
    const task = await getTaskByCode(code);
    const props = {
      panel: { code, task, isLoading: false },
      backLabel: "Tarefas",
      today: TODAY,
      activityTypes: await listActivityTypes(),
      workstreams: await listWorkstreams(),
      clients: await listClients(),
      onClose: () => undefined,
    };
    await act(async () =>
      root.render(
        createElement(Providers, null,
          createElement(ToastViewport, { isTopLayer: false }, isOpen ? createElement(TaskPanel, { key: code, ...props }) : null)),
      ),
    );
  }

  const page = () => host.querySelector<HTMLElement>('[role="region"][aria-label^="Detalhe da tarefa"]')!;
  const place = (field: string) => page().querySelector<HTMLElement>(`[data-task-field="${field}"]`)!;
  const input = (field: string) => place(field).querySelector<HTMLInputElement>("input, textarea")!;
  const nameOf = (element: Element) => element.getAttribute("aria-label") ?? element.textContent!.trim();
  const button = (name: string, within: ParentNode = document) =>
    [...within.querySelectorAll<HTMLElement>("button")].find((item) => nameOf(item) === name);
  const click = (name: string, within?: ParentNode) =>
    act(async () => {
      const found = button(name, within);
      expect(found, name).toBeDefined();
      found!.focus();
      found!.click();
    });
  async function type(field: string, text: string) {
    const target = input(field);
    if (document.activeElement !== target) await act(async () => target.focus());
    const prototype = target.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(target, text);
      target.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  const leave = (field: string) => act(async () => input(field).blur());
  const enter = (field: string) =>
    act(async () =>
      void input(field).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  const choose = (field: string, option: string) =>
    act(async () => {
      const found = [...place(field).querySelectorAll<HTMLElement>('[role="option"]')].find(
        (item) => item.textContent?.trim() === option,
      );
      expect(found, option).toBeDefined();
      found!.click();
    });
  const summary = () => page().querySelector(".inout-save-state")?.textContent ?? "";
  const eventually = (check: () => void | Promise<void>) =>
    vi.waitFor(async () => {
      await act(async () => {});
      await check();
    });
  const saved = () => eventually(() => expect(summary()).toBe("Salvo"));
  /** What a screen reader was told, in order. */
  function listen() {
    const heard: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const { target, addedNodes } of records) {
        const region = (target instanceof Element ? target : target.parentElement)?.closest("[aria-live]");
        const text = [...addedNodes].map((node) => node.textContent).join("") || target.textContent;
        if (region && text?.includes("salvo")) heard.push(text.trim());
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    return heard;
  }
  const failure = { ok: false as const, error: "Não foi possível salvar agora. Tente de novo.", fieldErrors: {} };
  /** The next save waits for `release` before it reaches the server. */
  function hold() {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    update.mockImplementationOnce(async (...args) => {
      await gate;
      return realUpdate(...args);
    });
    return () => act(async () => release());
  }

  it("has nothing to press: no Salvar and no Fechar edição, and it says Salvo", async () => {
    await open();
    expect(button("Salvar")).toBeUndefined();
    expect(button("Fechar edição")).toBeUndefined();
    expect(summary()).toBe("Salvo");
    expect(button(`Mais ações para ${code}`, page())).toBeDefined();
  });

  describe.each(["admin", "member"] as const)("cada tipo de campo, como %s", (role) => {
    beforeEach(() => signIn(role));

    it("saves a choice as soon as it is made", async () => {
      await open();
      await choose("priority", "Urgente");
      await saved();
      expect((await stored()).priority).toBe("urgent");
      expect(await history()).toEqual(["field_changed"]);
    });

    it("saves the stage as soon as it is chosen, and offers Desfazer", async () => {
      await open();
      await choose("status", "Fazendo");
      await saved();
      expect((await stored()).status).toBe("in_progress");
      await click("Desfazer");
      await eventually(async () => expect((await stored()).status).toBe("todo"));
    });

    it("saves a day picked in the calendar, typed or cleared", async () => {
      await open();
      const day = await pickDay(place("dueAt"), 22);
      await saved();
      expect((await stored()).dueAt?.toISOString().slice(0, 10)).toBe(day);

      await type("dueAt", "28/12/2026");
      expect((await stored()).dueAt?.toISOString().slice(0, 10)).toBe(day);
      await leave("dueAt");
      await saved();
      expect((await stored()).dueAt?.toISOString().slice(0, 10)).toBe("2026-12-28");

      await type("dueAt", "");
      await leave("dueAt");
      await saved();
      expect((await stored()).dueAt).toBeNull();
    });

    it("saves a typed day with Enter, once, and never what is not a date", async () => {
      await open();
      for (const text of ["31/02/2027", "05/13"]) {
        const refused = () => {
          expect(place("dueAt").textContent).toContain(`“${text}” não é uma data válida`);
          expect(input("dueAt").value).toBe(text);
          expect(update).not.toHaveBeenCalled();
        };
        await type("dueAt", text);
        await enter("dueAt");
        refused();
        await leave("dueAt");
        refused();
      }
      await type("dueAt", "28/02/2027");
      await enter("dueAt");
      await saved();
      expect((await stored()).dueAt?.toISOString().slice(0, 10)).toBe("2027-02-28");
      await leave("dueAt");
      await saved();
      expect(update).toHaveBeenCalledTimes(1);
      expect(await history()).toHaveLength(1);
    });

    it("saves text when the person leaves the field, and with Enter", async () => {
      await open();
      await type("title", "Vitrine de inverno");
      await leave("title");
      await saved();
      expect((await stored()).title).toBe("Vitrine de inverno");

      await type("title", "Vitrine de verão");
      await act(async () =>
        void input("title").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      await saved();
      expect((await stored()).title).toBe("Vitrine de verão");
    });

    it("saves the type, the front and a link added to the task", async () => {
      const type_ = (await listActivityTypes()).find((item) => !item.isUmbrella)!;
      const [front] = await getDb().db.insert(workstreams).values({ clientId, name: "Campanha fictícia" }).returning();
      await open();
      for (const [name, field] of [["Tipo de atividade", "activityType"], ["Frente", "workstream"], ["Link do copy", "copyUrl"]]) {
        expect(place(field), field).toBeNull();
        await click("Adicionar campo");
        await act(async () =>
          [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.trim() === name)!.click());
        await eventually(() => expect(place(field).contains(document.activeElement)).toBe(true));
      }
      await choose("activityType", type_.name);
      await saved();
      await choose("workstream", front.name);
      await saved();
      await type("copyUrl", "https://exemplo.test/copy");
      await leave("copyUrl");
      await saved();
      expect(await stored()).toMatchObject({
        activityTypeId: type_.id,
        workstreamId: front.id,
        copyUrl: "https://exemplo.test/copy",
      });
    });
  });

  it("saves after a short pause, without an event per letter, a lost focus or a word aloud", async () => {
    await open();
    const heard = listen();
    for (const text of ["N", "No", "Nov", "Novo", "Novo texto"]) await type("description", text);
    expect(update).not.toHaveBeenCalled();
    expect(summary()).toBe("");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(summary()).toBe("Salvo");
    }, { timeout: 5000 });
    expect((await stored()).description).toBe("Novo texto");
    expect(await history()).toHaveLength(1);
    expect(document.activeElement).toBe(input("description"));
    expect(heard).toEqual([]);
    // Said once, when the person is done with the field.
    await leave("description");
    await eventually(() => expect(heard).toEqual(["Descrição: salvo"]));
  });

  it("says Salvando and only then Salvo, with every field free and the focus in place", async () => {
    await open();
    const release = hold();
    await type("title", "Vitrine de inverno");
    await act(async () => input("title").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    await eventually(() => expect(update).toHaveBeenCalled());
    expect(summary()).toBe("Salvando…");
    expect(place("title").textContent).toContain("Salvando…");
    expect(input("title").getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(input("title"));
    await release();
    await saved();
    expect(place("title").textContent).toContain("Salvo");
    expect(document.activeElement).toBe(input("title"));
  });

  it("does not save an invalid field, says why beside it, and lets the others through", async () => {
    await open();
    await type("title", "   ");
    await leave("title");
    await eventually(() => expect(place("title").textContent).toContain("obrigatório"));
    expect(summary()).toBe("Não salvo");
    await type("dueAt", "31/02/2027");
    await leave("dueAt");
    expect(place("dueAt").textContent).toContain("não é uma data válida");
    await choose("priority", "Alta");
    await eventually(async () => expect((await stored()).priority).toBe("high"));
    expect(await stored()).toMatchObject({ title: "Vitrine de outono", dueAt: new Date("2026-12-20T15:00:00Z") });
    expect(summary()).toBe("Não salvo");

    await type("title", "Título de volta");
    await leave("title");
    await type("dueAt", "28/02/2027");
    await leave("dueAt");
    await saved();
    expect(await stored()).toMatchObject({ title: "Título de volta" });
  });

  it.each([
    ["recusa do servidor", async () => failure],
    ["rede fora", async () => { throw new TypeError("fetch failed"); }],
  ])("keeps what was typed when it fails and tries only that field again: %s", async (_name, broken) => {
    await open();
    update.mockImplementationOnce(broken);
    await type("description", "Texto que não pode sumir");
    await leave("description");
    await eventually(() => expect(button("Tentar de novo: Descrição")).toBeDefined());
    expect(input("description").value).toBe("Texto que não pode sumir");
    expect(summary()).toBe("Não salvo");
    expect(place("description").textContent).not.toMatch(/Salvo/);
    expect((await stored()).description).toBe("Texto antigo");

    update.mockClear();
    await click("Tentar de novo: Descrição");
    await saved();
    expect(update.mock.calls).toEqual([[id, { description: "Texto que não pode sumir" }]]);
    expect((await stored()).description).toBe("Texto que não pode sumir");
  });

  it("sends one save at a time, in order, and a late answer does not erase what was typed after", async () => {
    await open();
    const release = hold();
    await type("title", "Primeiro");
    await leave("title");
    await type("title", "Segundo");
    await leave("title");
    await choose("priority", "Alta");
    await type("title", "Segundo e mais");
    await eventually(() => expect(update).toHaveBeenCalledTimes(1));
    await release();
    await eventually(async () => expect((await stored()).priority).toBe("high"));
    expect(input("title").value).toBe("Segundo e mais");
    expect(update.mock.calls.map(([, change]) => change)).toEqual([
      { title: "Primeiro" },
      { title: "Segundo e mais" },
      { priority: "high" },
    ]);
    await leave("title");
    await saved();
    expect((await stored()).title).toBe("Segundo e mais");
  });

  it("keeps what is being typed when the page comes back from the server", async () => {
    await open();
    await type("title", "Ainda digitando");
    await updateTask(id, { description: "De outra pessoa" }, { type: "user", userId });
    await open();
    expect(input("title").value).toBe("Ainda digitando");
    expect(input("description").value).toBe("De outra pessoa");
  });

  it("finishes saving after the task is closed", async () => {
    await open();
    const release = hold();
    await type("title", "Fechada no meio");
    await open({ isOpen: false });
    await release();
    await eventually(async () => expect((await stored()).title).toBe("Fechada no meio"));
    expect(document.body.textContent).not.toContain(`${code}: `);
  });

  it("keeps what could not be saved after closing, says so, and shows it on the next opening", async () => {
    await open();
    update.mockImplementationOnce(async () => failure);
    await type("description", "Rascunho guardado");
    await open({ isOpen: false });
    await eventually(() => expect(document.body.textContent).toContain(`${code}: Descrição não foi gravado e ficou guardado`));
    await open();
    expect(input("description").value).toBe("Rascunho guardado");
    expect(summary()).toBe("Não salvo");
    await click("Tentar de novo: Descrição");
    await saved();
    expect((await stored()).description).toBe("Rascunho guardado");
  });

  it("asks before leaving the page only while something is not saved", async () => {
    const isHeld = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await open();
    expect(isHeld()).toBe(false);
    await type("title", "Saindo agora");
    expect(isHeld()).toBe(true);
    // Asking also sends it.
    await eventually(async () => expect((await stored()).title).toBe("Saindo agora"));
    await saved();
    expect(isHeld()).toBe(false);
  });

  describe("mudança feita por outra pessoa", () => {
    async function collide() {
      await open();
      await type("title", "O meu título");
      const other = (await fx.createUser()).id;
      await updateTask(id, { title: "O título da outra pessoa", priority: "high" }, { type: "user", userId: other });
      await leave("title");
      await eventually(() => expect(button("Gravar o meu: Título")).toBeDefined());
    }

    it("is not written over: the person sees it and chooses", async () => {
      await collide();
      expect((await stored()).title).toBe("O título da outra pessoa");
      expect(input("title").value).toBe("O meu título");
      expect(place("title").textContent).toContain("“O título da outra pessoa”");
      expect(nav.refresh).toHaveBeenCalled();
      await click("Gravar o meu: Título");
      await saved();
      expect(await stored()).toMatchObject({ title: "O meu título", priority: "high" });
    });

    it("can also be kept", async () => {
      await collide();
      await click("Ficar com o atual: Título");
      expect(input("title").value).toBe("O título da outra pessoa");
      expect(summary()).toBe("Salvo");
      expect((await stored()).title).toBe("O título da outra pessoa");
    });

    it("does not hold a field nobody else changed", async () => {
      await open();
      await updateTask(id, { title: "O título da outra pessoa" }, { type: "user", userId });
      await choose("priority", "Alta");
      await saved();
      expect(await stored()).toMatchObject({ title: "O título da outra pessoa", priority: "high" });
    });
  });

  describe("avançar", () => {
    it("saves what is typed first, so Desfazer still works", async () => {
      await open();
      await type("description", "Digitado antes de avançar");
      await click("Avançar para Fazendo");
      await eventually(async () => expect((await stored()).status).toBe("in_progress"));
      expect((await history()).at(-1)).toBe("status_changed");
      expect((await stored()).description).toBe("Digitado antes de avançar");
      await click("Desfazer");
      await eventually(async () => expect((await stored()).status).toBe("todo"));
    });

    it("waits for the type, and does not advance without it", async () => {
      await add({ title: "Sem tipo", status: "briefing" });
      const type_ = (await listActivityTypes()).find((item) => !item.isUmbrella)!;
      await open();
      update.mockImplementationOnce(async () => failure);
      await choose("activityType", type_.name);
      await click("Avançar para A fazer");
      await eventually(() => expect(button("Tentar de novo: Tipo de atividade")).toBeDefined());
      expect(setTaskStatusAction).not.toHaveBeenCalled();
      await click("Tentar de novo: Tipo de atividade");
      await saved();
      await click("Avançar para A fazer");
      await eventually(async () => expect((await stored()).status).toBe("todo"));
      expect((await stored()).activityTypeId).toBe(type_.id);
    });

    describe.each(["admin", "member"] as const)("com o tipo, como %s", (role) => {
      const forward = () => button("Avançar para A fazer", page())!;
      const isBlocked = () => forward().getAttribute("aria-disabled") === "true";
      const reason = () => document.getElementById(forward().getAttribute("aria-describedby") ?? "")?.textContent;
      let typeId: string;
      let typeName: string;

      beforeEach(async () => {
        await signIn(role);
        await add({ title: "Sem tipo", status: "briefing" });
        const type_ = (await listActivityTypes()).find((item) => !item.isUmbrella)!;
        typeId = type_.id;
        typeName = type_.name;
        await open();
      });

      it("is held, and says why, while the type could not be saved", async () => {
        update.mockImplementationOnce(async () => failure);
        await choose("activityType", typeName);
        // Pressed before the answer: the focus is on the button when it is held.
        await click("Avançar para A fazer");
        await eventually(() => expect(button("Tentar de novo: Tipo de atividade")).toBeDefined());
        expect(isBlocked()).toBe(true);
        expect(reason()).toBe("O tipo de atividade ainda não foi gravado.");
        expect(document.activeElement).toBe(forward());
        await click("Avançar para A fazer");
        expect(setTaskStatusAction).not.toHaveBeenCalled();

        await click("Tentar de novo: Tipo de atividade");
        await saved();
        expect(isBlocked()).toBe(false);
        expect(reason()).toBeUndefined();
        expect((await stored()).status).toBe("briefing");
        await click("Avançar para A fazer");
        await eventually(async () => expect((await stored()).status).toBe("todo"));
        expect((await stored()).activityTypeId).toBe(typeId);
      });

      it("waits for a type still being saved, with a single press", async () => {
        const release = hold();
        await choose("activityType", typeName);
        await click("Avançar para A fazer");
        await eventually(() => expect(update).toHaveBeenCalledTimes(1));
        expect(setTaskStatusAction).not.toHaveBeenCalled();
        await release();
        await eventually(async () => expect((await stored()).activityTypeId).toBe(typeId));
        await eventually(async () => expect((await stored()).status).toBe("todo"));
        expect(setTaskStatusAction).toHaveBeenCalledTimes(1);
      });
    });
  });

  // #233 with the saving of #174: the screen shows a stage the task is no longer in.
  describe.each(["admin", "member"] as const)("com a etapa mudada em outra aba, como %s", (role) => {
    const STALE = "Esta tarefa já mudou de etapa. Confira a etapa atual antes de avançar.";
    /** What the server answered to each advance: a toast can outlive the test that raised it. */
    const answers = async () =>
      (await Promise.all(vi.mocked(setTaskStatusAction).mock.results.map((result) => result.value))).map((answer) =>
        answer.ok ? "ok" : answer.error,
      );
    const typed = async () => (await listActivityTypes()).find((item) => !item.isUmbrella)!;
    /** The other tab, one step at a time. */
    async function elsewhere(...stages: TaskStatus[]) {
      const other = (await fx.createUser()).id;
      for (const stage of stages) await setTaskStatus(id, stage, { type: "user", userId: other });
    }
    const stagesInHistory = async () => (await history()).filter((kind) => kind === "status_changed").length;

    beforeEach(() => signIn(role));

    it("refuses only the advance: what saves by itself is saved, and what could not be stays typed", async () => {
      await add({ title: "Aba antiga", status: "not_started", activityTypeId: (await typed()).id });
      // On screen from the start: an empty field waits under "Adicionar"
      const filled = {
        description: "Texto antigo",
        landingPageUrl: "https://exemplo.test/pagina",
        dueAt: new Date("2026-12-20T15:00:00Z"),
      };
      await getDb().db.update(tasks).set(filled).where(eq(tasks.id, id));
      await open();
      await type("landingPageUrl", "sem endereço");
      await leave("landingPageUrl");
      await elsewhere("briefing", "todo");

      await type("title", "Título da aba antiga");
      await leave("title");
      await eventually(async () => expect((await stored()).title).toBe("Título da aba antiga"));
      await type("dueAt", "28/12/2026");
      await leave("dueAt");
      await eventually(async () => expect((await stored()).dueAt?.toISOString().slice(0, 10)).toBe("2026-12-28"));
      // Still being typed at the click: it goes before the advance
      await type("description", "Descrição da aba antiga");
      await click("Avançar para Briefing");
      await eventually(async () => expect(await answers()).toEqual([STALE]));
      expect(document.body.textContent).toContain(STALE);

      expect(await stored()).toMatchObject({ status: "todo", description: "Descrição da aba antiga" });
      expect(await stagesInHistory()).toBe(2);
      expect(button("Desfazer")).toBeUndefined();

      // The page that comes with the refusal
      await open();
      expect(page().textContent).toContain("etapa 3 de 8");
      expect(input("landingPageUrl").value).toBe("sem endereço");
      expect(input("title").value).toBe("Título da aba antiga");
      await click("Avançar para Fazendo");
      await eventually(async () => expect((await stored()).status).toBe("in_progress"));
    });

    it("still refuses when the new stage reaches the screen while the advance waits for a field", async () => {
      await add({ title: "Aba antiga", status: "not_started", activityTypeId: (await typed()).id });
      await open();
      const release = hold();
      await type("title", "Título a caminho");
      await click("Avançar para Briefing");
      await eventually(() => expect(update).toHaveBeenCalledTimes(1));
      await elsewhere("briefing", "todo");
      await open();
      expect(page().textContent).toContain("etapa 3 de 8");
      expect(setTaskStatusAction).not.toHaveBeenCalled();
      await release();
      await eventually(async () => expect(await answers()).toEqual([STALE]));
      expect(vi.mocked(setTaskStatusAction).mock.calls).toEqual([[id, "briefing", "not_started"]]);
      expect(await stored()).toMatchObject({ status: "todo", title: "Título a caminho" });
      expect(await stagesInHistory()).toBe(2);
    });

    it("does not refuse the person's own steps while fields are being saved", async () => {
      await open();
      await choose("status", "Fazendo");
      await saved();
      // The page did not come back yet: only the answer of the save says that the stage is another one
      const release = hold();
      await type("title", "Título a caminho");
      await leave("title");
      await type("description", "Digitado antes de avançar");
      await click("Avançar para Aprovação interna");
      await eventually(() => expect(update).toHaveBeenCalledTimes(2));
      await release();
      await eventually(async () => expect((await stored()).status).toBe("internal_review"));
      await click("Avançar para Aprovação cliente");
      await eventually(async () => expect((await stored()).status).toBe("client_review"));
      expect(await answers()).toEqual(["ok", "ok"]);
      expect(await stored()).toMatchObject({ title: "Título a caminho", description: "Digitado antes de avançar" });
    });

    it("does not save the type asked for to advance, and saves it once the screen is up to date", async () => {
      const { id: typeId, name } = await typed();
      await add({ title: "Sem tipo", status: "briefing" });
      await open();
      const release = hold();
      await type("title", "Título a caminho");
      await leave("title");
      await choose("activityType", name);
      await click("Avançar para A fazer");
      await updateTask(id, { activityTypeId: typeId }, { type: "user", userId: (await fx.createUser()).id });
      await elsewhere("todo");
      await open();
      const before = await stagesInHistory();
      await release();
      await eventually(() => expect(place("activityType").textContent).toContain(STALE));
      expect(update).toHaveBeenLastCalledWith(id, { activityTypeId: typeId }, "briefing");
      expect(setTaskStatusAction).not.toHaveBeenCalled();
      expect(await stored()).toMatchObject({ status: "todo", title: "Título a caminho" });

      await click("Tentar de novo: Tipo de atividade");
      await saved();
      expect(update).toHaveBeenLastCalledWith(id, { activityTypeId: typeId });
      expect(await stagesInHistory()).toBe(before);
      await click("Avançar para Fazendo");
      await eventually(async () => expect((await stored()).status).toBe("in_progress"));
    });

    it("asks before a stage chosen in the selector takes the task back, and does it when told to", async () => {
      await add({ title: "Aba antiga", status: "todo", activityTypeId: (await typed()).id });
      await open();
      await elsewhere("in_progress", "internal_review", "todo", "in_progress", "internal_review");
      // Here it would be a step forward; there, it is where the task already was
      await choose("status", "Fazendo");
      await eventually(() => expect(button("Ficar com o atual: Etapa")).toBeDefined());
      expect((await stored()).status).toBe("internal_review");
      await click("Ficar com o atual: Etapa");
      expect(page().textContent).toContain("etapa 5 de 8");

      await choose("status", "A fazer");
      await saved();
      expect((await stored()).status).toBe("todo");
    });
  });
});
