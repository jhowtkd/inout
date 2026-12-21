// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { InternationalizationProvider, type InternationalizationProviderProps } from "@astryxdesign/core/i18n";
import { StackItem } from "@astryxdesign/core/Layout";
import ptBR from "@astryxdesign/core/locales/pt-BR.generated.js";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
const showToast = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@astryxdesign/core/Toast", () => ({ useToast: () => showToast }));
vi.mock("@/app/actions", () => ({
  createTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  listTaskEventsAction: vi.fn(async () => ({ ok: true as const, data: { events: [] } })),
}));

import { useState } from "react";
import { createTaskAction } from "@/app/actions";
import { AddChildInput } from "@/app/_components/workspace/ChildTaskList";
import { TaskEditor } from "@/app/_components/workspace/TaskEditor";
import {
  clearAllEditorDrafts,
  loadEditorDraft,
  saveEditorDraft,
} from "@/app/_components/workspace/taskEditorState";
import type { ClientSummary, TaskWithDetails } from "@/data/types";
import { QuickCreateHarness } from "./quick-create-harness";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function stubMatchMedia(isPhone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: isPhone && (query.includes("767") || query.includes("1279")),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function quickCreate() {
  const props: InternationalizationProviderProps = {
    locale: "pt-BR",
    messages: { "pt-BR": ptBR },
    children: createElement(QuickCreateHarness, {
      clients: [sampleClient],
      selectedClient: sampleClient,
      pageClientSlug: sampleClient.slug,
      workstreams: [],
    }),
  };
  return createElement(InternationalizationProvider, props);
}

const sampleClient: ClientSummary = {
  id: "client-1",
  name: "Loja Aurora",
  slug: "loja-aurora",
  channel: "meta_ads",
  healthStatus: "ok",
  slaTargetMinutes: null,
  archivedAt: null,
  createdAt: new Date("2027-01-10T12:00:00.000Z"),
  updatedAt: new Date("2027-01-10T12:00:00.000Z"),
  openTaskCount: 1,
  openRootTaskCount: 1,
  totalTaskCount: 1,
  connectedAdAccountCount: 0,
};

const sampleTask: TaskWithDetails = {
  id: "task-1",
  number: 42,
  code: "IN-42",
  clientId: sampleClient.id,
  assigneeId: null,
  parentId: null,
  activityTypeId: null,
  workstreamId: null,
  title: "Revisar campanha",
  description: null,
  status: "todo",
  priority: "normal",
  source: "manual",
  dueAt: null,
  copyUrl: null,
  kvUrl: null,
  creativeUrl: null,
  landingPageUrl: null,
  position: 0,
  externalRef: null,
  externalSyncedAt: null,
  createdAt: new Date("2027-01-10T12:00:00.000Z"),
  updatedAt: new Date("2027-01-10T12:00:00.000Z"),
  client: { id: sampleClient.id, name: sampleClient.name, slug: sampleClient.slug, healthStatus: "ok" },
  activityType: null,
  workstream: null,
  children: [],
  derivedStatus: null,
  events: [],
};

function EditorHarness() {
  const [open, setOpen] = useState(false);
  return createElement(
    "div",
    null,
    createElement("button", { type: "button", onClick: () => setOpen(true) }, "Editar tarefa IN-42"),
    open
      ? createElement(TaskEditor, {
          today: "2026-12-18",
          task: sampleTask,
          activityTypes: [],
          workstreams: [],
          clients: [sampleClient],
          depth: 0,
          onClose: () => setOpen(false),
        })
      : null,
  );
}

describe("Inline TaskEditor footer and QuickCreateBar improvements (F-15, F-20)", () => {
  let host: HTMLElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    clearAllEditorDrafts();
    stubMatchMedia(false);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    clearAllEditorDrafts();
    if (root) {
      await act(async () => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
  });

  it("keeps the AddChildInput Adicionar button inside a static StackItem so it cannot truncate", async () => {
    await act(async () => {
      root!.render(createElement(StackItem, { size: "static" }, "ref"));
    });
    const staticClass = host!.querySelector("div")?.className;
    expect(staticClass).toBeTruthy();

    await act(async () => {
      root!.render(
        createElement(AddChildInput, {
          parentId: sampleTask.id,
          placeholder: "Adicionar entrega...",
          isDisabled: false,
        }),
      );
    });

    const addBtn = [...host!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Adicionar");
    expect(addBtn).toBeDefined();
    expect(addBtn!.parentElement?.className).toBe(staticClass);
  });

  it("moves Excluir tarefa behind Mais ações, keeps Fechar edição in the footer and discards draft on close", async () => {
    const onClose = vi.fn();
    saveEditorDraft(
      sampleTask.id,
      {
        title: "Título rascunho",
        description: "",
        dueDay: undefined,
        status: "todo",
        priority: "normal",
        activityTypeId: null,
        workstreamId: null,
        copyUrl: "",
        kvUrl: "",
        creativeUrl: "",
        landingPageUrl: "",
      },
      new Set(["title"]),
    );

    await act(async () => {
      root!.render(
        createElement(TaskEditor, {
          today: "2026-12-18",
          task: sampleTask,
          activityTypes: [],
          workstreams: [],
          clients: [sampleClient],
          depth: 0,
          onClose,
        }),
      );
    });

    expect(
      [...host!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Excluir tarefa"),
    ).toBeUndefined();

    const moreBtn = host!.querySelector<HTMLButtonElement>(`button[aria-label="Mais ações para ${sampleTask.code}"]`);
    expect(moreBtn).not.toBeNull();
    expect(moreBtn!.getAttribute("aria-expanded")).toBe("false");
    await act(async () => {
      moreBtn!.click();
    });
    expect(moreBtn!.getAttribute("aria-expanded")).toBe("true");

    const menuId = moreBtn!.getAttribute("aria-controls");
    const menu = menuId ? document.getElementById(menuId) : null;
    expect(menu).not.toBeNull();
    const deleteItem = [...menu!.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (element) => element.textContent?.trim() === "Excluir tarefa",
    );
    expect(deleteItem).toBeDefined();

    await act(async () => {
      deleteItem!.click();
    });
    const alertDialog = document.querySelector('dialog[open][role="alertdialog"]');
    expect(alertDialog?.textContent).toContain(`Excluir ${sampleTask.code}?`);
    const cancelBtn = [...alertDialog!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Cancelar");
    await act(async () => {
      cancelBtn!.click();
    });

    const closeBtn = [...host!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Fechar edição");
    expect(closeBtn).toBeDefined();
    await act(async () => {
      closeBtn!.click();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(loadEditorDraft(sampleTask.id)).toBeNull();
  });

  it("uses short placeholder, requires explicit client pick on home, and adapts hint text for phone vs desktop", async () => {
    await act(async () => {
      root!.render(
        createElement(QuickCreateHarness, {
          clients: [sampleClient],
          selectedClient: null,
          pageClientSlug: null,
          workstreams: [],
        }),
      );
    });

    const input = host!.querySelector("input");
    expect(input?.placeholder).toBe("Nova tarefa");
    const addBtn = [...host!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Adicionar");
    expect(addBtn?.getAttribute("aria-disabled")).toBe("true");
    expect(host!.textContent).toContain("Escolha um cliente e tecle Enter ou clique em Adicionar.");

    await act(async () => root!.unmount());
    stubMatchMedia(true);
    root = createRoot(host!);
    await act(async () => {
      root!.render(
        createElement(QuickCreateHarness, {
          clients: [sampleClient],
          selectedClient: sampleClient,
          pageClientSlug: sampleClient.slug,
          workstreams: [],
        }),
      );
    });
    // On the phone the bar starts folded so the priority block stays on the first screen
    expect(host!.querySelector("input")).toBeNull();
    const trigger = [...host!.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Nova tarefa",
    );
    expect(trigger).toBeDefined();
    expect(trigger!.getAttribute("aria-expanded")).toBe("false");

    await act(async () => trigger!.click());
    expect(trigger!.getAttribute("aria-expanded")).toBe("true");
    const phoneInput = host!.querySelector("input");
    expect(phoneInput?.placeholder).toBe("Nova tarefa");
    expect(host!.textContent).toContain("Toque em Adicionar para criar a tarefa.");

    // Folding keeps the typed title for the next open
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(phoneInput!, "Tarefa guardada");
      phoneInput!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => trigger!.click());
    expect(trigger!.getAttribute("aria-expanded")).toBe("false");
    expect(host!.querySelector("input")).toBeNull();
    await act(async () => trigger!.click());
    expect(host!.querySelector("input")?.value).toBe("Tarefa guardada");
  });

  it("honours a focus request made before the phone quick create was on screen", async () => {
    stubMatchMedia(true);
    const onFocusHandled = vi.fn();
    await act(async () => {
      root!.render(
        createElement(QuickCreateHarness, {
          clients: [sampleClient],
          selectedClient: sampleClient,
          pageClientSlug: sampleClient.slug,
          workstreams: [],
          focusSignal: 1,
          onFocusHandled,
        }),
      );
    });
    const input = host!.querySelector<HTMLInputElement>('input[placeholder="Nova tarefa"]');
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);
    expect(onFocusHandled).toHaveBeenCalledTimes(1);
  });

  it("expands the phone quick create before focusing the title when the palette asks", async () => {
    stubMatchMedia(true);
    const props = {
      clients: [sampleClient],
      selectedClient: sampleClient,
      pageClientSlug: sampleClient.slug,
      workstreams: [],
    };
    await act(async () => {
      root!.render(createElement(QuickCreateHarness, { ...props, focusSignal: 0 }));
    });
    expect(host!.querySelector('input[placeholder="Nova tarefa"]')).toBeNull();

    await act(async () => {
      root!.render(createElement(QuickCreateHarness, { ...props, focusSignal: 1 }));
    });
    const input = host!.querySelector<HTMLInputElement>('input[placeholder="Nova tarefa"]');
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it("sends the optional due date chosen in quick create and clears it after success (D9)", async () => {
    const createMock = vi.mocked(createTaskAction);
    createMock.mockClear();
    await act(async () => root!.render(quickCreate()));

    const titleInput = host!.querySelector<HTMLInputElement>('input[placeholder="Nova tarefa"]')!;
    const dueInput = host!.querySelector<HTMLInputElement>('input[placeholder="Sem prazo"]')!;
    expect(dueInput).not.toBeNull();
    await typeInto(titleInput, "Tarefa com prazo");
    await typeInto(dueInput, "20/12/2026");

    const addBtn = [...host!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Adicionar")!;
    await act(async () => addBtn.click());
    await act(async () => {
      await Promise.resolve();
    });

    expect(createMock).toHaveBeenCalledWith({
      clientId: sampleClient.id,
      title: "Tarefa com prazo",
      priority: "normal",
      dueAt: "2026-12-20T12:00:00.000Z",
    });
    expect(createMock.mock.calls.at(-1)?.[0]).not.toHaveProperty("status");
    expect(host!.querySelector<HTMLInputElement>('input[placeholder="Sem prazo"]')?.value).toBe("");
    expect(host!.querySelector<HTMLInputElement>('input[placeholder="Nova tarefa"]')?.value).toBe("");
  });

  it("focuses the first editor field on open, restores the opener on close and keeps the footer out of the scroll flow overlay (UX-05, UX-08)", async () => {
    await act(async () => {
      root!.render(createElement(EditorHarness));
    });
    const opener = [...host!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Editar tarefa IN-42")!;
    opener.focus();
    await act(async () => opener.click());

    // The opener is first in the harness; the editor's first field is the next focusable (Status).
    const editorFocusables = [...host!.querySelectorAll<HTMLElement>("button, input, textarea, select")].filter(
      (el) => el !== opener && !(el as HTMLButtonElement).disabled,
    );
    expect(editorFocusables[0]?.getAttribute("role")).toBe("combobox");
    expect(document.activeElement).toBe(editorFocusables[0]);
    // The nested-root guards compare `closest("[data-task-editor-root]")`: lock that the attribute
    // actually reaches the DOM through the VStack instead of dying silently as an unknown prop.
    expect(host!.querySelector("[data-task-editor-root]")).not.toBeNull();
    expect(host!.contains(document.activeElement)).toBe(true);

    const saveBtn = [...host!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Salvar")!;
    let styled: HTMLElement | null = saveBtn;
    let footerIsSticky = false;
    while (styled && host!.contains(styled)) {
      if (styled.style?.position === "sticky") footerIsSticky = true;
      styled = styled.parentElement;
    }
    expect(footerIsSticky).toBe(false);

    const closeBtn = [...host!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Fechar edição")!;
    await act(async () => closeBtn.click());
    expect([...host!.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Fechar edição")).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("focuses the first field on a remount without opener (focused element gone, activeElement is body)", async () => {
    // Remount after a group move: TaskItem's opener state resets to null and the previously focused
    // element was removed from the DOM, so document.activeElement is body when the editor mounts.
    expect(document.activeElement).toBe(document.body);
    await act(async () => {
      root!.render(
        createElement(TaskEditor, {
          today: "2026-12-18",
          task: sampleTask,
          activityTypes: [],
          workstreams: [],
          clients: [sampleClient],
          depth: 0,
          onClose: () => undefined,
        }),
      );
    });
    const firstField = [...host!.querySelectorAll<HTMLElement>("button, input, textarea, select")].find(
      (el) => !(el as HTMLButtonElement).disabled,
    );
    expect(firstField?.getAttribute("role")).toBe("combobox");
    expect(document.activeElement).toBe(firstField);
  });

  it("keeps the sticky footer only in the panel editor, where the panel body is the scroll container", async () => {
    await act(async () => {
      root!.render(
        createElement(TaskEditor, {
          today: "2026-12-18",
          task: sampleTask,
          activityTypes: [],
          workstreams: [],
          clients: [sampleClient],
          depth: 0,
          draftOrigin: "panel",
          onClose: () => undefined,
        }),
      );
    });
    const saveBtn = [...host!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Salvar")!;
    let styled: HTMLElement | null = saveBtn;
    let footerIsSticky = false;
    while (styled && host!.contains(styled)) {
      if (styled.style?.position === "sticky") footerIsSticky = true;
      styled = styled.parentElement;
    }
    expect(footerIsSticky).toBe(true);
  });

  it("creates the quick task without dueAt when the optional date stays empty (D9)", async () => {
    const createMock = vi.mocked(createTaskAction);
    createMock.mockClear();
    await act(async () => root!.render(quickCreate()));

    const titleInput = host!.querySelector<HTMLInputElement>('input[placeholder="Nova tarefa"]')!;
    await typeInto(titleInput, "Tarefa sem prazo");
    const addBtn = [...host!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Adicionar")!;
    await act(async () => addBtn.click());
    await act(async () => {
      await Promise.resolve();
    });

    const payload = createMock.mock.calls.at(-1)?.[0];
    expect(payload).toEqual({
      clientId: sampleClient.id,
      title: "Tarefa sem prazo",
      priority: "normal",
    });
    expect(payload).not.toHaveProperty("status");
    expect(payload).not.toHaveProperty("dueAt");
  });
});
