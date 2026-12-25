import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PALETTE_ACTION_IDS,
  PALETTE_GROUPS,
  PALETTE_SEARCH_DELAY_MS,
  createPaletteSearchSource,
  paletteActions,
} from "@/app/_components/workspace/paletteSearch";
import type { TaskSearchHit } from "@/data/types";
import type { ColorMode } from "@/app/theme-mode";
import type { PaletteItem } from "@/app/_components/workspace/paletteSearch";

afterEach(() => {
  vi.useRealTimers();
});

const clients = [
  { name: "Loja Aurora", slug: "loja-aurora" },
  { name: "Studio Tema", slug: "studio-tema" },
];

function hit(code: string, title = "Revisar criativos", clientName = "Loja Aurora"): TaskSearchHit {
  return { id: `id-${code}`, code, title, clientName, status: "todo" };
}

function makeSource({
  mode = "light" as ColorMode,
  searchTasks = vi.fn(async () => [hit("IN-310")]),
}: {
  mode?: ColorMode;
  searchTasks?: (query: string) => Promise<TaskSearchHit[]>;
} = {}) {
  const source = createPaletteSearchSource({
    read: () => ({ mode, clients }),
    searchTasks,
  });
  return { source, searchTasks };
}

describe("command palette search source", () => {
  it("opens from local data only: clients and the seven actions, no server call", () => {
    const { source, searchTasks } = makeSource();
    const items = source.bootstrap() as PaletteItem[];
    expect(searchTasks).not.toHaveBeenCalled();
    expect(items.map((item) => item.id)).toEqual([
      "client:loja-aurora",
      "client:studio-tema",
      PALETTE_ACTION_IDS.today,
      PALETTE_ACTION_IDS.tasks,
      PALETTE_ACTION_IDS.clients,
      PALETTE_ACTION_IDS.alerts,
      PALETTE_ACTION_IDS.director,
      PALETTE_ACTION_IDS.theme,
      PALETTE_ACTION_IDS.newTask,
    ]);
    expect(items.map((item) => item.auxiliaryData?.group)).toEqual([
      PALETTE_GROUPS.clients,
      PALETTE_GROUPS.clients,
      PALETTE_GROUPS.actions,
      PALETTE_GROUPS.actions,
      PALETTE_GROUPS.actions,
      PALETTE_GROUPS.actions,
      PALETTE_GROUPS.actions,
      PALETTE_GROUPS.actions,
      PALETTE_GROUPS.actions,
    ]);
    const actions = items.slice(2).map((item) => item.label);
    expect(actions).toEqual([
      "Ir para Hoje",
      "Ir para Tarefas",
      "Ir para Clientes",
      "Ir para Alertas",
      "Ir para Diretoria",
      "Usar tema escuro",
      "Nova tarefa",
    ]);
  });

  it("switches the theme action label with the current mode", () => {
    expect(paletteActions("dark").find((action) => action.id === PALETTE_ACTION_IDS.theme)?.label).toBe(
      "Usar tema claro",
    );
    const { source } = makeSource({ mode: "dark" });
    const items = source.bootstrap() as PaletteItem[];
    expect(items.find((item) => item.id === PALETTE_ACTION_IDS.theme)?.label).toBe("Usar tema claro");
  });

  it("waits 200 ms after the last keystroke before searching tasks and groups tasks, clients, actions in order", async () => {
    vi.useFakeTimers();
    const searchTasks = vi.fn(async () => [hit("IN-310", "Tema da campanha")]);
    const { source } = makeSource({ searchTasks });
    const pending = source.search("tema");

    expect(searchTasks).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(PALETTE_SEARCH_DELAY_MS - 1);
    expect(searchTasks).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(searchTasks).toHaveBeenCalledTimes(1);
    expect(searchTasks).toHaveBeenCalledWith("tema");

    const items = await pending;
    expect(items.map((item) => item.id)).toEqual(["task:IN-310", "client:studio-tema", PALETTE_ACTION_IDS.theme]);
    expect(items.map((item) => item.auxiliaryData?.group)).toEqual([
      PALETTE_GROUPS.tasks,
      PALETTE_GROUPS.clients,
      PALETTE_GROUPS.actions,
    ]);
    expect(items[0].auxiliaryData).toMatchObject({ kind: "Tarefa", code: "IN-310", title: "Tema da campanha" });
    expect(items[1].auxiliaryData).toMatchObject({ kind: "Cliente" });
    expect(items[2].auxiliaryData).toMatchObject({ kind: "Ação" });
    expect(items[0].label).toContain("IN-310");
  });

  it("cancels a waiting search and drops its answer", async () => {
    vi.useFakeTimers();
    const searchTasks = vi.fn(async () => [hit("IN-310")]);
    const { source } = makeSource({ searchTasks });
    const pending = source.search("revis") as Promise<PaletteItem[]>;
    source.cancel?.();
    await vi.advanceTimersByTimeAsync(PALETTE_SEARCH_DELAY_MS * 2);
    expect(searchTasks).not.toHaveBeenCalled();
    await expect(pending).resolves.toEqual([]);
  });

  it("only asks the server for the newest query when typing quickly", async () => {
    vi.useFakeTimers();
    const searchTasks = vi.fn(async (query: string) => [hit("IN-310", query)]);
    const { source } = makeSource({ searchTasks });
    const first = source.search("rev");
    await vi.advanceTimersByTimeAsync(100);
    const second = source.search("revis");
    await vi.advanceTimersByTimeAsync(100);
    expect(searchTasks).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(searchTasks).toHaveBeenCalledTimes(1);
    expect(searchTasks).toHaveBeenCalledWith("revis");
    await expect(first).resolves.toEqual([]);
    const items = await second;
    expect(items[0].auxiliaryData?.title).toBe("revis");
  });

  it("filters clients and actions locally without accents and keeps them when the server fails", async () => {
    vi.useFakeTimers();
    const searchTasks = vi.fn(async () => {
      throw new Error("offline");
    });
    const { source } = makeSource({ searchTasks });
    const pending = source.search("AURORA");
    await vi.advanceTimersByTimeAsync(PALETTE_SEARCH_DELAY_MS);
    const items = await pending;
    expect(items.map((item) => item.id)).toEqual(["client:loja-aurora"]);

    const accentPending = source.search("diretoria");
    await vi.advanceTimersByTimeAsync(PALETTE_SEARCH_DELAY_MS);
    const accentItems = await accentPending;
    expect(accentItems.map((item) => item.id)).toEqual([PALETTE_ACTION_IDS.director]);
  });

  it("answers an empty or blank query locally without touching the server", () => {
    const { source, searchTasks } = makeSource();
    const result = source.search("   ") as PaletteItem[];
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
    expect(searchTasks).not.toHaveBeenCalled();
  });
});
