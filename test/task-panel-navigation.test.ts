// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const hoisted = vi.hoisted(() => ({
  replaced: [] as string[],
  refresh: vi.fn(),
  setTaskStatusAction: vi.fn(async () => ({ ok: true as const, data: null })),
}));

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: (url: string) => {
      hoisted.replaced.push(url);
    },
    refresh: hoisted.refresh,
  }),
}));
vi.mock("@/app/assistant-actions", () => ({ quotaAction: vi.fn(), newChatAction: vi.fn() }));
vi.mock("@/app/actions", () => ({
  setTaskStatusAction: hoisted.setTaskStatusAction,
  createTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createClientAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateClientAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteClientAction: vi.fn(async () => ({ ok: true as const, data: null })),
  setClientArchivedAction: vi.fn(async () => ({ ok: true as const, data: null })),
  logoutAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createSubtaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateSubtaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteSubtaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({
    ok: true as const,
    data: { alert: null, task: { code: "IN-101" } },
  })),
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  listTaskEventsAction: vi.fn(async () => ({ ok: true as const, data: { events: [] } })),
  listTaskGroupAction: vi.fn(async () => ({ ok: true as const, data: { tasks: [], hasMore: false } })),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
  getTaskAction: vi.fn(async () => ({ ok: false as const, error: "not mocked", fieldErrors: {} })),
  searchTasksAction: vi.fn(async () => ({
    ok: true as const,
    data: [{ id: "task-1", code: "IN-310", title: "Revisar criativos", clientName: "Loja Aurora", status: "todo" }],
  })),
  listAdAccountsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  createAdAccountAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateAdAccountAction: vi.fn(async () => ({ ok: true as const, data: null })),
  setAdAccountActiveAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createWorkstreamAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateWorkstreamAction: vi.fn(async () => ({ ok: true as const, data: null })),
}));

import { listAgentAlertsAction } from "@/app/actions";
import { Workspace } from "@/app/_components/workspace/Workspace";
import type { TaskPanelData } from "@/app/_components/workspace/TaskPanel";
import type { AuthUser } from "@/auth/users";
import type { AgentAlertListItem, ClientSummary, CompanionSummary, TaskWithDetails } from "@/data/types";
import { agendaOf, lateTask } from "./agenda-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

{
  // Desktop viewport: happy-dom's own matchMedia would count its default width as compact.
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

const user: AuthUser = {
  id: "user-ficticio",
  email: "equipe@agencia.example.test",
  name: "Equipe Fictícia",
  avatarUrl: null,
  role: "member",
};

const loja: ClientSummary = {
  id: "loja-id",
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

const summary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };

const EMPTY = { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null } as const;

function linkedTask(overrides: Partial<TaskWithDetails> = {}): TaskWithDetails {
  return {
    id: "task-1",
    number: 310,
    code: "IN-310",
    clientId: loja.id,
    client: { id: loja.id, name: loja.name, slug: loja.slug, healthStatus: "ok" },
    assigneeId: null,
    parentId: null,
    activityTypeId: "type-1",
    activityType: { id: "type-1", name: "Criativo", area: "creative", skipsInternalReview: false, isUmbrella: false },
    workstreamId: null,
    workstream: null,
    title: "Revisar criativos",
    description: null,
    status: "todo",
    priority: "urgent",
    source: "manual",
    dueAt: null,
    copyUrl: null,
    kvUrl: null,
    creativeUrl: null,
    landingPageUrl: null,
    position: 0,
    externalRef: null,
    externalSyncedAt: null,
    createdAt: new Date("2026-12-10T12:00:00.000Z"),
    updatedAt: new Date("2026-12-10T12:00:00.000Z"),
    children: [],
    derivedStatus: null,
    events: [],
    ...overrides,
  };
}

// A task of "Hoje", over the client a filter had left in the address.
const agenda = agendaOf({ today: "2026-12-18", tasks: [lateTask("IN-310", "Revisar criativos", "2026-12-17T15:00:00Z")] });

const base = {
  user,
  clients: [loja],
  tasks: [],
  summary,
  activityTypes: [],
  workstreams: [],
  pageClientSlug: null,
};

function linkedAlert(): AgentAlertListItem {
  return {
    id: "alerta-1",
    agent: "meta_ads",
    clientId: loja.id,
    adAccountId: "conta-1",
    kind: "overspend_month",
    severity: "critical",
    state: "acknowledged",
    title: "Gasto acima da verba",
    detail: "A conta gastou acima do previsto. Fonte: Meta Ads.",
    metrics: {},
    dataAsOf: "2026-12-10",
    dedupeKey: "conta-1:overspend_month:2026-12",
    lastNotifiedAt: new Date("2026-12-10T12:00:00.000Z"),
    createdTaskId: "task-1",
    createdTaskCode: "IN-310",
    acknowledgedBy: "user-ficticio",
    createdAt: new Date("2026-12-10T12:00:00.000Z"),
    updatedAt: new Date("2026-12-10T12:00:00.000Z"),
    clientName: loja.name,
    clientSlug: loja.slug,
    accountName: "Aurora · Meta",
  };
}

describe("Workspace task panel navigation", () => {
  let host: HTMLElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    hoisted.replaced.length = 0;
    vi.stubGlobal("fetch", async () => Response.json({ overview: null }));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const lastUrl = () => {
    expect(hoisted.replaced.length).toBeGreaterThan(0);
    return hoisted.replaced[hoisted.replaced.length - 1];
  };

  const taskPage = () => host.querySelector<HTMLElement>('[role="region"][aria-label^="Detalhe da tarefa"]');
  /** The title of what is on the screen: the one behind an open task is hidden. */
  const heading = () => [...host.querySelectorAll("h1")].find((title) => !title.closest("[hidden]"))?.textContent;

  function headerCloseButton(): HTMLButtonElement {
    const close = taskPage()?.querySelector<HTMLButtonElement>('button[aria-label="Fechar"]');
    if (!close) throw new Error("close button of the task not found");
    return close;
  }

  it("opens a task of Hoje in the panel keeping the selected client, then closes removing only the task", async () => {
    const filter = { ...EMPTY, clientSlug: loja.slug };
    await act(async () => {
      root.render(
        createElement(Workspace, {
          ...base,
          filter,
          pageClientSlug: loja.slug,
          agenda,
          initialView: "today",
        }),
      );
    });

    const open = host.querySelector<HTMLButtonElement>('button[aria-label="Começar: Revisar criativos"]');
    expect(open).not.toBeNull();
    await act(async () => {
      open!.click();
    });

    // The open sends the task code together with the filter already on screen.
    expect(lastUrl()).toContain("cliente=loja-aurora");
    expect(lastUrl()).toContain("tarefa=IN-310");
    // Until the address lands, the panel already opens with its loading state.
    expect(taskPage()).not.toBeNull();
    expect(host.textContent).toContain("Carregando tarefa…");

    // The server answers the new address with the loaded task.
    await act(async () => {
      root.render(
        createElement(Workspace, {
          ...base,
          filter: { ...filter, taskCode: "IN-310" },
          pageClientSlug: loja.slug,
          agenda,
          initialView: "today",
          taskPanel: { code: "IN-310", task: linkedTask() },
        }),
      );
    });
    expect(host.textContent).toContain("Revisar criativos");
    expect(taskPage()!.textContent).toContain("Loja AuroraIN-310");
    expect(host.textContent).toContain("etapa 3 de 8");
    // The screen behind is still there, out of sight.
    expect(host.querySelector('button[aria-label="Começar: Revisar criativos"]')?.closest("[hidden]")).not.toBeNull();

    await act(async () => {
      headerCloseButton().click();
    });
    const closedUrl = lastUrl();
    expect(closedUrl).toContain("cliente=loja-aurora");
    expect(closedUrl).not.toContain("tarefa=");
  });

  it("opens the task from the direct link and closes it back to the list", async () => {
    await act(async () => {
      root.render(
        createElement(Workspace, {
          ...base,
          filter: { ...EMPTY, taskCode: "IN-310" },
          taskPanel: { code: "IN-310", task: linkedTask() },
        }),
      );
    });

    expect(taskPage()).not.toBeNull();
    expect(host.textContent).toContain("Revisar criativos");
    expect(taskPage()!.textContent).toContain("Loja AuroraIN-310");

    await act(async () => {
      headerCloseButton().click();
    });
    expect(lastUrl()).toBe("/?visao=tarefas");
  });

  it("explains a code that does not exist and closes from the empty state", async () => {
    const panel: TaskPanelData = { code: "IN-999", task: null };
    await act(async () => {
      root.render(
        createElement(Workspace, {
          ...base,
          filter: { ...EMPTY, taskCode: "IN-999" },
          taskPanel: panel,
        }),
      );
    });

    expect(host.textContent).toContain("Tarefa não encontrada");
    expect(host.textContent).toContain("Não existe uma tarefa com o código IN-999.");
    const close = Array.from(taskPage()!.querySelectorAll("button")).find(
      (element) => element.textContent?.trim() === "Voltar para Tarefas",
    );
    expect(close).toBeDefined();
    await act(async () => {
      close!.click();
    });
    expect(lastUrl()).toBe("/?visao=tarefas");
  });

  it("keeps the alerts view behind the panel and returns to it when closing", async () => {
    vi.mocked(listAgentAlertsAction).mockResolvedValueOnce({ ok: true, data: [linkedAlert()] });
    await act(async () => {
      root.render(
        createElement(Workspace, {
          ...base,
          initialView: "alerts",
          filter: { ...EMPTY },
        }),
      );
    });
    expect(heading()).toBe("Nenhum alerta aberto");

    const showAll = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Ver todos, inclusive os vistos");
    expect(showAll).toBeDefined();
    await act(async () => {
      showAll!.click();
    });
    await act(async () => {});

    const openTask = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Abrir tarefa IN-310");
    expect(openTask).toBeDefined();
    expect(openTask!.getAttribute("aria-disabled")).not.toBe("true");
    await act(async () => {
      openTask!.click();
    });

    // Opening from the alerts keeps the alerts behind the panel and in the address.
    const openedUrl = lastUrl();
    expect(openedUrl).toContain("visao=alertas");
    expect(openedUrl).toContain("tarefa=IN-310");
    expect(heading()).toBe("Carregando tarefa…");

    await act(async () => {
      root.render(
        createElement(Workspace, {
          ...base,
          initialView: "alerts",
          filter: { ...EMPTY, taskCode: "IN-310" },
          taskPanel: { code: "IN-310", task: linkedTask() },
        }),
      );
    });
    expect(heading()).toBe("Revisar criativos");

    await act(async () => {
      headerCloseButton().click();
    });
    const closedUrl = lastUrl();
    expect(closedUrl).toContain("visao=alertas");
    expect(closedUrl).not.toContain("tarefa=");
    expect(heading()).toBe("Nenhum alerta aberto");
  });

  const hoje = agendaOf({
    today: "2026-12-18",
    isAgencyWide: false,
    tasks: [lateTask("IN-310", "Revisar criativos", "2026-12-17T15:00:00Z")],
  });

  it("opens the list behind a Hoje number, keeps it behind the task panel and goes back", async () => {
    await act(async () => {
      root.render(createElement(Workspace, { ...base, initialView: "today", filter: { ...EMPTY }, agenda: hoje }));
    });
    const click = async (label: string) => {
      const found = Array.from(host.querySelectorAll("button")).find((b) => (b.textContent ?? "").includes(label));
      expect(found, label).toBeDefined();
      await act(async () => {
        found!.click();
      });
    };
    await click("5 outras atrasadas");
    expect(lastUrl()).toBe("/?lista=atrasadas&exceto=IN-310&visao=tarefas");

    await act(async () => {
      root.render(
        createElement(Workspace, {
          ...base,
          filter: { ...EMPTY, behind: { group: "overdue", except: ["IN-310"] } },
          agenda: hoje,
          linesBehind: [
            {
              id: "u",
              code: "IN-311",
              title: "Trocar banner",
              status: "todo",
              clientName: "Loja",
              dueAt: new Date("2026-12-17T15:00:00Z"),
              parentTitle: "Campanha",
              rootTitle: null,
            },
          ],
        }),
      );
    });
    expect(heading()).toBe("Atrasadas");
    expect(host.textContent).toContain("1 tarefa · com a agência · sem a que Hoje já mostra · atribuídas a você, contando subtarefas");
    expect(host.textContent).toContain("subtarefa de Campanha");
    expect(host.querySelector('input[placeholder="Buscar tarefa..."]')).toBeNull();

    await click("Trocar banner");
    expect(lastUrl()).toBe("/?lista=atrasadas&exceto=IN-310&tarefa=IN-311&visao=tarefas");

    await click("Voltar para Hoje");
    expect(lastUrl()).toBe("/?visao=hoje");
  });

  it("leaves the overdue list by the tasks of another view and forgets the client of the number on the way back", async () => {
    const overdue = { ...EMPTY, overdue: "todas" as const, clientSlug: loja.slug };
    const click = async (label: string) => {
      const found = Array.from(host.querySelectorAll("button")).find((b) => (b.textContent ?? "").includes(label));
      expect(found, label).toBeDefined();
      await act(async () => {
        found!.click();
      });
    };
    await act(async () => {
      root.render(createElement(Workspace, { ...base, filter: overdue, overdueList: [] }));
    });
    await click("Voltar para Hoje");
    expect(lastUrl()).toBe("/?visao=hoje");
  });

  const clickText = async (label: string) => {
    const found = Array.from(host.querySelectorAll("button")).find((b) => (b.textContent ?? "").includes(label));
    expect(found, label).toBeDefined();
    await act(async () => {
      found!.click();
    });
  };

  it("writes every view in the address, so a reload opens what was on screen", async () => {
    await act(async () => {
      root.render(createElement(Workspace, { ...base, initialView: "today", filter: { ...EMPTY }, agenda: hoje }));
    });
    await clickText("Alertas");
    expect(lastUrl()).toBe("/?visao=alertas");
    await clickText("Voltar às tarefas");
    expect(lastUrl()).toBe("/?visao=tarefas");
  });

  it("drops the overdue slice on the way to the alerts", async () => {
    await act(async () => {
      root.render(
        createElement(Workspace, { ...base, filter: { ...EMPTY, overdue: "todas", clientSlug: loja.slug }, overdueList: [] }),
      );
    });
    await clickText("Alertas");
    expect(lastUrl()).toBe(`/?cliente=${loja.slug}&visao=alertas`);
  });

  it("does not stay loading a task when the overdue list is opened before it arrives", async () => {
    await act(async () => {
      root.render(createElement(Workspace, { ...base, initialView: "today", filter: { ...EMPTY }, agenda: hoje }));
    });
    await clickText("Começar");
    expect(taskPage()).not.toBeNull();
    await clickText("5 outras atrasadas");
    expect(lastUrl()).toBe("/?lista=atrasadas&exceto=IN-310&visao=tarefas");
    expect(taskPage()).toBeNull();
  });

  it("asks for the data again when Hoje is on screen on another day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-19T12:00:00Z"));
    try {
      await act(async () => {
        root.render(createElement(Workspace, { ...base, initialView: "today", filter: { ...EMPTY }, agenda: hoje }));
      });
      expect(hoisted.refresh).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says the client is gone instead of counting zero late tasks", async () => {
    await act(async () => {
      root.render(
        createElement(Workspace, {
          ...base,
          filter: { ...EMPTY, overdue: "todas" },
          pageClientSlug: "cliente-que-sumiu",
          overdueList: [],
        }),
      );
    });
    expect(host.textContent).toContain("Cliente não encontrado ou arquivado");
    expect(host.textContent).not.toContain("0 tarefas atrasadas");
  });

  it("does not show the plain task list while the overdue one is on its way", async () => {
    await act(async () => {
      root.render(createElement(Workspace, { ...base, initialView: "today", filter: { ...EMPTY }, agenda: hoje }));
    });
    const found = Array.from(host.querySelectorAll("button")).find((b) => (b.textContent ?? "").includes("5 outras atrasadas"));
    await act(async () => {
      found!.click();
    });
    expect(heading()).toBe("Atrasadas");
    expect(host.querySelector('input[placeholder="Buscar tarefa..."]')).toBeNull();
  });

  it("opens a late task from the Hoje view keeping the view behind it", async () => {
    await act(async () => {
      root.render(
        createElement(Workspace, {
          ...base,
          initialView: "today",
          filter: { ...EMPTY },
          agenda: hoje,
        }),
      );
    });
    const item = Array.from(host.querySelectorAll("button")).find((b) => (b.textContent ?? "").includes("Começar"));
    expect(item).toBeDefined();
    await act(async () => {
      item!.click();
    });
    expect(lastUrl()).toContain("visao=hoje");
    expect(lastUrl()).toContain("tarefa=IN-310");
    expect(heading()).toBe("Carregando tarefa…");
  });

  it("closes the panel when the address drops the task (browser back)", async () => {
    await act(async () => {
      root.render(
        createElement(Workspace, {
          ...base,
          filter: { ...EMPTY, taskCode: "IN-310" },
          taskPanel: { code: "IN-310", task: linkedTask() },
        }),
      );
    });
    expect(taskPage()).not.toBeNull();

    await act(async () => {
      root.render(
        createElement(Workspace, {
          ...base,
          filter: { ...EMPTY },
          taskPanel: null,
        }),
      );
    });
    expect(taskPage()).toBeNull();
  });

  it("opens a task from the command palette search, navigates to a client and focuses quick create from the palette", async () => {
    await act(async () => {
      root.render(createElement(Workspace, { ...base, filter: { ...EMPTY } }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const palette = () =>
      Array.from(host.querySelectorAll("dialog")).find(
        (dialog) => dialog.getAttribute("aria-label") === "Buscar ou executar",
      ) ?? null;
    expect(palette()?.hasAttribute("open")).toBe(true);
    const input = palette()!.querySelector<HTMLInputElement>('input[placeholder="Buscar tarefa, cliente ou comando"]');
    expect(input).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, "IN-310");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 240));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const taskOption = palette()!.querySelector<HTMLElement>('[role="option"][data-value="task:IN-310"]');
    expect(taskOption).not.toBeNull();
    await act(async () => {
      taskOption!.click();
    });
    expect(lastUrl()).toContain("tarefa=IN-310");
    expect(host.textContent).toContain("Carregando tarefa…");

    // Palette "Nova tarefa": the form opens over the screen that is there, with the focus on the title.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const newTask = palette()!.querySelector<HTMLElement>('[role="option"][data-value="action:new-task"]');
    expect(newTask).not.toBeNull();
    await act(async () => {
      newTask!.click();
    });
    const active = document.activeElement as HTMLInputElement | null;
    expect(active?.tagName).toBe("INPUT");
    expect(active?.getAttribute("placeholder")).toBe("Nova tarefa");
    expect(lastUrl()).toContain("tarefa=IN-310");
    await act(async () => (active!.closest("dialog")!.querySelector("button") as HTMLElement).click());

    // Client and alerts actions from the palette.
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Buscar ou executar um comando"]');
    expect(trigger).not.toBeNull();
    await act(async () => {
      trigger!.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const clientOption = palette()!.querySelector<HTMLElement>('[role="option"][data-value="client:loja-aurora"]');
    expect(clientOption).not.toBeNull();
    await act(async () => {
      clientOption!.click();
    });
    expect(lastUrl()).toContain("cliente=loja-aurora");

    await act(async () => {
      trigger!.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const alertsOption = palette()!.querySelector<HTMLElement>('[role="option"][data-value="action:alerts"]');
    expect(alertsOption).not.toBeNull();
    await act(async () => {
      alertsOption!.click();
    });
    expect(heading()).toBe("Nenhum alerta aberto");
  });

  it("returns to the linked alert and clears its highlight when another task opens", async () => {
    const alert = linkedAlert();
    const other = { ...alert, id: "alerta-2", createdTaskId: "task-2", createdTaskCode: "IN-311" };
    vi.mocked(listAgentAlertsAction).mockResolvedValueOnce({ ok: true, data: [alert, other] });
    const task = linkedTask({ source: "agent" });
    await act(async () => {
      root.render(
        createElement(Workspace, {
          ...base,
          initialView: "alerts",
          filter: { ...EMPTY, taskCode: "IN-310" },
          taskPanel: { code: "IN-310", task, sourceAlert: alert },
        }),
      );
    });
    expect(taskPage()).not.toBeNull();
    const badge = Array.from(taskPage()!.querySelectorAll("button")).find((button) =>
      (button.getAttribute("aria-label") ?? "").startsWith("Criada a partir de um aviso do agente"),
    );
    expect(badge).toBeDefined();
    await act(async () => {
      badge!.click();
    });

    // The panel closes and the address keeps only the alerts view, without the task.
    const url = lastUrl();
    expect(url).toContain("visao=alertas");
    expect(url).not.toContain("tarefa=");

    // The alerts view switches to the alert state (Visto), loads the page and highlights the alert.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(vi.mocked(listAgentAlertsAction)).toHaveBeenCalledWith(
      expect.objectContaining({ state: "acknowledged", offset: 0 }),
    );
    expect(host.textContent).toContain("Aviso vinculado à tarefa");
    expect(host.textContent).toContain("Gasto acima da verba");

    await act(async () => root.render(createElement(Workspace, { ...base, initialView: "alerts", filter: EMPTY })));
    const row = host.querySelector<HTMLElement>('[data-alert-id="alerta-2"]')!;
    await act(async () => row.querySelector("button")!.click());
    const opener = [...row.querySelectorAll("button")].find((button) => button.textContent === "Abrir tarefa IN-311")!;
    await act(async () => {
      opener.focus();
      opener.click();
    });
    expect(lastUrl()).toContain("tarefa=IN-311");
    await act(async () => root.render(createElement(Workspace, {
      ...base,
      initialView: "alerts",
      filter: { ...EMPTY, taskCode: "IN-311" },
      taskPanel: { code: "IN-311", task: linkedTask({ id: "task-2", code: "IN-311" }), sourceAlert: other },
    })));
    await act(async () => headerCloseButton().click());
    expect(host.textContent).not.toContain("Aviso vinculado à tarefa");
    expect(document.activeElement === opener).toBe(true);
  });

  it.each([
    ["from 1280 px on", false],
    ["below 1280 px", true],
  ])("names the open task and starts at its title, without a dialog, %s (#125)", async (_size, isCompact) => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      ...original(query),
      matches: isCompact && /max-width/.test(query),
    })) as typeof window.matchMedia;
    try {
      await act(async () => {
        root.render(
          createElement(Workspace, {
            ...base,
            filter: { ...EMPTY, taskCode: "IN-310" },
            taskPanel: { code: "IN-310", task: linkedTask() },
          }),
        );
      });
      expect(taskPage()?.getAttribute("aria-label")).toBe("Detalhe da tarefa IN-310: Revisar criativos");
      expect(taskPage()!.closest("dialog, [aria-modal]")).toBeNull();
      // One title on the screen, and the focus on it: a screen reader says what opened.
      expect(document.activeElement).toBe(taskPage()!.querySelector("h1"));
      expect([...host.querySelectorAll("h1")].filter((title) => !title.closest("[hidden]"))).toHaveLength(1);
    } finally {
      window.matchMedia = original;
    }
  });
});
