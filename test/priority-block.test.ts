// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

const hoisted = vi.hoisted(() => ({
  createCorrectiveTaskAction: vi.fn(async () => ({
    ok: true as const,
    data: { alert: null, task: { code: "IN-101" } },
  })),
}));
vi.mock("@/app/actions", () => ({ createCorrectiveTaskAction: hoisted.createCorrectiveTaskAction }));

import { PriorityBlock } from "@/app/_components/workspace/PriorityBlock";
import { priorityContext, priorityReasons, priorityTone, priorityWhy } from "@/app/_components/workspace/priorityCopy";
import type { PriorityAlertItem, PriorityItem, PriorityTaskItem } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!window.matchMedia) {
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

function taskItem(overrides: Partial<PriorityTaskItem["task"]> = {}, reasons: PriorityItem["reasons"] = ["overdue", "urgent"]) {
  return {
    kind: "task",
    score: 7,
    reasons,
    task: {
      id: "task-1",
      code: "IN-310",
      title: "Revisar criativos",
      status: "in_progress",
      priority: "urgent",
      dueAt: new Date("2026-12-17T15:00:00Z"),
      clientName: "Loja Aurora",
      clientSlug: "loja-aurora",
      rootCode: null,
      rootTitle: null,
      ...overrides,
    },
  } satisfies PriorityTaskItem;
}

function alertItem(overrides: Partial<PriorityAlertItem["alert"]> = {}) {
  return {
    kind: "alert",
    score: 6,
    reasons: ["alert_without_task"],
    alert: {
      id: "alert-1",
      title: "Gasto acima da verba",
      severity: "critical",
      clientId: "client-2",
      clientName: "Clínica Boreal",
      clientSlug: "clinica-boreal",
      ...overrides,
    },
  } satisfies PriorityAlertItem;
}

describe("priority copy", () => {
  it("says where the item belongs and why, in the order the data layer gave", () => {
    expect(priorityWhy(taskItem())).toBe("Loja Aurora · Atrasada desde 17 de dez. · Urgente");
    expect(
      priorityWhy(
        taskItem({ rootCode: "IN-300", rootTitle: "Campanha" }, ["due_today", "high", "client_warning_alert", "from_agent"]),
      ),
    ).toBe("Loja Aurora · em IN-300 · Vence hoje · Prioridade alta · Cliente com alerta de atenção · Criada pelo agente");
    expect(priorityWhy(taskItem({}, ["urgent", "client_critical_alert", "awaiting_client"]))).toBe(
      "Loja Aurora · Urgente · Cliente com alerta crítico · Aguardando o cliente",
    );
    expect(priorityWhy(alertItem())).toBe("Clínica Boreal · Alerta crítico ainda sem tarefa");
    expect(priorityWhy(alertItem({ severity: "warning", clientId: null, clientName: null, clientSlug: null }))).toBe(
      "Agente · Alerta ainda sem tarefa",
    );
  });

  it("builds the highlighted item's context line and the reasons line", () => {
    expect(priorityContext(taskItem())).toBe("Loja Aurora · IN-310 · Prazo 17 de dez.");
    expect(priorityContext(taskItem({ code: "IN-350", rootCode: "IN-300" }))).toBe(
      "Loja Aurora · IN-350 em IN-300 · Prazo 17 de dez.",
    );
    expect(priorityContext(taskItem({ dueAt: null }))).toBe("Loja Aurora · IN-310 · Sem prazo");
    expect(priorityContext(alertItem())).toBe("Clínica Boreal · Aviso do agente");
    expect(priorityContext(alertItem({ clientId: null, clientName: null, clientSlug: null }))).toBe(
      "Agente · Aviso do agente",
    );
    expect(priorityReasons(taskItem())).toBe("Atrasada desde 17 de dez. · Urgente");
  });

  it("is red for what already fails and amber for the rest", () => {
    expect(priorityTone(taskItem())).toBe("error");
    expect(priorityTone(taskItem({}, ["urgent", "client_critical_alert"]))).toBe("error");
    expect(priorityTone(taskItem({}, ["due_today", "high"]))).toBe("warning");
    expect(priorityTone(alertItem())).toBe("error");
    expect(priorityTone(alertItem({ severity: "warning" }))).toBe("warning");
  });
});

describe("PriorityBlock", () => {
  let host: HTMLElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    hoisted.createCorrectiveTaskAction.mockClear();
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

  async function render(items: PriorityItem[], handlers: { onOpenTask?: () => void; onOpenAlerts?: () => void } = {}) {
    const onOpenTask = vi.fn(handlers.onOpenTask);
    const onOpenAlerts = vi.fn(handlers.onOpenAlerts);
    await act(async () => {
      root!.render(createElement(PriorityBlock, { items, onOpenTask, onOpenAlerts }));
    });
    return { onOpenTask, onOpenAlerts };
  }

  const button = (name: string) =>
    Array.from(host!.querySelectorAll("button")).find((element) => element.getAttribute("aria-label") === name) ?? null;

  it("renders nothing when the queue is empty", async () => {
    await render([]);
    expect(host!.textContent).toBe("");
  });

  it("lists the items in the order given, each with its reason, under a labelled region", async () => {
    await render([taskItem(), alertItem(), taskItem({ id: "task-2", code: "IN-311", title: "Subir públicos" }, ["due_today", "high"])]);

    const region = host!.querySelector('[role="region"]');
    expect(region).not.toBeNull();
    const heading = document.getElementById(region!.getAttribute("aria-labelledby")!);
    expect(heading?.textContent).toBe("Comece por aqui");

    const rows = Array.from(host!.querySelectorAll("li")).map((row) => row.textContent ?? "");
    expect(rows).toHaveLength(3);
    // The first item is highlighted: heading-sized title, context line (client, code, deadline) and reasons
    const firstHeading = host!.querySelector("li h3");
    expect(firstHeading?.textContent).toBe("Revisar criativos");
    expect(rows[0]).toContain("Loja Aurora · IN-310 · Prazo 17 de dez.");
    expect(rows[0]).toContain("Atrasada desde 17 de dez. · Urgente");
    expect(rows[0]).not.toContain("Loja Aurora · Atrasada");
    // The compact ones keep the client in front of the reason
    expect(rows[1]).toContain("Gasto acima da verba");
    expect(rows[1]).toContain("Clínica Boreal · Alerta crítico ainda sem tarefa");
    expect(rows[2]).toContain("Subir públicos");
    expect(rows[2]).toContain("Loja Aurora · Vence hoje · Prioridade alta");
    expect(host!.querySelectorAll("li h3")).toHaveLength(1);
  });

  it("opens a task in the detail panel and files the corrective task of an alert", async () => {
    const first = taskItem();
    const { onOpenTask, onOpenAlerts } = await render([first, alertItem()]);

    await act(async () => button("Abrir: IN-310 — Revisar criativos")!.click());
    expect(onOpenTask).toHaveBeenCalledTimes(1);
    expect(onOpenTask).toHaveBeenCalledWith(first.task);

    await act(async () => button("Criar tarefa corretiva: Gasto acima da verba")!.click());
    expect(hoisted.createCorrectiveTaskAction).toHaveBeenCalledTimes(1);
    expect(hoisted.createCorrectiveTaskAction).toHaveBeenCalledWith("alert-1");
    expect(onOpenAlerts).not.toHaveBeenCalled();
  });

  it("sends an alert without a client to the alerts view instead of filing a task", async () => {
    const { onOpenAlerts } = await render([alertItem({ clientId: null, clientName: null, clientSlug: null })]);

    expect(button("Criar tarefa corretiva: Gasto acima da verba")).toBeNull();
    await act(async () => button("Ver alertas: Gasto acima da verba")!.click());
    expect(onOpenAlerts).toHaveBeenCalledTimes(1);
    expect(hoisted.createCorrectiveTaskAction).not.toHaveBeenCalled();
  });
});
