// @vitest-environment happy-dom
// "Nova tarefa" sends to a client on its own only where the screen says which client it is about (#160). Walked as a
// person would, from the list of a client: the address the screen writes is the one the next render lands on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }));
const createTaskAction = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/assistant-actions", () => ({ quotaAction: vi.fn(), newChatAction: vi.fn() }));
vi.mock("@/app/actions", () => ({
  createTaskAction,
  setClientArchivedAction: vi.fn(async () => ({ ok: true as const, data: null })),
  searchTasksAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
}));

import { Providers } from "@/app/providers";
import { Workspace } from "@/app/_components/workspace/Workspace";
import { parseWorkspaceFilter, parseWorkspaceView } from "@/app/workspace-filter";
import type { AuthUser } from "@/auth/users";
import type { ActiveClientPage, ClientSummary, CompanionSummary } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const user: AuthUser = {
  id: "user-ficticio",
  email: "equipe@agencia.example.test",
  name: "Equipe Fictícia",
  avatarUrl: null,
  role: "member",
};

function client(id: string, name: string, slug: string): ClientSummary {
  return {
    id,
    name,
    slug,
    channel: "other",
    healthStatus: "ok",
    slaTargetMinutes: null,
    archivedAt: null,
    createdAt: new Date("2026-12-10T12:00:00.000Z"),
    updatedAt: new Date("2026-12-10T12:00:00.000Z"),
    openTaskCount: 0,
    totalTaskCount: 0,
    connectedAdAccountCount: 0,
  };
}

const A = client("cliente-a-id", "Cliente A", "cliente-a");
const B = client("cliente-b-id", "Cliente B", "cliente-b");
/** The page of a client with nothing late and nothing to do next. */
const pageOf = ({ id, name }: ClientSummary): ActiveClientPage => ({
  state: "active",
  clientId: id,
  name,
  today: "2026-12-18",
  isAgencyWide: true,
  openTasks: 0,
  overdue: { withAgency: 0, withClient: 0 },
  alerts: [],
  nextTask: null,
  topic: null,
  oldestTopic: null,
  topicCount: 0,
});
const summary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };

const LIST_OF_A = `/?cliente=${A.slug}&visao=tarefas`;
const PAGE_OF_A = `/?cliente=${A.slug}`;

describe("destination of Nova tarefa on each screen", { timeout: 20_000 }, () => {
  const originalMatchMedia = window.matchMedia;
  let host: HTMLElement;
  let root: Root;
  let clients: ClientSummary[];

  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    createTaskAction.mockResolvedValue({ ok: true, data: null });
    clients = [A, B];
    viewport(1440);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    window.matchMedia = originalMatchMedia;
  });

  function viewport(width: number) {
    window.matchMedia = ((query: string) => ({
      matches: width <= Number(/max-width: (\d+)px/.exec(query)?.[1] ?? NaN),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  }

  /** What the server renders for an address. */
  async function land(address: string) {
    const params = Object.fromEntries(new URL(address, "http://app.test").searchParams);
    const filter = parseWorkspaceFilter(params);
    const view = parseWorkspaceView(params);
    const named = clients.find(({ slug }) => slug === filter.clientSlug);
    const workspace = createElement(Workspace, {
      user,
      clients,
      tasks: [],
      summary,
      activityTypes: [],
      workstreams: [],
      filter,
      pageClientSlug: filter.clientSlug,
      initialView: view,
      ...(view === "client" && named ? { clientPage: pageOf(named) } : {}),
      ...(filter.taskCode ? { taskPanel: { code: filter.taskCode, task: null } } : {}),
      ...(filter.overdue ? { overdueList: [] } : {}),
      ...(filter.behind ? { linesBehind: [] } : {}),
    });
    await act(async () => root.render(createElement(Providers, null, workspace)));
  }

  /** The address the last click asked for. */
  const asked = () => String(router.push.mock.lastCall![0]);
  const nameOf = (element: Element) => (element.getAttribute("aria-label") ?? element.textContent ?? "").trim();
  const nav = () => host.querySelector<HTMLElement>('nav[aria-label="Principal"]')!;
  const form = () => document.querySelector<HTMLElement>("dialog[open]")!;
  const titleField = () => document.querySelector<HTMLInputElement>('input[placeholder="Nova tarefa"]');
  const clientField = () =>
    [...form().querySelectorAll<HTMLElement>('[role="combobox"]')].find(
      (element) => form().querySelector(`label[for="${element.id}"]`)?.textContent?.trim() === "Cliente",
    ) ?? null;

  async function click(name: string, scope: ParentNode = host) {
    const element = [...scope.querySelectorAll<HTMLElement>("button, a")].find((item) => nameOf(item).startsWith(name));
    expect(element, `control ${name}`).toBeDefined();
    await act(async () => {
      element!.focus();
      element!.click();
    });
  }

  async function press(key: string, init: KeyboardEventInit = {}) {
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
    });
  }

  async function type(field: HTMLInputElement, value: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  const openByClick = () => click("Nova tarefa");

  /** Ctrl K, "nova tarefa", down to the command and Enter: no pointer anywhere. */
  async function openByKeyboard() {
    await act(async () => (document.activeElement as HTMLElement | null)?.blur());
    await press("k", { ctrlKey: true });
    await type(document.querySelector<HTMLInputElement>('dialog[open] input[role="combobox"]')!, "nova tarefa");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    await press("ArrowDown");
    await press("Enter");
  }

  async function choose(name: string) {
    await act(async () => clientField()!.click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (element) => element.textContent?.trim() === name,
    );
    expect(option, `option ${name}`).toBeDefined();
    await act(async () => option!.click());
  }

  const GENERAL = ["Hoje", "Clientes", "Alertas", "Diretoria"];
  const cases = GENERAL.flatMap((screen) =>
    ([["click", openByClick], ["keyboard", openByKeyboard]] as const).flatMap(([way, open]) =>
      [1440, 390].map((width) => ({ screen, way, open, width })),
    ),
  );

  async function archive() {
    await click(`Mais ações para ${A.name}`);
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((element) => nameOf(element) === "Arquivar cliente");
    await act(async () => item!.click());
    await click("Arquivar", document.querySelector('[role="alertdialog"]')!);
  }

  it.each(cases)("$screen, opened by $way at $width px, asks for the client", async ({ screen, open, width }) => {
    viewport(width);
    await land(LIST_OF_A);
    await click(screen, nav());
    // Before the answer of the server, and after it
    for (const arrive of [async () => undefined, () => land(asked())]) {
      await arrive();
      await open();
      await type(titleField()!, "Enviar proposta");
      await press("Enter");
      expect(createTaskAction).not.toHaveBeenCalled();
      expect(titleField()!.value).toBe("Enviar proposta");
      expect(clientField()!.getAttribute("aria-invalid")).toBe("true");
      expect(form().textContent).toContain("Escolha um cliente.");
      await click("Fechar", form());
    }

    await openByClick();
    await choose(B.name);
    expect(titleField()!.value).toBe("Enviar proposta");
    await act(async () => titleField()!.focus());
    await press("Enter");
    expect(createTaskAction.mock.calls).toEqual([[{ clientId: B.id, title: "Enviar proposta", priority: "normal" }]]);
  });

  const visibleDestination = () =>
    [...form().querySelectorAll('[aria-hidden="true"]')].map(nameOf).find((text) => text.startsWith("Cliente: "));

  /** The form says the client, on screen and to who hears the field, and Enter sends to it. */
  async function expectSendsTo(target: ClientSummary) {
    createTaskAction.mockClear();
    await openByClick();
    expect(clientField()).toBeNull();
    expect(visibleDestination()).toBe(`Cliente: ${target.name}`);
    const described = titleField()!.getAttribute("aria-describedby")!.split(" ");
    expect(described.map((id) => document.getElementById(id)?.textContent)).toContain(`Cliente: ${target.name}`);
    await type(titleField()!, "Enviar proposta");
    await press("Enter");
    expect(createTaskAction.mock.calls).toEqual([
      [{ clientId: target.id, title: "Enviar proposta", priority: "normal" }],
    ]);
  }

  async function expectAsks() {
    await openByClick();
    expect(visibleDestination()).toBeUndefined();
    await type(titleField()!, "Enviar proposta");
    await press("Enter");
    expect(createTaskAction).not.toHaveBeenCalled();
    expect(form().textContent).toContain("Escolha um cliente.");
  }

  it.each([
    ["the page of a client", PAGE_OF_A],
    ["the tasks of a client", LIST_OF_A],
    ["the late tasks of a client", `${PAGE_OF_A}&atraso=todas&de=diretoria`],
    ["a task open over the page of a client", `${PAGE_OF_A}&tarefa=IN-1`],
    ["a task open over the tasks of a client", `${LIST_OF_A}&tarefa=IN-1`],
  ])("%s says its client and sends to it", async (_screen, address) => {
    for (const width of [1440, 390]) {
      viewport(width);
      await land(address);
      await expectSendsTo(A);
    }
  });

  it.each([
    ["the tasks of every client", "/?visao=tarefas"],
    ["the late tasks of every client", "/?atraso=todas"],
    ["the list of a day, which is of every client", `${LIST_OF_A}&dia=2026-12-18`],
    ["a link to Alertas that names a client", `/?cliente=${A.slug}&visao=alertas`],
    ["a task open over Hoje", `/?cliente=${A.slug}&visao=hoje&tarefa=IN-1`],
  ])("%s asks for the client", async (_screen, address) => {
    await land(address);
    await expectAsks();
  });

  it("asks also when there is a single client", async () => {
    clients = [A];
    await land("/?visao=hoje");
    await expectAsks();
  });

  it("goes back to the tasks of the client with the draft left there", async () => {
    viewport(390);
    await land(LIST_OF_A);
    await openByClick();
    await type(titleField()!, "Do cliente A");
    await click("Fechar", form());
    await click("Alertas", nav());
    await land(asked());
    await openByClick();
    expect(titleField()!.value).toBe("");
    await click("Fechar", form());
    await click("Tarefas", nav());
    await land(asked());
    await openByClick();
    expect(visibleDestination()).toBe("Cliente: Cliente A");
    expect(titleField()!.value).toBe("Do cliente A");
  });

  it("sends to the client just asked for while its tasks are on the way, over the filter left in the address", async () => {
    await land(LIST_OF_A);
    await click("Clientes", nav());
    await land(asked());
    await act(async () => (document.activeElement as HTMLElement | null)?.blur());
    await press("k", { ctrlKey: true });
    await type(document.querySelector<HTMLInputElement>('dialog[open] input[role="combobox"]')!, B.name);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    await press("ArrowDown");
    await press("Enter");
    expect(asked()).toBe(`/?cliente=${B.slug}`);
    await openByClick();
    await type(titleField()!, "Do cliente B");
    expect(visibleDestination()).toBe("Cliente: Cliente B");
    await land(asked());
    expect(visibleDestination()).toBe("Cliente: Cliente B");
    expect(titleField()!.value).toBe("Do cliente B");
  });

  it("sends to the selected client even before the filter probe answers", async () => {
    await land(LIST_OF_A);
    const pending = Promise.withResolvers<Response>();
    const health = vi.spyOn(globalThis, "fetch").mockReturnValueOnce(pending.promise);
    try {
      await click("Filtrar");
      const selector = host.querySelector<HTMLElement>('[popover] [role="combobox"]')!;
      await act(async () => selector.click());
      const option = [...host.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent?.trim() === B.name)!;
      await act(async () => option.click());
      await press("Escape");
      expect(health).toHaveBeenCalledWith("/api/health", expect.anything());
      expect(router.replace).not.toHaveBeenCalled();
      await expectSendsTo(B);
    } finally {
      await act(async () => pending.resolve(Response.json({ status: "ok" })));
      health.mockRestore();
    }
  });

  it("leaves an archived client immediately without depending on a filter probe", async () => {
    await land(LIST_OF_A);
    const health = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("Failed to fetch"));
    try {
      await archive();
      await expectAsks();
      expect(router.replace).toHaveBeenCalledWith("/?visao=tarefas", { scroll: false });
    } finally {
      health.mockRestore();
    }
  });

  it("a screen that changes under the open form keeps each text with its client", async () => {
    await land("/?visao=hoje");
    await openByClick();
    await type(titleField()!, "Sem cliente ainda");
    // Back and Forward of the browser
    await land(LIST_OF_A);
    expect(visibleDestination()).toBe("Cliente: Cliente A");
    expect(titleField()!.value).toBe("");
    await land("/?visao=hoje");
    expect(clientField()).not.toBeNull();
    expect(titleField()!.value).toBe("Sem cliente ainda");
  });

  it.each([["the tasks", LIST_OF_A], ["the page", PAGE_OF_A]])(
    "archiving the client from %s keeps its text, with no destination",
    async (_screen, address) => {
      await land(address);
      await openByClick();
      await type(titleField()!, "Do cliente A");
      await click("Fechar", form());
      await archive();
      clients = [B];
      await land(String((router.push.mock.lastCall ?? router.replace.mock.lastCall)![0]));
      await openByClick();
      expect(clientField()).not.toBeNull();
      expect(titleField()!.value).toBe("Do cliente A");
    },
  );

  it("archiving the client with another text waiting for one keeps both, each in its place", async () => {
    await land("/?visao=hoje");
    await openByClick();
    await type(titleField()!, "Sem cliente ainda");
    await click("Fechar", form());
    await land(LIST_OF_A);
    await openByClick();
    await type(titleField()!, "Do cliente A");
    await click("Fechar", form());
    await archive();
    clients = [B];
    await land("/?visao=tarefas");
    await openByClick();
    expect(titleField()!.value).toBe("Sem cliente ainda");
    await click("Fechar", form());
    await land(LIST_OF_A);
    await openByClick();
    expect(clientField()).not.toBeNull();
    expect(titleField()!.value).toBe("Do cliente A");
  });
});
