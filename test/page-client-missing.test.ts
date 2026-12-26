import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

import { Workspace } from "@/app/_components/workspace/Workspace";
import { getWorkspaceProps } from "@/app/workspace-props";
import type { AuthUser } from "@/auth/users";
import { closeSharedDb } from "@/db/client";
import { createClient, createTask, updateClient } from "@/data";
import { createFixtures } from "./fixtures";
import { QuickCreateHarness } from "./quick-create-harness";

const fx = createFixtures();

afterEach(() => fx.cleanup());
afterAll(() => closeSharedDb());

// Astryx renders a disabled control as aria-disabled="true" (and withholds its handlers, so clicks never reach
// the caller) instead of the native disabled attribute, which would drop keyboard focus mid-action.
const DISABLED = 'aria-disabled="true"';

// The quick create bar renders title, client selector, priority and the submit button in order; the client
// selector sits between its label and the priority label, so slicing there isolates it.
// The search starts at the bar title field, so the first "Cliente" found is the selector label before its
// combobox button, not the placeholder text inside the button.
function clientSelectorSlice(html: string): string {
  const submit = html.indexOf(">Adicionar<");
  if (submit < 0) throw new Error("submit button not found");
  const barStart = html.indexOf('placeholder="Nova tarefa"');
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
  it("blocks the draft with an empty selector when the address client left the list, and says it is archived instead of listing every task", async () => {
    // Two clients exist; the open page names the shop, which is then archived elsewhere
    const loja = await createClient({ name: fx.name("Loja"), slug: fx.slug("loja") });
    const clinica = await createClient({ name: fx.name("Clínica"), slug: fx.slug("clinica") });
    const taskTitle = `${fx.run} tarefa da clínica`;
    await createTask({ clientId: clinica.id, title: taskTitle });
    await updateClient(loja.id, { archived: true });

    // The real path from the address: the same props builder the page calls, with data from the test database
    const { id: userId } = await fx.createUser();
    const viewer = { userId, isAdmin: true };
    const props = await getWorkspaceProps({ cliente: loja.slug }, viewer);
    expect(props.pageClientSlug).toBe(loja.slug);

    // The form, as "Nova tarefa" opens it with those props: an empty selector and a blocked submit
    const form = renderToStaticMarkup(
      createElement(QuickCreateHarness, {
        clients: props.clients,
        workstreams: props.workstreams,
        selectedClient: null,
        pageClientSlug: props.pageClientSlug,
      }),
    );
    const selector = clientSelectorSlice(form);
    expect(selector).toContain('role="combobox"');
    expect(selector).toContain(">Cliente</span>");
    expect(selector).not.toContain(clinica.name);
    expect(selector).not.toContain(DISABLED);
    expect(submitButtonTag(form)).toContain(DISABLED);

    // Its page and its tasks say the client is archived; no list of every client stands in for it (#178). The page hands
    // the signed-in user to the workspace alongside those props; a fictional user stands in
    const user: AuthUser = { id: "user-ficticio", email: "equipe@agencia.example.test", name: "Equipe Fictícia", avatarUrl: null, role: "admin" };
    for (const address of [{ cliente: loja.slug }, { cliente: loja.slug, visao: "tarefas" }, { cliente: loja.slug, grupo: "etapa" }]) {
      const props = await getWorkspaceProps(address, viewer);
      const html = renderToStaticMarkup(createElement(Workspace, { user, ...props }));
      expect(html).toContain("Este cliente está arquivado.");
      expect(html).not.toContain(taskTitle);
    }
  });
});
