// @vitest-environment happy-dom
// Issue #112: "Abrir conta" of an alert has to lead to the account the alert is about (found by
// its id, never by its name), and accounts with similar names have to stay readable.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const hoisted = vi.hoisted(() => ({ replaced: [] as string[] }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: (url: string) => void hoisted.replaced.push(url), refresh: () => {} }),
}));
vi.mock("@/app/assistant-actions", () => ({ quotaAction: vi.fn(), newChatAction: vi.fn() }));
vi.mock("@/app/actions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/actions")>()),
  listAdAccountsAction: vi.fn(),
  listAgentAlertsAction: vi.fn(),
  setAdAccountActiveAction: vi.fn(),
  updateAdAccountAction: vi.fn(),
}));
// Only observed: tells how many lines each text was allowed to take.
vi.mock("@astryxdesign/core/Text", { spy: true });

import { Text } from "@astryxdesign/core/Text";
import {
  listAdAccountsAction,
  listAgentAlertsAction,
  setAdAccountActiveAction,
  updateAdAccountAction,
} from "@/app/actions";
import { Workspace } from "@/app/_components/workspace/Workspace";
import type { AuthUser } from "@/auth/users";
import type {
  AdAccountWithBudgets,
  AgentAlertListItem,
  ClientSummary,
  CompanionSummary,
  TaskWithDetails,
} from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const user: AuthUser = {
  id: "user-ficticio",
  email: "equipe@agencia.example.test",
  name: "Equipe Fictícia",
  avatarUrl: null,
  role: "member",
};
const summary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };
const NOW = new Date("2027-01-10T12:00:00.000Z");

const CLIENT: ClientSummary = {
  id: "cliente-a",
  name: "Cliente A",
  slug: "cliente-a",
  channel: "other",
  healthStatus: "ok",
  slaTargetMinutes: null,
  archivedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
  openTaskCount: 0,
  totalTaskCount: 0,
  connectedAdAccountCount: 3,
};

function account(id: string, name: string): AdAccountWithBudgets {
  return {
    id,
    clientId: CLIENT.id,
    platform: "meta",
    externalAccountId: "1",
    name,
    nektSourceSlug: "fonte-ficticia",
    monthlyBudgetCents: null,
    paceTolerancePct: 10,
    paceMinDiffCents: 20000,
    isPrepaid: false,
    active: true,
    createdAt: NOW,
    updatedAt: NOW,
    budgets: [],
  };
}

// Same prefix, different only at the end.
const ACCOUNTS = [
  account("conta-1", "Conta exemplo longa de campanhas A"),
  account("conta-2", "Conta exemplo longa de campanhas B"),
  account("conta-3", "Conta exemplo longa de campanhas C"),
];

function alert(patch: Partial<AgentAlertListItem> = {}): AgentAlertListItem {
  return {
    id: "alerta-1",
    agent: "meta_ads",
    clientId: CLIENT.id,
    adAccountId: "conta-2",
    kind: "no_spend_active",
    severity: "critical",
    state: "open",
    title: "Conta sem gasto",
    detail: "A conta não teve gasto. Fonte: Meta Ads.",
    metrics: {},
    dataAsOf: "2027-01-09",
    dedupeKey: "conta-2:no_spend_active:2027-01",
    lastNotifiedAt: NOW,
    createdTaskId: null,
    acknowledgedBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    clientName: CLIENT.name,
    clientSlug: CLIENT.slug,
    // Deliberately the name of another row: the link is the id, never the text.
    accountName: ACCOUNTS[0].name,
    ...patch,
  };
}

let host: HTMLDivElement;
let root: Root;
let phone = false;

beforeEach(() => {
  phone = false;
  hoisted.replaced.length = 0;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query.includes("max-width"),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
  vi.stubGlobal("fetch", async () => Response.json({ overview: null }));
  vi.mocked(listAdAccountsAction).mockReset().mockResolvedValue({ ok: true, data: ACCOUNTS });
  vi.mocked(listAgentAlertsAction).mockReset();
  vi.mocked(setAdAccountActiveAction)
    .mockReset()
    .mockImplementation(async (id, active) => ({ ok: true, data: { ...ACCOUNTS.find((a) => a.id === id)!, active } }));
  vi.mocked(updateAdAccountAction)
    .mockReset()
    .mockImplementation(async (id) => ({ ok: true, data: ACCOUNTS.find((a) => a.id === id)! }));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function renderAlerts(alerts: AgentAlertListItem[], clients: ClientSummary[] = [CLIENT]) {
  await act(async () => {
    root.render(
      createElement(Workspace, {
        user,
        clients,
        tasks: [],
        summary,
        activityTypes: [],
        workstreams: [],
        alerts,
        filter: { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null },
        pageClientSlug: null,
        initialView: "alerts",
      }),
    );
  });
}

function button(label: string): HTMLButtonElement | null {
  return ([...document.querySelectorAll("button")].find((element) => element.textContent === label) ??
    null) as HTMLButtonElement | null;
}

async function press(label: string) {
  const target = button(label);
  if (!target) throw new Error(`button "${label}" not found`);
  await act(async () => {
    target.focus();
    target.click();
  });
  await act(async () => {});
}

async function pressNamed(label: string) {
  const target = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!target) throw new Error(`button "${label}" not found`);
  await act(async () => target.click());
  await act(async () => {});
}

const accountRows = () => [...document.querySelectorAll<HTMLElement>("[data-account-id]")];
const markedRows = () => accountRows().filter((row) => row.textContent?.includes("Conta deste aviso"));

describe.each([
  ["desktop", false],
  ["phone", true],
] as const)("opening the account of an alert (%s)", (_viewport, isPhone) => {
  beforeEach(() => {
    phone = isPhone;
  });

  it("opens the accounts of the client with the linked account marked and focused", async () => {
    await renderAlerts([alert()]);

    expect(button("Abrir cliente")).toBeNull();
    await press("Abrir conta");

    expect(listAdAccountsAction).toHaveBeenCalledWith(CLIENT.id);
    expect(markedRows().map((row) => row.dataset.accountId)).toEqual(["conta-2"]);
    expect(document.activeElement).toBe(markedRows()[0]);
    expect(markedRows()[0].getAttribute("aria-current")).toBe("true");
    // It stays on the alerts view: no navigation to the client's task list.
    expect(hoisted.replaced).toEqual([]);
  });

  it("keeps the alert filter and returns focus when the dialog closes", async () => {
    vi.mocked(listAgentAlertsAction).mockResolvedValue({ ok: true, data: [alert({ state: "acknowledged" })] });
    await renderAlerts([alert()]);
    await press("Ver todos, inclusive os vistos");
    expect(listAgentAlertsAction).toHaveBeenCalledTimes(1);

    const opener = button("Abrir conta")!;
    await press("Abrir conta");
    await press("Fechar");

    expect(accountRows()).toEqual([]);
    // Still the "all" list (the acknowledged alert), not reset to the open one.
    expect(button("Marcar como visto")).toBeNull();
    expect(listAgentAlertsAction).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
  });

  it("keeps the linked account focused after going back from the edit form", async () => {
    await renderAlerts([alert()]);
    await press("Abrir conta");
    await pressNamed(`Editar conta ${ACCOUNTS[1].name}`);
    await press("Voltar");

    expect(markedRows().map((row) => row.dataset.accountId)).toEqual(["conta-2"]);
    expect(document.activeElement).toBe(markedRows()[0]);
  });

  it("reloads the filtered alerts after the account changes", async () => {
    vi.mocked(listAgentAlertsAction)
      .mockResolvedValueOnce({ ok: true, data: [alert()] })
      .mockResolvedValue({ ok: true, data: [alert({ state: "resolved" })] });
    await renderAlerts([alert()]);
    await press("Ver todos, inclusive os vistos");
    await press("Abrir conta");
    await pressNamed(`Desativar conta ${ACCOUNTS[1].name}`);
    await press("Fechar");

    expect(listAgentAlertsAction).toHaveBeenCalledTimes(2);
    expect(button("Marcar como visto")).toBeNull();
  });

  it("keeps another client's accounts when a change from the previous dialog lands late", async () => {
    const other: ClientSummary = { ...CLIENT, id: "cliente-b", name: "Cliente B", slug: "cliente-b" };
    const otherAccounts = [{ ...account("conta-b", "Conta do cliente B"), clientId: other.id }];
    vi.mocked(listAdAccountsAction).mockImplementation(async (clientId) => ({
      ok: true,
      data: clientId === other.id ? otherAccounts : ACCOUNTS,
    }));
    let confirm = () => {};
    vi.mocked(setAdAccountActiveAction).mockReturnValue(
      new Promise((resolve) => {
        confirm = () => resolve({ ok: true, data: ACCOUNTS[1] });
      }),
    );
    await renderAlerts(
      [
        alert(),
        alert({ id: "alerta-b", clientId: other.id, clientName: other.name, clientSlug: other.slug, adAccountId: "conta-b" }),
      ],
      [CLIENT, other],
    );
    const openButtons = () => [...document.querySelectorAll("button")].filter((b) => b.textContent === "Abrir conta");
    const [openA, openB] = openButtons();

    await act(async () => openA.click());
    await act(async () => {});
    await pressNamed(`Desativar conta ${ACCOUNTS[1].name}`);
    await press("Fechar");
    await act(async () => openB.click());
    await act(async () => {});
    await act(async () => confirm());
    await act(async () => {});

    expect(accountRows().map((row) => row.dataset.accountId)).toEqual(["conta-b"]);
    expect(markedRows().map((row) => row.dataset.accountId)).toEqual(["conta-b"]);
  });

  it("says the account is gone and never picks another one", async () => {
    await renderAlerts([alert({ adAccountId: "conta-removida" })]);
    await press("Abrir conta");

    expect(accountRows()).toHaveLength(3);
    expect(markedRows()).toEqual([]);
    expect(accountRows()).not.toContain(document.activeElement);
    expect(document.body.textContent).toContain("A conta deste aviso não está na lista deste cliente.");
  });

  it("offers only the client when the alert has no linked account", async () => {
    await renderAlerts([alert({ adAccountId: null, accountName: null })]);

    expect(button("Abrir conta")).toBeNull();
    await press("Abrir cliente");

    expect(listAdAccountsAction).not.toHaveBeenCalled();
    expect(hoisted.replaced.at(-1)).toContain(`cliente=${CLIENT.slug}`);
  });

  it("shows each account name whole, with the commands below it", async () => {
    await renderAlerts([alert()]);
    vi.mocked(Text).mockClear();
    await press("Abrir conta");

    expect(accountRows()).toHaveLength(ACCOUNTS.length);
    for (const [index, row] of accountRows().entries()) {
      const nameTexts = vi.mocked(Text).mock.calls.filter(([props]) => props.children === ACCOUNTS[index].name);
      expect(nameTexts.length).toBeGreaterThan(0);
      for (const [props] of nameTexts) expect(props.maxLines ?? 0).toBe(0);
      const name = [...row.querySelectorAll("*")].find(
        (element) => element.textContent === ACCOUNTS[index].name && element.children.length === 0,
      ) as HTMLElement | undefined;
      expect(name, "the name is its own node").toBeDefined();
      // A string label would be cut to one line by the list; this node may break anywhere.
      expect(name!.style.overflowWrap).toBe("anywhere");
      const edit = row.querySelector(`button[aria-label="Editar conta ${ACCOUNTS[index].name}"]`)!;
      // In the text column with the account summary, after the name (not the trailing slot beside it).
      expect(edit.parentElement!.parentElement!.textContent).toContain("Meta Ads");
      expect(name!.compareDocumentPosition(edit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("warns instead of guessing when the client of the alert is no longer listed", async () => {
    await renderAlerts([alert({ clientId: "cliente-arquivado", clientSlug: "cliente-arquivado" })]);
    await press("Abrir conta");

    expect(listAdAccountsAction).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("O cliente deste aviso está arquivado ou não existe mais.");
  });
});

const openAccountButtons = () =>
  [...document.querySelectorAll("button")].filter((element) => element.textContent === "Abrir conta");

describe.each([
  ["desktop", false],
  ["phone", true],
] as const)("the alerts list behind the account dialog (%s)", (_viewport, isPhone) => {
  beforeEach(() => {
    phone = isPhone;
  });

  // Two pages of history; the alert opened is the only row of the second one.
  const history = Array.from({ length: 51 }, (_, index) =>
    alert({ id: `alerta-${index + 1}`, state: "resolved", adAccountId: index === 50 ? "conta-3" : "conta-2" }),
  );

  /** Serves pages of the list as it is at each query (1 = the first one), like the server does. */
  function serveHistory(rowsAt: (query: number) => AgentAlertListItem[]) {
    let query = 0;
    vi.mocked(listAgentAlertsAction).mockImplementation(async (input) => {
      const { limit, offset } = input as { limit: number; offset: number };
      return { ok: true, data: rowsAt(++query).slice(offset, offset + limit) };
    });
  }

  /** Loads both pages (queries 1 and 2) and opens the account of one row. */
  async function openAccountOfRow(index: number): Promise<HTMLButtonElement> {
    await renderAlerts([]);
    await press("Ver todos, inclusive os vistos");
    await press("Carregar mais");
    const opener = openAccountButtons()[index];
    await act(async () => {
      opener.focus();
      opener.click();
    });
    await act(async () => {});
    return opener;
  }

  const saveAccount = async () => {
    await pressNamed(`Editar conta ${ACCOUNTS[2].name}`);
    await press("Salvar alterações");
  };
  const rowIds = () => [...document.querySelectorAll<HTMLElement>("[data-alert-id]")].map((row) => row.dataset.alertId);
  const idsOf = (rows: AgentAlertListItem[]) => rows.map((row) => row.id);
  const incoming = (id = "alerta-novo") => alert({ id, state: "open" });

  // Query 3 is the first page of the reload and query 4 the second: the list changes between them.
  it("shows a new alert once, and repeats none, when it arrives between two pages of the reload", async () => {
    const after = [incoming(), ...history];
    serveHistory((query) => (query < 4 ? history : after));
    const opener = await openAccountOfRow(50);
    await saveAccount();
    await press("Fechar");

    expect(rowIds()).toEqual(idsOf(after));
    expect(document.activeElement).toBe(opener);
  }, 30_000);

  it("repeats no alert that moves down while a new one takes its place", async () => {
    // The last row of the first page stays where it was, so only the repeated id tells the list moved.
    const after = [incoming(), ...history.slice(1, 50), history[0], history[50]];
    serveHistory((query) => (query < 4 ? history : after));
    await openAccountOfRow(50);
    await saveAccount();
    await press("Fechar");

    expect(rowIds()).toEqual(idsOf(after));
  }, 30_000);

  it("skips no alert when another one leaves between two pages of the reload", async () => {
    const before = [...history, alert({ id: "alerta-52", state: "resolved" })];
    const after = before.slice(1);
    serveHistory((query) => (query < 4 ? before : after));
    const opener = await openAccountOfRow(50);
    await saveAccount();
    await press("Fechar");

    expect(rowIds()).toEqual(idsOf(after));
    expect(document.activeElement).toBe(opener);
  }, 30_000);

  it("shows a new alert once, and repeats none, when it arrives before Carregar mais", async () => {
    const after = [incoming(), ...history];
    serveHistory((query) => (query < 2 ? history : after));
    await renderAlerts([]);
    await press("Ver todos, inclusive os vistos");
    await press("Carregar mais");

    expect(rowIds()).toEqual(idsOf(after));
  }, 30_000);

  it("offers to try again when the list keeps moving, and then recovers", async () => {
    let arrivals = 0;
    let isMoving = true;
    let rows = history;
    serveHistory((query) => {
      if (query > 3 && isMoving) rows = [incoming(`alerta-novo-${++arrivals}`), ...rows];
      return rows;
    });
    await openAccountOfRow(50);
    await saveAccount();
    await press("Fechar");
    // One new start only: first and second page, twice.
    expect(listAgentAlertsAction).toHaveBeenCalledTimes(6);
    expect(document.body.textContent).toContain("Não foi possível carregar os avisos");

    isMoving = false;
    await press("Tentar de novo");
    expect(rowIds()).toEqual(idsOf(rows));
  }, 30_000);

  it("stops asking for pages after leaving the alerts", async () => {
    serveHistory(() => history);
    await openAccountOfRow(50);
    let release = () => {};
    vi.mocked(listAgentAlertsAction).mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve({ ok: true, data: history.slice(0, 50) });
      }),
    );
    await saveAccount();
    await press("Fechar");
    await press("Voltar às tarefas");
    await act(async () => release());
    await act(async () => {});

    expect(listAgentAlertsAction).toHaveBeenCalledTimes(3);
  }, 30_000);

  it.each([
    [
      "saving without changes",
      async () => {
        await pressNamed(`Editar conta ${ACCOUNTS[2].name}`);
        await press("Salvar alterações");
      },
    ],
    ["deactivating the account", () => pressNamed(`Desativar conta ${ACCOUNTS[2].name}`)],
  ])("keeps the loaded pages and the focus after %s", async (_case, change) => {
    serveHistory(() => history);
    const opener = await openAccountOfRow(50);
    await change();
    await press("Fechar");

    expect(openAccountButtons()).toHaveLength(51);
    expect(document.activeElement).toBe(opener);
    expect(button("Carregar mais")).toBeNull();
    // 51 rows are slow to render in happy-dom.
  }, 30_000);

  const linked = alert({ state: "acknowledged", createdTaskId: "task-1", createdTaskCode: "IN-310" });

  /** Opens the alerts through the badge of the task the linked alert created. */
  async function returnFromTask() {
    await act(async () => {
      root.render(
        createElement(Workspace, {
          user,
          clients: [CLIENT],
          tasks: [],
          summary,
          activityTypes: [],
          workstreams: [],
          pageClientSlug: null,
          initialView: "alerts",
          filter: { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: "IN-310" },
          taskPanel: { code: "IN-310", task: linkedTask(), sourceAlert: linked },
        }),
      );
    });
    const badge = document.querySelector<HTMLButtonElement>('button[aria-label^="Criada a partir de um aviso"]')!;
    await act(async () => badge.click());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it("keeps a pinned alert, and the focus on it, while the list without it reloads", async () => {
    const others = Array.from({ length: 50 }, (_, index) => alert({ id: `visto-${index + 1}`, state: "acknowledged" }));
    vi.mocked(listAgentAlertsAction).mockResolvedValueOnce({ ok: true, data: others });
    await returnFromTask();
    const withPinned = [linked.id, ...idsOf(others)];
    expect(rowIds()).toEqual(withPinned);

    let release = () => {};
    vi.mocked(listAgentAlertsAction).mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve({ ok: true, data: others });
      }),
    );
    const opener = openAccountButtons()[0];
    await press("Abrir conta");
    await pressNamed(`Editar conta ${ACCOUNTS[1].name}`);
    await press("Salvar alterações");
    await press("Fechar");
    expect(listAgentAlertsAction).toHaveBeenCalledTimes(2);
    expect(rowIds()).toEqual(withPinned);
    expect(document.activeElement).toBe(opener);

    await act(async () => release());
    await act(async () => {});
    expect(rowIds()).toEqual(withPinned);
    expect(document.activeElement).toBe(opener);
  }, 30_000);

  // The task badge pins its alert above the filtered list, from a copy read before the change.
  it.each([
    ["deactivating its account", () => pressNamed(`Desativar conta ${ACCOUNTS[1].name}`), false],
    ["deactivating another account", () => pressNamed(`Desativar conta ${ACCOUNTS[0].name}`), true],
    [
      "saving its account",
      async () => {
        await pressNamed(`Editar conta ${ACCOUNTS[1].name}`);
        await press("Salvar alterações");
      },
      true,
    ],
  ])("shows the alert of a task as the server has it after %s", async (_case, change, isStillSeen) => {
    vi.mocked(listAgentAlertsAction)
      .mockResolvedValueOnce({ ok: true, data: [linked] })
      .mockResolvedValue({ ok: true, data: [] });
    await returnFromTask();
    const opener = openAccountButtons()[0];
    await press("Abrir conta");
    await change();
    await press("Fechar");

    expect(openAccountButtons()).toHaveLength(isStillSeen ? 1 : 0);
    if (isStillSeen) expect(document.activeElement).toBe(opener);
    expect(document.body.textContent?.includes("Aviso vinculado à tarefa")).toBe(isStillSeen);
    expect(document.body.textContent?.includes("Nenhum aviso neste estado")).toBe(!isStillSeen);
  });
});

function linkedTask(): TaskWithDetails {
  return {
    id: "task-1",
    number: 310,
    code: "IN-310",
    clientId: CLIENT.id,
    client: { id: CLIENT.id, name: CLIENT.name, slug: CLIENT.slug, healthStatus: "ok" },
    assigneeId: null,
    parentId: null,
    activityTypeId: null,
    activityType: null,
    workstreamId: null,
    workstream: null,
    title: "Conferir a conta",
    description: null,
    status: "todo",
    priority: "urgent",
    source: "agent",
    dueAt: null,
    copyUrl: null,
    kvUrl: null,
    creativeUrl: null,
    landingPageUrl: null,
    position: 0,
    externalRef: null,
    externalSyncedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    children: [],
    derivedStatus: null,
    events: [],
  };
}
