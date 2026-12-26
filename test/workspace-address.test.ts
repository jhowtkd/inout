import { describe, expect, it } from "vitest";
import {
  EMPTY_WORKSPACE_FILTER,
  parseWorkspaceFilter,
  parseWorkspaceView,
  workspaceAddress,
  type WorkspaceFilter,
  type WorkspaceView,
} from "@/app/workspace-filter";

const FRONT = "0c1f7a52-6b1d-4c1e-9a53-0d6a3a0f6c11";

/** What the page reads from an address, like Next.js hands it over. */
function read(address: string): { view: WorkspaceView; filter: WorkspaceFilter } {
  const params: Record<string, string> = Object.fromEntries(new URL(address, "http://inout.test").searchParams);
  return { view: parseWorkspaceView(params), filter: parseWorkspaceFilter(params) };
}

describe("which screen an address opens (#166)", () => {
  it.each([
    ["/", "today"],
    ["/?visao=hoje", "today"],
    ["/?visao=tarefas", "tasks"],
    ["/?visao=alertas", "alerts"],
    ["/?visao=diretoria", "director"],
    // Links shared before "/" opened Hoje still open the list they were filtering
    ["/?status=todo", "tasks"],
    [`/?frente=${FRONT}`, "tasks"],
    ["/?busca=banner", "tasks"],
    // The grouping by deadline is gone (#171); its links still open the tasks
    ["/?grupo=prazo", "tasks"],
    ["/?grupo=etapa", "tasks"],
    ["/?atraso=ate7", "tasks"],
    ["/?atraso=todas&clientes=outros", "tasks"],
    ["/?visao=tarefas&lista=sem-prazo", "tasks"],
    // The table of addresses (#160) opens the list with its screen: on its own the parameter asks for nothing
    ["/?lista=sem-prazo", "today"],
    ["/?visao=tarefas&lista=atrasadas&faixa=paradas", "tasks"],
    ["/?faixa=paradas", "today"],
    // The task on its own opens over the first screen; with a screen or a filter it keeps the one behind
    ["/?tarefa=IN-123", "today"],
    ["/?visao=tarefas&tarefa=IN-123", "tasks"],
    ["/?visao=alertas&tarefa=IN-123", "alerts"],
    // The client alone opens its page (#178), with a task over it or not; anything of the list keeps the list
    ["/?cliente=loja-aurora", "client"],
    ["/?cliente=loja-aurora&tarefa=IN-123", "client"],
    ["/?cliente=Loja Aurora", "client"],
    ["/?visao=desconhecida&cliente=loja-aurora", "client"],
    ["/?cliente=loja-aurora&faixa=ate7", "tasks"],
    ["/?cliente=loja-aurora&visao=tarefas", "tasks"],
    ["/?cliente=loja-aurora&visao=hoje", "today"],
    ["/?cliente=loja-aurora&status=todo", "tasks"],
    ["/?cliente=loja-aurora&status=etapa-que-nao-existe", "tasks"],
    [`/?cliente=loja-aurora&frente=${FRONT}`, "tasks"],
    ["/?cliente=loja-aurora&busca=banner", "tasks"],
    ["/?cliente=loja-aurora&grupo=prazo", "tasks"],
    ["/?cliente=loja-aurora&lista=sem-prazo", "tasks"],
    ["/?cliente=loja-aurora&dia=2026-12-18", "tasks"],
    ["/?cliente=loja-aurora&atraso=todas&com=cliente&de=cliente", "tasks"],
    // An unknown screen is dropped, and what is left of the address decides
    ["/?visao=desconhecida", "today"],
    ["/?visao=desconhecida&busca=banner", "tasks"],
    // An old link whose value no longer exists still asked for the list, now without that filter
    ["/?status=etapa-que-nao-existe", "tasks"],
    ["/?cliente=", "today"],
  ] as const)("%s opens %s", (address, view) => {
    expect(read(address).view).toBe(view);
  });

  it("drops an unknown screen value even when it comes twice", () => {
    expect(parseWorkspaceView({ visao: ["alertas", "diretoria"] })).toBe("alerts");
    expect(parseWorkspaceView({ visao: ["desconhecida", "diretoria"] })).toBe("today");
  });
});

describe("the address of each screen (#166)", () => {
  it.each([
    ["today", {}, "/?visao=hoje"],
    ["tasks", {}, "/?visao=tarefas"],
    ["alerts", {}, "/?visao=alertas"],
    ["director", {}, "/?visao=diretoria"],
    ["clients", {}, "/?visao=clientes"],
    ["tasks", { clientSlug: "loja-aurora" }, "/?cliente=loja-aurora&visao=tarefas"],
    // The page of a client is the client and nothing else; without one there is no page to name
    ["client", { clientSlug: "loja-aurora" }, "/?cliente=loja-aurora"],
    ["client", { clientSlug: "loja-aurora", taskCode: "IN-7" }, "/?cliente=loja-aurora&tarefa=IN-7"],
    ["client", { clientSlug: "loja-aurora", status: "todo", group: "undated" }, "/?cliente=loja-aurora"],
    ["client", {}, "/?visao=clientes"],
    [
      "tasks",
      { overdue: "todas", clientSlug: "loja-aurora", holder: "client", origin: "client", topicCode: "IN-9" },
      "/?cliente=loja-aurora&atraso=todas&com=cliente&assunto=IN-9&de=cliente",
    ],
    // A filter already says "list", so the addresses people know stay as they are
    ["tasks", { byStage: true }, "/?grupo=etapa"],
    ["tasks", { overdue: "ate7", taskCode: "IN-7" }, "/?atraso=ate7&tarefa=IN-7"],
    [
      "tasks",
      { overdue: "todas", clientSlug: "loja-aurora", holder: "client", origin: "director" },
      "/?cliente=loja-aurora&atraso=todas&com=cliente&de=diretoria",
    ],
    [
      "tasks",
      { overdue: "todas", holder: "client", origin: "clients" },
      "/?atraso=todas&com=cliente&de=clientes",
    ],
    ["tasks", { group: "upcoming" }, "/?lista=a-vencer&visao=tarefas"],
    ["tasks", { group: "overdue", late: "paradas" }, "/?lista=atrasadas&faixa=paradas&visao=tarefas"],
    ["tasks", { clientSlug: "loja-aurora", late: "ate7" }, "/?cliente=loja-aurora&faixa=ate7&visao=tarefas"],
    ["tasks", { behind: { day: "2026-12-18", except: ["IN-1", "IN-2"] } }, "/?dia=2026-12-18&exceto=IN-1%2CIN-2&visao=tarefas"],
    ["tasks", { taskCode: "IN-7" }, "/?tarefa=IN-7&visao=tarefas"],
    ["today", { taskCode: "IN-7" }, "/?tarefa=IN-7&visao=hoje"],
    ["alerts", { clientSlug: "loja-aurora", taskCode: "IN-7" }, "/?cliente=loja-aurora&tarefa=IN-7&visao=alertas"],
  ] as const)("%s with %j is %s", (view, patch, address) => {
    expect(workspaceAddress({ ...EMPTY_WORKSPACE_FILTER, ...patch } as WorkspaceFilter, view)).toBe(address);
  });

  it("reads back the screen and the filter it was written from", () => {
    const filters: Partial<WorkspaceFilter>[] = [
      {},
      { clientSlug: "loja-aurora" },
      { status: "todo", search: "banner & vídeo" },
      { workstreamId: FRONT },
      { byStage: true },
      { byStage: true, clientSlug: "loja-aurora", group: "undated" },
      { overdue: "todas", otherClients: true },
      { overdue: "todas", otherClients: true, holder: "agency", origin: "director" },
      { overdue: "todas", clientSlug: "loja-aurora", holder: "client", origin: "clients" },
      { overdue: "todas", clientSlug: "loja-aurora", holder: "client", origin: "client", topicCode: "IN-9" },
      { overdue: "mais30", holder: "client", taskCode: "IN-42" },
      { group: "undated" },
      { group: "overdue", late: "paradas" },
      { clientSlug: "loja-aurora", status: "todo", workstreamId: FRONT, search: "arte", late: "8a30" },
      { behind: { group: "with_client", except: ["IN-1", "IN-23"] }, taskCode: "IN-42" },
      { behind: { day: "2026-12-18", except: ["IN-1"] } },
      { taskCode: "IN-42" },
      { clientSlug: "loja-aurora", taskCode: "IN-42" },
    ];
    for (const view of ["today", "tasks", "clients", "alerts", "director"] as const) {
      for (const patch of filters) {
        const filter = { ...EMPTY_WORKSPACE_FILTER, ...patch };
        expect(read(workspaceAddress(filter, view)), `${view} ${JSON.stringify(patch)}`).toEqual({ view, filter });
      }
    }
  });

  it("drops who holds the task and where the list came from when they are unknown or there is no overdue list", () => {
    expect(read("/?atraso=todas&com=todos&de=outra").filter).toEqual({ ...EMPTY_WORKSPACE_FILTER, overdue: "todas" });
    expect(read("/?com=cliente&de=diretoria")).toEqual({ view: "today", filter: EMPTY_WORKSPACE_FILTER });
    // The way back to the page of a client needs the client, and a topic needs a code
    expect(read("/?atraso=todas&de=cliente&assunto=abc").filter).toEqual({ ...EMPTY_WORKSPACE_FILTER, overdue: "todas" });
    expect(read("/?assunto=IN-9")).toEqual({ view: "today", filter: EMPTY_WORKSPACE_FILTER });
  });

  it("drops a band of lateness that does not exist, or where the list has none", () => {
    for (const query of ["faixa=todas", "faixa=Paradas", "faixa="]) {
      expect(read(`/?visao=tarefas&${query}`).filter, query).toEqual(EMPTY_WORKSPACE_FILTER);
    }
    for (const query of ["grupo=etapa", "status=done", "atraso=todas", "dia=2026-12-18"]) {
      expect(read(`/?visao=tarefas&${query}&faixa=ate7`).filter, query).not.toHaveProperty("late");
    }
  });

  it("drops a list, a day or a code left out that does not exist, and one list never adds to the other", () => {
    for (const query of ["lista=todas", "dia=2026-02-31", "dia=hoje", "exceto=IN-1"]) {
      expect(read(`/?visao=tarefas&${query}`).filter, query).toEqual(EMPTY_WORKSPACE_FILTER);
    }
    expect(read("/?visao=tarefas&lista=atrasadas&dia=2026-12-18&exceto=in-1,IN-1,abc,").filter.behind).toEqual({
      group: "overdue",
      except: ["IN-1"],
    });
    expect(read("/?atraso=todas&lista=sem-prazo").filter).toEqual({ ...EMPTY_WORKSPACE_FILTER, overdue: "todas" });
  });
});
