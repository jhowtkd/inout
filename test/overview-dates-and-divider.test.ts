// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/app/actions", () => ({
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({
    ok: true as const,
    data: { alert: null, task: { code: "IN-101" } },
  })),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
}));
vi.mock("@/app/assistant-actions", () => ({ quotaAction: vi.fn(), newChatAction: vi.fn() }));

import { toAgentDayKey } from "@/agent/calendar";
import { formatDayKeyBR, formatDayKeyShort } from "@/app/_components/workspace/dates";
import { CompanionPanel } from "@/app/_components/workspace/CompanionPanel";
import { useAssistant } from "@/app/_components/workspace/useAssistant";
import { instructions, summaryInstructions } from "@/assistant/loop";
import { simpleOverview, type OverviewPacket } from "@/assistant/overview-packet";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Daily summary date anchoring and chat date dividers", () => {
  let container: HTMLElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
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
    vi.clearAllMocks();
  });

  it("rolls over day key at midnight in America/Sao_Paulo and formats short/BR dates", () => {
    expect(toAgentDayKey(new Date("2026-12-17T02:59:59Z"))).toBe("2026-12-16");
    expect(toAgentDayKey(new Date("2026-12-17T03:00:00Z"))).toBe("2026-12-17");
    expect(formatDayKeyShort("2026-12-17")).toBe("17/12");
    expect(formatDayKeyBR("2026-12-17")).toBe("17/12/2026");
  });

  it("anchors simpleOverview and summaryInstructions to the exact day without calling past dates Hoje", () => {
    const packet: OverviewPacket = {
      today: "2026-12-17",
      sunday: "2026-12-20",
      overdue: {
        total: 1,
        items: [{ client: "Cliente Aurora", code: "IN-401", title: "Revisar campanha", due: "2026-12-14" }],
      },
      thisWeek: {
        total: 1,
        items: [{ client: "Cliente Brisa", code: "IN-402", title: "Subir criativos", due: "2026-12-18" }],
      },
      alerts: { total: 0, items: [] },
      month: "2026-12",
      through: "2026-12-16",
      currency: "BRL",
      spending: { total: 0, items: [] },
      attention: { total: 0, items: [] },
    };

    const text = simpleOverview(packet);
    expect(text).toContain("17/12/2026");
    expect(text).toContain("America/Sao_Paulo");
    expect(text).toContain("- 14/12 · Cliente Aurora");
    expect(text).not.toContain("2026-12-14");
    expect(text).not.toMatch(/Hoje,\s*14\/12/);

    expect(summaryInstructions).toContain('"today"');
    expect(summaryInstructions).toContain("America/Sao_Paulo");
    expect(summaryInstructions).toContain("DD/MM");
    expect(summaryInstructions).toContain('Nunca chame outra data de "Hoje"');
  });

  it("writes the year of dates outside the current one and says how a list was cut", () => {
    const empty = { total: 0, items: [] };
    const late = (due: string, code: string) => ({ client: "Cliente Aurora", code, title: "Revisar campanha", due });
    const text = simpleOverview({
      today: "2027-01-21",
      sunday: "2027-01-24",
      overdue: { total: 9, items: [late("2027-01-20", "IN-2"), late("2026-11-21", "IN-1")] },
      thisWeek: empty,
      alerts: empty,
      month: "2027-01",
      through: "2027-01-20",
      currency: "BRL",
      spending: empty,
      attention: empty,
    });
    expect(text).toContain("# Atrasadas (9; as 2 mais recentes)");
    // Saved by the previous version, oldest first: it must not be called the latest misses.
    const saved = simpleOverview({
      today: "2027-01-21",
      sunday: "2027-01-24",
      overdue: { total: 9, items: [late("2026-11-21", "IN-1"), late("2027-01-20", "IN-2")] },
      thisWeek: empty,
      alerts: empty,
      month: "2027-01",
      through: "2027-01-20",
      currency: "BRL",
      spending: empty,
      attention: empty,
    });
    expect(saved).toContain("# Atrasadas (2 de 9)");
    expect(text).toContain("- 20/01 · Cliente Aurora");
    expect(text).toContain("- 21/11/26 · Cliente Aurora");
    expect(summaryInstructions).toContain("DD/MM/AA");
    expect(instructions).toContain("DD/MM/AA");
    expect(instructions).toContain("no máximo 5 itens por lista");
    expect(instructions).toContain("contagem total");
  });

  it("groups consecutive chat turns under date dividers and omits dividers when createdAt is absent", async () => {
    function Harness({
      turns,
    }: {
      turns: Array<{ question: string; answer: string | null; error: string | null; createdAt?: Date | string }>;
    }) {
      const assistant = useAssistant({ id: "chat-1", turns }, { client: null, front: null });
      return createElement(CompanionPanel, {
        assistant,
        lastRun: null,
        today: "2026-12-17",
      });
    }

    await act(async () => {
      root!.render(
        createElement(Harness, {
          key: "with-dates",
          turns: [
            { question: "Pergunta 1", answer: "Resposta 1", error: null, createdAt: "2026-12-14T13:00:00.000Z" },
            { question: "Pergunta 2", answer: "Resposta 2", error: null, createdAt: "2026-12-14T18:00:00.000Z" },
            { question: "Pergunta 3", answer: "Resposta 3", error: null, createdAt: "2026-12-17T14:00:00.000Z" },
          ],
        }),
      );
    });

    const text = container!.textContent ?? "";
    expect(text.match(/14\/12\/2026/g)).toHaveLength(1);
    expect(text).toContain("Hoje, 17/12");

    await act(async () => {
      root!.render(
        createElement(Harness, {
          key: "without-dates",
          turns: [{ question: "Sem data", answer: "Sem divisor", error: null }],
        }),
      );
    });
    expect(container!.textContent).toContain("Sem data");
    expect(container!.textContent).not.toContain("14/12/2026");
    expect(container!.textContent).not.toContain("Hoje, 17/12");
  });
});
