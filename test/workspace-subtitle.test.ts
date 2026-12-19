import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@astryxdesign/core/Toast", () => ({ useToast: () => () => undefined }));
vi.mock("@/app/actions", () => ({
  logoutAction: vi.fn(async () => ({ ok: true as const, data: null })),
  setTaskStatusAction: vi.fn(async () => ({ ok: true as const, data: null })),
  getTaskAction: vi.fn(async () => ({ ok: false as const, error: "not mocked", fieldErrors: {} })),
  listTaskGroupAction: vi.fn(async () => ({ ok: true as const, data: { tasks: [], hasMore: false } })),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
  listTaskEventsAction: vi.fn(async () => ({ ok: true as const, data: { events: [] } })),
  createTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
}));

import { AppSideNav } from "@/app/_components/workspace/AppSideNav";
import { CompanionPanel } from "@/app/_components/workspace/CompanionPanel";
import { DirectorSummary } from "@/app/_components/workspace/DirectorSummary";
import { TaskItem } from "@/app/_components/workspace/TaskItem";
import { formatWorkspaceSubtitle } from "@/app/_components/workspace/workspaceSubtitle";
import type { WorkspaceFilter } from "@/app/workspace-filter";
import type { AuthUser } from "@/auth/users";
import { TASK_STATUSES, type ClientSummary, type CompanionSummary, type TaskStatusCounts, type TaskWithDetails } from "@/data/types";

const USER: AuthUser = {
  id: "user-1",
  email: "equipe@agencia.example.test",
  name: "Equipe Fictícia",
  avatarUrl: null,
  role: "member",
};

const EMPTY_COUNTS: TaskStatusCounts = Object.fromEntries(TASK_STATUSES.map((status) => [status, 0])) as TaskStatusCounts;
const BASE_FILTER: WorkspaceFilter = { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null };

function client(override: Partial<ClientSummary> = {}): ClientSummary {
  return {
    id: "client-1",
    name: "Loja Vento Sul",
    slug: "loja-vento-sul",
    channel: "meta_ads",
    healthStatus: "ok",
    slaTargetMinutes: 240,
    archivedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    openTaskCount: 5,
    totalTaskCount: 10,
    connectedAdAccountCount: 1,
    ...override,
  };
}

function task(override: Partial<TaskWithDetails> = {}): TaskWithDetails {
  return {
    id: "task-1",
    number: 101,
    code: "IN-101",
    clientId: "client-1",
    assigneeId: null,
    parentId: null,
    activityTypeId: null,
    workstreamId: null,
    title: "Subir campanha",
    description: null,
    status: "todo",
    priority: "normal",
    source: "manual",
    dueAt: new Date("2026-12-01T12:00:00.000Z"),
    copyUrl: null,
    kvUrl: null,
    creativeUrl: null,
    landingPageUrl: null,
    position: 0,
    externalRef: null,
    externalSyncedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    client: { id: "client-1", name: "Loja Vento Sul", slug: "loja-vento-sul", healthStatus: "ok" },
    activityType: null,
    workstream: null,
    children: [],
    derivedStatus: null,
    events: [],
    ...override,
  };
}

describe("formatWorkspaceSubtitle (F-13)", () => {
  it("labels principal vs all-levels counts on home and selected client when they differ", () => {
    const summary: CompanionSummary = { openTaskCount: 703, openRootTaskCount: 261, warnings: [], warningCount: 0 };
    expect(
      formatWorkspaceSubtitle({
        navView: "tasks",
        selectedClient: null,
        filter: BASE_FILTER,
        statusCounts: { ...EMPTY_COUNTS, not_started: 261, done: 3730 },
        tasks: [],
        summary,
        openAlertCount: 2,
      }),
    ).toBe("261 principais abertas (703 com filhas) · 2 alertas em mídia paga");

    expect(
      formatWorkspaceSubtitle({
        navView: "tasks",
        selectedClient: client({ openTaskCount: 14, openRootTaskCount: 6 }),
        filter: BASE_FILTER,
        statusCounts: { ...EMPTY_COUNTS, not_started: 6 },
        tasks: [],
        summary,
        openAlertCount: 2,
      }),
    ).toBe("Meta Ads · Saudável · SLA de 4 h · 6 principais abertas (14 com filhas)");
  });

  it("uses simple wording when root count equals total open count and singular when 1", () => {
    expect(
      formatWorkspaceSubtitle({
        navView: "tasks",
        selectedClient: null,
        filter: BASE_FILTER,
        tasks: [],
        summary: { openTaskCount: 1, openRootTaskCount: 1, warnings: [], warningCount: 0 },
        openAlertCount: 1,
      }),
    ).toBe("1 aberta · 1 alerta em mídia paga");
  });

  it("formats status=done, other single statuses, and search/workstream filters accurately", () => {
    const summary: CompanionSummary = { openTaskCount: 703, openRootTaskCount: 261, warnings: [], warningCount: 0 };
    expect(
      formatWorkspaceSubtitle({
        navView: "tasks",
        selectedClient: null,
        filter: { ...BASE_FILTER, status: "done" },
        statusCounts: { ...EMPTY_COUNTS, done: 3730 },
        tasks: [],
        summary,
        openAlertCount: 2,
      }),
    ).toBe("3.730 concluídas");

    expect(
      formatWorkspaceSubtitle({
        navView: "tasks",
        selectedClient: client(),
        filter: { ...BASE_FILTER, clientSlug: "loja-vento-sul", status: "in_progress" },
        statusCounts: { ...EMPTY_COUNTS, in_progress: 7 },
        tasks: [],
        summary,
        openAlertCount: 2,
      }),
    ).toBe("Meta Ads · Saudável · SLA de 4 h · 7 em Fazendo");

    expect(
      formatWorkspaceSubtitle({
        navView: "tasks",
        selectedClient: null,
        filter: { ...BASE_FILTER, search: "campanha" },
        statusCounts: { ...EMPTY_COUNTS, todo: 1 },
        tasks: [],
        summary,
        openAlertCount: 2,
      }),
    ).toBe("1 tarefa encontrada");

    expect(
      formatWorkspaceSubtitle({
        navView: "tasks",
        selectedClient: client(),
        filter: { clientSlug: "loja-vento-sul", workstreamId: "w-1", status: "todo", search: "", taskCode: null },
        statusCounts: { ...EMPTY_COUNTS, todo: 3 },
        tasks: [],
        summary,
        openAlertCount: 2,
      }),
    ).toBe("Meta Ads · Saudável · SLA de 4 h · 3 tarefas encontradas em A fazer");
  });

  it("never leaks task counts into alerts or director views", () => {
    const summary: CompanionSummary = { openTaskCount: 703, openRootTaskCount: 261, warnings: [], warningCount: 0 };
    expect(
      formatWorkspaceSubtitle({
        navView: "alerts",
        selectedClient: client(),
        filter: BASE_FILTER,
        tasks: [],
        summary,
        openAlertCount: 2,
      }),
    ).toBe("2 alertas abertos em mídia paga");

    expect(
      formatWorkspaceSubtitle({
        navView: "alerts",
        selectedClient: null,
        filter: BASE_FILTER,
        tasks: [],
        summary,
        openAlertCount: 0,
      }),
    ).toBe("Nenhum alerta aberto em mídia paga");

    expect(
      formatWorkspaceSubtitle({
        navView: "director",
        selectedClient: null,
        filter: BASE_FILTER,
        tasks: [],
        summary,
        openAlertCount: 2,
      }),
    ).toBe("Consolidado por cliente · inclui tarefas principais, entregas e etapas");
  });
});

describe("F-13 and F-14 UI rendering", () => {
  it("hides Atrasada on completed tasks while keeping it on open overdue tasks (F-14)", () => {
    const doneHtml = renderToStaticMarkup(
      createElement(TaskItem, {
        task: task({ status: "done" }),
        clientChannel: "meta_ads",
        today: "2026-12-09",
        isExpanded: false,
        onExpandedChange: () => {},
        activityTypes: [],
        workstreams: [],
        clients: [client()],
        depth: 0,
      }),
    );
    expect(doneHtml).toContain("1 de dez.");
    expect(doneHtml).not.toContain("Atrasada");

    const openHtml = renderToStaticMarkup(
      createElement(TaskItem, {
        task: task({ status: "todo" }),
        clientChannel: "meta_ads",
        today: "2026-12-09",
        isExpanded: false,
        onExpandedChange: () => {},
        activityTypes: [],
        workstreams: [],
        clients: [client()],
        depth: 0,
      }),
    );
    expect(openHtml).toContain("Atrasada · 1 de dez.");
  });

  it("aligns AppSideNav, CompanionPanel and DirectorSummary scope wording (F-13)", () => {
    const sideNavHtml = renderToStaticMarkup(
      createElement(AppSideNav, {
        user: USER,
        clients: [
          client({ id: "c1", name: "Cliente A", slug: "cliente-a", openTaskCount: 12, openRootTaskCount: 3 }),
          client({ id: "c2", name: "Cliente B", slug: "cliente-b", openTaskCount: 7 }),
        ],
        openTaskCount: 261,
        alertCount: 2,
        navView: "tasks",
        selectedSlug: null,
        isAdmin: false,
        onNavigate: () => {},
        onSelectClient: () => {},
        onCreateClient: () => {},
      }),
    );
    expect(sideNavHtml).toContain(">3<");
    expect(sideNavHtml).not.toContain(">12<");
    expect(sideNavHtml).toContain(">7<");
    expect(sideNavHtml).toContain(">261<");

    const companionDiffHtml = renderToStaticMarkup(
      createElement(CompanionPanel, {
        summary: { openTaskCount: 703, openRootTaskCount: 261, warnings: [], warningCount: 0 },
        alerts: [],
        lastRun: null,
        today: "2026-12-09",
        onOpenClient: () => {},
      }),
    );
    expect(companionDiffHtml).toContain("261 tarefas principais em aberto (703 contando subtarefas)");

    const companionSameHtml = renderToStaticMarkup(
      createElement(CompanionPanel, {
        summary: { openTaskCount: 261, openRootTaskCount: 261, warnings: [], warningCount: 0 },
        alerts: [],
        lastRun: null,
        today: "2026-12-09",
        onOpenClient: () => {},
      }),
    );
    expect(companionSameHtml).toContain("261 tarefas em aberto");
    expect(companionSameHtml).not.toContain("contando subtarefas");

    const directorHtml = renderToStaticMarkup(
      createElement(DirectorSummary, {
        clients: [client({ openTaskCount: 1250, totalTaskCount: 3730 })],
        onBack: () => {},
      }),
    );
    expect(directorHtml).toContain("Consolidado por cliente · inclui tarefas principais, entregas e etapas.");
    expect(directorHtml).toContain("Tarefas em aberto (com filhas)");
    expect(directorHtml).toContain("Concluídas (com filhas)");
    expect(directorHtml).toContain("1.250");
    expect(directorHtml).toContain("2.480/3.730");
  });
});
