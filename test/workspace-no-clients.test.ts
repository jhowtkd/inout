import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

// Same injection as the bar tests: only the state factory is stubbed, so a test can hand the workspace a
// draft prepared by the real reducer while every transition the bar runs stays real.
const hoisted = vi.hoisted(() => ({ injectedDestination: null as import("@/app/_components/workspace/quickCreateClient").QuickCreateState | null }));
vi.mock("@/app/_components/workspace/quickCreateClient", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/app/_components/workspace/quickCreateClient")>();
  return {
    ...actual,
    createQuickCreateState: (
      args: Parameters<typeof actual.createQuickCreateState>[0],
    ): import("@/app/_components/workspace/quickCreateClient").QuickCreateState =>
      hoisted.injectedDestination ?? actual.createQuickCreateState(args),
  };
});

import { Workspace } from "@/app/_components/workspace/Workspace";
import {
  createQuickCreateState,
  quickCreateReducer,
} from "@/app/_components/workspace/quickCreateClient";
import type { AuthUser } from "@/auth/users";
import type { ClientSummary, CompanionSummary } from "@/data/types";

const DISABLED = 'aria-disabled="true"';

const user: AuthUser = {
  id: "user-ficticio",
  email: "equipe@agencia.example.test",
  name: "Equipe Fictícia",
  avatarUrl: null,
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
      filter: { clientSlug: args.filterClientSlug, status: null, search: "" },
      pageClientSlug: args.pageClientSlug,
    }),
  );
}

function clientSelectorSlice(html: string): string {
  const submit = html.indexOf(">Adicionar<");
  if (submit < 0) throw new Error("submit button not found");
  const barStart = html.indexOf("+ Nova tarefa");
  if (barStart < 0 || barStart > submit) throw new Error("quick create bar not found");
  const start = html.indexOf(">Cliente<", barStart);
  if (start < 0 || start > submit) throw new Error("client selector not found");
  const end = html.indexOf(">Prioridade<", start);
  if (end < 0 || end > submit) throw new Error("priority control not found");
  return html.slice(start, end);
}

function submitButtonTag(html: string): string {
  const label = html.indexOf(">Adicionar<");
  if (label < 0) throw new Error("submit button not found");
  const open = html.lastIndexOf("<button", label);
  const close = html.indexOf(">", open);
  return html.slice(open, close + 1);
}

describe("Workspace with no active clients", () => {
  it("keeps the quick create bar and blocks its send instead of dropping it with the list", () => {
    const html = workspaceHtml({ clients: [], filterClientSlug: null, pageClientSlug: null });
    // The bar (title field) is still there, above the message that there is no active client yet
    expect(html).toContain("+ Nova tarefa");
    expect(html).toContain("Cadastre o primeiro cliente");
    expect(submitButtonTag(html)).toContain(DISABLED);
  });

  it("keeps a draft that lost its client blocked, and a new client does not take it over on its own", () => {
    // Real reducer path: type on the shop page, then the only active client leaves the list.
    let state = createQuickCreateState({
      availableClientIds: [LOJA.id],
      pageClientId: LOJA.id,
      pageClientSlug: LOJA.slug,
    });
    state = quickCreateReducer(state, { type: "titleChanged", title: "tarefa da loja" });
    state = quickCreateReducer(state, {
      type: "sync",
      availableClientIds: [],
      pageClientId: null,
      pageClientSlug: LOJA.slug,
    });
    expect(state.kind).toBe("lost");
    expect(state.hasDraft).toBe(true);

    hoisted.injectedDestination = state;
    try {
      const empty = workspaceHtml({ clients: [], filterClientSlug: null, pageClientSlug: LOJA.slug });
      expect(empty).toContain("+ Nova tarefa");
      expect(empty).toContain("Cadastre o primeiro cliente");
      expect(submitButtonTag(empty)).toContain(DISABLED);

      // A new client is registered and the address now names it, but the draft was left without a
      // destination: it still asks for an explicit pick instead of adopting the new client.
      const withNew = workspaceHtml({ clients: [NOVO], filterClientSlug: NOVO.slug, pageClientSlug: NOVO.slug });
      expect(withNew).toContain("+ Nova tarefa");
      const selector = clientSelectorSlice(withNew);
      expect(selector).toContain('role="combobox"');
      expect(selector).toContain(">Cliente</span>");
      expect(selector).not.toContain(NOVO.name);
      expect(submitButtonTag(withNew)).toContain(DISABLED);
    } finally {
      hoisted.injectedDestination = null;
    }
  });
});
