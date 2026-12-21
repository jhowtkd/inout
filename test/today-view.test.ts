// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { TodayView } from "@/app/_components/workspace/TodayView";
import type { TodayCounts, TodayOverview } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function counts(values: Partial<TodayCounts> = {}): TodayCounts {
  return { upToWeek: 0, upToMonth: 0, older: 0, overdue: 0, dueByWeekEnd: 0, alerts: 0, criticalAlerts: 0, ...values };
}

const OVERVIEW: TodayOverview = {
  today: "2026-12-18",
  isAgencyWide: true,
  totals: counts({ upToWeek: 9, upToMonth: 23, older: 96, overdue: 128, dueByWeekEnd: 6, alerts: 2, criticalAlerts: 1 }),
  clients: [
    {
      ...counts({ upToWeek: 4, upToMonth: 9, older: 28, overdue: 41, dueByWeekEnd: 2 }),
      clientId: "a",
      clientName: "Cliente A",
      clientSlug: "cliente-a",
    },
  ],
  others: { ...counts({ upToWeek: 5, upToMonth: 14, older: 68, overdue: 87, dueByWeekEnd: 4 }), clientCount: 9 },
  withoutClient: counts({ alerts: 2, criticalAlerts: 1 }),
  recent: [{ id: "t1", code: "IN-2041", title: "Enviar relatório", clientName: "Cliente A", dueAt: new Date("2026-12-17T15:00:00Z") }],
};

describe("TodayView", () => {
  const originalMatchMedia = window.matchMedia;
  let host: HTMLElement;
  let root: Root;
  // Inner width left by both side panels at 1280x720 in audit #78 (N-01).
  let containerWidth: number | null = null;

  class FakeResizeObserver {
    constructor(private callback: ResizeObserverCallback) {}
    observe() {
      if (containerWidth !== null) this.callback([{ contentRect: { width: containerWidth } } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    unobserve() {}
    disconnect() {}
  }
  const handlers = { onOpenOverdue: vi.fn(), onOpenTask: vi.fn() };

  function viewport(phone: boolean) {
    window.matchMedia = ((query: string) => ({
      matches: phone && query.includes("767"),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
  }

  async function render(overview: TodayOverview, phone = false) {
    viewport(phone);
    await act(async () => root.render(createElement(TodayView, { overview, ...handlers })));
  }

  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((element) => (element.textContent ?? "").includes(text));
  const click = async (text: string) => {
    const found = button(text);
    expect(found, text).toBeDefined();
    await act(async () => found!.click());
  };

  beforeEach(() => {
    containerWidth = null;
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    window.matchMedia = originalMatchMedia;
    delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    vi.clearAllMocks();
  });

  it("shows the total, the three ages and the table by client on the desktop", async () => {
    await render(OVERVIEW);
    const text = host.textContent ?? "";
    for (const value of ["128", "tarefas atrasadas", "na agência toda, contando subtarefas", "há até 7 dias", "de 8 a 30 dias", "há mais de 30 dias"]) {
      expect(text).toContain(value);
    }
    expect([...host.querySelectorAll("thead th")].map((cell) => cell.textContent)).toEqual([
      "Cliente",
      "até 7 d",
      "8–30 d",
      "+30 d",
      "Atrasadas",
      "Até dom.",
      "Alertas",
    ]);
    const lines = [...host.querySelectorAll("tbody tr")].map((row) => row.textContent);
    // Name, the three ages, overdue, due until Sunday and alerts, one cell after the other.
    expect(lines).toEqual(["Cliente A4928412—", "Outros 9 clientes51468874—", "Sem cliente000002"]);
    expect(host.querySelector("tfoot")?.textContent).toBe("Total9239612862");

    await click("Cliente A");
    await click("Outros 9 clientes");
    await click("Ver todas");
    await click("Ver as 9");
    for (const age of ["há até 7 dias", "de 8 a 30 dias", "há mais de 30 dias"]) {
      const card = host.querySelector<HTMLElement>(`[aria-label$="${age}: abrir a lista de atrasadas"]`);
      expect(card, age).not.toBeNull();
      await act(async () => card!.click());
    }
    expect(handlers.onOpenOverdue.mock.calls.map(([target]) => target)).toEqual([
      { slice: "todas", clientSlug: "cliente-a" },
      { slice: "todas", otherClients: true },
      { slice: "todas" },
      { slice: "ate7" },
      { slice: "ate7" },
      { slice: "8a30" },
      { slice: "mais30" },
    ]);
    expect(text).toContain("Cliente A · venceu 17/12 · IN-2041");
    await click("IN-2041");
    expect(handlers.onOpenTask).toHaveBeenCalledWith("IN-2041");
  });

  it("lists the clients instead of the table when both panels squeeze the container to 597 px", async () => {
    containerWidth = 597;
    await render(OVERVIEW);
    expect(host.querySelector("table")).toBeNull();
    const text = host.textContent ?? "";
    expect(text).toContain("128 tarefas atrasadas");
    expect(text).toContain("Cliente A");
    expect(text).toContain("41 atrasadas");
    expect(text).toContain("2 alertas");
    expect(text).toContain("Outros 9 clientes");
    expect(text).toContain("Sem cliente");
    await click("Cliente A");
    expect(handlers.onOpenOverdue).toHaveBeenCalledWith({ slice: "todas", clientSlug: "cliente-a" });
  });

  it("keeps the table when the container fits it", async () => {
    containerWidth = 900;
    await render(OVERVIEW);
    expect(host.querySelector("table")).not.toBeNull();
  });

  it("lists the clients instead of the table on the phone", async () => {
    await render({ ...OVERVIEW, isAgencyWide: false }, true);
    expect(host.querySelector("table")).toBeNull();
    const text = host.textContent ?? "";
    expect(text).toContain("atribuídas a você");
    expect(text).toContain("Atrasadas por cliente");
    expect(text).toContain("4 nos últimos 7 dias · 2 até domingo");
    expect(text).toContain("Nunca rodou");
    await click("Cliente A");
    expect(handlers.onOpenOverdue).toHaveBeenCalledWith({ slice: "todas", clientSlug: "cliente-a" });
  });

  it.each([false, true])("says every number together with its metric (#123, phone: %s)", async (phone) => {
    await render(OVERVIEW, phone);
    const headings = () => [...host.querySelectorAll("h2")].map((heading) => heading.textContent);
    expect(headings()[0]).toBe("128 tarefas atrasadas");
    for (const heading of headings()) expect(heading).toMatch(/\p{L}/u);

    // The card button says the number and the metric; the visible copy must not be read again on its own.
    const card = host.querySelector('[aria-label="9 há até 7 dias: abrir a lista de atrasadas"]');
    expect(card?.parentElement?.querySelector('[aria-hidden="true"]')?.textContent).toBe("9há até 7 dias");

    // On the phone the number sits outside the row's button, so the button itself has to say it.
    if (phone) expect(button("Cliente A")?.textContent).toBe("Cliente A41 atrasadas · 4 nos últimos 7 dias · 2 até domingo");

    // A text node with only the space is dropped from the accessible name: it must lead the words.
    const total = host.querySelector("h2")!;
    expect([...total.childNodes].map((node) => node.textContent)).toEqual(["128", " tarefas atrasadas"]);

    await render({ ...OVERVIEW, totals: counts({ upToWeek: 1, overdue: 1 }) }, phone);
    expect(headings()[0]).toBe("1 tarefa atrasada");
    await render({ ...OVERVIEW, totals: counts() }, phone);
    expect(headings()[0]).toBe("0 tarefas atrasadas");
    expect(host.querySelector('[aria-label="0 há até 7 dias: abrir a lista de atrasadas"]')).not.toBeNull();
  });

  it("says so when there is nothing late", async () => {
    await render({ ...OVERVIEW, totals: counts(), clients: [], others: null, withoutClient: null, recent: [] });
    const text = host.textContent ?? "";
    expect(text).toContain("Nada atrasado, nada vencendo até domingo e nenhum alerta aberto.");
    expect(text).toContain("Nada atrasou nos últimos 7 dias.");
    expect(button("Ver todas")).toBeUndefined();
    expect(host.querySelector("table")).toBeNull();
  });
});
