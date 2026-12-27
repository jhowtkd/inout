// @vitest-environment happy-dom
// Tarefas by group (#171): tabs, "Mostrar mais" and the turn of the day, with a simulated clock.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ActionResult } from "@/app/action-result";
import type { TaskCountGroup, TaskGroupList, TaskGroupListInput, TaskLine } from "@/data/types";

const read = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/app/actions", () => ({ listTaskGroupLinesAction: read }));

import { TaskGroupTabs } from "@/app/_components/workspace/TaskGroupTabs";
import { useToday } from "@/app/_components/workspace/useToday";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The day of a deadline of each invented task, by number. The server below sorts them into groups like the real one. */
let deadlines: (string | null)[] = [];
const FIRST = 6;

function answer({ group, shown = FIRST }: TaskGroupListInput, today: string): TaskGroupList {
  const line = (dueDay: string | null, index: number): TaskLine => ({
    id: `task-${index}`,
    code: `IN-${index + 1}`,
    title: `Tarefa ${index + 1}`,
    status: "todo",
    clientName: "Loja Fictícia",
    dueAt: dueDay ? new Date(`${dueDay}T15:00:00Z`) : null,
    parentTitle: index === 1 ? "Campanha de verão" : null,
    rootTitle: null,
  });
  const groups: Record<TaskCountGroup, TaskLine[]> = { overdue: [], upcoming: [], undated: [], with_client: [] };
  deadlines.forEach((day, index) => groups[day === null ? "undated" : day < today ? "overdue" : "upcoming"].push(line(day, index)));
  const asked = group ?? "overdue";
  return {
    today,
    counts: {
      overdue: groups.overdue.length,
      upcoming: groups.upcoming.length,
      undated: groups.undated.length,
      with_client: 0,
    },
    group: asked,
    lines: groups[asked].slice(0, shown),
    urgentOnTop: 0,
    stalled: 0,
  };
}

const serverDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const good = async (input: TaskGroupListInput): Promise<ActionResult<TaskGroupList>> => ({ ok: true, data: answer(input, serverDay()) });

describe("TaskGroupTabs", () => {
  let host: HTMLElement;
  let root: Root;
  let isHidden = false;
  const onSelectGroup = vi.fn();
  const onOpenTask = vi.fn();
  const onShowByStage = vi.fn();
  const onClearFilters = vi.fn();

  beforeEach(() => {
    // Friday, 23:58 in São Paulo.
    vi.useFakeTimers({ now: new Date("2026-12-19T02:58:00Z") });
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    isHidden = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => isHidden });
    read.mockReset().mockImplementation(good);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  type Extra = Partial<Omit<Parameters<typeof TaskGroupTabs>[0], "landed">>;
  function Screen({ landed, ...props }: { landed: TaskGroupList } & Extra) {
    const today = useToday();
    return createElement(TaskGroupTabs, {
      filter: {},
      isAgencyWide: true,
      hasFilter: false,
      isNavigating: false,
      onSelectGroup,
      onOpenTask,
      onShowByStage,
      onClearFilters,
      ...props,
      landed,
      today,
    });
  }
  const show = (landed: TaskGroupList, extra: Extra = {}) =>
    act(async () => root.render(createElement(Screen, { landed, ...extra })));
  const rows = () => [...host.querySelectorAll("[data-task-row-id]")].map((row) => row.getAttribute("data-task-row-id"));
  /** The words of a tab, without the hidden copy that keeps its width when it turns bold. */
  const words = (item: Element) => {
    const copy = item.cloneNode(true) as Element;
    for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
    return copy.textContent!;
  };
  const tabs = () => [...host.querySelectorAll("nav button")];
  const tab = (name: string) => tabs().find((item) => words(item).startsWith(name))!;
  const tabCounts = () => tabs().map((item) => Number(/\d+$/.exec(words(item))![0]));
  const button = (text: RegExp) => [...host.querySelectorAll("button")].find((item) => text.test(item.textContent!));
  const press = (item: Element | undefined) => act(async () => (item as HTMLElement).click());
  const turnTheDay = () => act(async () => vi.advanceTimersByTimeAsync(3 * 60_000));
  const setHidden = (hidden: boolean) =>
    act(async () => {
      isHidden = hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    });

  it("shows the four tabs with their counts and one group, with stage, client, principal and a neutral date", async () => {
    deadlines = ["2026-03-09", "2026-12-17", "2026-12-18", null];
    await show(answer({ group: "overdue" }, "2026-12-18"));
    expect(tabs().map((item) => words(item).replace(/\d+$/, " $&"))).toEqual([
      "Atrasadas 2",
      "A vencer 1",
      "Sem prazo 1",
      "Com o cliente 0",
    ]);
    expect(tab("Atrasadas").getAttribute("aria-current")).toBeTruthy();
    expect(tab("A vencer").getAttribute("aria-current")).toBeNull();
    const row = host.querySelector('[data-task-row-id="task-0"]')!;
    expect(row.textContent).toContain("era para 9 mar");
    expect(row.querySelector('[role="img"]')!.getAttribute("aria-label")).toBe("A fazer");
    expect(row.querySelector(".inout-stage-wrap")!.getAttribute("title")).toBe("A fazer");
    expect(host.querySelector('[data-task-row-id="task-1"]')!.textContent).toContain("subtarefa de Campanha de verão");
    expect(host.textContent).toContain("2 neste grupo");
    expect(button(/Mostrar mais/)).toBeUndefined();
    expect(button(/^Editar/)).toBeUndefined();

    await press(row.querySelector("button")!);
    expect(onOpenTask).toHaveBeenCalledWith("IN-1");
    await press(tab("Sem prazo"));
    expect(onSelectGroup).toHaveBeenCalledWith("undated");

    await show(answer({ group: "undated" }, "2026-12-18"));
    expect(host.querySelector('[data-task-row-id="task-3"]')!.textContent).toBe("Tarefa 4Loja Fictícia");
  });

  it("keeps the three urgent ones in a list of their own, on top", async () => {
    deadlines = Array.from({ length: 5 }, () => "2026-12-17");
    await show({ ...answer({ group: "overdue" }, "2026-12-18"), urgentOnTop: 3 });
    const sections = [...host.querySelectorAll("section")];
    expect(sections.map((section) => section.getAttribute("aria-label"))).toEqual(["Urgentes", "Mais recentes"]);
    expect(sections.map((section) => section.querySelectorAll("[data-task-row-id]").length)).toEqual([3, 2]);
  });

  it("brings 50 more at a time, says how many are left, announces them and focuses the first new row", async () => {
    deadlines = Array.from({ length: 57 }, () => "2026-12-17");
    await show(answer({ group: "overdue" }, "2026-12-18"), { filter: { clientId: "loja-id", search: "arte" } });
    expect(rows()).toHaveLength(6);

    await press(button(/^Mostrar mais \(51\)$/));
    expect(read).toHaveBeenLastCalledWith({ clientId: "loja-id", search: "arte", group: "overdue", shown: 56 });
    expect(rows()).toHaveLength(56);
    expect(new Set(rows()).size).toBe(56);
    expect(document.activeElement?.closest("[data-task-row-id]")?.getAttribute("data-task-row-id")).toBe("task-6");
    expect(host.querySelector('[role="status"]')!.textContent).toBe("50 tarefas carregadas");

    await press(button(/^Mostrar mais \(1\)$/));
    expect(rows()).toHaveLength(57);
    expect(host.querySelector('[role="status"]')!.textContent).toBe("1 tarefa carregada");
    expect(document.activeElement?.closest("[data-task-row-id]")?.getAttribute("data-task-row-id")).toBe("task-56");
    expect(button(/Mostrar mais/)).toBeUndefined();
  });

  it("keeps the list and offers another try, with the focus on it, when more do not come", async () => {
    deadlines = Array.from({ length: 10 }, () => "2026-12-17");
    await show(answer({ group: "overdue" }, "2026-12-18"));
    read.mockRejectedValueOnce(new Error("offline"));
    await press(button(/Mostrar mais/));
    expect(rows()).toHaveLength(6);
    expect(document.activeElement).toBe(button(/^Tentar de novo$/));
    expect(host.querySelector('[role="status"]')!.textContent).toBe("Não foi possível carregar mais tarefas.");
    await press(button(/^Tentar de novo$/));
    expect(rows()).toHaveLength(10);
  });

  it("keeps the longer list when the page brings the first lines again after an edit, already with the edit", async () => {
    deadlines = Array.from({ length: 30 }, () => "2026-12-17");
    await show(answer({ group: "overdue" }, "2026-12-18"));
    await press(button(/Mostrar mais/));
    deadlines[20] = null;
    await show(answer({ group: "overdue" }, "2026-12-18"));
    expect(rows()).toHaveLength(29);
    expect(rows()).not.toContain("task-20");
    expect(tabCounts()).toEqual([29, 0, 1, 0]);

    // Another query starts over from its own first lines.
    await show(answer({ group: "overdue" }, "2026-12-18"), { filter: { search: "arte" } });
    expect(rows()).toHaveLength(6);
  });

  describe("when the day turns in São Paulo", () => {
    beforeEach(() => {
      // 10 due on the 18th, 3 later.
      deadlines = [...Array.from({ length: 10 }, () => "2026-12-18"), "2026-12-19", "2026-12-20", "2026-12-21"];
    });

    it("moves counts and list together in an open tab, on the group that was chosen", async () => {
      await show(answer({ group: "upcoming" }, "2026-12-18"), { filter: { search: "tarefa" } });
      expect(tabCounts()).toEqual([0, 13, 0, 0]);
      await turnTheDay();
      expect(read).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledWith({ search: "tarefa", group: "upcoming", shown: 6 });
      expect(tabCounts()).toEqual([10, 3, 0, 0]);
      expect(rows()).toEqual(["task-10", "task-11", "task-12"]);
      expect(tab("A vencer").getAttribute("aria-current")).toBeTruthy();
      expect(host.textContent).toContain("vence hoje");
    });

    it("moves them when the person comes back to a tab left in the background", async () => {
      await show(answer({ group: "overdue" }, "2026-12-18"));
      await setHidden(true);
      // Asleep: no timer runs, only the clock goes on.
      vi.setSystemTime(new Date("2026-12-19T11:00:00Z"));
      expect(tabCounts()).toEqual([0, 13, 0, 0]);
      await setHidden(false);
      expect(tabCounts()).toEqual([10, 3, 0, 0]);
      expect(rows()).toHaveLength(6);
    });

    it("neither repeats nor skips a task in what comes after it", async () => {
      deadlines = [...Array.from({ length: 70 }, () => "2026-12-17"), ...deadlines];
      await show(answer({ group: "overdue" }, "2026-12-18"));
      await press(button(/Mostrar mais/));
      expect(rows()).toHaveLength(56);
      await turnTheDay();
      expect(rows()).toHaveLength(56);
      await press(button(/^Mostrar mais \(24\)$/));
      expect(rows()).toHaveLength(80);
      expect(new Set(rows()).size).toBe(80);
    });

    it("stays whole on the day before when it cannot read, and tries again when the person comes back", async () => {
      await show(answer({ group: "upcoming" }, "2026-12-18"));
      read.mockRejectedValueOnce(new Error("offline"));
      await turnTheDay();
      expect(read).toHaveBeenCalledTimes(1);
      expect(tabCounts()).toEqual([0, 13, 0, 0]);
      expect(rows()).toHaveLength(6);
      // The words of the rows stay on that day too.
      expect(host.textContent).toContain("vence hoje");
      expect(host.textContent).not.toContain("era para");

      await setHidden(true);
      await setHidden(false);
      expect(tabCounts()).toEqual([10, 3, 0, 0]);
      await setHidden(true);
      await setHidden(false);
      expect(read).toHaveBeenCalledTimes(2);
    });

    it("asks once more a minute later when the server is still on the day before", async () => {
      await show(answer({ group: "upcoming" }, "2026-12-18"));
      read.mockImplementationOnce(async (input) => ({ ok: true, data: answer(input, "2026-12-18") }));
      await act(async () => vi.advanceTimersByTimeAsync(2 * 60_000 + 1_000));
      expect(tabCounts()).toEqual([0, 13, 0, 0]);
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(tabCounts()).toEqual([10, 3, 0, 0]);
      expect(read).toHaveBeenCalledTimes(2);
    });
  });

  it("says why there is nothing, by who is looking and by the filters", async () => {
    deadlines = [];
    const empty = answer({ group: "overdue" }, "2026-12-18");
    await show(empty);
    expect(host.textContent).toContain("Nenhuma tarefa aberta");
    await show(empty, { isAgencyWide: false });
    expect(host.textContent).toContain("Nenhuma tarefa está com você");
    await press(button(/^Ver por etapa$/));
    expect(onShowByStage).toHaveBeenCalled();
    await show(empty, { hasFilter: true });
    await press(button(/^Limpar filtros$/));
    expect(onClearFilters).toHaveBeenCalled();

    deadlines = ["2026-12-20"];
    await show(answer({ group: "overdue" }, "2026-12-18"));
    expect(host.textContent).toContain("Nada atrasado com a agência");
    expect(tabCounts()).toEqual([0, 1, 0, 0]);
  });
});
