import type { SearchSource, SearchableItem } from "@astryxdesign/core/Typeahead";
import type { ColorMode } from "@/app/theme-mode";
import { foldForSearch } from "@/search-text";
import type { TaskSearchHit } from "@/data/types";

/** How long the palette waits after the last keystroke before asking the server for tasks. */
export const PALETTE_SEARCH_DELAY_MS = 200;

export const PALETTE_GROUPS = { tasks: "Tarefas", clients: "Clientes", actions: "Ações" } as const;

export const PALETTE_ACTION_IDS = {
  today: "action:today",
  tasks: "action:tasks",
  clients: "action:clients",
  alerts: "action:alerts",
  director: "action:director",
  theme: "action:theme",
  newTask: "action:new-task",
} as const;

export interface PaletteItemData {
  group: string;
  kind: "Tarefa" | "Cliente" | "Ação";
  code?: string;
  title?: string;
  clientName?: string;
}

export type PaletteItem = SearchableItem<PaletteItemData>;

export interface PaletteLocalContext {
  mode: ColorMode;
  clients: readonly { name: string; slug: string }[];
}

export function paletteActions(mode: ColorMode): { id: string; label: string }[] {
  return [
    { id: PALETTE_ACTION_IDS.today, label: "Ir para Hoje" },
    { id: PALETTE_ACTION_IDS.tasks, label: "Ir para Tarefas" },
    { id: PALETTE_ACTION_IDS.clients, label: "Ir para Clientes" },
    { id: PALETTE_ACTION_IDS.alerts, label: "Ir para Alertas" },
    { id: PALETTE_ACTION_IDS.director, label: "Ir para Diretoria" },
    { id: PALETTE_ACTION_IDS.theme, label: mode === "light" ? "Usar tema escuro" : "Usar tema claro" },
    { id: PALETTE_ACTION_IDS.newTask, label: "Nova tarefa" },
  ];
}

function taskItem(hit: TaskSearchHit): PaletteItem {
  return {
    id: `task:${hit.code}`,
    label: `${hit.code} ${hit.title}`,
    auxiliaryData: {
      group: PALETTE_GROUPS.tasks,
      kind: "Tarefa",
      code: hit.code,
      title: hit.title,
      clientName: hit.clientName,
    },
  };
}

function clientItem(client: { name: string; slug: string }): PaletteItem {
  return {
    id: `client:${client.slug}`,
    label: client.name,
    auxiliaryData: { group: PALETTE_GROUPS.clients, kind: "Cliente", title: client.name },
  };
}

function actionItem(action: { id: string; label: string }): PaletteItem {
  return {
    id: action.id,
    label: action.label,
    auxiliaryData: { group: PALETTE_GROUPS.actions, kind: "Ação", title: action.label },
  };
}

/**
 * Search source of the command palette. Bootstrap (opening with no query) answers locally and instantly:
 * clients and the fixed actions, never a server call. Typing filters clients and actions by accent-insensitive
 * text and waits 200 ms after the last keystroke before asking for tasks; a new search cancels the waiting
 * one. Results arrive grouped in the order Tarefas, Clientes, Ações.
 */
export function createPaletteSearchSource({
  read,
  searchTasks,
  onTasksSettled,
}: {
  read: () => PaletteLocalContext;
  searchTasks: (query: string) => Promise<TaskSearchHit[]>;
  /** Whether the tasks of the current search could be read; the late answer of an older one is not told. */
  onTasksSettled?: (hasRead: boolean) => void;
}): SearchSource<PaletteItem> {
  let generation = 0;
  let pending: { timer: ReturnType<typeof setTimeout>; settle: (items: PaletteItem[]) => void } | null = null;

  const cancel = () => {
    generation += 1;
    if (pending) {
      clearTimeout(pending.timer);
      pending.settle([]);
      pending = null;
    }
  };

  const local = (query: string) => {
    const context = read();
    const needle = foldForSearch(query);
    const clients = context.clients
      .filter((client) => !needle || foldForSearch(client.name).includes(needle))
      .map(clientItem);
    const actions = paletteActions(context.mode)
      .filter((action) => !needle || foldForSearch(action.label).includes(needle))
      .map(actionItem);
    return { clients, actions };
  };

  const bootstrap = (): PaletteItem[] => {
    const { clients, actions } = local("");
    return [...clients, ...actions];
  };

  const source: SearchSource<PaletteItem> = {
    cancel,
    bootstrap,
    search: (query) => {
      const text = query.trim();
      if (!text) return bootstrap();
      cancel();
      const ticket = generation;
      const { clients, actions } = local(text);
      return new Promise<PaletteItem[]>((resolve) => {
        const timer = setTimeout(async () => {
          pending = null;
          let tasks: PaletteItem[] = [];
          let hasRead = true;
          try {
            tasks = (await searchTasks(text)).map(taskItem);
          } catch {
            hasRead = false;
          }
          if (ticket !== generation) {
            resolve([]);
            return;
          }
          onTasksSettled?.(hasRead);
          resolve([...tasks, ...clients, ...actions]);
        }, PALETTE_SEARCH_DELAY_MS);
        pending = { timer, settle: resolve };
      });
    },
  };
  return source;
}
