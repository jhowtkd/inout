import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QuickCreateBar } from "@/app/_components/workspace/QuickCreateBar";
import type { ClientSummary } from "@/data/types";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));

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
  };
}

const LOJA = summary("loja-id", "Loja Vento Sul", "loja-vento-sul");
const CLINICA = summary("clinica-id", "Clínica Horizonte", "clinica-horizonte");

function barHtml(args: {
  clients: ClientSummary[];
  selectedClient: ClientSummary | null;
  pageClientSlug: string | null;
}): string {
  return renderToStaticMarkup(createElement(QuickCreateBar, args));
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

    // The home view still targets the first client shown, and a listed client page still hides the selector and
    // submits there: the block above only answers a page client that left the list
    const home = barHtml({ clients: [CLINICA], selectedClient: null, pageClientSlug: null });
    expect(clientSelectorSlice(home)).toContain(`>${CLINICA.name}</span>`);
    expect(home).not.toContain(DISABLED);

    const page = barHtml({ clients: [LOJA, CLINICA], selectedClient: LOJA, pageClientSlug: LOJA.slug });
    expect(page).not.toContain(">Cliente<");
    expect(submitButtonTag(page)).not.toContain(DISABLED);
  });
});
