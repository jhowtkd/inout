// @vitest-environment happy-dom
// One quick create draft per client (issue #107), checked through the real Workspace: what the bar shows is
// what the create action receives.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { InternationalizationProvider, type InternationalizationProviderProps } from "@astryxdesign/core/i18n";
import ptBR from "@astryxdesign/core/locales/pt-BR.generated.js";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/assistant-actions", () => ({ askAction: vi.fn(), newChatAction: vi.fn() }));
vi.mock("@/app/actions", () => ({
  createTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
}));

import { createTaskAction } from "@/app/actions";
import { Workspace } from "@/app/_components/workspace/Workspace";
import type { AuthUser } from "@/auth/users";
import type { ClientSummary, CompanionSummary, Workstream } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const createMock = vi.mocked(createTaskAction);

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
const C = client("cliente-c-id", "Cliente C", "cliente-c");

const frontA: Workstream = {
  id: "frente-a-id",
  clientId: A.id,
  name: "Frente A",
  position: 0,
  archivedAt: null,
  createdAt: new Date("2026-12-10T12:00:00.000Z"),
  updatedAt: new Date("2026-12-10T12:00:00.000Z"),
};

const summary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };

// Each case types and switches pages through the whole workspace: slow when the suite runs in parallel.
describe("quick create draft per client", { timeout: 20_000 }, () => {
  let host: HTMLElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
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
    createMock.mockReset();
    createMock.mockResolvedValue({ ok: true, data: null } as never);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  /** The page for a client's address, or "Minhas Tarefas" when there is none. */
  async function open(page: ClientSummary | null, clients: ClientSummary[] = [A, B, C], slug = page?.slug ?? null) {
    const props: InternationalizationProviderProps = {
      locale: "pt-BR",
      messages: { "pt-BR": ptBR },
      children: createElement(Workspace, {
        user,
        clients,
        tasks: [],
        summary,
        activityTypes: [],
        workstreams: [frontA],
        pageClientSlug: slug,
        filter: { clientSlug: slug, status: null, workstreamId: null, search: "", taskCode: null },
      }),
    };
    await act(async () => root.render(createElement(InternationalizationProvider, props)));
  }

  const input = (placeholder: string) => host.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!;
  const title = () => input("Nova tarefa").value;
  const due = () => input("Sem prazo").value;

  async function type(placeholder: string, value: string) {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(input(placeholder), value);
      input(placeholder).dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  /** The quick create card: the header has its own front filter, with the same label. */
  function bar(): HTMLElement {
    let element: HTMLElement = input("Nova tarefa");
    while (![...element.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Adicionar")) {
      element = element.parentElement!;
    }
    return element;
  }

  /** The combobox of a quick create selector, by its (visually hidden) label; null while not on screen. */
  function selector(label: string): HTMLElement | null {
    return (
      [...bar().querySelectorAll<HTMLElement>('[role="combobox"]')].find((element) => {
        const ids = element.getAttribute("aria-labelledby")?.split(" ") ?? [];
        const names = [
          element.getAttribute("aria-label"),
          element.id ? bar().querySelector(`label[for="${element.id}"]`)?.textContent : null,
          ...ids.map((id) => document.getElementById(id)?.textContent),
        ];
        return names.some((name) => name?.trim() === label);
      }) ?? null
    );
  }

  async function choose(label: string, option: string) {
    const combobox = selector(label)!;
    await act(async () => combobox.click());
    const list = document.getElementById(combobox.getAttribute("aria-controls")!)!;
    const found = [...list.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (element) => element.textContent?.trim() === option,
    );
    expect(found, `option ${option}`).toBeDefined();
    await act(async () => found!.click());
  }

  async function pressEnter() {
    await act(async () => {
      input("Nova tarefa").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
  }

  async function clickAdd() {
    const button = [...host.querySelectorAll("button")].find((element) => element.textContent?.trim() === "Adicionar")!;
    await act(async () => button.click());
  }

  async function clickText(text: string) {
    const target = [...host.querySelectorAll<HTMLElement>("a, button")].find(
      (element) => element.textContent?.trim().startsWith(text),
    );
    expect(target, `control ${text}`).toBeDefined();
    await act(async () => target!.click());
  }

  it("A → B → A: B starts empty and A keeps title, front, priority and due date", async () => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    await type("Sem prazo", "20/12/2026");
    await choose("Frente", "Frente A");
    await choose("Prioridade", "Urgente");

    await open(B);
    expect(title()).toBe("");
    expect(due()).toBe("");
    expect(selector("Cliente")).toBeNull();
    expect(selector("Prioridade")!.textContent).toContain("Normal");
    await pressEnter();
    expect(createMock).toHaveBeenLastCalledWith({ clientId: B.id, title: "", priority: "normal" });
    createMock.mockClear();

    await type("Nova tarefa", "Tarefa do B");
    await open(A);
    expect(title()).toBe("Tarefa do A");
    expect(due()).not.toBe("");
    await clickAdd();
    expect(createMock.mock.calls).toEqual([
      [
        {
          clientId: A.id,
          title: "Tarefa do A",
          priority: "urgent",
          workstreamId: frontA.id,
          dueAt: "2026-12-20T12:00:00.000Z",
        },
      ],
    ]);

    await open(B);
    expect(title()).toBe("Tarefa do B");
    await pressEnter();
    expect(createMock).toHaveBeenLastCalledWith({ clientId: B.id, title: "Tarefa do B", priority: "normal" });
  });

  it("Minhas Tarefas with B picked → page C: C starts empty, and back home B and its draft return", async () => {
    await open(null);
    await choose("Cliente", B.name);
    await type("Nova tarefa", "Tarefa do B");

    await open(C);
    expect(title()).toBe("");
    expect(selector("Cliente")).toBeNull();
    await type("Nova tarefa", "Tarefa do C");

    await open(null);
    expect(selector("Cliente")!.textContent).toContain(B.name);
    expect(title()).toBe("Tarefa do B");
    await pressEnter();
    expect(createMock).toHaveBeenLastCalledWith({ clientId: B.id, title: "Tarefa do B", priority: "normal" });
  });

  it("switching the selector on Minhas Tarefas swaps drafts, so it never shows one client and sends another", async () => {
    await open(null);
    await choose("Cliente", B.name);
    await type("Nova tarefa", "Tarefa do B");
    await choose("Cliente", C.name);
    expect(title()).toBe("");
    await type("Nova tarefa", "Tarefa do C");
    await choose("Cliente", B.name);
    expect(title()).toBe("Tarefa do B");
    await pressEnter();
    expect(createMock.mock.calls).toEqual([[{ clientId: B.id, title: "Tarefa do B", priority: "normal" }]]);
  });

  it("a title typed before picking a client follows the first pick", async () => {
    await open(null);
    await type("Nova tarefa", "Sem destino ainda");
    await pressEnter();
    expect(createMock).not.toHaveBeenCalled();
    await choose("Cliente", B.name);
    expect(title()).toBe("Sem destino ainda");
    await choose("Cliente", C.name);
    expect(title()).toBe("");
  });

  it("keeps each draft while another view replaces the task list", async () => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    await clickText("Alertas do Agente");
    expect(host.querySelector('input[placeholder="Nova tarefa"]')).toBeNull();
    await clickText(A.name);
    expect(title()).toBe("Tarefa do A");
  });

  it("keeps the content when the send fails", async () => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    createMock.mockResolvedValueOnce({ ok: false, error: "Falhou", fieldErrors: {} } as never);
    await pressEnter();
    await open(B);
    expect(title()).toBe("");
    await open(A);
    expect(title()).toBe("Tarefa do A");
  });

  it("a send that finishes after a client switch clears only the draft that was sent", async () => {
    let finish!: (value: never) => void;
    createMock.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    await pressEnter();
    await open(B);
    await type("Nova tarefa", "Tarefa do B");
    await act(async () => finish({ ok: true, data: null } as never));
    expect(title()).toBe("Tarefa do B");
    await open(A);
    expect(title()).toBe("");
  });

  it("a field error from one client's send does not show on another client", async () => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    createMock.mockResolvedValueOnce({ ok: false, error: "x", fieldErrors: { title: "Título recusado" } } as never);
    await pressEnter();
    expect(host.textContent).toContain("Título recusado");
    await open(B);
    expect(host.textContent).not.toContain("Título recusado");
  });

  it("when the open client is archived the text stays with no destination until an explicit pick", async () => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    await open(null, [B, C], A.slug);
    expect(title()).toBe("Tarefa do A");
    expect(selector("Cliente")!.textContent).not.toContain("Cliente B");
    expect(selector("Cliente")!.textContent).not.toContain("Cliente C");
    await pressEnter();
    expect(createMock).not.toHaveBeenCalled();
    await choose("Cliente", C.name);
    await pressEnter();
    expect(createMock).toHaveBeenLastCalledWith({ clientId: C.id, title: "Tarefa do A", priority: "normal" });
  });
});
