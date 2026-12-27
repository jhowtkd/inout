// @vitest-environment happy-dom
// "Clientes" (#177): the words of the screen, what the agent says beside it, and where each row and number leads.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const actions = vi.hoisted(() => ({ setClientArchivedAction: vi.fn() }));
vi.mock("@/app/actions", () => actions);

import { clientsNotice } from "@/app/_components/workspace/agentNotice";
import {
  clientInitials,
  clientsSentence,
  countSentence,
  findClients,
  openTasksLabel,
  startReason,
} from "@/app/_components/workspace/clientsCopy";
import { ClientsView } from "@/app/_components/workspace/ClientsView";
import { Providers } from "@/app/providers";
import type { AgentAlertListItem, ClientListRow, ClientToStart, ClientWaiting, ClientsOverview } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A fixed Friday.
const TODAY = "2026-12-18";
const noon = (day: string) => new Date(`${day}T15:00:00Z`);
const slugOf = (name: string) => name.toLowerCase().replace(/\s+/g, "-");

const alert = (id: string): AgentAlertListItem => ({
  id,
  agent: "meta_ads",
  kind: "no_spend_active",
  severity: "critical",
  state: "open",
  title: "Conta ativa sem gasto recente",
  detail: "Sem gasto.",
  metrics: {},
  dataAsOf: "2026-12-17",
  dedupeKey: id,
  clientId: "girassol",
  adAccountId: `conta-${id}`,
  createdTaskId: null,
  acknowledgedBy: null,
  createdAt: noon("2026-12-10"),
  updatedAt: noon("2026-12-10"),
  lastNotifiedAt: noon("2026-12-10"),
  clientName: "Clínica Girassol",
  clientSlug: "clínica-girassol",
  accountName: `Conta ${id}`,
  createdTaskCode: null,
});
const start = (clientName: string, reason: ClientToStart["reason"]): ClientToStart => ({
  clientId: slugOf(clientName),
  clientName,
  clientSlug: slugOf(clientName),
  reason,
});
const waiting = (clientName: string, taskCount: number, day: string): ClientWaiting => ({
  clientId: slugOf(clientName),
  clientName,
  clientSlug: slugOf(clientName),
  taskCount,
  oldestDue: noon(day),
});
const row = (name: string, openTasks: number | null = 2, archivedAt: Date | null = null): ClientListRow => ({
  id: slugOf(name),
  name,
  slug: slugOf(name),
  openTasks,
  archivedAt,
});

const girassol = start("Clínica Girassol", { kind: "alert", alerts: [alert("a"), alert("b")] });
const padaria = start("Padaria Três Trigos", { kind: "due_soon", title: "Vitrine de verão", dueAt: noon("2026-12-24") });
const academia = start("Academia Passo Firme", { kind: "urgent_late", title: "Página de matrículas", dueAt: noon("2026-12-15") });
const escola = waiting("Escola Monte Azul", 3, "2026-11-02");
const otica = waiting("Ótica Farol", 1, "2026-11-14");

const FULL: ClientsOverview = {
  today: TODAY,
  isAgencyWide: true,
  start: [girassol, padaria, academia],
  waiting: [escola, otica],
  mostWaiting: [waiting("Clínica Girassol", 18, "2026-11-01"), escola, otica],
  waitingTasks: 31,
  clients: [
    row("Academia Passo Firme"),
    row("Clínica Girassol", 1),
    row("Escola Monte Azul", 0),
    row("Ótica Farol"),
    row("Padaria Três Trigos"),
    row("Café Encerrado", null, noon("2026-11-03")),
  ],
};
const EMPTY: ClientsOverview = {
  today: TODAY,
  isAgencyWide: true,
  start: [],
  waiting: [],
  mostWaiting: [],
  waitingTasks: 0,
  clients: [],
};

describe("words of Clientes", () => {
  it.each<[string, Partial<ClientsOverview>, string]>([
    ["three to begin with", {}, "São 5. Comece por estes três."],
    ["two", { start: [girassol, padaria] }, "São 5. Comece por estes dois."],
    ["one", { start: [girassol] }, "São 5. Comece por este."],
    ["none", { start: [] }, "São 5. Nenhum pede atenção agora."],
    ["a single client", { start: [girassol], clients: [row("Clínica Girassol")] }, "É um só. Ele pede atenção."],
    ["no client", { start: [], clients: [] }, "Nenhum cliente cadastrado ainda."],
    ["only archived ones", { start: [], clients: [FULL.clients[5]] }, "Nenhum cliente ativo: todos estão arquivados."],
  ])("says how many and where to begin: %s", (_, overrides, sentence) => {
    expect(clientsSentence({ ...FULL, ...overrides })).toBe(sentence);
  });

  it("says why each one is there", () => {
    expect(startReason(girassol.reason, TODAY)).toBe("Duas contas sem gasto");
    expect(startReason(academia.reason, TODAY)).toBe("Página de matrículas é urgente e atrasou");
    const due = (day: string) => startReason({ kind: "due_soon", title: "Vitrine", dueAt: noon(day) }, TODAY);
    expect(due("2026-12-18")).toBe("Vitrine vence hoje");
    expect(due("2026-12-19")).toBe("Vitrine vence amanhã");
    expect(due("2026-12-20")).toBe("Vitrine vence no domingo");
    expect(due("2026-12-24")).toBe("Vitrine vence na quinta");
    expect(due("2026-12-25")).toBe("Vitrine vence em 25 dez");
  });

  it("takes two letters of the name, without the connectors", () => {
    expect(["Clínica Girassol", "Escola Monte Azul", "Ótica", "Casa da Praia", "De", "3 Irmãos", ""].map(clientInitials)).toEqual([
      "CG",
      "EA",
      "Ó",
      "CP",
      "D",
      "3I",
      "",
    ]);
  });

  it("counts open tasks, the agency's or the person's", () => {
    expect([0, 1, 4].map((count) => openTasksLabel(count, true))).toEqual(["Nenhuma tarefa aberta", "1 tarefa aberta", "4 tarefas abertas"]);
    expect([0, 1, 4].map((count) => openTasksLabel(count, false))).toEqual(["Nenhuma tarefa sua", "1 tarefa sua", "4 tarefas suas"]);
  });

  it("says how many the list shows, the archived ones apart", () => {
    expect(countSentence(18, 2, false)).toBe("18 ativos e 2 arquivados");
    expect(countSentence(1, 1, false)).toBe("1 ativo e 1 arquivado");
    expect(countSentence(3, 0, false)).toBe("3 clientes");
    expect(countSentence(0, 1, false)).toBe("1 cliente arquivado");
    expect(countSentence(1, 0, true)).toBe("1 cliente encontrado");
    expect(countSentence(1, 1, true)).toBe("2 clientes encontrados");
  });

  it("finds a client without accents or case, archived ones too", () => {
    const names = (text: string) => findClients(FULL.clients, text).map(({ name }) => name);
    expect(names("  OTICA ")).toEqual(["Ótica Farol"]);
    expect(names("cafe")).toEqual(["Café Encerrado"]);
    expect(names("")).toHaveLength(6);
    expect(names("nada")).toEqual([]);
  });
});

describe("what the agent says beside Clientes", () => {
  it("sums the clients that hold most of what waits", () => {
    expect(clientsNotice(FULL)).toEqual({
      text: "Clínica Girassol, Escola Monte Azul e Ótica Farol somam 22 das 31 tarefas atrasadas que esperam resposta.",
    });
  });
  it("does not compare a sum with itself", () => {
    expect(clientsNotice({ ...FULL, mostWaiting: [escola, otica], waitingTasks: 4 })?.text).toBe(
      "Escola Monte Azul e Ótica Farol somam 4 tarefas atrasadas que esperam resposta. São os únicos clientes nessa situação.",
    );
    expect(clientsNotice({ ...FULL, mostWaiting: [otica], waitingTasks: 1 })?.text).toBe(
      "Ótica Farol tem 1 tarefa atrasada que espera resposta. É o único cliente nessa situação.",
    );
  });
  it("is quiet when nobody holds anything", () => {
    expect(clientsNotice(EMPTY)).toBeNull();
  });
});

describe("ClientsView", () => {
  let host: HTMLElement;
  let root: Root;
  const calls = { onOpenClient: vi.fn(), onOpenTasks: vi.fn(), onOpenAlert: vi.fn(), onOpenWaiting: vi.fn(), onCreateClient: vi.fn() };

  beforeEach(() => {
    for (const call of [...Object.values(calls), actions.setClientArchivedAction]) call.mockReset();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  const show = (overview: ClientsOverview) =>
    act(async () => root.render(createElement(Providers, null, createElement(ClientsView, { overview, ...calls }))));
  const region = (name: string) => host.querySelector<HTMLElement>(`[aria-label="${name}"]`);
  const nameOf = (button: Element) => button.getAttribute("aria-label") ?? button.textContent?.trim() ?? "";
  const button = (name: string) => {
    const found = [...host.querySelectorAll<HTMLElement>("button, a")].find((candidate) => nameOf(candidate) === name);
    if (!found) throw new Error(`button not found: ${name}`);
    return found;
  };
  const click = (element: HTMLElement) => act(async () => element.click());
  const rows = (within: string) => [...(region(within)?.querySelectorAll("li") ?? [])];
  const type = (text: string) =>
    act(async () => {
      const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("shows where to begin, with one main action", async () => {
    await show(FULL);
    expect(rows("Por onde começar").map((item) => item.textContent)).toEqual([
      expect.stringContaining("Duas contas sem gasto"),
      expect.stringContaining("Vitrine de verão vence na quinta"),
      expect.stringContaining("Página de matrículas é urgente e atrasou"),
    ]);
    expect(rows("Por onde começar")[1].textContent).toContain("24 dez");
    expect(rows("Por onde começar")[0].querySelector(".inout-row-open")).toBeNull();
    expect(rows("Por onde começar")[1].querySelector(".inout-row-open")).not.toBeNull();
    expect(rows("Por onde começar")[2].querySelector(".inout-row-open")).not.toBeNull();
    await click(button("Ver alertas: Clínica Girassol"));
    expect(calls.onOpenAlert).toHaveBeenCalledExactlyOnceWith((FULL.start[0].reason as { alerts: unknown[] }).alerts[0]);
    expect(calls.onOpenClient).not.toHaveBeenCalled();
  });

  it("opens the client by its row", async () => {
    await show(FULL);
    for (const [index, { clientSlug }] of FULL.start.entries()) {
      await click(rows("Por onde começar")[index].querySelector("button")!);
      expect(calls.onOpenClient).toHaveBeenLastCalledWith(clientSlug);
    }
    await click(rows("Esperando resposta do cliente")[0].querySelector("button")!);
    expect(calls.onOpenClient).toHaveBeenLastCalledWith(escola.clientSlug);
    expect(calls.onOpenWaiting).not.toHaveBeenCalled();
  });

  it("offers the tasks when the first one has no alert", async () => {
    await show({ ...FULL, start: [academia] });
    await click(button("Ver tarefas: Academia Passo Firme"));
    expect(calls.onOpenTasks).toHaveBeenCalledExactlyOnceWith(academia.clientSlug);
    expect(calls.onOpenClient).not.toHaveBeenCalled();
  });

  it("opens exactly the list each number counts", async () => {
    await show(FULL);
    expect(rows("Esperando resposta do cliente")[0].textContent).toContain("Prazo mais antigo: 2\u00a0nov");
    await click(button("3 tarefas atrasadas com o cliente, Escola Monte Azul"));
    expect(calls.onOpenWaiting).toHaveBeenLastCalledWith(escola.clientSlug);
    await click(button("1 tarefa atrasada com o cliente, Ótica Farol"));
    expect(calls.onOpenWaiting).toHaveBeenLastCalledWith(otica.clientSlug);
    await click(button("Ver as 31 tarefas atrasadas com o cliente"));
    expect(calls.onOpenWaiting).toHaveBeenLastCalledWith();
    expect(calls.onOpenClient).not.toHaveBeenCalled();
  });

  it("keeps every client a click away, archived ones apart", async () => {
    await show(FULL);
    expect(region("Clientes ativos")).toBeNull();
    const toggle = button("Ver todos");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await click(toggle);
    expect(rows("Clientes ativos")).toHaveLength(5);
    expect(rows("Clientes ativos")[2].textContent).toContain("Nenhuma tarefa aberta");
    expect(rows("Clientes arquivados")).toHaveLength(1);
    expect(rows("Clientes arquivados")[0].textContent).toContain("Arquivado em 3\u00a0nov");
    // What is not counted does not pass for zero
    expect(rows("Clientes arquivados")[0].textContent).not.toContain("tarefa");
    await click(rows("Clientes ativos")[1].querySelector("button")!);
    expect(calls.onOpenClient).toHaveBeenLastCalledWith("clínica-girassol");
    expect(button("Fechar lista").getAttribute("aria-expanded")).toBe("true");
    await click(button("Fechar lista"));
    expect(region("Clientes ativos")).toBeNull();
  });

  it("searches by name and says how many it found", async () => {
    await show(FULL);
    await type("otica");
    expect(rows("Clientes ativos").map((item) => item.textContent)).toEqual([expect.stringContaining("Ótica Farol")]);
    expect(host.textContent).toContain("1 cliente encontrado");
    await type("cafe");
    expect(region("Clientes ativos")).toBeNull();
    expect(rows("Clientes arquivados")).toHaveLength(1);
    await type("zzz");
    expect(host.textContent).toContain("Nenhum cliente com “zzz” no nome.");
    await type("");
    expect(region("Clientes arquivados")).toBeNull();
  });

  it("brings an archived client back and keeps the keyboard in the list", async () => {
    actions.setClientArchivedAction.mockResolvedValue({ ok: true, data: {} });
    await show(FULL);
    await click(button("Ver todos"));
    await click(button("Reativar Café Encerrado"));
    expect(actions.setClientArchivedAction).toHaveBeenCalledExactlyOnceWith("café-encerrado", false);
    expect(document.activeElement).toBe(region("Todos os clientes"));
  });

  it("tells a member that the list is everyone's and the numbers are theirs", async () => {
    await show({ ...FULL, isAgencyWide: false });
    await click(button("Ver todos"));
    expect(host.textContent).toContain("A lista tem todos; a contagem é das suas tarefas abertas.");
    expect(rows("Clientes ativos")[1].textContent).toContain("1 tarefa sua");
  });

  it("explains and offers to create without any client", async () => {
    await show(EMPTY);
    expect(host.textContent).toContain("Cadastre o primeiro cliente");
    expect(host.querySelector('input[type="search"]')).toBeNull();
    await click(button("Cadastrar cliente"));
    expect(calls.onCreateClient).toHaveBeenCalledOnce();
  });

  it("starts with the list open when the blocks have nothing, as with only archived clients", async () => {
    await show({ ...EMPTY, clients: [FULL.clients[5]] });
    expect(region("Por onde começar")).toBeNull();
    expect(region("Esperando resposta do cliente")).toBeNull();
    expect(rows("Clientes arquivados")).toHaveLength(1);
  });
});
