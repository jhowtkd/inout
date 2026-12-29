// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
const showToast = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@astryxdesign/core/Toast", () => ({ useToast: () => showToast }));
vi.mock("@/app/assistant-actions", () => ({ quotaAction: vi.fn(), newChatAction: vi.fn() }));
vi.mock("@/app/actions", () => ({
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
  setTaskStatusAction: vi.fn(async () => ({ ok: true as const, data: null })),
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({ ok: true as const, data: { alert: null, task: { code: "IN-101" } } })),
  listAdAccountsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  listTaskEventsAction: vi.fn(async () => ({ ok: true as const, data: { events: [] } })),
  listTaskGroupAction: vi.fn(async () => ({ ok: true as const, data: { tasks: [], hasMore: false } })),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
  getTaskAction: vi.fn(async () => ({ ok: false as const, error: "not mocked", fieldErrors: {} })),
}));

import { Workspace } from "@/app/_components/workspace/Workspace";
import type { AuthUser } from "@/auth/users";
import type { ClientSummary, CompanionSummary, TaskLine, TodayAgenda, Workstream } from "@/data/types";
import type { WorkspaceFilter } from "@/app/workspace-filter";
import { agendaOf, lateTask } from "./agenda-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const user: AuthUser = {
  id: "user-1",
  email: "equipe@agencia.example.test",
  name: "Pessoa Teste",
  avatarUrl: null,
  role: "admin",
};

function fictionalClient(id: string, name: string, slug: string): ClientSummary {
  return {
    id,
    name,
    slug,
    channel: "other",
    healthStatus: "ok",
    slaTargetMinutes: null,
    archivedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    openTaskCount: 0,
    openRootTaskCount: 0,
    totalTaskCount: 0,
    connectedAdAccountCount: 0,
  };
}

const CLIENT_A = fictionalClient("client-a-id", "Loja Vento Sul", "loja-vento-sul");
const CLIENT_B = fictionalClient("client-b-id", "Clínica Horizonte", "clinica-horizonte");

// Homonymous fronts on two clients: the closed filter must say which client the front belongs to.
function front(id: string, clientId: string): Workstream {
  return {
    id,
    clientId,
    name: "Conteúdo",
    position: 0,
    archivedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
  };
}
const FRONT_A_ID = "123e4567-e89b-12d3-a456-426614174001";
const FRONT_B_ID = "123e4567-e89b-12d3-a456-426614174002";
const FRONTS = [front(FRONT_A_ID, CLIENT_A.id), front(FRONT_B_ID, CLIENT_B.id)];

const summary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };

const AGENDA = agendaOf({ today: "2027-01-10", tasks: [lateTask("IN-310", "Revisar criativos", "2027-01-05T15:00:00Z")] });
const LATE: WorkspaceFilter["behind"] = { group: "overdue", except: ["IN-310"] };

const baseFilter: WorkspaceFilter = { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null };

function stubMatchMedia() {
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

describe("Workspace history, tab title and front filter context (#116)", () => {
  let host: HTMLElement;
  let root: Root;

  beforeEach(() => {
    router.push.mockReset();
    router.replace.mockReset();
    router.refresh.mockReset();
    router.back.mockReset();
    showToast.mockReset();
    document.title = "Inout";
    stubMatchMedia();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ overview: null })));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await act(async () => root.unmount());
    host.remove();
  });

  async function renderWorkspace(props: {
    filter?: WorkspaceFilter;
    initialView?: "tasks" | "today" | "alerts" | "director";
    agenda?: TodayAgenda | null;
    linesBehind?: TaskLine[] | null;
  }) {
    await act(async () => {
      root.render(
        createElement(Workspace, {
          user,
          clients: [CLIENT_A, CLIENT_B],
          tasks: [],
          summary,
          activityTypes: [],
          workstreams: FRONTS,
          filter: props.filter ?? baseFilter,
          pageClientSlug: props.filter?.clientSlug ?? null,
          initialView: props.initialView ?? "tasks",
          agenda: props.agenda ?? null,
          linesBehind: props.linesBehind ?? null,
        }),
      );
    });
  }

  const navButton = (label: string) =>
    [...host.querySelectorAll<HTMLElement>("button")].find((element) => element.textContent?.trim() === label);

  it("pushes a history entry when switching views and opening the overdue list, so Back/Forward work", async () => {
    await renderWorkspace({});

    await act(async () => navButton("Hoje")!.click());
    expect(router.push).toHaveBeenLastCalledWith("/?visao=hoje", { scroll: false });

    // The pushed address lands: the server answers with the Hoje view and its numbers.
    await renderWorkspace({ initialView: "today", agenda: AGENDA });
    router.push.mockClear();

    const late = [...host.querySelectorAll<HTMLElement>("button")].find(
      (element) => element.textContent?.trim() === "5 outras atrasadas",
    );
    expect(late, "5 outras atrasadas").toBeDefined();
    await act(async () => late!.click());
    expect(router.push).toHaveBeenLastCalledWith("/?lista=atrasadas&exceto=IN-310&visao=tarefas", { scroll: false });
  });

  it("follows the address on Back/Forward: view, heading and tab title track the landed URL", async () => {
    await renderWorkspace({ initialView: "today", agenda: AGENDA });
    expect(host.querySelector("h1")?.textContent?.trim()).toBe("Nada vence hoje");
    expect(document.title).toBe("Hoje, domingo 10/01 · Inout");

    // Voltar para a lista de atrasadas (?lista=atrasadas&exceto=IN-310).
    await renderWorkspace({
      filter: { ...baseFilter, behind: LATE },
      linesBehind: [],
    });
    expect(host.querySelector("h1")?.textContent?.trim()).toBe("Atrasadas");
    expect(document.title).toBe("Atrasadas · Inout");

    // Voltar para Hoje.
    await renderWorkspace({ initialView: "today", agenda: AGENDA });
    expect(host.querySelector("h1")?.textContent?.trim()).toBe("Nada vence hoje");
    expect(document.title).toBe("Hoje, domingo 10/01 · Inout");

    // Avançar volta à faixa de atrasadas.
    await renderWorkspace({
      filter: { ...baseFilter, behind: LATE },
      linesBehind: [],
    });
    expect(document.title).toBe("Atrasadas · Inout");
  });

  it("walks the history back from the overdue list opened in-app, instead of duplicating the Hoje entry", async () => {
    await renderWorkspace({ initialView: "today", agenda: AGENDA });
    const late = [...host.querySelectorAll<HTMLElement>("button")].find(
      (element) => element.textContent?.trim() === "5 outras atrasadas",
    );
    await act(async () => late!.click());
    expect(router.push).toHaveBeenLastCalledWith("/?lista=atrasadas&exceto=IN-310&visao=tarefas", { scroll: false });

    // The pushed address lands on the overdue list.
    await renderWorkspace({ filter: { ...baseFilter, behind: LATE }, linesBehind: [], agenda: AGENDA });
    router.push.mockClear();
    router.replace.mockClear();

    const back = [...host.querySelectorAll<HTMLElement>("button")].find(
      (element) => element.textContent?.trim() === "Voltar para Hoje",
    );
    expect(back, "Voltar para Hoje").toBeDefined();
    await act(async () => back!.click());
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    // Before the server answers, the screen already follows the popped address (like other view
    // switches): heading and tab title leave "Atrasadas" at once instead of contradicting the URL.
    expect(host.querySelector("h1")?.textContent?.trim()).toBe("Nada vence hoje");
    expect(document.title).toBe("Hoje, domingo 10/01 · Inout");
  });

  it("walks the history back from a view pushed over the tasks, instead of duplicating the tasks entry", async () => {
    await renderWorkspace({});
    const director = [...host.querySelectorAll<HTMLElement>("button")].find(
      (element) => element.textContent?.includes("Diretoria"),
    );
    await act(async () => director!.click());
    expect(router.push).toHaveBeenLastCalledWith("/?visao=diretoria", { scroll: false });

    await renderWorkspace({ initialView: "director" });
    router.push.mockClear();
    router.replace.mockClear();

    const back = [...host.querySelectorAll<HTMLElement>("button")].find(
      (element) => element.textContent?.trim() === "Voltar às tarefas",
    );
    expect(back, "Voltar às tarefas").toBeDefined();
    await act(async () => back!.click());
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("does not walk back to the overdue slice when the button names the tasks", async () => {
    await renderWorkspace({ initialView: "today", agenda: AGENDA });
    const late = [...host.querySelectorAll<HTMLElement>("button")].find(
      (element) => element.textContent?.trim() === "5 outras atrasadas",
    );
    await act(async () => late!.click());
    await renderWorkspace({ filter: { ...baseFilter, behind: LATE }, linesBehind: [], agenda: AGENDA });

    // From the overdue slice (which shares the "tasks" view) into Alerts, then "Voltar às tarefas":
    // the entry behind is the slice, not the task list — replace, never router.back().
    const alerts = [...host.querySelectorAll<HTMLElement>("button")].find(
      (element) => element.textContent?.includes("Alertas"),
    );
    await act(async () => alerts!.click());
    await renderWorkspace({ initialView: "alerts", agenda: AGENDA });
    router.push.mockClear();
    router.replace.mockClear();
    router.back.mockClear();

    const back = [...host.querySelectorAll<HTMLElement>("button")].find(
      (element) => element.textContent?.trim() === "Voltar às tarefas",
    );
    expect(back, "Voltar às tarefas").toBeDefined();
    await act(async () => back!.click());
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenLastCalledWith("/?visao=tarefas", { scroll: false });
  });

  it("keeps the walked-back origin after opening a task panel over the overdue list", async () => {
    const overdueTask: TaskLine = {
      id: "task-1",
      code: "IN-2041",
      title: "Enviar relatório",
      status: "not_started",
      clientName: CLIENT_A.name,
      dueAt: new Date("2027-01-09T15:00:00Z"),
      parentTitle: null,
      rootTitle: null,
    };
    await renderWorkspace({ initialView: "today", agenda: AGENDA });
    const late = [...host.querySelectorAll<HTMLElement>("button")].find(
      (element) => element.textContent?.trim() === "5 outras atrasadas",
    );
    await act(async () => late!.click());
    await renderWorkspace({
      filter: { ...baseFilter, behind: LATE },
      linesBehind: [overdueTask],
      agenda: AGENDA,
    });

    // Opening the task adds an entry and closing it walks back, so what is behind the list is still "Hoje".
    const openTask = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (element) => element.textContent?.includes("Enviar relatório"),
    );
    expect(openTask, "botão da tarefa atrasada").toBeDefined();
    await act(async () => openTask!.click());
    expect(router.push).toHaveBeenLastCalledWith(
      "/?lista=atrasadas&exceto=IN-310&tarefa=IN-2041&visao=tarefas",
      { scroll: false },
    );
    const list = { filter: { ...baseFilter, behind: LATE }, linesBehind: [overdueTask], agenda: AGENDA };
    await renderWorkspace({ ...list, filter: { ...list.filter, taskCode: "IN-2041" } });
    await act(async () => host.querySelector<HTMLElement>('.inout-task button[aria-label="Fechar"]')!.click());
    expect(router.back).toHaveBeenCalledTimes(1);
    await renderWorkspace(list);
    router.back.mockClear();
    router.replace.mockClear();

    const back = [...host.querySelectorAll<HTMLElement>("button")].find(
      (element) => element.textContent?.trim() === "Voltar para Hoje",
    );
    await act(async () => back!.click());
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("does not walk back over a task closed before its address landed", async () => {
    await renderWorkspace({ initialView: "today", agenda: AGENDA });
    const click = (label: string) =>
      act(async () => [...host.querySelectorAll<HTMLElement>("button")].find((item) => item.textContent?.trim() === label)!.click());
    await click("5 outras atrasadas");
    const line: TaskLine = {
      id: "task-1",
      code: "IN-2041",
      title: "Enviar relatório",
      status: "not_started",
      clientName: CLIENT_A.name,
      dueAt: null,
      parentTitle: null,
      rootTitle: null,
    };
    await renderWorkspace({ filter: { ...baseFilter, behind: LATE }, linesBehind: [line], agenda: AGENDA });
    await act(async () => host.querySelector<HTMLElement>("[role=main] li button")!.click());
    await act(async () => host.querySelector<HTMLElement>('.inout-task button[aria-label="Fechar"]')!.click());
    // The entry behind may be this same list: the way back names "Hoje" and goes there by its address.
    expect(router.back).not.toHaveBeenCalled();
    await click("Voltar para Hoje");
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenLastCalledWith("/?visao=hoje", { scroll: false });
  });

  it("replaces when the view behind is a sibling, and on a direct link, instead of pushing", async () => {
    // Sibling origin: Alertas was pushed over "Hoje", so Back would land on "Hoje", not on the tasks
    // the button names — replace wins over the history.
    await renderWorkspace({ initialView: "today", agenda: AGENDA });
    const alerts = [...host.querySelectorAll<HTMLElement>("button")].find(
      (element) => element.textContent?.includes("Alertas"),
    );
    await act(async () => alerts!.click());
    await renderWorkspace({ initialView: "alerts" });
    router.push.mockClear();
    router.replace.mockClear();
    router.back.mockClear();

    let back = [...host.querySelectorAll<HTMLElement>("button")].find(
      (element) => element.textContent?.trim() === "Voltar às tarefas",
    );
    expect(back, "Voltar às tarefas").toBeDefined();
    await act(async () => back!.click());
    expect(router.back).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenLastCalledWith("/?visao=tarefas", { scroll: false });

    // Direct link: no in-app entry behind the director view.
    await renderWorkspace({ initialView: "director" });
    router.replace.mockClear();
    back = [...host.querySelectorAll<HTMLElement>("button")].find(
      (element) => element.textContent?.trim() === "Voltar às tarefas",
    );
    await act(async () => back!.click());
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenLastCalledWith("/?visao=tarefas", { scroll: false });
  });

  it("keeps the front's client in the closed filter and in its accessible name, for homonymous fronts", async () => {
    await renderWorkspace({ filter: { ...baseFilter, workstreamId: FRONT_B_ID } });

    const frontBox = [...host.querySelectorAll('[role="combobox"]')].find(
      (box) => box.closest(".astryx-field")?.querySelector("label")?.textContent.includes("Frente"),
    );
    expect(frontBox, "seletor de frente").toBeDefined();
    // Valor fechado: diz a frente e o cliente, não só "Conteúdo".
    expect(frontBox!.textContent).toContain(`Conteúdo · ${CLIENT_B.name}`);
    // O filtro aplicado, e o nome acessível de quem o remove, também.
    expect(host.querySelector(`button[aria-label="Remover filtro: Frente: Conteúdo · ${CLIENT_B.name}"]`)).not.toBeNull();
  });

  it("starts another list behind a number from its first 50 lines when the history jumps to it (#217)", async () => {
    const lines = (prefix: string): TaskLine[] =>
      Array.from({ length: 120 }, (_, index) => ({
        id: `${prefix}-${index}`,
        code: `IN-${index + 1}`,
        title: `Tarefa ${index + 1}`,
        status: "todo",
        clientName: CLIENT_A.name,
        dueAt: new Date("2027-01-05T15:00:00Z"),
        parentTitle: null,
      rootTitle: null,
      }));
    const rows = () => host.querySelectorAll("[data-task-row-id]").length;
    const late: WorkspaceFilter = { ...baseFilter, behind: LATE };
    await renderWorkspace({ filter: late, linesBehind: lines("atrasada"), agenda: AGENDA });
    await act(async () => navButton("Mostrar mais (70)")!.click());
    expect(rows()).toBe(100);
    // The same list, with a task open over it or read again, stays as long as it was.
    await renderWorkspace({ filter: { ...late, taskCode: "IN-3" }, linesBehind: lines("atrasada"), agenda: AGENDA });
    expect(rows()).toBe(100);

    // Back over several entries at once: no other screen comes in between to start it again.
    await renderWorkspace({ filter: { ...baseFilter, behind: { day: "2027-01-11" } }, linesBehind: lines("dia"), agenda: AGENDA });
    expect(rows()).toBe(50);
    expect(host.textContent).not.toContain("50 tarefas a mais");
  });
});
