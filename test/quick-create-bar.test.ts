import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QuickCreateBar } from "@/app/_components/workspace/QuickCreateBar";
import {
  createQuickCreateState,
  quickCreateReducer,
  type QuickCreateState,
} from "@/app/_components/workspace/quickCreateClient";
import type { ClientSummary } from "@/data/types";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));

// The bar seeds its destination state through createQuickCreateState. Mocking that one factory lets a
// test hand the bar a state prepared by the real reducer (a draft that lost its destination and then
// navigated), while every transition the bar itself runs stays the real reducer.
const hoisted = vi.hoisted(() => ({ injectedDestination: null as QuickCreateState | null }));
vi.mock("@/app/_components/workspace/quickCreateClient", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/app/_components/workspace/quickCreateClient")>();
  return {
    ...actual,
    createQuickCreateState: (
      args: Parameters<typeof actual.createQuickCreateState>[0],
    ): QuickCreateState => hoisted.injectedDestination ?? actual.createQuickCreateState(args),
  };
});

// Astryx renders a disabled control as aria-disabled="true" (and withholds its handlers, so clicks never reach
// the caller) instead of the native disabled attribute, which would drop keyboard focus mid-action.
const DISABLED = 'aria-disabled="true"';

function summary(id: string, name: string, slug: string): ClientSummary {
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
    openTaskCount: 1,
    totalTaskCount: 1,
    connectedAdAccountCount: 0,
  };
}

const LOJA = summary("loja-id", "Loja Vento Sul", "loja-vento-sul");
const CLINICA = summary("clinica-id", "Clínica Horizonte", "clinica-horizonte");

function barHtml(args: {
  clients: ClientSummary[];
  selectedClient: ClientSummary | null;
  pageClientSlug: string | null;
}): string {
  args = { ...args };
  return renderToStaticMarkup(createElement(QuickCreateBar, { ...args, workstreams: [] }));
}

// The client selector sits between its label and the priority label; slicing there isolates it, and its combobox
// button shows the placeholder while empty or the client name while set
function clientSelectorSlice(html: string): string {
  const start = html.indexOf(">Cliente<");
  if (start < 0) throw new Error("client selector not found");
  const end = html.indexOf(">Prioridade<", start);
  if (end < 0) throw new Error("priority control not found");
  return html.slice(start, end);
}

function submitButtonTag(html: string): string {
  const label = html.indexOf(">Adicionar<");
  if (label < 0) throw new Error("submit button not found");
  const open = html.lastIndexOf("<button", label);
  const close = html.indexOf(">", open);
  return html.slice(open, close + 1);
}

describe("QuickCreateBar", () => {
  it("shows an empty selector and blocks submission when the page client is gone, while listed views keep working", () => {
    // Loja Vento Sul was the open page and then was archived elsewhere; Clínica Horizonte stays listed. The bar
    // renders the real rule: an empty selector and a blocked submit, with nothing else locked, so the person
    // keeps typing the title and picks the destination explicitly.
    const missing = barHtml({ clients: [CLINICA], selectedClient: null, pageClientSlug: LOJA.slug });
    const selector = clientSelectorSlice(missing);
    expect(selector).toContain('role="combobox"');
    expect(selector).toContain(">Cliente</span>");
    expect(selector).not.toContain(CLINICA.name);
    expect(selector).not.toContain(DISABLED);
    expect(submitButtonTag(missing)).toContain(DISABLED);
    expect(missing.split(DISABLED)).toHaveLength(2);

    // The home view requires an explicit client pick before enabling submission, while a listed client page
    // still hides the selector and submits there: no automatic client is guessed on home
    const home = barHtml({ clients: [CLINICA], selectedClient: null, pageClientSlug: null });
    const homeSelector = clientSelectorSlice(home);
    expect(homeSelector).toContain('role="combobox"');
    expect(homeSelector).toContain(">Cliente</span>");
    expect(homeSelector).not.toContain(CLINICA.name);
    expect(submitButtonTag(home)).toContain(DISABLED);

    const page = barHtml({ clients: [LOJA, CLINICA], selectedClient: LOJA, pageClientSlug: LOJA.slug });
    expect(page).not.toContain(">Cliente<");
    expect(submitButtonTag(page)).not.toContain(DISABLED);
  });

  it("shows the optional due date field with the Sem prazo placeholder (D9)", () => {
    const page = barHtml({ clients: [LOJA], selectedClient: LOJA, pageClientSlug: LOJA.slug });
    expect(page).toContain("Prazo");
    expect(page).toContain('placeholder="Sem prazo"');
    expect(submitButtonTag(page)).not.toContain(DISABLED);
  });

  it("keeps the selector empty and submission blocked when a lost draft navigates to an active client page", () => {
    // Prepare the state with the bar's own rule: type on the shop page, lose the destination when the
    // shop leaves the list, then navigate to the clinic page, which is active and listed.
    let state = createQuickCreateState({
      availableClientIds: [LOJA.id, CLINICA.id],
      pageClientId: LOJA.id,
      pageClientSlug: LOJA.slug,
    });
    state = quickCreateReducer(state, { type: "titleChanged", title: "tarefa da loja" });
    state = quickCreateReducer(state, {
      type: "sync",
      availableClientIds: [CLINICA.id],
      pageClientId: null,
      pageClientSlug: LOJA.slug,
    });
    expect(state.kind).toBe("lost");
    state = quickCreateReducer(state, {
      type: "sync",
      availableClientIds: [CLINICA.id],
      pageClientId: CLINICA.id,
      pageClientSlug: CLINICA.slug,
    });
    expect(state.kind).toBe("lost");
    expect(state.hasDraft).toBe(true);

    // Hand that prepared state to the bar; it now renders on the active clinic page.
    hoisted.injectedDestination = state;
    try {
      const html = barHtml({ clients: [CLINICA], selectedClient: CLINICA, pageClientSlug: CLINICA.slug });
      const selector = clientSelectorSlice(html);
      expect(selector).toContain('role="combobox"');
      expect(selector).toContain(">Cliente</span>");
      expect(selector).not.toContain(CLINICA.name);
      expect(selector).not.toContain(DISABLED);
      expect(submitButtonTag(html)).toContain(DISABLED);
    } finally {
      hoisted.injectedDestination = null;
    }
  });
});
