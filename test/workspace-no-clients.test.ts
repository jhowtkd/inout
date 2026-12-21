// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

const hoisted = vi.hoisted(() => ({
  createTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
}));
vi.mock("@/app/actions", () => ({
  createTaskAction: hoisted.createTaskAction,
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
  listTaskEventsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  listTaskGroupAction: vi.fn(async () => ({ ok: true as const, data: { tasks: [], hasMore: false } })),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
  getTaskAction: vi.fn(async () => ({ ok: false as const, error: "not mocked", fieldErrors: {} })),
}));

import { Workspace } from "@/app/_components/workspace/Workspace";
import type { AuthUser } from "@/auth/users";
import type { ClientSummary, CompanionSummary } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
{
  // Desktop viewport: happy-dom's own matchMedia would count its default width as compact.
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

const DISABLED = 'aria-disabled="true"';

const user: AuthUser = {
  id: "user-ficticio",
  email: "equipe@agencia.example.test",
  name: "Equipe Fictícia",
  avatarUrl: null,
  role: "member",
};

const summary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };

function client(id: string, name: string, slug: string): ClientSummary {
  return {
    id,
    name,
    slug,
    channel: "other",
    healthStatus: "ok",
    slaTargetMinutes: null,
    archivedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    openTaskCount: 0,
    totalTaskCount: 0,
    connectedAdAccountCount: 0,
  };
}

const LOJA = client("loja-id", "Loja Vento Sul", "loja-vento-sul");
const NOVO = client("novo-id", "Padaria Aurora", "padaria-aurora");

function workspaceHtml(args: {
  clients: ClientSummary[];
  filterClientSlug: string | null;
  pageClientSlug: string | null;
}): string {
  return renderToStaticMarkup(
    createElement(Workspace, {
      user,
      clients: args.clients,
      tasks: [],
      summary,
      activityTypes: [],
      workstreams: [],
      filter: { clientSlug: args.filterClientSlug, status: null, workstreamId: null, search: "", taskCode: null },
      pageClientSlug: args.pageClientSlug,
    }),
  );
}

function workspaceElement(args: {
  clients: ClientSummary[];
  filterClientSlug: string | null;
  pageClientSlug: string | null;
}) {
  return createElement(Workspace, {
    user,
    clients: args.clients,
    tasks: [],
    summary,
    activityTypes: [],
    workstreams: [],
    filter: { clientSlug: args.filterClientSlug, status: null, workstreamId: null, search: "", taskCode: null },
    pageClientSlug: args.pageClientSlug,
  });
}

function submitButtonTag(html: string): string {
  const label = html.indexOf(">Adicionar<");
  if (label < 0) throw new Error("submit button not found");
  const open = html.lastIndexOf("<button", label);
  const close = html.indexOf(">", open);
  return html.slice(open, close + 1);
}

function titleInput(container: HTMLElement): HTMLInputElement {
  const input = [...container.querySelectorAll<HTMLInputElement>("input")].find((candidate) =>
    candidate.placeholder.includes("Nova tarefa"),
  );
  if (!input) throw new Error("title input not found");
  return input;
}

function submitButton(container: HTMLElement): HTMLButtonElement {
  const button = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent.trim() === "Adicionar",
  );
  if (!button) throw new Error("submit button not found");
  return button;
}

async function typeTitle(container: HTMLElement, value: string): Promise<void> {
  const input = titleInput(container);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    if (setter) setter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

async function clickSubmit(container: HTMLElement): Promise<void> {
  const button = submitButton(container);
  await act(async () => {
    button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  await act(async () => {});
}

async function pressEnterOnTitle(container: HTMLElement): Promise<void> {
  const input = titleInput(container);
  await act(async () => {
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await act(async () => {});
}

describe("Workspace with no active clients", () => {
  beforeEach(() => {
    hoisted.createTaskAction.mockClear();
  });

  it("keeps the quick create bar and blocks its send instead of dropping it with the list", () => {
    const html = workspaceHtml({ clients: [], filterClientSlug: null, pageClientSlug: null });
    // The bar (title field) is still there, above the message that there is no active client yet
    expect(html).toContain('placeholder="Nova tarefa"');
    expect(html).toContain("Cadastre o primeiro cliente");
    expect(submitButtonTag(html)).toContain(DISABLED);
  });

  it("keeps the typed title on one mounted screen when the list empties and a new client arrives, without sending", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      root = createRoot(container);
      const workspaceRoot = root;
      // One mounted screen for the whole sequence: every step below re-renders this same root with
      // new props, never unmounting, so the workspace's quick create state is what carries the draft across.
      await act(async () => {
        workspaceRoot.render(
          workspaceElement({ clients: [LOJA], filterClientSlug: LOJA.slug, pageClientSlug: LOJA.slug }),
        );
      });

      await typeTitle(container, "tarefa da loja");
      expect(titleInput(container).value).toBe("tarefa da loja");

      // The only active client leaves the list (archived elsewhere): same screen, empty list.
      await act(async () => {
        workspaceRoot.render(
          workspaceElement({ clients: [], filterClientSlug: null, pageClientSlug: LOJA.slug }),
        );
      });
      expect(container.textContent).toContain("Cadastre o primeiro cliente");
      expect(titleInput(container).value).toBe("tarefa da loja");
      expect(submitButton(container).getAttribute("aria-disabled")).toBe("true");
      await clickSubmit(container);
      expect(hoisted.createTaskAction).not.toHaveBeenCalled();
      expect(titleInput(container).value).toBe("tarefa da loja");
      await pressEnterOnTitle(container);
      expect(hoisted.createTaskAction).not.toHaveBeenCalled();
      expect(titleInput(container).value).toBe("tarefa da loja");

      // A new client is registered and the address now names it: its page shows its own, empty draft.
      await act(async () => {
        workspaceRoot.render(
          workspaceElement({ clients: [NOVO], filterClientSlug: NOVO.slug, pageClientSlug: NOVO.slug }),
        );
      });
      expect(titleInput(container).value).toBe("");

      // The lost draft waits on "Minhas Tarefas", still asking for an explicit pick.
      await act(async () => {
        workspaceRoot.render(workspaceElement({ clients: [NOVO], filterClientSlug: null, pageClientSlug: null }));
      });
      expect(titleInput(container).value).toBe("tarefa da loja");
      expect(submitButton(container).getAttribute("aria-disabled")).toBe("true");
      await clickSubmit(container);
      await pressEnterOnTitle(container);
      expect(hoisted.createTaskAction).not.toHaveBeenCalled();
      expect(titleInput(container).value).toBe("tarefa da loja");
    } finally {
      if (root) {
        const workspaceRoot = root;
        await act(async () => workspaceRoot.unmount());
      }
      container.remove();
    }
  });
});
