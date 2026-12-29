// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const hoisted = vi.hoisted(() => ({
  quotaAction: vi.fn(),
  newChatAction: vi.fn(),
  listDeadlineWarningsAction: vi.fn(async () => ({
    ok: true as const,
    data: { warnings: [], total: 0, hasMore: false },
  })),
}));

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/app/assistant-actions", () => ({
  quotaAction: hoisted.quotaAction,
  newChatAction: hoisted.newChatAction,
}));
vi.mock("@/app/actions", () => ({
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({
    ok: true as const,
    data: { alert: null, task: { code: "IN-101" } },
  })),
  listDeadlineWarningsAction: hoisted.listDeadlineWarningsAction,
}));

import { Button } from "@astryxdesign/core/Button";
import { CompanionPanel } from "@/app/_components/workspace/CompanionPanel";
import { WORD_REVEAL_MS } from "@/app/_components/workspace/RevealingMarkdown";
import { useAssistant } from "@/app/_components/workspace/useAssistant";
import type { AskResult } from "@/app/api/assistant/ask/route";
import type { AssistantQuota, ChatTurn } from "@/assistant/history";
import type { AgentRun } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TODAY = "2026-12-17";
const originalMatchMedia = window.matchMedia;
let reducedMotion = false;
let container: HTMLElement | null = null;
let root: Root | null = null;
const fetchMock = vi.fn<typeof fetch>();

function pendingReply() {
  const pending = Promise.withResolvers<AskResult>();
  fetchMock.mockReturnValueOnce(pending.promise.then(result => Response.json(result)));
  return pending;
}

function installMatchMedia() {
  window.matchMedia = ((query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)" ? reducedMotion : false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

function run(overrides: Partial<AgentRun> = {}): AgentRun {
  const startedAt = new Date(Date.now() - 10 * 60 * 1000);
  return {
    id: "rodada-1",
    agent: "meta_ads",
    startedAt,
    finishedAt: startedAt,
    status: "ok",
    trigger: "scheduled",
    accountsRead: 1,
    alertsOpened: 0,
    error: null,
    ...overrides,
  };
}

function ChatPanel({
  lastRun = null,
  lastRunReadAt,
  turns = [],
  initialQuota = { limit: 30, remaining: 26, resetAt: null },
  onOpenTask,
  notice = null,
}: {
  lastRun?: AgentRun | null;
  lastRunReadAt?: Date;
  turns?: ChatTurn[];
  initialQuota?: AssistantQuota | null;
  onOpenTask?: (code: string) => void;
  notice?: { text: string; action?: { label: string; view: "alerts" | "director"; alertId?: string } } | null;
}) {
  const [quota, setQuota] = useState<AssistantQuota | null>(initialQuota);
  const assistant = useAssistant(
    { id: "chat-1", turns },
    { client: null, front: null },
    { quota, onQuota: setQuota },
  );
  return createElement(CompanionPanel, {
    assistant,
    lastRun,
    lastRunReadAt,
    today: TODAY,
    onOpenTask,
    notice,
  });
}

function taskLink(scope: ParentNode, code: string): HTMLElement | undefined {
  return [...scope.querySelectorAll<HTMLElement>("a, button")].find(
    (el) => (el.getAttribute("aria-label") ?? el.textContent ?? "").includes(code),
  );
}

async function render(element: ReactElement) {
  await act(async () => {
    root!.render(element);
  });
}

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function button(scope: ParentNode, label: string): HTMLButtonElement {
  const found = [...scope.querySelectorAll("button")].find((el) => (el.textContent ?? "").trim() === label);
  expect(found, `botão "${label}"`).toBeDefined();
  return found as HTMLButtonElement;
}

async function click(scope: ParentNode, label: string) {
  await act(async () => {
    button(scope, label).dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
}

function liveRegion(): HTMLElement | null {
  return container!.querySelector<HTMLElement>('[role="status"][aria-atomic="true"]');
}

function hasText(value: string): boolean {
  return (container!.textContent ?? "").replaceAll("\u00a0", " ").includes(value);
}

describe("CompanionPanel assistant states (Etapa 9)", () => {
  beforeEach(() => {
    reducedMotion = false;
    installMatchMedia();
    hoisted.quotaAction.mockReset();
    hoisted.newChatAction.mockReset();
    hoisted.listDeadlineWarningsAction.mockClear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      const mounted = root;
      await act(async () => mounted.unmount());
      root = null;
    }
    container?.remove();
    container = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.matchMedia = originalMatchMedia;
    vi.clearAllMocks();
  });

  it("speaks in the singular for the last question", async () => {
    await render(createElement(ChatPanel, { initialQuota: { limit: 30, remaining: 1, resetAt: null } }));
    expect(hasText("Resta 1 de 30 perguntas nesta hora. Cada uma volta 1 h depois de usada.")).toBe(true);
  });

  it.each([
    // Saturday: Friday's round is the latest one there should be.
    ["2026-12-19T15:00:00Z", "2026-12-18T11:31:00Z", "Última rodada: sex 18/12, 08:31", true, false],
    // Monday before 08:30: still the schedule, not a delay.
    ["2026-12-21T10:00:00Z", "2026-12-18T11:31:00Z", "Última rodada: sex 18/12, 08:31", true, false],
    ["2026-12-17T15:00:00Z", "2026-12-17T11:31:00Z", "Última rodada: qui 17/12, 08:31", false, false],
    // A worker stopped for weeks must not look fine; another year is written out.
    ["2027-01-20T15:00:00Z", "2026-12-18T11:31:00Z", "Última rodada: sex 18/12/26, 08:31", false, true],
  ])("says when the last round ran (%s)", async (now, ran, label, offDays, late) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    await render(createElement(ChatPanel, { lastRun: run({ startedAt: new Date(ran), finishedAt: new Date(ran) }) }));
    expect(hasText(label)).toBe(true);
    expect(hasText("Agendada para dias úteis às 8h30")).toBe(offDays);
    expect(hasText("· atrasada")).toBe(late);
    expect(hasText("Online")).toBe(false);
  });

  it("does not call a round late because the tab stayed open past the next slot", async () => {
    vi.useFakeTimers();
    // Monday 08:45 in the browser; the page was read at 08:15, when Friday's round was the latest.
    vi.setSystemTime(new Date("2026-12-21T11:45:00Z"));
    const friday = new Date("2026-12-18T11:31:00Z");
    await render(createElement(ChatPanel, {
      lastRun: run({ startedAt: friday, finishedAt: friday }),
      lastRunReadAt: new Date("2026-12-21T11:15:00Z"),
    }));
    expect(hasText("Última rodada: sex 18/12, 08:31")).toBe(true);
    expect(hasText("· atrasada")).toBe(false);
  });

  it("says that the last round failed", async () => {
    await render(createElement(ChatPanel, { lastRun: run({ status: "failed" }) }));
    expect(hasText("Última rodada falhou")).toBe(true);
  });

  it("reveals a new reply after it arrives, updates the quota and never calls the model again", async () => {
    vi.useFakeTimers();
    const waiting = pendingReply();
    await render(createElement(ChatPanel, { initialQuota: { limit: 30, remaining: 6, resetAt: null } }));
    expect(hasText("perguntas nesta hora")).toBe(false);

    await click(container!, "O que vence esta semana?");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      question: "O que vence esta semana?",
      screen: { client: null, front: null },
      id: "chat-1",
    });
    // N-06: discrete visible text from submit until the first chunk, not a bare animation.
    expect(hasText("Preparando resposta…")).toBe(true);
    expect((container!.textContent ?? "").match(/Preparando resposta…/g)).toHaveLength(1);
    expect(container!.querySelectorAll(".inout-thinking-dots-dot")).toHaveLength(3);
    expect(hasText("Pensando…")).toBe(false);

    await act(async () => {
      waiting.resolve({
        id: "chat-1",
        answer: "Resposta nova aqui",
        error: null,
        quota: { limit: 30, remaining: 5, resetAt: null },
      });
    });
    expect(hasText("Preparando resposta…")).toBe(false);
    expect(hasText("Restam 5 de 30 perguntas nesta hora. Cada uma volta 1 h depois de usada.")).toBe(true);

    const live = liveRegion();
    expect(live).not.toBeNull();
    expect(live!.textContent).toContain("Resposta nova aqui");
    const visual = live!.querySelector('[aria-hidden="true"]');
    expect(visual).not.toBeNull();
    expect((visual!.textContent ?? "").trim()).toBe("");

    await tick(WORD_REVEAL_MS);
    expect((liveRegion()!.querySelector('[aria-hidden="true"]')!.textContent ?? "").trim()).toBe("Resposta");
    await tick(WORD_REVEAL_MS);
    await tick(WORD_REVEAL_MS);
    expect(liveRegion()!.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(liveRegion()!.textContent).toContain("Resposta nova aqui");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps persisted history static and outside live regions", async () => {
    await render(
      createElement(ChatPanel, {
        turns: [{ question: "Pergunta antiga", answer: "Resposta antiga", error: null }],
      }),
    );
    expect(hasText("Resposta antiga")).toBe(true);
    expect((container!.textContent ?? "").match(/Resposta antiga/g)).toHaveLength(1);
    expect(liveRegion()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the screen recado apart from an old conversation, with the day in the open", async () => {
    await render(
      createElement(ChatPanel, {
        notice: { text: "Cliente Exemplo tem o maior gasto de dezembro.", action: { label: "Definir verbas", view: "director" } },
        turns: [
          {
            question: "Cadê Campanha de verão?",
            answer: "Não encontrei tarefas com o título 'Campanha de verão'.",
            error: null,
            createdAt: new Date("2026-12-14T15:00:00Z"),
          },
        ],
      }),
    );
    expect(hasText("Nesta tela")).toBe(true);
    expect(hasText("Cliente Exemplo tem o maior gasto de dezembro.")).toBe(true);
    expect(hasText("Conversa")).toBe(true);
    expect(hasText("14/12/2026")).toBe(true);
    expect(container!.querySelector(".inout-agent-notice")).not.toBeNull();
    expect(container!.querySelector(".inout-agent-history")).not.toBeNull();
    expect(container!.querySelector(".inout-agent-composer")).not.toBeNull();
  });

  it("names the send arrow for a screen reader", async () => {
    // With a conversation there are no starter buttons in the composer, only the send arrow.
    await render(createElement(ChatPanel, {
      turns: [{ question: "Olá", answer: "Olá!", error: null, createdAt: new Date() }],
    }));
    const buttons = container!.querySelectorAll(".inout-agent-composer button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0].getAttribute("aria-label")).toMatch(/^(Enviar|Send)$/);
  });

  it("shows the reply in full immediately with prefers-reduced-motion", async () => {
    reducedMotion = true;
    vi.useFakeTimers();
    const waiting = pendingReply();
    await render(createElement(ChatPanel, {}));
    await click(container!, "Tem algum alerta aberto?");
    await act(async () => {
      waiting.resolve({
        id: "chat-1",
        answer: "Resposta inteira já",
        error: null,
        quota: { limit: 30, remaining: 25, resetAt: null },
      });
    });
    const live = liveRegion();
    expect(live).not.toBeNull();
    expect(live!.textContent).toContain("Resposta inteira já");
    expect(live!.querySelector('[aria-hidden="true"]')).toBeNull();
    const replyHtml = live!.innerHTML;
    await tick(WORD_REVEAL_MS * 5);
    expect(liveRegion()!.innerHTML).toBe(replyHtml);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the last answer readable and checks the server before reopening the composer", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T12:00:00Z"));
    fetchMock.mockResolvedValueOnce(Response.json({
      id: "chat-1",
      answer: "Última resposta",
      error: null,
      quota: { limit: 30, remaining: 0, resetAt: "2026-12-17T12:00:45Z" },
    }));
    // Another tab spent the first slot. Only the second one is still free.
    hoisted.quotaAction
      .mockResolvedValueOnce({ limit: 30, remaining: 0, resetAt: "2026-12-17T12:01:30Z" })
      .mockResolvedValueOnce({ limit: 30, remaining: 1, resetAt: null });
    await render(createElement(ChatPanel, { initialQuota: { limit: 30, remaining: 1, resetAt: null } }));
    await click(container!, "Tem algum alerta aberto?");
    expect(liveRegion()?.textContent).toContain("Última resposta");
    expect(hasText("Cota da hora esgotada")).toBe(true);
    expect(container!.querySelector(".inout-agent-composer")).toBeNull();
    await tick(44_999);
    expect(hoisted.quotaAction).not.toHaveBeenCalled();
    await tick(1);
    expect(hoisted.quotaAction).toHaveBeenCalledTimes(1);
    expect(container!.querySelector(".inout-agent-composer")).toBeNull();
    await tick(45_000);
    expect(hasText("Resta 1 de 30")).toBe(true);
    expect(container!.querySelector(".inout-agent-composer")).not.toBeNull();
    expect(hasText("Última resposta")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps a rejected draft, retries the quota read and clears the stale limit error", async () => {
    vi.useFakeTimers();
    const question = "Tem algum alerta aberto?";
    const limitError = "Limite de 30 perguntas por hora. Tente mais tarde.";
    fetchMock.mockResolvedValueOnce(Response.json({
      error: limitError,
      quota: { limit: 30, remaining: 0, resetAt: new Date(Date.now() + 1_000).toISOString() },
    }, { status: 429 }));
    hoisted.quotaAction.mockRejectedValueOnce(new Error("Sem rede"))
      .mockResolvedValueOnce({ limit: 30, remaining: 1, resetAt: null });
    await render(createElement(ChatPanel, {}));
    await click(container!, question);
    await tick(1_000);
    expect(hasText("Cota da hora esgotada")).toBe(true);
    await tick(30_000);
    expect(hasText(limitError)).toBe(false);
    expect(container!.querySelector('[contenteditable="true"]')?.textContent).toContain(question);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the exhausted quota with the time to release, hides the composer and updates the countdown", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T12:00:00Z"));
    await render(
      createElement(ChatPanel, {
        key: "exhausted",
        initialQuota: { limit: 30, remaining: 0, resetAt: "2026-12-17T12:12:00Z" },
      }),
    );
    expect(hasText("Cota da hora esgotada")).toBe(true);
    expect(hasText("Restam 0 de 30 perguntas nesta hora. Cada uma volta 1 h depois de usada. A tela Hoje e os alertas seguem funcionando.")).toBe(true);
    expect(hasText("Próxima pergunta liberada em 12 min")).toBe(true);
    expect(container!.querySelector("textarea, input, [contenteditable='true']")).toBeNull();
    expect(hasText("O que vence esta semana?")).toBe(false);

    await tick(60_000);
    expect(hasText("Próxima pergunta liberada em 11 min")).toBe(true);
    expect(hasText("Próxima pergunta liberada em 12 min")).toBe(false);

    await render(
      createElement(ChatPanel, {
        key: "no-reset",
        initialQuota: { limit: 30, remaining: 0, resetAt: null },
      }),
    );
    expect(hasText("Próxima pergunta liberada em até 1 hora")).toBe(true);
  });

  it("explains where the numbers are when the assistant is not configured", async () => {
    await render(createElement(CompanionPanel, { lastRun: null, today: TODAY }));
    expect(hasText("Assistente não configurado")).toBe(true);
    expect(hasText("A conversa fica desligada. Os números do dia estão na tela Hoje.")).toBe(true);
    expect(container!.querySelector("textarea, input, [contenteditable='true']")).toBeNull();
    expect(hasText("O que vence esta semana?")).toBe(false);
  });

  it("opens the first conversation with a short note that the agent only reads, and the suggestions", async () => {
    await render(createElement(ChatPanel, {}));
    expect(hasText("Pergunte sobre tarefas, clientes, alertas e verbas. O agente só lê: não altera nada.")).toBe(true);
    expect(hasText("O que vence esta semana?")).toBe(true);
    expect(hasText("Nova conversa")).toBe(false);
    expect(hasText("Resumo do dia")).toBe(false);

    await render(createElement(ChatPanel, { key: "talking", turns: [{ question: "Oi", answer: "Olá", error: null }] }));
    expect(hasText("O agente só lê")).toBe(false);
    expect(hasText("Nova conversa")).toBe(true);
  });

  it("suggested questions are sm Buttons on desktop, not a Token with a 20px inner button (F-18)", async () => {
    const refHost = document.createElement("div");
    document.body.appendChild(refHost);
    const refRoot = createRoot(refHost);
    await act(async () => {
      refRoot.render(createElement(Button, { size: "sm", variant: "secondary", label: "Ref" }));
    });
    const smClass = refHost.querySelector("button")?.className;
    await act(async () => refRoot.unmount());
    refHost.remove();

    await render(createElement(ChatPanel, {}));
    for (const question of ["O que vence esta semana?", "Quais tarefas minhas estão atrasadas?", "Tem algum alerta aberto?"]) {
      expect(button(container!, question).className).toBe(smClass);
    }
  });

  it("turns plain-text task codes into links, ignoring inline code, existing links and invalid codes (UX-28)", async () => {
    const onOpenTask = vi.fn();
    await render(
      createElement(ChatPanel, {
        onOpenTask,
        turns: [{
          question: "O que está atrasado?",
          answer: "Abra IN-123, veja `IN-456`, [IN-789](https://exemplo.com) e IN-1234567890.",
          error: null,
        }],
      }),
    );
    const link = taskLink(container!, "IN-123");
    expect(link, "link para IN-123").toBeDefined();
    expect(link!.getAttribute("aria-label") ?? "").toContain("IN-123");
    expect(taskLink(container!, "IN-456")).toBeUndefined();
    expect(taskLink(container!, "IN-789")).toBeUndefined();
    expect(taskLink(container!, "IN-1234567890")).toBeUndefined();

    await act(async () => {
      link!.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(onOpenTask).toHaveBeenCalledTimes(1);
    expect(onOpenTask).toHaveBeenCalledWith("IN-123");
    // The conversation stays put behind the panel it opens.
    expect(hasText("O que está atrasado?")).toBe(true);
    expect(hasText("Abra IN-123")).toBe(true);
  });

  it("clears the waiting text when the request fails (N-06)", async () => {
    vi.useFakeTimers();
    const waiting = pendingReply();
    await render(createElement(ChatPanel, {}));
    await click(container!, "Tem algum alerta aberto?");
    expect(hasText("Preparando resposta…")).toBe(true);

    await act(async () => {
      waiting.reject(new Error("sem rede"));
    });
    expect(hasText("Preparando resposta…")).toBe(false);
    expect(hasText("Não consegui conectar. Atualize a página e tente de novo.")).toBe(true);
  });

  it("keeps the waiting text through a four-second wait until the first chunk (N-06)", async () => {
    vi.useFakeTimers();
    const waiting = pendingReply();
    await render(createElement(ChatPanel, {}));
    await click(container!, "O que vence esta semana?");
    await tick(4000);
    expect(hasText("Preparando resposta…")).toBe(true);

    await act(async () => {
      waiting.resolve({
        id: "chat-1",
        answer: "Resposta depois de quatro segundos",
        error: null,
        quota: { limit: 30, remaining: 25, resetAt: null },
      });
    });
    expect(hasText("Preparando resposta…")).toBe(false);
    expect(liveRegion()?.textContent).toContain("Resposta depois de quatro segundos");
  });

  it("waits again on a retry after a failed question (N-06)", async () => {
    vi.useFakeTimers();
    const waiting = pendingReply();
    await render(createElement(ChatPanel, {}));
    await click(container!, "Tem algum alerta aberto?");
    await act(async () => {
      waiting.reject(new Error("sem rede"));
    });
    expect(hasText("Preparando resposta…")).toBe(false);
    expect(hasText("Não consegui conectar. Atualize a página e tente de novo.")).toBe(true);

    const retry = pendingReply();
    await click(container!, "Tem algum alerta aberto?");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(hasText("Preparando resposta…")).toBe(true);

    await act(async () => {
      retry.resolve({
        id: "chat-1",
        answer: "Segunda tentativa respondeu",
        error: null,
        quota: { limit: 30, remaining: 24, resetAt: null },
      });
    });
    expect(hasText("Preparando resposta…")).toBe(false);
    expect(liveRegion()?.textContent).toContain("Segunda tentativa respondeu");
  });

  it("pulses the status dot while a question is pending", async () => {
    reducedMotion = true;
    // Away from the 08:30 slot, where a round from ten minutes ago would count as late.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-21T15:00:00Z"));
    const waiting = pendingReply();
    await render(createElement(ChatPanel, { lastRun: run(), turns: [] }));
    const dot = () => container!.querySelector<HTMLElement>('[role="img"][aria-label="Última rodada concluída"]');
    expect(dot()).not.toBeNull();
    const idleClasses = [...dot()!.classList].sort();
    expect(idleClasses.length).toBeGreaterThan(0);

    await click(container!, "O que vence esta semana?");
    const pendingDot = dot()!;
    expect(pendingDot.classList.length).toBeGreaterThan(idleClasses.length);
    expect(idleClasses.every((name) => pendingDot.classList.contains(name))).toBe(true);

    await act(async () => {
      waiting.resolve({
        id: "chat-1",
        answer: "Pronto",
        error: null,
        quota: { limit: 30, remaining: 25, resetAt: null },
      });
    });
    expect([...dot()!.classList].sort()).toEqual(idleClasses);
  });

});
