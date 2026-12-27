// @vitest-environment happy-dom
// What the open task shows (#173): the box of the stage with one way forward or the reason there is none, the
// subtasks with their stage and date, the folded history, and the touch size of "Desfazer".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ToastViewport } from "@astryxdesign/core/Toast";

const actions = vi.hoisted(() => ({
  calls: [] as unknown[][],
  updateTaskAction: vi.fn(),
  getTaskAction: vi.fn(async () => ({ ok: true, data: null })),
  setTaskStatusAction: vi.fn(),
  revertTaskStatusAction: vi.fn(),
  listTaskEventsAction: vi.fn(),
  createTaskAction: vi.fn(),
  deleteTaskAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/app/actions", () => actions);

import { Providers } from "@/app/providers";
import { taskNotice } from "@/app/_components/workspace/agentNotice";
import { TaskPanel } from "@/app/_components/workspace/TaskPanel";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import type { ActivityType, AgentAlertListItem, ClientSummary, TaskWithDetails } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = new Date("2026-12-10T12:00:00.000Z");
const type = (id: string, name: string, extra: Partial<ActivityType> = {}): ActivityType => ({
  id, name, area: "creative", skipsInternalReview: false, isUmbrella: false, position: 0, archivedAt: null, createdAt: at, updatedAt: at, ...extra,
});
const DESIGN = type("type-design", "Design");
const FAST = type("type-fast", "Gestão", { skipsInternalReview: true });
const CAMPAIGN = type("type-campaign", "Campanha", { isUmbrella: true });
const client = { id: "client-1", name: "Loja Aurora", slug: "loja-aurora", healthStatus: "ok" } as ClientSummary;

function task(overrides: Partial<TaskWithDetails> = {}): TaskWithDetails {
  const activityType = overrides.activityType === undefined ? DESIGN : overrides.activityType;
  return {
    id: "task-1", number: 10, code: "IN-10", clientId: client.id, client, assigneeId: null, parentId: null,
    activityTypeId: activityType?.id ?? null, activityType, workstreamId: null, workstream: null, title: "Revisar criativos",
    description: null, status: "in_progress", priority: "normal", source: "manual", dueAt: null, copyUrl: null, kvUrl: null,
    creativeUrl: null, landingPageUrl: null, position: 0, externalRef: null, externalSyncedAt: null, createdAt: at, updatedAt: at,
    children: [], derivedStatus: null, events: [], ...overrides,
  } as TaskWithDetails;
}

describe("a tarefa aberta", () => {
  let host: HTMLElement;
  let root: Root;
  let width = 1440;
  const onOpenTask = vi.fn();

  beforeEach(() => {
    width = 1440;
    window.matchMedia = ((query: string) => ({
      matches: width <= Number(/max-width: (\d+)px/.exec(query)?.[1] ?? NaN),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    clearAllEditorDrafts();
    vi.clearAllMocks();
    actions.calls.length = 0;
    const answer = (name: string) => async (...args: unknown[]) => {
      actions.calls.push([name, ...args]);
      return { ok: true, data: null };
    };
    actions.updateTaskAction.mockImplementation(answer("update"));
    actions.setTaskStatusAction.mockImplementation(answer("status"));
    actions.listTaskEventsAction.mockResolvedValue({ ok: true, data: { events: [] } });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  // The toasts live in the tree of the test. In the viewport Astryx mounts by itself, the bar of "Desfazer" would go
  // on ticking after the unmount, into the next test and past the end of the file.
  const show = (value: TaskWithDetails) =>
    act(async () =>
      root.render(
        createElement(Providers, null,
          createElement(ToastViewport, { isTopLayer: false },
            createElement(TaskPanel, {
              panel: { code: value.code, task: value, isLoading: false },
              backLabel: "Tarefas",
              today: "2026-12-18",
              activityTypes: [DESIGN, FAST, CAMPAIGN],
              workstreams: [],
              clients: [client],
              onClose: vi.fn(),
              onOpenTask,
            }),
          ),
        ),
      ),
    );
  const box = () => host.querySelector<HTMLElement>('[aria-label="Etapa"][role="group"]')!;
  const nameOf = (element: Element) => element.getAttribute("aria-label") ?? element.textContent!.trim();
  const button = (name: string | RegExp, within: ParentNode = host) =>
    [...within.querySelectorAll<HTMLElement>("button")].find((item) =>
      typeof name === "string" ? nameOf(item) === name : name.test(nameOf(item)),
    );
  /** The buttons that take the task forward: never more than one. */
  const forward = () => [...host.querySelectorAll<HTMLElement>("button")].filter((item) => /^(Avançar|Concluir)/.test(nameOf(item)));
  const isBlocked = (element: Element) => element.getAttribute("aria-disabled") === "true" || (element as HTMLButtonElement).disabled;
  const reasonOf = (element: Element) =>
    (element.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent).join(" ").trim();
  const choose = (within: ParentNode, label: string, option: string) =>
    act(async () => {
      const field = [...within.querySelectorAll<HTMLElement>(".astryx-field, .astryx-selector")].find(
        (item) => item.querySelector('[role="combobox"]') && item.textContent!.startsWith(label),
      )!;
      expect(field, label).toBeDefined();
      [...field.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent?.trim() === option)!.click();
    });

  it("says the stage by name and position, with eight segments and one way forward", async () => {
    await show(task());
    expect(box().textContent).toContain("Fazendo");
    expect(box().textContent).toContain("etapa 4 de 8");
    const segments = [...box().querySelectorAll(".inout-stage-track > *")];
    expect(segments).toHaveLength(8);
    expect(segments.filter((segment) => segment.hasAttribute("data-done"))).toHaveLength(4);
    // The drawing repeats the words: it is not read aloud.
    expect(box().querySelector(".inout-stage-track")!.getAttribute("aria-hidden")).toBe("true");
    expect(forward().map(nameOf)).toEqual(["Avançar para Aprovação interna"]);
    expect(isBlocked(forward()[0])).toBe(false);
  });

  it.each([
    ["guarda-chuva", { activityType: CAMPAIGN, derivedStatus: "in_progress" as const }, "Tarefa guarda-chuva: a etapa vem das subtarefas, por isso não há botão para avançar."],
    ["concluída", { status: "done" as const }, "Tarefa concluída: não há próxima etapa."],
  ])("explains why there is no button: %s", async (_name, overrides, reason) => {
    await show(task(overrides));
    expect(forward()).toEqual([]);
    expect(box().textContent).toContain(reason);
  });

  it("asks for the missing type right there and, once chosen, saves it before the advance", async () => {
    await show(task({ status: "briefing", activityType: null }));
    expect(forward().map(nameOf)).toEqual(["Avançar para A fazer"]);
    expect(isBlocked(forward()[0])).toBe(true);
    expect(reasonOf(forward()[0])).toContain("Escolha o tipo de atividade para avançar.");
    await act(async () => forward()[0].click());
    expect(actions.calls).toEqual([]);
    // One field for the type, and it is in the box.
    expect(host.querySelectorAll('[role="combobox"][aria-label*="Tipo de atividade"], label').length).toBeGreaterThan(0);

    await choose(box(), "Tipo de atividade", "Design");
    // Saved, it stays where it was chosen, instead of leaving from under the focus.
    expect(box().querySelector('[data-task-field="activityType"]')!.textContent).toContain("Design");
    expect(box().textContent).not.toContain("Escolha o tipo de atividade");
    expect(isBlocked(forward()[0])).toBe(false);
    await act(async () => forward()[0].click());
    // Two updates and not one: "Desfazer" needs the advance to be the last thing that happened to the task.
    expect(actions.calls).toEqual([
      ["update", "task-1", { activityTypeId: DESIGN.id }, "briefing"],
      ["status", "task-1", "todo", "briefing"],
    ]);
    expect(button("Desfazer", document)).toBeDefined();
  });

  it("does not advance when the type is refused", async () => {
    actions.updateTaskAction.mockResolvedValue({ ok: false, error: "Tipo arquivado.", fieldErrors: { activityTypeId: "Tipo arquivado." } });
    await show(task({ status: "briefing", activityType: null }));
    await choose(box(), "Tipo de atividade", "Design");
    await act(async () => forward()[0].click());
    expect(actions.setTaskStatusAction).not.toHaveBeenCalled();
    expect(box().textContent).toContain("Tipo arquivado.");
  });

  it("saves another stage as soon as it is chosen, and holds the button meanwhile", async () => {
    let finish = () => {};
    actions.updateTaskAction.mockImplementation((...args: unknown[]) => {
      actions.calls.push(["update", ...args]);
      return new Promise((resolve) => (finish = () => resolve({ ok: true, data: null })));
    });
    await show(task({ status: "todo" }));
    await choose(box(), "Etapa", "Briefing");
    expect(actions.calls).toEqual([["update", "task-1", { status: "briefing" }]]);
    expect(box().textContent).toContain("etapa 2 de 8");
    expect(isBlocked(forward()[0])).toBe(true);
    await act(async () => finish());
    expect(forward().map(nameOf)).toEqual(["Avançar para A fazer"]);
    expect(isBlocked(forward()[0])).toBe(false);
    // Going back is not an advance: there is nothing to undo.
    expect(button("Desfazer", document)).toBeUndefined();
  });

  it("offers Desfazer when the stage chosen in the selector takes the task forward", async () => {
    await show(task({ status: "todo" }));
    await choose(box(), "Etapa", "Fazendo");
    expect(button("Desfazer", document)).toBeDefined();
  });

  it("shows in the box why the chosen stage was refused, and does not advance from it", async () => {
    actions.updateTaskAction.mockResolvedValue({ ok: false, error: "Etapa recusada.", fieldErrors: { status: "Etapa recusada." } });
    await show(task({ status: "todo" }));
    await choose(box(), "Etapa", "Briefing");
    expect(box().textContent).toContain("Etapa recusada.");
    expect(isBlocked(forward()[0])).toBe(true);
    expect(reasonOf(forward()[0])).toContain("A etapa escolhida ainda não foi gravada.");
  });

  it("keeps the focus in the box when the last advance takes the button away", async () => {
    await show(task({ status: "awaiting_client" }));
    const finish = forward()[0];
    expect(nameOf(finish)).toBe("Concluir tarefa");
    finish.focus();
    await show(task({ status: "done" }));
    expect(forward()).toEqual([]);
    expect(document.activeElement).toBe(box());
  });

  it("goes to the client directly when the type skips the internal review", async () => {
    await show(task({ activityType: FAST }));
    expect(forward().map(nameOf)).toEqual(["Avançar para Aprovação cliente"]);
  });

  it("lists the subtasks with stage and date, late ones in neutral words, and opens each", async () => {
    const child = task({ id: "c1", code: "IN-11", title: "Arte do carrossel", parentId: "task-1", dueAt: new Date("2026-03-09T15:00:00Z") });
    const done = task({ id: "c2", code: "IN-12", title: "Texto", parentId: "task-1", status: "done" });
    await show(task({ activityType: CAMPAIGN, derivedStatus: "in_progress", children: [child, done] }));
    const section = host.querySelector<HTMLElement>('[aria-labelledby="task-children"]')!;
    expect(section.querySelector("h2")!.textContent).toBe("Subtarefas");
    expect(section.textContent).toContain("1 de 2 concluídas");
    expect(section.querySelector('svg[aria-label="Fazendo"]')).not.toBeNull();
    const due = [...section.querySelectorAll<HTMLElement>(".astryx-text")].find((text) => text.textContent === "era para 9 mar")!;
    expect(due).toBeDefined();
    expect(due.className).not.toContain("error");
    await act(async () => button("Arte do carrossel", section)!.click());
    expect(onOpenTask).toHaveBeenCalledWith("IN-11");
    // The editor of the row is still one click away.
    expect(button("Editar subtarefa IN-11 — Arte do carrossel", section)).toBeDefined();
  });

  it("folds the history, which still checks what is saved", async () => {
    await show(task());
    const history = button("Histórico")!;
    expect(history.getAttribute("aria-expanded")).toBe("false");
    expect(actions.listTaskEventsAction).toHaveBeenCalledTimes(1);
    await act(async () => history.click());
    expect(history.getAttribute("aria-expanded")).toBe("true");
    expect(host.textContent).toContain("Nada registrado.");
    expect(host.textContent).not.toContain("Atividade");
  });

  it.each([
    [1440, "sm"],
    [768, "lg"],
    [390, "lg"],
  ])("at %d px Desfazer has the size %s", async (size, expected) => {
    width = size;
    await show(task());
    await act(async () => forward()[0].click());
    expect(button("Desfazer", document)!.getAttribute("data-size") ?? button("Desfazer", document)!.className).toContain(expected);
  });

  it("copies the address of the task alone", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await show(task());
    await act(async () => button("Copiar link")!.click());
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/?tarefa=IN-10`);
  });
});

describe("recado do agente na tarefa", () => {
  const alert = { id: "a1", title: "Conta sem gasto" } as AgentAlertListItem;

  it("says the type is missing before anything else, and only where it blocks", () => {
    const untyped = task({ status: "briefing", activityType: null, source: "agent" });
    expect(taskNotice(untyped, alert)).toEqual({ text: "Falta o tipo de atividade para a tarefa avançar. Ele define o caminho dela." });
    expect(taskNotice(task({ status: "not_started", activityType: null }), null)).toBeNull();
  });

  it("says it came from an alert and leads there", () => {
    expect(taskNotice(task({ source: "agent" }), alert)).toEqual({
      text: "Esta tarefa veio de um alerta: Conta sem gasto.",
      action: { label: "Ver o alerta", view: "alerts" },
    });
  });

  it("only reports an unchanged chase, after the alert rule", () => {
    const lastChase = { at: new Date(100), by: "Pessoa" };
    const chased = { ...task(), lastChase, updatedAt: new Date(99) };
    expect(taskNotice(chased, null)?.text).toContain("já cobrada e sem mudança");
    expect(taskNotice(chased, alert)?.action?.view).toBe("alerts");
    expect(taskNotice({ ...chased, updatedAt: new Date(101) }, null)).toBeNull();
  });

  it("says nothing about any other task", () => {
    expect(taskNotice(task(), null)).toBeNull();
  });
});
