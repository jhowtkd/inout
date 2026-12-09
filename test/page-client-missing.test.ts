import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

import { Workspace } from "@/app/_components/workspace/Workspace";
import { getWorkspaceProps } from "@/app/workspace-props";
import {
  nextDestinationLost,
  resolveQuickCreateClient,
} from "@/app/_components/workspace/quickCreateClient";
import { closeSharedDb } from "@/db/client";
import { createClient, createTask, updateClient } from "@/data";
import { createFixtures } from "./fixtures";

const fx = createFixtures();

afterEach(() => fx.cleanup());
afterAll(() => closeSharedDb());

// Astryx renders a disabled control as aria-disabled="true" (and withholds its handlers, so clicks never reach
// the caller) instead of the native disabled attribute, which would drop keyboard focus mid-action.
const DISABLED = 'aria-disabled="true"';

// The quick create bar renders title, client selector, priority and the submit button in order; the client
// selector sits between its label and the priority label, so slicing there isolates it even on the full page.
// The search starts at the bar title field, so the first "Cliente" found is the selector label before its
// combobox button, not the placeholder text inside the button.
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

describe("page client missing (page path)", () => {
  it("blocks the draft with an empty selector when the address client left the list, without changing the list", async () => {
    // Two clients exist; the open page names the shop, which is then archived elsewhere
    const loja = await createClient({ name: fx.name("Loja"), slug: fx.slug("loja") });
    const clinica = await createClient({ name: fx.name("Clínica"), slug: fx.slug("clinica") });
    const taskTitle = `${fx.run} tarefa da clínica`;
    await createTask({ clientId: clinica.id, title: taskTitle });
    await updateClient(loja.id, { archived: true });

    // The real path from the address: the same props builder the page calls, with data from the test database
    const props = await getWorkspaceProps({ cliente: loja.slug });
    expect(props.pageClientSlug).toBe(loja.slug);
    expect(props.filter.clientSlug).toBeNull();

    const html = renderToStaticMarkup(createElement(Workspace, props));

    // The draft keeps no destination: an empty selector and a blocked submit, with nothing else locked
    const selector = clientSelectorSlice(html);
    expect(selector).toContain('role="combobox"');
    expect(selector).toContain(">Cliente</span>");
    expect(selector).not.toContain(clinica.name);
    expect(selector).not.toContain(DISABLED);
    expect(submitButtonTag(html)).toContain(DISABLED);

    // The task list keeps showing the unfiltered view, as before this fix
    expect(html).toContain(taskTitle);
  });
});

describe("nextDestinationLost", () => {
  it("keeps the draft blocked after the filter is cleared without an explicit choice", () => {
    // Home without any loss stays free; a loss sets the flag
    expect(nextDestinationLost(false, false)).toBe(false);
    expect(nextDestinationLost(false, true)).toBe(true);
    // Clearing the filter ("Minhas Tarefas") after the loss does not give the draft a destination back
    expect(nextDestinationLost(true, false)).toBe(true);
    expect(nextDestinationLost(true, true)).toBe(true);

    // The stuck flag still blocks creation at the resolver, even with the initial client listed
    const stuck = nextDestinationLost(true, false);
    expect(
      resolveQuickCreateClient({
        pageClientId: null,
        destinationLost: stuck,
        chosenClientId: null,
        initialClientId: "clinica-id",
        availableClientIds: ["clinica-id"],
        hasChosen: false,
      }),
    ).toBeNull();
  });
});
