// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { StackItem } from "@astryxdesign/core/Layout";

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

import { AddChildInput } from "@/app/_components/workspace/ChildTaskList";
import { QuickCreateBar } from "@/app/_components/workspace/QuickCreateBar";
import { TaskEditor } from "@/app/_components/workspace/TaskEditor";
import {
  clearAllEditorDrafts,
  loadEditorDraft,
  saveEditorDraft,
} from "@/app/_components/workspace/taskEditorState";
import type { ClientSummary, TaskWithDetails } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function stubMatchMedia(isPhone: boolean) {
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
        createElement(QuickCreateBar, {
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
        createElement(QuickCreateBar, {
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

  it("expands the phone quick create before focusing the title when the palette asks", async () => {
    stubMatchMedia(true);
    const props = {
      clients: [sampleClient],
      selectedClient: sampleClient,
      pageClientSlug: sampleClient.slug,
      workstreams: [],
    };
    await act(async () => {
      root!.render(createElement(QuickCreateBar, { ...props, focusSignal: 0 }));
    });
    expect(host!.querySelector('input[placeholder="Nova tarefa"]')).toBeNull();

    await act(async () => {
      root!.render(createElement(QuickCreateBar, { ...props, focusSignal: 1 }));
    });
    const input = host!.querySelector<HTMLInputElement>('input[placeholder="Nova tarefa"]');
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);
  });
});
