// @vitest-environment happy-dom
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Button } from "@astryxdesign/core/Button";
import { Selector } from "@astryxdesign/core/Selector";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
const showToast = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@astryxdesign/core/Toast", () => ({ useToast: () => showToast }));
vi.mock("@/app/actions", () => ({
  setTaskStatusAction: vi.fn(async () => ({ ok: true as const, data: null })),
  getTaskAction: vi.fn(async () => ({ ok: false as const, error: "not mocked", fieldErrors: {} })),
  createTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  listTaskEventsAction: vi.fn(async () => ({ ok: true as const, data: { events: [] } })),
  createActivityTypeAction: vi.fn(async () => ({ ok: true as const })),
  reorderActivityTypesAction: vi.fn(async () => ({ ok: true as const })),
  updateActivityTypeAction: vi.fn(async () => ({ ok: true as const })),
  setAdAccountActiveAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createAdAccountAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateAdAccountAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createWorkstreamAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateWorkstreamAction: vi.fn(async () => ({ ok: true as const, data: null })),
}));

import { AdAccountsDialog } from "@/app/_components/workspace/AdAccountsDialog";
import { DueDateInput } from "@/app/_components/workspace/DueDateInput";
import { ChildTaskList } from "@/app/_components/workspace/ChildTaskList";
import { TaskItem } from "@/app/_components/workspace/TaskItem";
import { WorkstreamDialog } from "@/app/_components/workspace/WorkstreamDialog";
import { ActivityTypesManager } from "@/app/configuracoes/tipos-de-atividade/ActivityTypesManager";
import type {
  ActivityType,
  AdAccountWithBudgets,
  ClientSummary,
  TaskWithDetails,
  Workstream,
} from "@/data/types";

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
  connectedAdAccountCount: 1,
};

const childTask: TaskWithDetails = {
  id: "child-1",
  number: 2,
  code: "IN-2",
  clientId: sampleClient.id,
  assigneeId: null,
  parentId: "parent-1",
  activityTypeId: null,
  workstreamId: null,
  title: "Subir criativos",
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

const parentTask: TaskWithDetails = {
  ...childTask,
  id: "parent-1",
  number: 1,
  code: "IN-1",
  parentId: null,
  title: "Campanha Verão",
  children: [childTask],
};

const sampleTypes: ActivityType[] = [
  {
    id: "type-1",
    name: "Briefing",
    area: "service",
    skipsInternalReview: false,
    isUmbrella: false,
    position: 0,
    archivedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
  },
  {
    id: "type-2",
    name: "Relatório Legado",
    area: "traffic",
    skipsInternalReview: false,
    isUmbrella: false,
    position: 1,
    archivedAt: new Date("2027-01-11T12:00:00.000Z"),
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-11T12:00:00.000Z"),
  },
];

const sampleAccounts: AdAccountWithBudgets[] = [
  {
    id: "acc-1",
    clientId: sampleClient.id,
    platform: "meta",
    externalAccountId: "123456",
    name: "Conta Principal",
    nektSourceSlug: "meta_aurora",
    monthlyBudgetCents: null,
    paceTolerancePct: 10,
    paceMinDiffCents: 20000,
    isPrepaid: false,
    active: true,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    budgets: [],
  },
];

const sampleWorkstreams: Workstream[] = [
  {
    id: "ws-1",
    clientId: sampleClient.id,
    name: "Institucional",
    position: 0,
    archivedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
  },
  {
    id: "ws-2",
    clientId: sampleClient.id,
    name: "Feirão Antigo",
    position: 1,
    archivedAt: new Date("2027-01-11T12:00:00.000Z"),
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-11T12:00:00.000Z"),
  },
];

describe("Contextual accessible labels and phone touch target scaling (F-17, F-18)", () => {
  let host: HTMLElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    router.replace.mockReset();
    router.refresh.mockReset();
    showToast.mockReset();
    stubMatchMedia(false);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
  });

  it("adds contextual aria-labels while keeping visible button text intact across TaskItem, ChildTaskList, tables and dialogs", async () => {
    await act(async () => {
      root!.render(
        createElement(TaskItem, {
          task: parentTask,
          clientChannel: "meta_ads",
          today: "2027-01-10",
          isExpanded: false,
          onExpandedChange: vi.fn(),
          activityTypes: [],
          workstreams: [],
          clients: [sampleClient],
          depth: 0,
        }),
      );
    });

    const editBtn = [...host!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Editar");
    expect(editBtn?.getAttribute("aria-label")).toBe("Editar tarefa IN-1 — Campanha Verão");
    const childrenToggle = [...host!.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Mostrar filha"),
    );
    expect(childrenToggle?.getAttribute("aria-label")).toBe("Mostrar filha de IN-1 — Campanha Verão (0 de 1)");

    await act(async () => {
      root!.render(
        createElement(TaskItem, {
          task: parentTask,
          clientChannel: "meta_ads",
          today: "2027-01-10",
          isExpanded: true,
          onExpandedChange: vi.fn(),
          isChildrenExpanded: true,
          onChildrenExpandedChange: vi.fn(),
          activityTypes: [],
          workstreams: [],
          clients: [sampleClient],
          depth: 0,
        }),
      );
    });

    const closeBtn = [...host!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Fechar");
    expect(closeBtn?.getAttribute("aria-label")).toBe("Fechar tarefa IN-1 — Campanha Verão");
    const hideToggle = [...host!.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Ocultar filha"),
    );
    expect(hideToggle?.getAttribute("aria-label")).toBe("Ocultar filha de IN-1 — Campanha Verão (0 de 1)");

    await act(async () => {
      root!.render(
        createElement(ChildTaskList, {
          childTasks: [childTask],
          origin: "row",
          editor: () => null,
          today: "2026-12-10",
        }),
      );
    });
    const childEdit = [...host!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Editar");
    expect(childEdit?.getAttribute("aria-label")).toBe("Editar subtarefa IN-2 — Subir criativos");

    await act(async () => {
      root!.render(createElement(ActivityTypesManager, { types: sampleTypes }));
    });
    expect(host!.querySelector('button[aria-label="Subir Briefing"]')?.textContent?.trim()).toBe("Subir");
    expect(host!.querySelector('button[aria-label="Descer Briefing"]')?.textContent?.trim()).toBe("Descer");
    expect(host!.querySelector('button[aria-label="Editar Briefing"]')?.textContent?.trim()).toBe("Editar");
    expect(host!.querySelector('button[aria-label="Arquivar Briefing"]')?.textContent?.trim()).toBe("Arquivar");
    expect(host!.querySelector('button[aria-label="Desarquivar Relatório Legado"]')?.textContent?.trim()).toBe(
      "Desarquivar",
    );

    await act(async () => {
      root!.render(
        createElement(AdAccountsDialog, {
          client: sampleClient,
          accounts: sampleAccounts,
          onClose: vi.fn(),
        }),
      );
    });
    expect(document.querySelector('button[aria-label="Editar conta Conta Principal"]')?.textContent?.trim()).toBe(
      "Editar",
    );
    expect(document.querySelector('button[aria-label="Desativar conta Conta Principal"]')?.textContent?.trim()).toBe(
      "Desativar",
    );

    await act(async () => {
      root!.render(
        createElement(WorkstreamDialog, {
          client: sampleClient,
          workstreams: sampleWorkstreams,
          onClose: vi.fn(),
        }),
      );
    });
    expect(document.querySelector('button[aria-label="Renomear frente Institucional"]')?.textContent?.trim()).toBe(
      "Renomear",
    );
    expect(document.querySelector('button[aria-label="Arquivar frente Institucional"]')?.textContent?.trim()).toBe(
      "Arquivar",
    );
    expect(document.querySelector('button[aria-label="Desarquivar frente Feirão Antigo"]')?.textContent?.trim()).toBe(
      "Desarquivar",
    );
  });

  it("upgrades action buttons from sm to md on phone viewports while keeping desktop at sm", async () => {
    await act(async () => {
      root!.render(createElement(Button, { size: "sm", variant: "ghost", label: "Ref" }));
    });
    const smClass = host!.querySelector("button")?.className;
    await act(async () => {
      root!.render(createElement(Button, { size: "md", variant: "ghost", label: "Ref" }));
    });
    const mdClass = host!.querySelector("button")?.className;
    expect(smClass).toBeTruthy();
    expect(mdClass).toBeTruthy();
    expect(smClass).not.toBe(mdClass);

    await act(async () => root!.unmount());
    stubMatchMedia(false);
    root = createRoot(host!);
    await act(async () => {
      root!.render(createElement(ActivityTypesManager, { types: sampleTypes }));
    });
    expect(host!.querySelector('button[aria-label="Editar Briefing"]')?.className).toBe(smClass);

    await act(async () => root!.unmount());
    stubMatchMedia(true);
    root = createRoot(host!);
    await act(async () => {
      root!.render(createElement(ActivityTypesManager, { types: sampleTypes }));
    });
    expect(host!.querySelector('button[aria-label="Editar Briefing"]')?.className).toBe(mdClass);
    expect(host!.querySelector('button[aria-label="Desarquivar Relatório Legado"]')?.className).toBe(mdClass);
  });

  it("gives the DateInput calendar toggle a 24px target while keeping the 16px icon (F-18)", async () => {
    await act(async () => {
      root!.render(
        createElement(DueDateInput, {
          today: "2026-12-20",
          value: undefined,
          rejected: undefined,
          onChange: vi.fn(),
          inputRef: createRef<HTMLInputElement>(),
          error: undefined,
        }),
      );
    });
    const toggle = [...host!.querySelectorAll("button")].find((el) =>
      el.querySelector(".astryx-date-input-toggle-icon"),
    );
    expect(toggle).toBeDefined();

    const css = await readFile("src/app/globals.css", "utf8");
    expect(css).toMatch(
      /button:has\(>\s*\.astryx-date-input-toggle-icon\)\s*\{[^}]*min-width:\s*1\.5rem[^}]*min-height:\s*1\.5rem/,
    );
  });

  it("gives field inner inputs and the selector combobox a 24px height (F-18)", async () => {
    await act(async () => {
      root!.render(
        createElement(
          "div",
          null,
          createElement(DueDateInput, {
            today: "2026-12-20",
            value: undefined,
            rejected: undefined,
            onChange: vi.fn(),
            inputRef: createRef<HTMLInputElement>(),
            error: undefined,
          }),
          createElement(Selector, {
            label: "Prioridade",
            options: [{ value: "normal", label: "Normal" }],
            value: "normal",
            onChange: vi.fn(),
          }),
        ),
      );
    });
    const input = host!.querySelector('input[role="combobox"]');
    expect(input?.closest(".astryx-field")).not.toBeNull();
    const combo = host!.querySelector('button[role="combobox"]');
    expect(combo).not.toBeNull();
    expect(combo?.closest(".astryx-selector")).not.toBeNull();

    const css = await readFile("src/app/globals.css", "utf8");
    expect(css).toMatch(
      /\.astryx-field input:not\(\[type="checkbox"\]\):not\(\[type="hidden"\]\)\s*\{[^}]*min-height:\s*1\.5rem/,
    );
    expect(css).toMatch(/\.astryx-selector \[role="combobox"\]\s*\{[^}]*min-height:\s*1\.5rem/);
  });

  it("ships Astryx coarse-pointer 44px touch hit area tokens in @astryxdesign/core", async () => {
    const css = await readFile("node_modules/@astryxdesign/core/dist/astryx.css", "utf8");
    expect(css).toContain("@media (pointer: coarse)");
    expect(css).toContain("--astryx-hit-inset-top");
  });
});
