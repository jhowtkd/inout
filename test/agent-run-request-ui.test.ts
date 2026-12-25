// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
const router = { replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const hoisted = vi.hoisted(() => ({
  requestAgentRunAction: vi.fn(),
  getAgentRunRequestAction: vi.fn(),
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({
    ok: true as const,
    data: { alert: null, task: { code: "IN-101" } },
  })),
}));
vi.mock("@/app/actions", () => ({
  acknowledgeAlertAction: hoisted.acknowledgeAlertAction,
  createCorrectiveTaskAction: hoisted.createCorrectiveTaskAction,
  listAgentAlertsAction: hoisted.listAgentAlertsAction,
  requestAgentRunAction: hoisted.requestAgentRunAction,
  getAgentRunRequestAction: hoisted.getAgentRunRequestAction,
}));

import { AgentAlertsView } from "@/app/_components/workspace/AgentAlertsView";
import type { AgentRun, AgentRunRequestWithRun } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

let host: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  vi.clearAllMocks();
  hoisted.getAgentRunRequestAction.mockResolvedValue({ ok: true as const, data: null });
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
  }
  root = null;
  host?.remove();
  host = null;
  vi.useRealTimers();
});

function run(overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: "run-1",
    agent: "meta_ads",
    startedAt: new Date("2026-12-10T14:00:00-03:00"),
    finishedAt: new Date("2026-12-10T14:01:00-03:00"),
    status: "ok",
    trigger: "manual",
    accountsRead: 1,
    alertsOpened: 1,
    error: null,
    ...overrides,
  };
}

function request(overrides: Partial<AgentRunRequestWithRun> = {}): AgentRunRequestWithRun {
  return {
    id: "pedido-1",
    agent: "meta_ads",
    requestedBy: "user-1",
    requestedAt: new Date("2026-12-10T14:05:00-03:00"),
    status: "pending",
    runId: null,
    run: null,
    ...overrides,
  };
}

const PROPS = { alerts: [], lastRun: null, onBack: () => undefined, onOpenClient: () => undefined, onOpenAccount: () => undefined };

async function render(props: Record<string, unknown>) {
  await act(async () => {
    root!.render(createElement(AgentAlertsView, { ...PROPS, ...props } as never));
  });
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...host!.querySelectorAll("button")].find((button) => (button.textContent || "").trim() === text);
}

function isDisabled(button: HTMLButtonElement): boolean {
  return button.disabled || button.getAttribute("aria-disabled") === "true";
}

describe("Verificar agora (D4)", () => {
  it("shows the button and the result only for admins", async () => {
    await render({
      lastRun: run(),
      isAdmin: false,
      runRequest: request({ status: "done", runId: "run-1", run: run({ alertsOpened: 2 }) }),
    });
    expect(buttonByText("Verificar agora")).toBeUndefined();
    expect(host!.textContent).not.toContain("Rodada concluída");

    await render({
      lastRun: run(),
      isAdmin: true,
      runRequest: request({ status: "done", runId: "run-1", run: run({ alertsOpened: 1 }) }),
    });
    expect(buttonByText("Verificar agora")).toBeTruthy();
    expect(host!.textContent).toContain("Rodada concluída: 1 aviso novo");

    await render({
      lastRun: run(),
      isAdmin: true,
      runRequest: request({ status: "done", runId: "run-1", run: run({ alertsOpened: 0 }) }),
    });
    expect(host!.textContent).toContain("Rodada concluída, sem avisos novos");
  });

  it("says the request is waiting for the worker instead of spinning forever", async () => {
    await render({
      isAdmin: true,
      runRequest: request({ status: "pending", requestedAt: new Date("2026-12-10T14:05:00-03:00") }),
    });
    const pending = buttonByText("Rodando…");
    expect(pending).toBeTruthy();
    expect(isDisabled(pending!)).toBe(true);
    expect(host!.textContent).toContain("Pedido enviado às 14:05. Aguardando o worker rodar.");
    pending!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(hoisted.requestAgentRunAction).not.toHaveBeenCalled();
  });

  it("sends the request when the admin clicks and shows the pending state", async () => {
    hoisted.requestAgentRunAction.mockResolvedValue({
      ok: true as const,
      data: request({ id: "pedido-novo", requestedAt: new Date("2026-12-10T14:10:00-03:00") }),
    });
    await render({ isAdmin: true, runRequest: null });
    await act(async () => {
      buttonByText("Verificar agora")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(hoisted.requestAgentRunAction).toHaveBeenCalledTimes(1);
    expect(host!.textContent).toContain("Pedido enviado às 14:10. Aguardando o worker rodar.");
    expect(buttonByText("Rodando…")).toBeTruthy();
  });

  it("polls while the request is live, shows the result, refreshes the view and stops", async () => {
    vi.useFakeTimers();
    const finished = vi.fn();
    const live = request({
      status: "running",
      runId: "run-2",
      run: run({
        id: "run-2",
        status: "running",
        startedAt: new Date("2026-12-10T14:06:00-03:00"),
        finishedAt: null,
        alertsOpened: 0,
      }),
    });
    const done = request({
      status: "done",
      runId: "run-2",
      run: run({
        id: "run-2",
        status: "ok",
        startedAt: new Date("2026-12-10T14:06:00-03:00"),
        finishedAt: new Date("2026-12-10T14:07:00-03:00"),
        alertsOpened: 1,
      }),
    });
    hoisted.getAgentRunRequestAction
      .mockResolvedValueOnce({ ok: true as const, data: live })
      .mockResolvedValue({ ok: true as const, data: done });

    await render({ isAdmin: true, runRequest: request({ status: "pending" }), onRunFinished: finished });
    expect(host!.textContent).toContain("Aguardando o worker rodar.");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(host!.textContent).toContain("Rodada em andamento desde 14:06.");
    expect(finished).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(host!.textContent).toContain("Rodada concluída: 1 aviso novo");
    expect(finished).toHaveBeenCalledTimes(1);
    expect(buttonByText("Verificar agora")).toBeTruthy();
    expect(isDisabled(buttonByText("Verificar agora")!)).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(hoisted.getAgentRunRequestAction).toHaveBeenCalledTimes(2);
  });

  it("shows the failure with the run error and frees the button", async () => {
    await render({
      isAdmin: true,
      runRequest: request({
        status: "failed",
        runId: "run-3",
        run: run({ id: "run-3", status: "failed", error: "Chave da Nekt não configurada." }),
      }),
    });
    expect(host!.textContent).toContain("Falha na rodada: Chave da Nekt não configurada.");
    expect(isDisabled(buttonByText("Verificar agora")!)).toBe(false);
  });

  it("trusts the linked run when it already ended before the worker updated the request row", async () => {
    await render({
      isAdmin: true,
      runRequest: request({
        status: "running",
        runId: "run-4",
        run: run({ id: "run-4", status: "failed", error: "Rodada travada há mais de 30 minutos." }),
      }),
    });
    expect(host!.textContent).toContain("Falha na rodada: Rodada travada há mais de 30 minutos.");
    expect(buttonByText("Verificar agora")).toBeTruthy();
    expect(hoisted.getAgentRunRequestAction).not.toHaveBeenCalled();
  });
});
