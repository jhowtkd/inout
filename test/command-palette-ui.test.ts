// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ComponentType, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { TaskSearchHit } from "@/data/types";

const hoisted = vi.hoisted(() => ({
  searchTasksAction: vi.fn<(query: string) => Promise<{ ok: true; data: TaskSearchHit[] }>>(),
}));

vi.mock("@/app/actions", () => ({ searchTasksAction: hoisted.searchTasksAction }));

import { Providers } from "@/app/providers";
import { CommandPalette } from "@/app/_components/workspace/CommandPalette";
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
  onOpenToday: ReturnType<typeof vi.fn<() => void>>;
  onOpenAlerts: ReturnType<typeof vi.fn<() => void>>;
  onOpenDirector: ReturnType<typeof vi.fn<() => void>>;
  onNewTask: ReturnType<typeof vi.fn<() => void>>;
};

describe("CommandPalette UI", () => {
  let host: HTMLElement;
  let root: Root;
  let callbacks: Callbacks;

  beforeEach(() => {
    stubMatchMedia(false);
    window.localStorage.clear();
    hoisted.searchTasksAction.mockClear();
    callbacks = {
      onOpenTask: vi.fn<(code: string) => void>(),
      onOpenClient: vi.fn<(slug: string) => void>(),
      onOpenToday: vi.fn(),
      onOpenAlerts: vi.fn<() => void>(),
      onOpenDirector: vi.fn<() => void>(),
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
      onOpenToday: () => callbacks.onOpenToday(),
      onOpenAlerts: () => callbacks.onOpenAlerts(),
      onOpenDirector: () => callbacks.onOpenDirector(),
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

  async function typeInto(field: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("shows the header trigger with Kbd and opens locally with clients and actions, without a server call", async () => {
    await act(async () => {
      root.render(render());
    });

    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Buscar ou executar um comando"]');
    expect(trigger).not.toBeNull();
    expect(trigger!.textContent).toContain("Buscar ou executar…");
    expect(trigger!.querySelector("kbd")).not.toBeNull();
    expect(isOpen()).toBe(false);

    await openWithClick();

    expect(isOpen()).toBe(true);
    expect(input()).not.toBeNull();
    const text = dialog()!.textContent ?? "";
    expect(text).toContain("Clientes");
    expect(text).toContain("Loja Aurora");
    expect(text).toContain("Ações");
    expect(text).toContain("Ir para Alertas do agente");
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
    await act(async () => {
      paletteInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await settle();
    expect(callbacks.onOpenTask).toHaveBeenCalledWith("IN-310");
    expect(isOpen()).toBe(false);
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

    await openWithClick();
    option = dialog()!.querySelector<HTMLElement>('[role="option"][data-value="action:today"]');
    await act(async () => {
      option!.click();
    });
    await settle();
    expect(callbacks.onOpenToday).toHaveBeenCalledTimes(1);

    await openWithClick();
    option = dialog()!.querySelector<HTMLElement>('[role="option"][data-value="action:alerts"]');
    await act(async () => {
      option!.click();
    });
    await settle();
    expect(callbacks.onOpenAlerts).toHaveBeenCalledTimes(1);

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
