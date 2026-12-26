// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { TaskSearchHit } from "@/data/types";

const hoisted = vi.hoisted(() => ({
  searchTasksAction: vi.fn<(query: string) => Promise<{ ok: true; data: TaskSearchHit[] } | { ok: false }>>(),
}));

vi.mock("@/app/actions", () => ({ searchTasksAction: hoisted.searchTasksAction }));

import { Providers } from "@/app/providers";
import { CommandPalette } from "@/app/_components/workspace/CommandPalette";
import type { WorkspaceView } from "@/app/workspace-filter";
import type { ClientSummary } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const client: ClientSummary = {
  id: "client-1",
  name: "Loja Aurora",
  slug: "loja-aurora",
  channel: "meta_ads",
  healthStatus: "ok",
  slaTargetMinutes: null,
  archivedAt: null,
  createdAt: new Date("2026-12-10T12:00:00.000Z"),
  updatedAt: new Date("2026-12-10T12:00:00.000Z"),
  openTaskCount: 1,
  totalTaskCount: 1,
  connectedAdAccountCount: 0,
};

const searchHit = {
  id: "task-1",
  code: "IN-310",
  title: "Revisar criativos",
  clientName: "Loja Aurora",
  status: "todo" as const,
};

const secondHit = {
  id: "task-2",
  code: "IN-311",
  title: "Aprovar campanha",
  clientName: "Loja Aurora",
  status: "todo" as const,
};

function stubMatchMedia(isPhone = false) {
  window.matchMedia = ((query: string) => ({
    matches: isPhone && query.includes("767"),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

type Callbacks = {
  onOpenTask: ReturnType<typeof vi.fn<(code: string) => void>>;
  onOpenClient: ReturnType<typeof vi.fn<(slug: string) => void>>;
  onOpenView: ReturnType<typeof vi.fn<(view: WorkspaceView) => void>>;
  onNewTask: ReturnType<typeof vi.fn<() => void>>;
};

describe("CommandPalette UI", () => {
  let host: HTMLElement;
  let root: Root;
  let callbacks: Callbacks;

  beforeEach(() => {
    stubMatchMedia(false);
    window.localStorage.clear();
    hoisted.searchTasksAction.mockReset();
    callbacks = {
      onOpenTask: vi.fn<(code: string) => void>(),
      onOpenClient: vi.fn<(slug: string) => void>(),
      onOpenView: vi.fn<(view: WorkspaceView) => void>(),
      onNewTask: vi.fn<() => void>(),
    };
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.cookie = "inout-color-mode=; Max-Age=0; Path=/";
  });

  const render = () =>
    createElement(CommandPalette, {
      clients: [client],
      onOpenTask: (code: string) => callbacks.onOpenTask(code),
      onOpenClient: (slug: string) => callbacks.onOpenClient(slug),
      onOpenView: (view: WorkspaceView) => callbacks.onOpenView(view),
      onNewTask: () => callbacks.onNewTask(),
    });

  const dialog = () =>
    Array.from(document.querySelectorAll("dialog")).find(
      (element) => element.getAttribute("aria-label") === "Buscar ou executar",
    ) ?? null;

  const isOpen = () => Boolean(dialog()?.hasAttribute("open"));

  const settle = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  const openWithClick = async () => {
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Buscar ou executar um comando"]');
    expect(trigger).not.toBeNull();
    await act(async () => {
      trigger!.click();
    });
    await settle();
  };

  const input = () => dialog()?.querySelector<HTMLInputElement>('input[placeholder="Buscar tarefa, cliente ou comando"]') ?? null;

  const options = () => Array.from(dialog()?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);

  const activeOption = () => {
    const id = input()?.getAttribute("aria-activedescendant");
    return id ? document.getElementById(id) : null;
  };

  const keyDown = async (key: string) => {
    await act(async () => {
      input()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  };

  const waitForSearch = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 240));
    });
    await settle();
  };

  async function typeInto(field: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("shows Buscar and opens locally with clients and actions, without a server call", async () => {
    await act(async () => {
      root.render(render());
    });

    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Buscar ou executar um comando"]');
    expect(trigger).not.toBeNull();
    expect(trigger!.textContent?.trim()).toBe("Buscar");
    expect(isOpen()).toBe(false);

    await openWithClick();

    expect(isOpen()).toBe(true);
    expect(input()).not.toBeNull();
    const text = dialog()!.textContent ?? "";
    expect(text).toContain("Clientes");
    expect(text).toContain("Loja Aurora");
    expect(text).toContain("Ações");
    expect(text).toContain("Ir para Tarefas");
    expect(text).toContain("Ir para Alertas");
    expect(text).toContain("Usar tema escuro");
    expect(text).toContain("Nova tarefa");
    expect(text).toContain("navegar");
    expect(text).toContain("abrir");
    expect(text).toContain("fechar");
    expect(hoisted.searchTasksAction).not.toHaveBeenCalled();
  });

  it("opens with Ctrl K and Cmd K, closes with Esc, and does not open while typing in a text field", async () => {
    await act(async () => {
      root.render(render());
    });

    const field = document.createElement("input");
    document.body.appendChild(field);
    const blocked = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true });
    field.dispatchEvent(blocked);
    expect(isOpen()).toBe(false);
    expect(blocked.defaultPrevented).toBe(false);
    field.remove();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await settle();
    expect(isOpen()).toBe(true);

    const paletteInput = input()!;
    await act(async () => {
      paletteInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await settle();
    expect(isOpen()).toBe(false);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true, cancelable: true }));
    });
    await settle();
    expect(isOpen()).toBe(true);
  });

  it("waits 200 ms after the last keystroke, shows task results and opens the task with the keyboard", async () => {
    hoisted.searchTasksAction.mockResolvedValueOnce({ ok: true, data: [searchHit] });
    await act(async () => {
      root.render(render());
    });
    await openWithClick();
    const paletteInput = input()!;

    await typeInto(paletteInput, "IN-310");
    expect(hoisted.searchTasksAction).not.toHaveBeenCalled();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(hoisted.searchTasksAction).not.toHaveBeenCalled();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 140));
    });
    await settle();
    expect(hoisted.searchTasksAction).toHaveBeenCalledTimes(1);
    expect(hoisted.searchTasksAction).toHaveBeenCalledWith("IN-310");
    const text = dialog()?.textContent ?? "";
    expect(text).toContain("Tarefas");
    expect(text).toContain("IN-310");
    expect(text).toContain("Revisar criativos");

    await act(async () => {
      paletteInput.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    expect(activeOption()?.getAttribute("data-value")).toBe("task:IN-310");
    await act(async () => {
      paletteInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await settle();
    expect(callbacks.onOpenTask).toHaveBeenCalledWith("IN-310");
    expect(isOpen()).toBe(false);
  });

  it("keeps nothing active on open, so Enter waits for an explicit choice", async () => {
    await act(async () => {
      root.render(render());
    });
    await openWithClick();

    expect(options().length).toBeGreaterThan(1);
    expect(activeOption()).toBeNull();
    await keyDown("Enter");
    await settle();
    expect(callbacks.onOpenClient).not.toHaveBeenCalled();
    expect(isOpen()).toBe(true);

    await keyDown("ArrowDown");
    expect(activeOption()).toBe(options()[0]);
    await keyDown("Enter");
    await settle();
    expect(callbacks.onOpenClient).toHaveBeenCalledWith("loja-aurora");
    expect(isOpen()).toBe(false);
  });

  it("highlights a single task and opens it with Enter without pressing an arrow key", async () => {
    hoisted.searchTasksAction.mockResolvedValueOnce({ ok: true, data: [searchHit] });
    await act(async () => {
      root.render(render());
    });
    await openWithClick();
    await typeInto(input()!, "IN-310");
    await waitForSearch();

    const first = options()[0];
    expect(first).not.toBeNull();
    expect(activeOption()).toBe(first);
    expect(first.getAttribute("data-highlighted")).toBe("highlighted");

    await keyDown("Enter");
    await settle();
    expect(callbacks.onOpenTask).toHaveBeenCalledWith("IN-310");
    expect(isOpen()).toBe(false);
  });

  it("waits for the arrows when there are several results and opens the highlighted one", async () => {
    hoisted.searchTasksAction.mockResolvedValueOnce({ ok: true, data: [searchHit, secondHit] });
    await act(async () => {
      root.render(render());
    });
    await openWithClick();
    await typeInto(input()!, "IN-31");
    await waitForSearch();

    const [first, second] = options();
    expect(activeOption()).toBeNull();
    await keyDown("Enter");
    await settle();
    expect(callbacks.onOpenTask).not.toHaveBeenCalled();
    expect(isOpen()).toBe(true);

    await keyDown("ArrowDown");
    expect(activeOption()).toBe(first);
    expect(first.getAttribute("data-highlighted")).toBe("highlighted");
    await keyDown("ArrowDown");
    expect(activeOption()).toBe(second);
    expect(second.getAttribute("data-highlighted")).toBe("highlighted");
    expect(first.getAttribute("data-highlighted")).toBeNull();
    await keyDown("ArrowUp");
    expect(activeOption()).toBe(first);

    await keyDown("ArrowDown");
    await keyDown("Enter");
    await settle();
    expect(callbacks.onOpenTask).toHaveBeenCalledWith("IN-311");
    expect(isOpen()).toBe(false);
  });

  it("keeps the choice made with the arrows while the same results are loading", async () => {
    hoisted.searchTasksAction
      .mockResolvedValueOnce({ ok: true, data: [searchHit, secondHit] })
      .mockResolvedValueOnce({ ok: true, data: [searchHit, secondHit] });
    await act(async () => {
      root.render(render());
    });
    await openWithClick();
    await typeInto(input()!, "IN-3");
    await waitForSearch();

    await typeInto(input()!, "IN-31");
    await keyDown("ArrowDown");
    await keyDown("ArrowDown");
    expect(activeOption()?.getAttribute("data-value")).toBe("task:IN-311");

    await waitForSearch();
    expect(hoisted.searchTasksAction).toHaveBeenCalledTimes(2);
    expect(activeOption()?.getAttribute("data-value")).toBe("task:IN-311");
    await keyDown("Enter");
    await settle();
    expect(callbacks.onOpenTask).toHaveBeenCalledWith("IN-311");
  });

  it("highlights the single task left when the chosen position no longer exists", async () => {
    hoisted.searchTasksAction
      .mockResolvedValueOnce({ ok: true, data: [searchHit, secondHit] })
      .mockResolvedValueOnce({ ok: true, data: [searchHit] });
    await act(async () => {
      root.render(render());
    });
    await openWithClick();
    await typeInto(input()!, "IN-3");
    await waitForSearch();

    await typeInto(input()!, "IN-31");
    await keyDown("ArrowDown");
    await keyDown("ArrowDown");

    await waitForSearch();
    expect(activeOption()?.getAttribute("data-value")).toBe("task:IN-310");
  });

  it.each([
    ["nova tarefa", "action:new-task"],
    ["tema", "action:theme"],
    ["aurora", "client:loja-aurora"],
  ])("does not highlight or run the only result of %s, which is not a task", async (query, value) => {
    hoisted.searchTasksAction.mockResolvedValueOnce({ ok: true, data: [] });
    await act(async () => {
      root.render(render());
    });
    await openWithClick();
    await typeInto(input()!, query);
    await waitForSearch();

    expect(options().map((option) => option.getAttribute("data-value"))).toEqual([value]);
    expect(activeOption()).toBeNull();
    await keyDown("Enter");
    await settle();
    expect(isOpen()).toBe(true);
    expect(callbacks.onNewTask).not.toHaveBeenCalled();
    expect(callbacks.onOpenClient).not.toHaveBeenCalled();
    expect(document.cookie).not.toContain("inout-color-mode=");

    await keyDown("ArrowDown");
    expect(activeOption()).toBe(options()[0]);
  });

  it("does not execute a stale option while the next search is loading", async () => {
    const nextHit = {
      id: "task-3",
      code: "IN-320",
      title: "Conferir relatório",
      clientName: "Loja Aurora",
      status: "todo" as const,
    };
    hoisted.searchTasksAction
      .mockResolvedValueOnce({ ok: true, data: [searchHit] })
      .mockResolvedValueOnce({ ok: true, data: [nextHit] });
    await act(async () => {
      root.render(render());
    });
    await openWithClick();
    await typeInto(input()!, "IN-310");
    await waitForSearch();
    expect(activeOption()?.getAttribute("data-value")).toBe("task:IN-310");

    await typeInto(input()!, "IN-3");
    expect(activeOption()).toBeNull();
    await keyDown("ArrowDown");
    expect(activeOption()?.getAttribute("data-value")).toBe("task:IN-310");
    await keyDown("Enter");
    await settle();
    expect(callbacks.onOpenTask).not.toHaveBeenCalled();
    expect(isOpen()).toBe(true);

    await waitForSearch();
    expect(activeOption()?.getAttribute("data-value")).toBe("task:IN-320");
    await keyDown("Enter");
    await settle();
    expect(callbacks.onOpenTask).toHaveBeenCalledWith("IN-320");
  });

  it("leaves an IME Enter to the input method while a search is loading", async () => {
    await act(async () => {
      root.render(render());
    });
    await openWithClick();
    await typeInto(input()!, "IN-310");

    // Some input methods report composition only through keyCode 229.
    const composing = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(composing, "keyCode", { value: 229 });
    await act(async () => {
      input()!.dispatchEvent(composing);
    });
    expect(composing.isComposing).toBe(false);
    expect(composing.defaultPrevented).toBe(false);
  });

  it("ignores a delayed answer from an older query and keeps the current highlight", async () => {
    const staleHit = {
      id: "task-old",
      code: "IN-900",
      title: "Resultado atrasado",
      clientName: "Loja Aurora",
      status: "todo" as const,
    };
    const currentHit = {
      id: "task-current",
      code: "IN-320",
      title: "Resultado atual",
      clientName: "Loja Aurora",
      status: "todo" as const,
    };
    type SearchResult = { ok: true; data: TaskSearchHit[] };
    let resolveOld!: (value: SearchResult) => void;
    hoisted.searchTasksAction
      .mockImplementationOnce(
        () =>
          new Promise<SearchResult>((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValueOnce({ ok: true, data: [currentHit] });
    await act(async () => {
      root.render(render());
    });
    await openWithClick();
    await typeInto(input()!, "revis");
    await waitForSearch();
    await typeInto(input()!, "IN-320");
    await waitForSearch();

    expect(activeOption()?.getAttribute("data-value")).toBe("task:IN-320");

    await act(async () => {
      resolveOld({ ok: true, data: [staleHit] });
    });
    await settle();
    expect(dialog()?.textContent).not.toContain("IN-900");
    expect(activeOption()?.getAttribute("data-value")).toBe("task:IN-320");

    await keyDown("Enter");
    await settle();
    expect(callbacks.onOpenTask).toHaveBeenCalledWith("IN-320");
  });

  it("says the tasks could not be searched, keeps what is local, and drops the note once a search works", async () => {
    const note = "Não foi possível buscar tarefas agora";
    hoisted.searchTasksAction.mockResolvedValueOnce({ ok: false }).mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      root.render(render());
    });
    await openWithClick();
    await typeInto(input()!, client.name);
    await waitForSearch();
    expect(dialog()?.querySelector('[role="status"]')?.textContent).toContain(note);
    expect(options().map((option) => option.textContent).join()).toContain(client.name);

    // It is about the text it searched for: gone as soon as that changes, even to nothing.
    await typeInto(input()!, "");
    expect(dialog()?.textContent).not.toContain(note);

    // Nothing local matches either: "no results" would be a guess.
    await typeInto(input()!, "zzzz");
    await waitForSearch();
    expect(dialog()?.textContent).toContain(note);
    expect(dialog()?.textContent).not.toContain("Nada encontrado");

    // An older search that fails late does not undo the answer on the screen.
    let failOld!: (reason: Error) => void;
    hoisted.searchTasksAction
      .mockImplementationOnce(() => new Promise((_, reject) => (failOld = reject)))
      .mockResolvedValueOnce({ ok: true, data: [searchHit] });
    await typeInto(input()!, "zzz");
    await waitForSearch();
    await typeInto(input()!, "IN-310");
    await waitForSearch();
    expect(dialog()?.textContent).not.toContain(note);
    await act(async () => failOld(new Error("late")));
    await settle();
    expect(dialog()?.textContent).not.toContain(note);

    // Nor does it wait for the next time the palette opens, not even when it failed after the palette closed.
    const closeAndOpen = async (whileClosed = () => undefined as void) => {
      await keyDown("Escape");
      await settle();
      expect(isOpen()).toBe(false);
      await act(async () => whileClosed());
      await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true })));
      await settle();
      expect(isOpen()).toBe(true);
      expect(dialog()?.textContent).not.toContain(note);
    };
    hoisted.searchTasksAction.mockResolvedValueOnce({ ok: false });
    await typeInto(input()!, "zz");
    await waitForSearch();
    expect(dialog()?.textContent).toContain(note);
    await closeAndOpen();
    hoisted.searchTasksAction.mockImplementationOnce(() => new Promise((_, reject) => (failOld = reject)));
    await typeInto(input()!, "zz");
    await waitForSearch();
    await closeAndOpen(() => failOld(new Error("late")));
  });

  it("leaves nothing active and keeps Enter inert when there are no results", async () => {
    hoisted.searchTasksAction.mockResolvedValueOnce({ ok: true, data: [] });
    await act(async () => {
      root.render(render());
    });
    await openWithClick();
    await typeInto(input()!, "zzzz");
    await waitForSearch();

    expect(options()).toHaveLength(0);
    expect(activeOption()).toBeNull();
    expect(input()?.getAttribute("aria-activedescendant")).toBeNull();
    await keyDown("Enter");
    await settle();
    expect(isOpen()).toBe(true);
    expect(callbacks.onOpenTask).not.toHaveBeenCalled();
    expect(callbacks.onNewTask).not.toHaveBeenCalled();
  });

  it("navigates to a client and runs the actions from the palette", async () => {
    await act(async () => {
      root.render(render());
    });

    await openWithClick();
    let option = dialog()!.querySelector<HTMLElement>('[role="option"][data-value="client:loja-aurora"]');
    expect(option).not.toBeNull();
    await act(async () => {
      option!.click();
    });
    await settle();
    expect(callbacks.onOpenClient).toHaveBeenCalledWith("loja-aurora");
    expect(isOpen()).toBe(false);

    for (const view of ["today", "tasks", "alerts", "director"]) {
      await openWithClick();
      option = dialog()!.querySelector<HTMLElement>(`[role="option"][data-value="action:${view}"]`);
      await act(async () => {
        option!.click();
      });
      await settle();
      expect(callbacks.onOpenView).toHaveBeenLastCalledWith(view);
    }
    expect(callbacks.onOpenView).toHaveBeenCalledTimes(4);

    await openWithClick();
    option = dialog()!.querySelector<HTMLElement>('[role="option"][data-value="action:new-task"]');
    await act(async () => {
      option!.click();
    });
    await settle();
    expect(callbacks.onNewTask).toHaveBeenCalledTimes(1);
  });

  it("alternates light and dark from the palette theme action", async () => {
    await act(async () => {
      const ThemeProviders = Providers as unknown as ComponentType<{ initialMode?: "light" | "dark"; children?: ReactNode }>;
      root.render(createElement(ThemeProviders, { initialMode: "light" }, render()));
    });
    await openWithClick();
    expect(dialog()!.textContent).toContain("Usar tema escuro");
    let option = dialog()!.querySelector<HTMLElement>('[role="option"][data-value="action:theme"]');
    expect(option).not.toBeNull();
    await act(async () => {
      option!.click();
    });
    await settle();
    expect(document.cookie).toContain("inout-color-mode=dark");

    await openWithClick();
    expect(dialog()!.textContent).toContain("Usar tema claro");
    option = dialog()!.querySelector<HTMLElement>('[role="option"][data-value="action:theme"]');
    await act(async () => {
      option!.click();
    });
    await settle();
    expect(document.cookie).toContain("inout-color-mode=light");
  });

  // Order matters: the second test fails if the reset between tests keeps queued answers.
  it("leaves a queued answer unused", () => {
    hoisted.searchTasksAction.mockResolvedValueOnce({ ok: true, data: [searchHit] });
  });

  it("does not receive the answer queued by the previous test", async () => {
    await expect(Promise.resolve(hoisted.searchTasksAction("zzzz"))).resolves.toBeUndefined();
  });

  it("shows the empty state text when nothing matches", async () => {
    hoisted.searchTasksAction.mockResolvedValueOnce({ ok: true, data: [] });
    await act(async () => {
      root.render(render());
    });
    await openWithClick();
    await typeInto(input()!, "zzzz");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 240));
    });
    await settle();
    expect(dialog()?.textContent).toContain("Nada encontrado. Tente o código da tarefa ou o nome do cliente.");
  });
});
