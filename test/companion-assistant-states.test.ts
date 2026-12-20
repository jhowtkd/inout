// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const hoisted = vi.hoisted(() => ({
  askAction: vi.fn(),
  newChatAction: vi.fn(),
  listDeadlineWarningsAction: vi.fn(async () => ({
    ok: true as const,
    data: { warnings: [], total: 0, hasMore: false },
  })),
}));

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/app/assistant-actions", () => ({
  askAction: hoisted.askAction,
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

import { CompanionPanel } from "@/app/_components/workspace/CompanionPanel";
import { WORD_REVEAL_MS } from "@/app/_components/workspace/RevealingMarkdown";
import { useAssistant } from "@/app/_components/workspace/useAssistant";
import { useOverview } from "@/app/_components/workspace/useOverview";
import type { askAction } from "@/app/assistant-actions";
import type { AssistantQuota, ChatTurn } from "@/assistant/history";
import type { AgentRun, CompanionSummary } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SUMMARY: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };
const TODAY = "2026-12-17";
const originalMatchMedia = window.matchMedia;
let reducedMotion = false;
let container: HTMLElement | null = null;
let root: Root | null = null;
let fetchMock: ReturnType<typeof vi.fn>;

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

function overviewState(partial: Partial<ReturnType<typeof useOverview>> = {}): ReturnType<typeof useOverview> {
  return {
    snapshot: null,
    busy: false,
    error: null,
    refresh: vi.fn(async () => {}),
    retry: vi.fn(async () => {}),
    ...partial,
  };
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

function SummaryPanel({ overview }: { overview: ReturnType<typeof useOverview> }) {
  return createElement(CompanionPanel, {
    overview,
    summary: SUMMARY,
    alerts: [],
    lastRun: null,
    today: TODAY,
    onOpenClient: () => undefined,
  });
}

function ChatPanel({
  lastRun = null,
  lastRunReadAt,
  turns = [],
  initialQuota = { limit: 30, remaining: 26, resetAt: null },
}: {
  lastRun?: AgentRun | null;
  lastRunReadAt?: Date;
  turns?: ChatTurn[];
  initialQuota?: AssistantQuota | null;
}) {
  const [quota, setQuota] = useState<AssistantQuota | null>(initialQuota);
  const assistant = useAssistant(
    { id: "chat-1", turns },
    { client: null, front: null },
    { quota, onQuota: setQuota },
  );
  return createElement(CompanionPanel, {
    assistant,
    summary: SUMMARY,
    alerts: [],
    lastRun,
    lastRunReadAt,
    today: TODAY,
    onOpenClient: () => undefined,
  });
}

function LivePanel() {
  const [quota, setQuota] = useState<AssistantQuota | null>(null);
  const assistant = useAssistant(
    { id: "chat-1", turns: [] },
    { client: null, front: null },
    { quota, onQuota: setQuota },
  );
  const overview = useOverview(TODAY, true, true, true, setQuota);
  return createElement(CompanionPanel, {
    overview,
    assistant,
    summary: SUMMARY,
    alerts: [],
    lastRun: null,
    today: TODAY,
    onOpenClient: () => undefined,
  });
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

async function settle(ms = 20) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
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
    hoisted.askAction.mockReset();
    hoisted.newChatAction.mockReset();
    hoisted.listDeadlineWarningsAction.mockClear();
    fetchMock = vi.fn();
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

  it("says that refreshing the summary spends a question", async () => {
    await render(createElement(SummaryPanel, { overview: overviewState() }));
    expect(hasText("Atualizar usa 1 das 30 perguntas por hora.")).toBe(true);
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

  it("keeps counting the age of the last round on the quiet card, without calling it late", async () => {
    vi.useFakeTimers();
    // Thursday 08:45 in São Paulo, 14 minutes after the round.
    vi.setSystemTime(new Date("2026-12-17T11:45:00Z"));
    const ran = new Date("2026-12-17T11:31:00Z");
    await render(createElement(CompanionPanel, {
      summary: SUMMARY,
      alerts: [],
      lastRun: run({ startedAt: ran, finishedAt: ran }),
      lastRunReadAt: new Date(),
      today: TODAY,
      onOpenClient: () => undefined,
    }));
    expect(hasText("Última rodada há 14 min, sem avisos novos.")).toBe(true);
    await tick(5 * 60 * 60 * 1000);
    expect(hasText("Última rodada há 5 h, sem avisos novos.")).toBe(true);
    expect(hasText("Rodada atrasada")).toBe(false);
  });

  it("says that the last round failed", async () => {
    await render(createElement(ChatPanel, { lastRun: run({ status: "failed" }) }));
    expect(hasText("Última rodada falhou")).toBe(true);
  });

  it("reveals the summary word by word after it arrives and keeps the full text in the live region", async () => {
    vi.useFakeTimers();
    const overview = overviewState({
      snapshot: { answer: "Alpha beta gamma delta", generatedAt: new Date("2026-12-17T12:00:00Z") },
    });
    await render(createElement(SummaryPanel, { overview }));

    let live = liveRegion();
    expect(live).not.toBeNull();
    expect(live!.getAttribute("aria-live")).toBe("polite");
    expect(live!.getAttribute("aria-atomic")).toBe("true");
    expect(live!.textContent).toContain("Alpha beta gamma delta");
    let visual = live!.querySelector('[aria-hidden="true"]');
    expect(visual).not.toBeNull();
    expect((visual!.textContent ?? "").trim()).toBe("");
    expect(hoisted.askAction).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    await tick(WORD_REVEAL_MS);
    live = liveRegion();
    visual = live!.querySelector('[aria-hidden="true"]');
    expect((visual!.textContent ?? "").trim()).toBe("Alpha");
    expect(live!.textContent).toContain("Alpha beta gamma delta");

    await tick(WORD_REVEAL_MS);
    visual = liveRegion()!.querySelector('[aria-hidden="true"]');
    expect((visual!.textContent ?? "").trim()).toBe("Alpha beta");

    await tick(WORD_REVEAL_MS);
    await tick(WORD_REVEAL_MS);
    live = liveRegion();
    expect(live!.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(live!.textContent).toContain("Alpha beta gamma delta");
    expect((live!.textContent ?? "").match(/Alpha/g)).toHaveLength(1);
    expect(hoisted.askAction).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reveals a new reply after it arrives, updates the quota and never calls the model again", async () => {
    vi.useFakeTimers();
    const waiting = Promise.withResolvers<Awaited<ReturnType<typeof askAction>>>();
    hoisted.askAction.mockReturnValueOnce(waiting.promise);
    await render(createElement(ChatPanel, { initialQuota: { limit: 30, remaining: 6, resetAt: null } }));
    expect(hasText("perguntas nesta hora")).toBe(false);

    await click(container!, "O que vence esta semana?");
    expect(hoisted.askAction).toHaveBeenCalledTimes(1);
    expect(hoisted.askAction).toHaveBeenCalledWith({
      question: "O que vence esta semana?",
      screen: { client: null, front: null },
      id: "chat-1",
    });
    const thinking = container!.querySelector<HTMLElement>('[role="img"][aria-label="Três pontos pulsando"]');
    expect(thinking).not.toBeNull();
    expect(thinking!.querySelectorAll(".inout-thinking-dots-dot")).toHaveLength(3);
    expect(hasText("Pensando…")).toBe(false);

    await act(async () => {
      waiting.resolve({
        id: "chat-1",
        answer: "Resposta nova aqui",
        error: null,
        quota: { limit: 30, remaining: 5, resetAt: null },
      });
    });
    expect(container!.querySelector('[role="img"][aria-label="Três pontos pulsando"]')).toBeNull();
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
    expect(hoisted.askAction).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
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
    expect(hoisted.askAction).not.toHaveBeenCalled();
  });

  it("shows summary and reply in full immediately with prefers-reduced-motion", async () => {
    reducedMotion = true;
    vi.useFakeTimers();
    await render(
      createElement(SummaryPanel, {
        overview: overviewState({
          snapshot: { answer: "Alpha beta gamma", generatedAt: new Date("2026-12-17T12:00:00Z") },
        }),
      }),
    );
    let live = liveRegion();
    expect(live).not.toBeNull();
    expect(live!.textContent).toContain("Alpha beta gamma");
    expect(live!.querySelector('[aria-hidden="true"]')).toBeNull();
    const summaryHtml = live!.innerHTML;
    await tick(WORD_REVEAL_MS * 4);
    expect(liveRegion()!.innerHTML).toBe(summaryHtml);

    const waiting = Promise.withResolvers<Awaited<ReturnType<typeof askAction>>>();
    hoisted.askAction.mockReturnValueOnce(waiting.promise);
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
    live = liveRegion();
    expect(live).not.toBeNull();
    expect(live!.textContent).toContain("Resposta inteira já");
    expect(live!.querySelector('[aria-hidden="true"]')).toBeNull();
    const replyHtml = live!.innerHTML;
    await tick(WORD_REVEAL_MS * 5);
    expect(liveRegion()!.innerHTML).toBe(replyHtml);
    expect(fetchMock).not.toHaveBeenCalled();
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
    expect(hasText("Restam 0 de 30 perguntas nesta hora. Cada uma volta 1 h depois de usada. O resumo salvo e os avisos seguem funcionando.")).toBe(true);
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

  it("explains that the fixed summary remains when the assistant is not configured", async () => {
    reducedMotion = true;
    await render(
      createElement(SummaryPanel, {
        overview: overviewState({
          snapshot: { answer: "Resumo fixo", generatedAt: new Date("2026-12-17T12:00:00Z") },
        }),
      }),
    );
    expect(hasText("Assistente não configurado")).toBe(true);
    expect(
      hasText("O resumo do dia continua disponível, em texto fixo e sem IA. A conversa fica desligada."),
    ).toBe(true);
    expect(hasText("Resumo fixo")).toBe(true);
    expect(container!.querySelector("textarea, input, [contenteditable='true']")).toBeNull();
    expect(hasText("O que vence esta semana?")).toBe(false);
  });

  it("pulses the online dot while a question is pending or the summary is refreshing", async () => {
    reducedMotion = true;
    // Away from the 08:30 slot, where a round from ten minutes ago would count as late.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-21T15:00:00Z"));
    const waiting = Promise.withResolvers<Awaited<ReturnType<typeof askAction>>>();
    hoisted.askAction.mockReturnValueOnce(waiting.promise);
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

    await render(
      createElement(CompanionPanel, {
        overview: overviewState({ busy: true }),
        summary: SUMMARY,
        alerts: [],
        lastRun: run(),
        today: TODAY,
        onOpenClient: () => undefined,
      }),
    );
    const busyDot = dot()!;
    expect(busyDot.classList.length).toBeGreaterThan(idleClasses.length);
    expect(idleClasses.every((name) => busyDot.classList.contains(name))).toBe(true);
  });

  it("retries the failed load without refresh, retries a failed refresh with refresh and applies the 429 quota", async () => {
    const resetAt = new Date(Date.now() + 10 * 60_000).toISOString();
    let calls = 0;
    fetchMock.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) throw new TypeError("offline");
      if (calls === 2) return Response.json({ overview: null });
      if (calls === 3) {
        return Response.json(
          {
            error: "Limite de 30 perguntas por hora. Tente mais tarde.",
            quota: { limit: 30, remaining: 0, resetAt },
          },
          { status: 429 },
        );
      }
      return Response.json({ overview: null });
    });

    await render(createElement(LivePanel, {}));
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/assistant/overview");
    expect(hasText("Não consegui carregar o resumo. Tente de novo.")).toBe(true);

    await click(container!, "Tentar de novo");
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toBe("/api/assistant/overview");
    expect(hasText("Não consegui carregar o resumo. Tente de novo.")).toBe(false);

    await click(container!, "Atualizar");
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[2][0])).toBe("/api/assistant/overview?refresh=1");
    expect(hasText("Limite de 30 perguntas por hora. Tente mais tarde.")).toBe(true);
    expect(hasText("Cota da hora esgotada")).toBe(true);
    expect(hasText("Restam 0 de 30 perguntas nesta hora. Cada uma volta 1 h depois de usada. O resumo salvo e os avisos seguem funcionando.")).toBe(true);
    expect(hasText("Próxima pergunta liberada em 10 min")).toBe(true);
    expect(container!.querySelector("textarea, input, [contenteditable='true']")).toBeNull();

    await click(container!, "Tentar de novo");
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(String(fetchMock.mock.calls[3][0])).toBe("/api/assistant/overview?refresh=1");
    expect(hasText("Limite de 30 perguntas por hora. Tente mais tarde.")).toBe(false);
    expect(hasText("Cota da hora esgotada")).toBe(true);
  });

  it("keeps the saved summary readable when Atualizar finds the quota spent elsewhere", async () => {
    reducedMotion = true;
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("?refresh=1")
        ? Response.json(
            { error: "Limite de 30 perguntas por hora. Tente mais tarde.", quota: { limit: 30, remaining: 0, resetAt: null } },
            { status: 429 },
          )
        : Response.json({ overview: { answer: "Resumo salvo", generatedAt: "2026-12-17T12:00:00.000Z" } }),
    );
    await render(createElement(LivePanel, {}));
    await settle();
    await click(container!, "Atualizar");
    await settle();
    expect(hasText("Cota da hora esgotada")).toBe(true);
    expect(hasText("Resumo salvo")).toBe(true);
    // happy-dom measures nothing: what keeps the text in view is the error sharing its scrolling box,
    // which starts below the header with "Atualizar".
    let shared = button(container!, "Tentar de novo").parentElement!;
    while (!shared.textContent!.includes("Resumo salvo")) shared = shared.parentElement!;
    expect(shared.textContent).not.toContain("Atualizar");
  });
});
