// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

const hoisted = vi.hoisted(() => ({
  acknowledgeAlertAction: vi.fn(async () => ({ ok: true as const, data: null })),
  createCorrectiveTaskAction: vi.fn(async () => ({
    ok: true as const,
    data: { alert: null, task: { code: "IN-101" } },
  })),
  listAgentAlertsAction: vi.fn(
    async (): Promise<{ ok: boolean; data?: unknown[]; error?: string }> => ({ ok: true, data: [] }),
  ),
}));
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
  createAdAccountAction: vi.fn(async () => ({ ok: true as const, data: null })),
  updateAdAccountAction: vi.fn(async () => ({ ok: true as const, data: null })),
  setAdAccountActiveAction: vi.fn(async () => ({ ok: true as const, data: null })),
  acknowledgeAlertAction: hoisted.acknowledgeAlertAction,
  createCorrectiveTaskAction: hoisted.createCorrectiveTaskAction,
  listAgentAlertsAction: hoisted.listAgentAlertsAction,
  listTaskGroupAction: vi.fn(async () => ({ ok: true as const, data: { tasks: [], hasMore: false } })),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
  getTaskAction: vi.fn(async () => ({ ok: false as const, error: "not mocked", fieldErrors: {} })),
}));

import { formatMonthKey, monthKeyOf, nextMonthKey, toAgentDayKey } from "@/agent";
import { createAdAccountAction, updateAdAccountAction } from "@/app/actions";
import { AdAccountsDialog } from "@/app/_components/workspace/AdAccountsDialog";
import { AgentAlertsView } from "@/app/_components/workspace/AgentAlertsView";
import { DirectorSummary } from "@/app/_components/workspace/DirectorSummary";
import { AppSideNav } from "@/app/_components/workspace/AppSideNav";
import { useAssistant } from "@/app/_components/workspace/useAssistant";
import { useOverview } from "@/app/_components/workspace/useOverview";
import { askAction, newChatAction } from "@/app/assistant-actions";
vi.mock("@/app/assistant-actions", () => ({ askAction: vi.fn(), newChatAction: vi.fn() }));
import { CompanionPanel } from "@/app/_components/workspace/CompanionPanel";
import { lastSlotBefore } from "@/agent/schedule";
import type { AuthUser } from "@/auth/users";
import type { AdAccountWithBudgets, AgentAlertListItem, AgentRun, ClientSummary, CompanionSummary, DirectorAccountRow, DirectorSummaryData } from "@/data/types";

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

const SUMMARY: CompanionSummary = { openTaskCount: 2, warnings: [], warningCount: 0 };

function alert(overrides: Partial<AgentAlertListItem> = {}): AgentAlertListItem {
  return {
    id: "alerta-1",
    agent: "meta_ads",
    clientId: "cliente-1",
    adAccountId: "conta-1",
    kind: "overspend_month",
    severity: "critical",
    state: "open",
    title: "Gasto de dezembro acima da verba",
    detail: "A conta Aurora gastou R$ 600,00. Fonte: Meta Ads, dados até 9 de dez.",
    metrics: {},
    dataAsOf: "2026-12-09",
    dedupeKey: "conta-1:overspend_month:2026-12",
    lastNotifiedAt: new Date("2026-12-10T12:00:00.000Z"),
    createdTaskId: null,
    acknowledgedBy: null,
    createdAt: new Date("2026-12-10T12:00:00.000Z"),
    updatedAt: new Date("2026-12-10T12:00:00.000Z"),
    clientName: "Padaria Aurora",
    clientSlug: "padaria-aurora",
    accountName: "Aurora · Meta Principal",
    ...overrides,
  };
}

function adAccount(overrides: Partial<AdAccountWithBudgets> = {}): AdAccountWithBudgets {
  return {
    id: "conta-1",
    clientId: "cliente-1",
    platform: "meta",
    externalAccountId: "123456789012345",
    name: "Conta principal",
    nektSourceSlug: "facebook-ads-AbC1",
    monthlyBudgetCents: null,
    paceTolerancePct: 10,
    paceMinDiffCents: 20000,
    isPrepaid: false,
    active: true,
    createdAt: new Date("2026-12-01T12:00:00.000Z"),
    updatedAt: new Date("2026-12-01T12:00:00.000Z"),
    budgets: [],
    ...overrides,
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
    alertsOpened: 1,
    error: null,
    ...overrides,
  };
}

/** A successful run covering the latest slot (never in the future). */
function freshRun(overrides: Partial<AgentRun> = {}): AgentRun {
  const now = new Date();
  return run({ startedAt: new Date(Math.min(now.getTime(), lastSlotBefore(now).getTime() + 60_000)), ...overrides });
}

/** A successful run older than the latest slot. */
function staleRun(overrides: Partial<AgentRun> = {}): AgentRun {
  return run({ startedAt: new Date(lastSlotBefore(new Date()).getTime() - 24 * 3600_000), ...overrides });
}

function client(overrides: Partial<ClientSummary> = {}): ClientSummary {
  return {
    id: "cliente-1",
    name: "Padaria Aurora",
    slug: "padaria-aurora",
    channel: "meta_ads",
    healthStatus: "ok",
    slaTargetMinutes: null,
    archivedAt: null,
    createdAt: new Date("2026-12-01T12:00:00.000Z"),
    updatedAt: new Date("2026-12-01T12:00:00.000Z"),
    openTaskCount: 2,
    totalTaskCount: 3,
    connectedAdAccountCount: 0,
    ...overrides,
  };
}

const USER: AuthUser = { id: "user-1", email: "equipe@agencia.example.test", name: "Equipe", avatarUrl: null, role: "member" };

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  vi.clearAllMocks();
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  host?.remove();
  root = null;
  host = null;
});

/** Types into the field with this label (React listens to the native value setter and the input event). */
async function typeInto(label: string, value: string) {
  const field = [...host!.querySelectorAll("input")].find(
    (input) => input.labels?.[0]?.textContent?.startsWith(label) || input.getAttribute("aria-label") === label,
  );
  expect(field, `campo "${label}"`).toBeDefined();
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(field, value);
    field!.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

function click(label: string) {
  const button = [...host!.querySelectorAll("button")].find((element) => element.textContent === label);
  expect(button, `botão "${label}"`).toBeDefined();
  button!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

describe("DirectorSummary", () => {
  const title = "Nenhuma conta de anúncio conectada";
  const description = "Cadastre as contas em cada cliente para o agente conferir o gasto.";
  const note = "Dados até ontem. O dia de hoje chega parcial e nunca entra na avaliação.";

  function directorAccount(overrides: Partial<DirectorAccountRow> = {}): DirectorAccountRow {
    return {
      accountId: "conta-1",
      accountName: "Aurora · Meta Principal",
      clientId: "cliente-1",
      clientName: "Padaria Aurora",
      clientSlug: "padaria-aurora",
      platform: "meta",
      spendCents: 1_475_600,
      asOf: "2026-12-17",
      budgetCents: 2_100_000,
      expectedCents: 1_151_613,
      paceTolerancePct: 10,
      paceMinDiffCents: 20_000,
      ...overrides,
    };
  }

  function directorData(accounts: DirectorAccountRow[], overrides: Partial<DirectorSummaryData> = {}): DirectorSummaryData {
    return { month: "2026-12", through: "2026-12-17", elapsedDays: 17, monthDays: 31, accounts, ...overrides };
  }

  function render(clients: ClientSummary[], data?: DirectorSummaryData, alerts: AgentAlertListItem[] = []) {
    return renderToStaticMarkup(
      createElement(DirectorSummary, { clients, director: data, alerts, onBack: vi.fn() }),
    ).replaceAll("\u00a0", " ");
  }

  it("renders the accounts table with spend, budget, pace mark, situation and the yesterday note", () => {
    const html = render(
      [client({ connectedAdAccountCount: 1 })],
      directorData([
        directorAccount(),
        directorAccount({
          accountId: "conta-2",
          accountName: "Nautilus · Meta",
          clientId: "cliente-2",
          clientName: "Escola Nautilus",
          clientSlug: "escola-nautilus",
          spendCents: null,
          asOf: null,
          budgetCents: null,
          expectedCents: null,
        }),
      ]),
      [alert({ kind: "overspend_month", adAccountId: "conta-1", metrics: { overCents: 324_000 } })],
    );
    for (const value of [
      "Contas de anúncio em dezembro de 2026",
      "Gasto até 17/12",
      "Verba mensal",
      "Ritmo (marca: esperado)",
      "Situação",
      "Padaria Aurora",
      "Aurora · Meta Principal",
      "R$ 14.756,00",
      "R$ 21.000,00",
      "R$ 3.240,00 acima",
      "Escola Nautilus",
      "Sem dados",
      "Verba a definir",
      "Esperado até 17/12: R$ 11.516,13",
      "Total",
      note,
    ]) {
      expect(html).toContain(value);
    }
    expect(html).toContain('aria-valuenow="1475600"');
    expect(html).toContain('aria-valuemax="2100000"');
    // Pace bars carry the growth animation hook from the motion stage.
    expect(html).toContain("inout-pace-bar");
  });

  it("does not turn missing spend or budget into zero in rows or totals", () => {
    const html = render(
      [client({ connectedAdAccountCount: 1 })],
      directorData([
        directorAccount({ accountId: "conta-1", spendCents: 500_000, budgetCents: 1_000_000, expectedCents: 548_387 }),
        directorAccount({
          accountId: "conta-2",
          clientName: "Clínica Horizonte",
          clientSlug: "clinica-horizonte",
          spendCents: null,
          asOf: null,
          budgetCents: null,
          expectedCents: null,
        }),
      ]),
    );
    expect(html).toContain("R$ 5.000,00");
    expect(html).toContain("R$ 10.000,00");
    expect(html).toContain("50% da verba, 55% do mês");
    expect(html).toContain("Sem dados");
    expect(html).not.toContain("R$ 0,00");
  });

  it("shows an explicit empty state without a zero total when there are no active accounts", () => {
    const html = render([client({ connectedAdAccountCount: 1 })], directorData([]));
    expect(html).toContain("Nenhuma conta de anúncio ativa para acompanhar neste mês.");
    expect(html).not.toContain("Total");
    expect(html).not.toContain("R$ 0,00");
    expect(html).toContain(note);
  });

  it("hides the notice in a mixed list and shows it when no client has a connected account", () => {
    const mixed = render([
      client(),
      client({ id: "cliente-2", channel: "google_ads", connectedAdAccountCount: 1 }),
      client({ id: "cliente-3", channel: "both", connectedAdAccountCount: 3 }),
    ]);
    expect(mixed).not.toContain(title);
    expect(mixed).not.toContain(description);

    const unconnected = render([
      client(),
      client({ id: "cliente-2", channel: "google_ads" }),
      client({ id: "cliente-3", channel: "both" }),
      client({ id: "cliente-4", channel: "other" }),
    ]);
    expect(unconnected).toContain(title);
    expect(unconnected).toContain(description);
  });

  it("hides the notice when all clients have connected accounts and for an empty list", () => {
    expect(render([client({ connectedAdAccountCount: 1 })])).not.toContain(title);
    expect(render([])).not.toContain(title);
  });
});

describe("CompanionPanel", () => {
  it("adia a virada do dia na aba oculta, cancela esperas antigas e não repete ao voltar", async () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const post = vi.fn(async () => Response.json({ overview: null }));
    vi.stubGlobal("fetch", post);
    function Panel({ day, open }: { day: string; open: boolean }) {
      useOverview(day, true, open);
      return null;
    }
    const tick = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
    async function mount(day: string, open = true) {
      await act(async () => root!.render(createElement(Panel, { day, open })));
      await tick();
    }
    async function visibility(value: boolean) {
      hidden.mockReturnValue(value);
      document.dispatchEvent(new window.Event("visibilitychange"));
      await tick();
    }

    await mount("2026-12-14");
    expect(post).toHaveBeenCalledOnce();
    await visibility(true);
    await mount("2026-12-15");
    await mount("2026-12-16");
    expect(post).toHaveBeenCalledOnce();
    await visibility(false);
    expect(post).toHaveBeenCalledTimes(2);
    await visibility(true);
    await visibility(false);
    expect(post).toHaveBeenCalledTimes(2);
    await visibility(true);
    await mount("2026-12-17");
    await mount("2026-12-17", false);
    await visibility(false);
    expect(post).toHaveBeenCalledTimes(2);
    await mount("2026-12-17");
    expect(post).toHaveBeenCalledTimes(3);
  });

  it("só carrega na abertura móvel e protege o Markdown acima do chat, inclusive ao atualizar", async () => {
    function Panel({ open }: { open: boolean }) {
      const overview = useOverview("2026-12-14", true, open);
      const assistant = useAssistant({ id: "chat", turns: [
        { question: "Minha pergunta", answer: "Resposta", error: null },
      ] }, { client: null, front: null });
      return createElement(CompanionPanel, {
        overview, assistant, summary: SUMMARY, alerts: [], lastRun: null, today: "2026-12-14", onOpenClient: vi.fn(),
      });
    }
    const waiting = Promise.withResolvers<Response>();
    const post = vi.fn<typeof fetch>().mockReturnValueOnce(waiting.promise)
      .mockResolvedValueOnce(Response.json({ error: "Limite de 30 perguntas por hora. Tente mais tarde." }, { status: 429 }));
    vi.stubGlobal("fetch", post);
    const mount = async (open: boolean) => {
      await act(async () => root!.render(createElement(Panel, { open })));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
    };
    await mount(false);
    expect(post).not.toHaveBeenCalled();
    await mount(true);
    expect(post).toHaveBeenCalledWith("/api/assistant/overview", expect.objectContaining({ method: "POST" }));
    expect(host!.textContent).toContain("Gerando…");
    await act(async () => waiting.resolve(Response.json({ overview: {
      generatedAt: new Date("2026-12-14T13:02:00Z"),
      answer: "# Prazos\n[Equipe](https://example.test) ![Foto](https://example.test/photo) <iframe></iframe>",
    } })));
    expect(host!.textContent).toMatch(/14\/12\/2026[\s\S]*10:02[\s\S]*Prazos[\s\S]*Equipe[\s\S]*Foto[\s\S]*Minha pergunta/);
    expect(host!.querySelector("a, img, iframe")).toBeNull();
    expect([...host!.querySelectorAll("h4")].some(h => h.textContent === "Prazos")).toBe(true);
    await act(async () => click("Atualizar"));
    expect(post).toHaveBeenLastCalledWith("/api/assistant/overview?refresh=1", expect.objectContaining({ method: "POST" }));
    expect(host!.textContent).toContain("Limite de 30 perguntas por hora. Tente mais tarde.");
    expect(host!.textContent).toContain("Prazos");
  });

  it("formats assistant history, keeps questions literal and separates alerts from the chat", async () => {
    function Panel() {
      const assistant = useAssistant({ id: "chat", turns: [{
        question: "**minha pergunta**",
        answer: "**Hoje, 14/12 (2)**\n- [Equipe] Criativos — IN-5045\n- Revisão — IN-5337\n\n![Exemplo](https://example.test/image)",
        error: null,
      }] }, { client: null, front: null });
      return createElement(CompanionPanel, {
        assistant, summary: SUMMARY, alerts: [alert()], lastRun: run(), today: "2026-12-14", onOpenClient: () => undefined,
      });
    }
    await act(async () => root!.render(createElement(Panel)));
    expect(host!.textContent).toContain("**minha pergunta**");
    expect(host!.textContent).not.toContain("14/12 (2)**");
    expect(host!.querySelector("strong")?.textContent).toContain("Hoje, 14/12");
    expect(host!.querySelectorAll("li")).toHaveLength(2);
    expect(host!.querySelector("img")).toBeNull();
    expect(host!.textContent).not.toContain("Gasto de dezembro acima da verba");
    await act(async () => click("Avisos (1)"));
    expect(host!.textContent).toContain("Gasto de dezembro acima da verba");
    await act(async () => click("Voltar ao chat"));
    expect(host!.textContent).toContain("IN-5337");
  });

  it("can ask before the first run, shows progress and starts over", async () => {
    const screen = { client: "alfa", front: null };
    function Panel() {
      const assistant = useAssistant({ id: null, turns: [] }, screen);
      return createElement(CompanionPanel, {
        assistant, summary: SUMMARY, alerts: [], lastRun: null, today: "2026-06-08", onOpenClient: () => undefined,
      });
    }
    const waiting = Promise.withResolvers<Awaited<ReturnType<typeof askAction>>>();
    vi.mocked(askAction).mockReturnValueOnce(waiting.promise);
    vi.mocked(newChatAction).mockResolvedValueOnce({ id: "nova" });
    await act(async () => root!.render(createElement(Panel)));
    expect(host!.textContent).toContain("Nunca rodou");
    const question = "Tem algum alerta aberto?";
    await act(async () => click(question));
    expect(askAction).toHaveBeenCalledWith({ question, screen, id: null });
    const thinking = host!.querySelector('[role="img"][aria-label="Três pontos pulsando"]');
    expect(thinking).not.toBeNull();
    expect(thinking!.querySelectorAll(".inout-thinking-dots-dot")).toHaveLength(3);
    expect(host!.textContent).not.toContain("Pensando…");
    await act(async () => waiting.resolve({ id: "chat", answer: "Não encontrei alertas.", error: null }));
    expect(host!.querySelector('[role="img"][aria-label="Três pontos pulsando"]')).toBeNull();
    expect(host!.textContent).toContain("Não encontrei alertas.");
    await act(async () => click("Nova conversa"));
    expect(host!.textContent).not.toContain("Não encontrei alertas.");
    expect(host!.textContent).toContain("O que vence esta semana?");
  });

  it("shows open alerts with one row of actions each, and when the last round ran", async () => {
    await act(async () => {
      root!.render(
        createElement(CompanionPanel, {
          summary: SUMMARY,
          alerts: [alert(), alert({ id: "alerta-2", severity: "info", kind: "no_spend_active", title: "Conta ativa sem gasto recente" })],
          lastRun: run(),
          today: "2026-12-10",
          onOpenClient: () => undefined,
        }),
      );
    });
    const text = host!.textContent ?? "";
    expect(text).toContain("Gasto de dezembro acima da verba");
    expect(text).toContain("Conta ativa sem gasto recente");
    expect(text).toContain("Fonte: Meta Ads, dados até 9 de dez.");
    expect(text).toMatch(/Última rodada: [a-zá]{3} \d{2}\/\d{2}(\/\d{2})?, \d{2}:\d{2}/);
    expect(text).toContain("Assistente não configurado");
    expect(text).not.toContain("Desconectado");
    expect(text).not.toContain("Conecte Meta Ads no próximo passo");
    expect(host!.querySelectorAll("button").length).toBeGreaterThan(0);
  });

  it("marks an alert as seen through its banner action", async () => {
    await act(async () => {
      root!.render(
        createElement(CompanionPanel, { summary: SUMMARY, alerts: [alert()], lastRun: run(), today: "2026-12-10", onOpenClient: () => undefined }),
      );
    });
    await act(async () => {
      click("Marcar como visto");
    });
    expect(hoisted.acknowledgeAlertAction).toHaveBeenCalledWith("alerta-1");
  });

  it("files the corrective task through its banner action", async () => {
    await act(async () => {
      root!.render(
        createElement(CompanionPanel, { summary: SUMMARY, alerts: [alert()], lastRun: run(), today: "2026-12-10", onOpenClient: () => undefined }),
      );
    });
    await act(async () => {
      click("Criar tarefa corretiva");
    });
    expect(hoisted.createCorrectiveTaskAction).toHaveBeenCalledWith("alerta-1");
  });

  it("reflects a collection failure and a missing round in the status", async () => {
    await act(async () => {
      root!.render(
        createElement(CompanionPanel, {
          summary: SUMMARY,
          alerts: [alert({ kind: "collection_failed", severity: "warning", title: "Falha na coleta — Aurora" })],
          lastRun: run({ status: "failed", error: "Chave da Nekt não configurada." }),
          today: "2026-12-10",
          onOpenClient: () => undefined,
        }),
      );
    });
    expect(host!.textContent).toContain("Falha na coleta");

    await act(async () => {
      root!.render(
        createElement(CompanionPanel, { summary: SUMMARY, alerts: [], lastRun: null, today: "2026-12-10", onOpenClient: () => undefined }),
      );
    });
    expect(host!.textContent).toContain("Nunca rodou");
    expect(host!.textContent).toContain("O agente ainda não rodou");
    expect(host!.textContent).toContain("Quando ela terminar, os avisos preventivos aparecem aqui.");
  });

  it("renders a close button in the header when onClose is provided and keeps badge and status readable", async () => {
    const onClose = vi.fn();
    await act(async () => {
      root!.render(
        createElement(CompanionPanel, {
          summary: SUMMARY,
          alerts: [],
          lastRun: run(),
          today: "2026-12-10",
          onOpenClient: () => undefined,
          onClose,
        }),
      );
    });
    expect(host!.textContent).toContain("Agente IA");
    expect(host!.textContent).toMatch(/Última rodada: [a-zá]{3} \d{2}\/\d{2}(\/\d{2})?, \d{2}:\d{2}/);

    const closeButton = host!.querySelector<HTMLButtonElement>('button[aria-label="Fechar agente"]');
    expect(closeButton, 'botão "Fechar agente"').not.toBeNull();
    await act(async () => {
      closeButton!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("omits the header close button when onClose is not provided", async () => {
    await act(async () => {
      root!.render(
        createElement(CompanionPanel, {
          summary: SUMMARY,
          alerts: [],
          lastRun: run(),
          today: "2026-12-10",
          onOpenClient: () => undefined,
        }),
      );
    });
    expect(host!.querySelector('button[aria-label="Fechar agente"]')).toBeNull();
  });
});

describe("AgentAlertsView", () => {
  const props = {
    lastRun: run(),
    onBack: () => undefined,
    onOpenClient: () => undefined,
  };

  it("lists open alerts with severity, client, source and data date, and the same actions", async () => {
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [alert()] }));
    });
    const text = host!.textContent ?? "";
    expect(text).toContain("Gasto de dezembro acima da verba");
    expect(text).toContain("Padaria Aurora");
    expect(text).toContain("Aurora · Meta Principal");
    expect(text).toContain("Meta Ads · 9 de dez.");
    expect(text).toContain("Criar tarefa corretiva");
    expect(text).toContain("Marcar como visto");
    expect(text).toContain("Abrir conta");
  });

  it("shows the hour of the Nekt sync in the source and data of an alert, and the new alert kinds by their titles", async () => {
    const synced = alert({
      id: "alerta-nekt",
      detail: "A conta Aurora gastou R$ 600,00. Fonte: Nekt, sincronizado em 11/12 às 06:05; dados do Meta Ads até 9 de dez. (1 dia de atraso).",
      metrics: { syncedAt: "2026-12-11T09:05:28.000Z" },
    });
    const stale = alert({
      id: "alerta-atrasado",
      kind: "source_stale",
      severity: "warning",
      title: "Dados atrasados — Aurora · Meta Principal",
      detail: "Os dados da conta Aurora na Nekt estão atrasados: a última sincronização foi em 10/12 às 06:04, antes de hoje.",
      dataAsOf: null,
      metrics: { syncedAt: "2026-12-10T09:04:51.000Z" },
    });
    const failed = alert({
      id: "alerta-falha",
      kind: "source_failed",
      severity: "critical",
      title: "Fonte com falha — Aurora · Meta Principal",
      detail: "A última execução da fonte da conta Aurora na Nekt falhou.",
      dataAsOf: null,
    });
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [synced, stale, failed] }));
    });
    const text = host!.textContent ?? "";
    expect(text).toContain("Nekt, sincronizado em 11/12 às 06:05 · dados até 9 de dez.");
    expect(text).toContain("Nekt, sincronizado em 10/12 às 06:04");
    expect(text).toContain("Nekt · sem dados");
    expect(text).toContain("Dados atrasados — Aurora · Meta Principal");
    expect(text).toContain("Fonte com falha — Aurora · Meta Principal");
    // The severity labels of the two kinds: attention for late data, critical for a failed source.
    const dots = [...host!.querySelectorAll("[aria-label]")].map((element) => element.getAttribute("aria-label"));
    expect(dots).toEqual(expect.arrayContaining(["Crítico", "Atenção"]));
  });

  it("shows the Nekt alerts in the Companion panel with the sync hour inside the text", async () => {
    const stale = alert({
      id: "alerta-atrasado",
      kind: "source_stale",
      severity: "warning",
      title: "Dados atrasados — Aurora · Meta Principal",
      detail: "Os dados da conta Aurora na Nekt estão atrasados: a última sincronização foi em 10/12 às 06:04, antes de hoje.",
      dataAsOf: null,
    });
    await act(async () => {
      root!.render(
        createElement(CompanionPanel, { summary: SUMMARY, alerts: [stale], lastRun: run(), today: "2026-12-11", onOpenClient: () => undefined }),
      );
    });
    const text = host!.textContent ?? "";
    expect(text).toContain("Dados atrasados — Aurora · Meta Principal");
    expect(text).toContain("a última sincronização foi em 10/12 às 06:04");
  });

  it("loads other states on demand instead of carrying the whole history", async () => {
    const seen = alert({ id: "visto-1", state: "acknowledged", title: "Ritmo abaixo do planejado" });
    hoisted.listAgentAlertsAction.mockResolvedValueOnce({ ok: true, data: [seen] });
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [alert()] }));
    });
    expect(host!.textContent).toContain("Gasto de dezembro acima da verba");
    expect(host!.textContent).not.toContain("Ritmo abaixo do planejado");
    await act(async () => {
      click("Mostrar todos");
    });
    expect(host!.textContent).toContain("Ritmo abaixo do planejado");
    expect(hoisted.listAgentAlertsAction).toHaveBeenCalledWith(expect.objectContaining({ state: "all", offset: 0 }));
  });

  it("pages through history with Carregar mais", async () => {
    const first = Array.from({ length: 50 }, (_, index) =>
      alert({ id: `hist-${index}`, state: "resolved", title: `Histórico ${index}` }),
    );
    hoisted.listAgentAlertsAction.mockResolvedValueOnce({ ok: true, data: first });
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [] }));
    });
    await act(async () => {
      click("Mostrar todos");
    });
    expect(host!.textContent).toContain("Histórico 0");
    expect(host!.textContent).toContain("Carregar mais");

    hoisted.listAgentAlertsAction.mockResolvedValueOnce({
      ok: true,
      data: [alert({ id: "hist-50", state: "resolved", title: "Histórico 50" })],
    });
    await act(async () => {
      click("Carregar mais");
    });
    expect(host!.textContent).toContain("Histórico 50");
    expect(hoisted.listAgentAlertsAction).toHaveBeenCalledWith(expect.objectContaining({ offset: 50 }));
  });

  it("explains when the history fails to load", async () => {
    hoisted.listAgentAlertsAction.mockResolvedValueOnce({ ok: false, error: "Falha." });
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [] }));
    });
    await act(async () => {
      click("Mostrar todos");
    });
    expect(host!.textContent).toContain("Não foi possível carregar os avisos");
  });

  function buttonLabels(): string[] {
    return [...host!.querySelectorAll("button")].map((button) => button.textContent ?? "");
  }

  it("reloads the first page after marking an alert as seen", async () => {
    hoisted.listAgentAlertsAction.mockResolvedValueOnce({ ok: true, data: [alert()] });
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [] }));
    });
    await act(async () => {
      click("Mostrar todos");
    });
    expect(buttonLabels()).toContain("Marcar como visto");

    hoisted.listAgentAlertsAction.mockResolvedValueOnce({ ok: true, data: [alert({ state: "acknowledged" })] });
    await act(async () => {
      click("Marcar como visto");
    });
    expect(hoisted.acknowledgeAlertAction).toHaveBeenCalledWith("alerta-1");
    expect(hoisted.listAgentAlertsAction).toHaveBeenCalledTimes(2);
    expect(hoisted.listAgentAlertsAction).toHaveBeenLastCalledWith(expect.objectContaining({ state: "all", offset: 0 }));
    expect(host!.textContent).toContain("Visto");
    expect(buttonLabels()).not.toContain("Marcar como visto");
  });

  it("reloads the first page after creating the corrective task", async () => {
    hoisted.listAgentAlertsAction.mockResolvedValueOnce({ ok: true, data: [alert()] });
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [] }));
    });
    await act(async () => {
      click("Mostrar todos");
    });
    expect(buttonLabels()).toContain("Criar tarefa corretiva");

    hoisted.listAgentAlertsAction.mockResolvedValueOnce({
      ok: true,
      data: [alert({ state: "acknowledged", createdTaskId: "tarefa-1", createdTaskCode: "IN-101" })],
    });
    await act(async () => {
      click("Criar tarefa corretiva");
    });
    expect(hoisted.createCorrectiveTaskAction).toHaveBeenCalledWith("alerta-1");
    expect(hoisted.listAgentAlertsAction).toHaveBeenLastCalledWith(expect.objectContaining({ state: "all", offset: 0 }));
    expect(buttonLabels()).toContain("Abrir tarefa");
    expect(buttonLabels()).not.toContain("Criar tarefa corretiva");
    expect(host!.textContent).toContain("IN-101");
  });

  it("discards a stale page that arrives after the post-action reload", async () => {
    const first = Array.from({ length: 50 }, (_, index) =>
      index === 0 ? alert({ id: "hist-0" }) : alert({ id: `hist-${index}`, state: "resolved", title: `Histórico ${index}` }),
    );
    hoisted.listAgentAlertsAction.mockResolvedValueOnce({ ok: true, data: first });
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [] }));
    });
    await act(async () => {
      click("Mostrar todos");
    });

    let releaseStale!: (value: { ok: boolean; data: unknown[] }) => void;
    const stale = new Promise<{ ok: boolean; data: unknown[] }>((resolve) => {
      releaseStale = resolve;
    });
    hoisted.listAgentAlertsAction.mockReturnValueOnce(stale);
    await act(async () => {
      click("Carregar mais");
    });

    hoisted.listAgentAlertsAction.mockResolvedValueOnce({
      ok: true,
      data: [alert({ id: "hist-0", state: "acknowledged", title: "Atualizado após a ação" })],
    });
    await act(async () => {
      click("Marcar como visto");
    });
    expect(host!.textContent).toContain("Atualizado após a ação");

    await act(async () => {
      releaseStale({ ok: true, data: [alert({ id: "velho", title: "Resposta antiga" })] });
    });
    expect(host!.textContent).not.toContain("Resposta antiga");
    expect(host!.textContent).toContain("Atualizado após a ação");
  });

  it("reloads the filter on screen when an action finishes after a filter switch", async () => {
    const resolvedRow = alert({ id: "res-1", state: "resolved", title: "Aviso já resolvido" });
    hoisted.listAgentAlertsAction.mockImplementation(async (input?: { state?: string }) => ({
      ok: true,
      data: input?.state === "resolved" ? [resolvedRow] : [alert()],
    }));
    try {
      await act(async () => {
        root!.render(createElement(AgentAlertsView, { ...props, alerts: [] }));
      });
      await act(async () => {
        click("Mostrar todos");
      });
      expect(buttonLabels()).toContain("Marcar como visto");

      // Hold the action's answer, switch to Resolvido mid-flight, then let the action finish.
      let releaseSeen!: (value: { ok: true; data: null }) => void;
      const seen = new Promise<{ ok: true; data: null }>((resolve) => {
        releaseSeen = resolve;
      });
      hoisted.acknowledgeAlertAction.mockReturnValueOnce(seen);
      await act(async () => {
        click("Marcar como visto");
      });
      await act(async () => {
        host!.querySelector('[role="combobox"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await act(async () => {
        const option = [...host!.querySelectorAll('[role="option"]')].find((element) => element.textContent === "Resolvido");
        expect(option, "opção Resolvido").toBeDefined();
        option!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(host!.textContent).toContain("Aviso já resolvido");

      await act(async () => {
        releaseSeen({ ok: true, data: null });
      });
      // The post-action reload asks for the filter on screen now, not the one from the click.
      expect(hoisted.listAgentAlertsAction).toHaveBeenLastCalledWith(
        expect.objectContaining({ state: "resolved", offset: 0 }),
      );
      expect(host!.textContent).toContain("Aviso já resolvido");
      expect(host!.textContent).not.toContain("Gasto de dezembro acima da verba");
    } finally {
      hoisted.listAgentAlertsAction.mockImplementation(async () => ({ ok: true, data: [] }));
    }
  });

  it("keeps the source line visible with the last sync, with or without alerts", async () => {
    await act(async () => {
      root!.render(
        createElement(AgentAlertsView, {
          ...props,
          lastRun: null,
          alerts: [],
          syncedAt: new Date("2026-12-18T09:05:00.000Z"),
        }),
      );
    });
    expect(host!.textContent).toContain("Fonte: Nekt, sincronizado em 18/12 às 06:05");
    expect(host!.textContent).toContain("O agente ainda não rodou");

    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [alert()] }));
    });
    expect(host!.textContent).toContain("Fonte: Nekt");
    expect(host!.textContent).not.toContain("sincronizado em");
  });

  it("shows the collection failure text from the prototype even when there are open alerts", async () => {
    const failed = freshRun({ status: "failed", error: "O gasto de nenhuma conta pôde ser lido." });
    const failureCopy =
      "A última rodada falhou e os dados podem estar desatualizados. Confira se o worker está no ar e avise o responsável.";
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, lastRun: failed, alerts: [alert()] }));
    });
    const text = host!.textContent ?? "";
    expect(text).toContain("Agente de Meta Ads · falha na última rodada");
    expect(text).toContain("Falha na coleta");
    expect(text).toContain(failureCopy);
    expect(text.split("Falha na coleta")).toHaveLength(2);

    // With no open alerts the empty state already carries the same text, so it is not repeated.
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, lastRun: failed, alerts: [] }));
    });
    const empty = host!.textContent ?? "";
    expect(empty).toContain(failureCopy);
    expect(empty.split("Falha na coleta")).toHaveLength(2);
  });

  it("shows the pace bar with month spend, budget and the expected mark on a budget alert", async () => {
    const pacing = alert({
      id: "alerta-ritmo",
      kind: "pace_above",
      severity: "critical",
      title: "Ritmo de gasto acima do planejado",
      dataAsOf: "2026-12-17",
      metrics: { monthTotalCents: 1475600, monthlyBudgetCents: 2100000, expectedCents: 1151600, diffCents: 324000 },
    });
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [pacing] }));
    });
    const text = (host!.textContent ?? "").replaceAll("\u00a0", " ");
    expect(text).toContain("R$ 14.756,00 de R$ 21.000,00");
    expect(text).toContain("esperado até 17/12: R$ 11.516,00");
    const bar = host!.querySelector('[role="progressbar"]');
    expect(bar).not.toBeNull();
    expect(bar!.getAttribute("aria-valuenow")).toBe("1475600");
    expect(bar!.getAttribute("aria-valuemax")).toBe("2100000");
    const labelId = bar!.getAttribute("aria-labelledby");
    const label = [...host!.querySelectorAll("[id]")].find((element) => element.id === labelId);
    expect(label?.textContent?.replaceAll("\u00a0", " ")).toBe(
      "Gasto R$ 14.756,00 de R$ 21.000,00, esperado até 17/12: R$ 11.516,00",
    );
    const mark = [...host!.querySelectorAll('[role="img"]')].find(
      (element) =>
        (element.getAttribute("aria-label") ?? "").replaceAll("\u00a0", " ") ===
        "Esperado até 17/12: R$ 11.516,00",
    );
    expect(mark).not.toBeNull();

    // An alert without the expected figure keeps only the text summary.
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [alert()] }));
    });
    expect(host!.querySelector('[role="progressbar"]')).toBeNull();
  });

  it("returns to the linked alert from the task badge: switches to its state, loads and highlights it", async () => {
    const linked = alert({
      id: "alerta-vinculado",
      state: "acknowledged",
      kind: "pace_above",
      title: "Ritmo de gasto acima do planejado",
      createdTaskId: "tarefa-1",
      createdTaskCode: "IN-310",
    });
    hoisted.listAgentAlertsAction.mockResolvedValueOnce({ ok: true, data: [linked] });
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [], focusAlert: linked }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(hoisted.listAgentAlertsAction).toHaveBeenCalledWith(
      expect.objectContaining({ state: "acknowledged", offset: 0 }),
    );
    const text = host!.textContent ?? "";
    expect(text).toContain("Ritmo de gasto acima do planejado");
    expect(text).toContain("Aviso vinculado à tarefa");
    expect(text).toContain("IN-310");
    expect(text).toContain("Visto");
  });

  it("keeps the focused alert at the top when the state page does not bring it", async () => {
    const linked = alert({ id: "alerta-fora", state: "resolved", title: "Aviso antigo resolvido" });
    hoisted.listAgentAlertsAction.mockResolvedValueOnce({
      ok: true,
      data: [alert({ id: "outro", state: "resolved", title: "Outro resolvido" })],
    });
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [], focusAlert: linked }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const text = host!.textContent ?? "";
    expect(text).toContain("Aviso antigo resolvido");
    expect(text).toContain("Outro resolvido");
    expect(text).toContain("Aviso vinculado à tarefa");
  });

  it("focuses an open alert without reloading the open list shipped with the page", async () => {
    const linked = alert({ id: "alerta-aberto", state: "open" });
    await act(async () => {
      root!.render(createElement(AgentAlertsView, { ...props, alerts: [linked], focusAlert: linked }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(hoisted.listAgentAlertsAction).not.toHaveBeenCalled();
    expect(host!.textContent).toContain("Aviso vinculado à tarefa");
  });
});

describe("AdAccountsDialog signup", () => {
  it("shows the load error with retry above accounts already on screen", async () => {
    const onRetry = vi.fn();
    await act(async () => {
      root!.render(createElement(AdAccountsDialog, {
        client: client(), accounts: [adAccount()], onClose: () => undefined, loadError: true, onRetry,
      }));
    });
    expect(host!.textContent).toContain("Não foi possível carregar as contas agora. Tente de novo.");
    expect(host!.textContent).toContain("Conta principal");
    await act(async () => {
      click("Tentar de novo");
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("creates Meta accounts without asking for a platform", async () => {
    await act(async () => {
      root!.render(createElement(AdAccountsDialog, { client: client(), accounts: [], onClose: () => undefined }));
    });
    await act(async () => {
      click("Nova conta");
    });
    expect(host!.textContent).not.toContain("Plataforma");
    await act(async () => {
      click("Cadastrar conta");
    });
    expect(vi.mocked(createAdAccountAction)).toHaveBeenCalledWith(expect.objectContaining({ platform: "meta" }));
  });

  it("asks for the Nekt source with a short help text and sends it, trimmed, on create", async () => {
    await act(async () => {
      root!.render(createElement(AdAccountsDialog, { client: client(), accounts: [], onClose: () => undefined }));
    });
    await act(async () => {
      click("Nova conta");
    });
    const text = host!.textContent ?? "";
    expect(text).toContain("Fonte na Nekt");
    expect(text).toContain("Sem ele, a conta ativa não é lida.");
    await typeInto("Fonte na Nekt", "  facebook-ads-AbC1  ");
    await act(async () => {
      click("Cadastrar conta");
    });
    expect(vi.mocked(createAdAccountAction)).toHaveBeenCalledWith(
      expect.objectContaining({ platform: "meta", nektSourceSlug: "facebook-ads-AbC1" }),
    );
  });

  it("sends no source (null) when the field stays blank", async () => {
    await act(async () => {
      root!.render(createElement(AdAccountsDialog, { client: client(), accounts: [], onClose: () => undefined }));
    });
    await act(async () => {
      click("Nova conta");
    });
    await act(async () => {
      click("Cadastrar conta");
    });
    expect(vi.mocked(createAdAccountAction)).toHaveBeenCalledWith(expect.objectContaining({ nektSourceSlug: null }));
  });

  it("shows the server's complaint about the source next to the field", async () => {
    vi.mocked(createAdAccountAction).mockResolvedValueOnce({
      ok: false,
      error: "Fonte na Nekt: use só letras, números, hífen e sublinhado.",
      fieldErrors: { nektSourceSlug: "Fonte na Nekt: use só letras, números, hífen e sublinhado." },
    } as never);
    await act(async () => {
      root!.render(createElement(AdAccountsDialog, { client: client(), accounts: [], onClose: () => undefined }));
    });
    await act(async () => {
      click("Nova conta");
    });
    await typeInto("Fonte na Nekt", "a/b");
    await act(async () => {
      click("Cadastrar conta");
    });
    expect(host!.textContent).toContain("Fonte na Nekt: use só letras, números, hífen e sublinhado.");
  });

  it("sends only the source when only the source changed, and null when it is cleared", async () => {
    const account = adAccount();
    await act(async () => {
      root!.render(createElement(AdAccountsDialog, { client: client(), accounts: [account], onClose: () => undefined }));
    });
    await act(async () => {
      click("Editar");
    });
    const field = () => [...host!.querySelectorAll("input")].find((input) => input.value === "facebook-ads-AbC1");
    expect(field(), "campo com a fonte atual").toBeDefined();
    await typeInto("Fonte na Nekt", "facebook-ads-XyZ9");
    await act(async () => {
      click("Salvar alterações");
    });
    expect(vi.mocked(updateAdAccountAction)).toHaveBeenLastCalledWith("conta-1", { nektSourceSlug: "facebook-ads-XyZ9" });

    // Back on the list, edit again and clear the field.
    await act(async () => {
      click("Editar");
    });
    await typeInto("Fonte na Nekt", "");
    await act(async () => {
      click("Salvar alterações");
    });
    expect(vi.mocked(updateAdAccountAction)).toHaveBeenLastCalledWith("conta-1", { nektSourceSlug: null });
  });

  it("flags an active account without a source in the list, and only that one", async () => {
    const accounts = [
      adAccount({ id: "a", name: "Sem fonte", nektSourceSlug: null }),
      adAccount({ id: "b", name: "Com fonte", nektSourceSlug: "facebook-ads-AbC1" }),
      adAccount({ id: "c", name: "Parada", nektSourceSlug: null, active: false }),
    ];
    await act(async () => {
      root!.render(createElement(AdAccountsDialog, { client: client(), accounts, onClose: () => undefined }));
    });
    const rows = [...host!.querySelectorAll("li")].map((row) => row.textContent ?? "");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("sem fonte na Nekt");
    expect(rows[1]).not.toContain("sem fonte na Nekt");
    expect(rows[2]).not.toContain("sem fonte na Nekt");
    expect(rows[2]).toContain("desativada");
  });

  it("edits the current and next month budgets in separate fields", async () => {
    const current = monthKeyOf(toAgentDayKey(new Date()));
    const next = nextMonthKey(current);
    const account: AdAccountWithBudgets = {
      id: "conta-1",
      clientId: "cliente-1",
      platform: "meta",
      externalAccountId: "123456789012345",
      name: "Conta principal",
      nektSourceSlug: "facebook-ads-AbC1",
      monthlyBudgetCents: 100000,
      paceTolerancePct: 10,
      paceMinDiffCents: 20000,
      isPrepaid: false,
      active: true,
      createdAt: new Date("2026-12-01T12:00:00.000Z"),
      updatedAt: new Date("2026-12-01T12:00:00.000Z"),
      budgets: [
        { adAccountId: "conta-1", month: current, budgetCents: 100000 },
        { adAccountId: "conta-1", month: next, budgetCents: 50000 },
      ],
    };
    await act(async () => {
      root!.render(createElement(AdAccountsDialog, { client: client(), accounts: [account], onClose: () => undefined }));
    });
    expect(host!.textContent).toContain("no próximo mês");
    await act(async () => {
      click("Editar");
    });
    const text = host!.textContent ?? "";
    expect(text).toContain("Verba deste mês");
    expect(text).toContain("Verba do próximo mês");
    expect(text).toContain(formatMonthKey(current));
    expect(text).toContain(formatMonthKey(next));
    await act(async () => {
      click("Salvar alterações");
    });
    // Saving untouched keeps each month as registered: nothing is sent to overwrite either one.
    expect(vi.mocked(updateAdAccountAction)).toHaveBeenCalledWith("conta-1", {});
  });

  it("shows verba a definir when the current month has no budget, ignoring the legacy column", async () => {
    const account: AdAccountWithBudgets = {
      id: "conta-1",
      clientId: "cliente-1",
      platform: "meta",
      externalAccountId: "123456789012345",
      name: "Conta principal",
      nektSourceSlug: "facebook-ads-AbC1",
      monthlyBudgetCents: 100000,
      paceTolerancePct: 10,
      paceMinDiffCents: 20000,
      isPrepaid: false,
      active: true,
      createdAt: new Date("2026-12-01T12:00:00.000Z"),
      updatedAt: new Date("2026-12-01T12:00:00.000Z"),
      // Only a past month has a budget row; the legacy column still carries its old value.
      budgets: [{ adAccountId: "conta-1", month: "2020-01", budgetCents: 100000 }],
    };
    await act(async () => {
      root!.render(createElement(AdAccountsDialog, { client: client(), accounts: [account], onClose: () => undefined }));
    });
    const text = host!.textContent ?? "";
    expect(text).toContain("verba a definir");
    expect(text).not.toContain("1.000,00");
    // The form opens with this month undefined too: no input carries the legacy R$ 1.000.
    await act(async () => {
      click("Editar");
    });
    const values = [...host!.querySelectorAll("input")].map((input) => input.value);
    expect(values.join(" ")).not.toContain("1000");
    await act(async () => {
      click("Salvar alterações");
    });
    expect(vi.mocked(updateAdAccountAction)).toHaveBeenCalledWith("conta-1", {});
  });

  it("keeps the budgets of the month the form opened in when saved after the turn", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-31T23:59:00-03:00"));
      const account: AdAccountWithBudgets = {
        id: "conta-1",
        clientId: "cliente-1",
        platform: "meta",
        externalAccountId: "123456789012345",
        name: "Conta principal",
        nektSourceSlug: "facebook-ads-AbC1",
        monthlyBudgetCents: 100000,
        paceTolerancePct: 10,
        paceMinDiffCents: 20000,
        isPrepaid: false,
        active: true,
        createdAt: new Date("2026-12-01T12:00:00.000Z"),
        updatedAt: new Date("2026-12-01T12:00:00.000Z"),
        budgets: [
          { adAccountId: "conta-1", month: "2026-12", budgetCents: 100000 },
          { adAccountId: "conta-1", month: "2027-01", budgetCents: 50000 },
        ],
      };
      const tree = () => createElement(AdAccountsDialog, { client: client(), accounts: [account], onClose: () => undefined });
      await act(async () => {
        root!.render(tree());
      });
      await act(async () => {
        click("Editar");
      });
      // The month turns while the form stays open; the screen redraws in January.
      vi.setSystemTime(new Date("2027-01-01T00:01:00-03:00"));
      await act(async () => {
        root!.render(tree());
      });
      await act(async () => {
        click("Salvar alterações");
      });
      // Untouched fields send no budget change: December's numbers never land on January or February.
      expect(vi.mocked(updateAdAccountAction)).toHaveBeenCalledWith("conta-1", {});
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("quiet states", () => {
  async function companionText(lastRun: AgentRun | null): Promise<string> {
    await act(async () => {
      root!.render(
        createElement(CompanionPanel, { summary: SUMMARY, alerts: [], lastRun, today: "2026-12-10", onOpenClient: () => undefined }),
      );
    });
    return host!.textContent ?? "";
  }

  async function emptyViewText(lastRun: AgentRun | null): Promise<string> {
    await act(async () => {
      root!.render(
        createElement(AgentAlertsView, { alerts: [], lastRun, onBack: () => undefined, onOpenClient: () => undefined }),
      );
    });
    return host!.textContent ?? "";
  }

  it("celebrates only a fresh successful round", async () => {
    expect(await companionText(freshRun())).toContain("Tudo dentro do planejado");
    const empty = await emptyViewText(freshRun());
    expect(empty).toContain("Nada em aberto por aqui");
    expect(empty).toContain("Você concluiu tudo desta lista. O agente segue conferindo as contas.");
  });

  it("explains a running round instead of celebrating", async () => {
    const running = freshRun({ status: "running", finishedAt: null });
    expect(await companionText(running)).toContain("Rodada em andamento");
    expect(await companionText(running)).toContain("desatualizados");
    expect(await emptyViewText(running)).toContain("Rodada em andamento");
  });

  it("explains a stale round instead of celebrating", async () => {
    expect(await companionText(staleRun())).toContain("Rodada atrasada");
    expect(await companionText(staleRun())).toContain("desatualizados");
    expect(await emptyViewText(staleRun())).toContain("Rodada atrasada");
  });

  it("keeps the failure and never-ran explanations", async () => {
    const failed = freshRun({ status: "failed", error: "O gasto de nenhuma conta pôde ser lido." });
    const failureCopy =
      "A última rodada falhou e os dados podem estar desatualizados. Confira se o worker está no ar e avise o responsável.";
    expect(await companionText(failed)).toContain("Falha na coleta");
    expect(await companionText(failed)).toContain(failureCopy);
    expect(await emptyViewText(failed)).toContain("Falha na coleta");
    expect(await emptyViewText(failed)).toContain(failureCopy);
    expect(await companionText(null)).toContain("O agente ainda não rodou");
    expect(await emptyViewText(null)).toContain("O agente ainda não rodou");
    expect(await emptyViewText(null)).toContain("A primeira rodada acontece em dia útil às 8h30.");
  });
});

describe("agent counts in the side navigation", () => {
  function sideNavHtml(alertCount: number, severity: AgentAlertListItem["severity"] | null) {
    return renderToStaticMarkup(
      createElement(AppSideNav, {
        user: USER,
        isAdmin: false,
        clients: [client()],
        openTaskCount: 2,
        alertCount,
        clientAlertSeverity: severity ? { "cliente-1": severity } : {},
        navView: "tasks",
        selectedSlug: null,
        onNavigate: () => undefined,
        onSelectClient: () => undefined,
        onCreateClient: () => undefined,
      }),
    );
  }

  it("counts open alerts and paints the client dot with the worst severity", () => {
    const html = sideNavHtml(3, "critical");
    expect(html).toContain("Alertas do Agente");
    expect(html).toContain(">3</span>");
    expect(html).toContain('aria-label="Alerta Crítico do agente"');
    expect(html).not.toContain("Saúde: Saudável");
  });

  it("keeps the stored health dot without open alerts", () => {
    const html = sideNavHtml(0, null);
    expect(html).toContain('aria-label="Saúde: Saudável"');
  });
});
