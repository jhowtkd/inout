"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Button } from "@astryxdesign/core/Button";
import {
  CommandPalette as AstryxCommandPalette,
  CommandPaletteFooter,
  CommandPaletteInput,
  useCommandPaletteContext,
} from "@astryxdesign/core/CommandPalette";
import { Icon } from "@astryxdesign/core/Icon";
import { Kbd } from "@astryxdesign/core/Kbd";
import { HStack, StackItem } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { isImeKeyEvent } from "@astryxdesign/core/utils";
import { searchTasksAction } from "@/app/actions";
import { useThemeMode } from "@/app/providers";
import type { WorkspaceView } from "@/app/workspace-filter";
import type { ClientSummary } from "@/data/types";
import {
  PALETTE_ACTION_IDS,
  createPaletteSearchSource,
  type PaletteItem,
} from "./paletteSearch";
import { useIsCompact } from "./useViewport";

const EMPTY_TEXT = "Nada encontrado. Tente o código da tarefa ou o nome do cliente.";

function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(target.closest("[contenteditable]:not([contenteditable='false'])"));
}

function renderPaletteItem(item: PaletteItem) {
  const data = item.auxiliaryData;
  return (
    <HStack gap={2} vAlign="center" width="100%">
      {data?.code ? (
        <Text type="code" color="secondary">
          {data.code}
        </Text>
      ) : null}
      <StackItem size="fill">
        <Text type="body" maxLines={1}>
          {data?.title ?? item.label}
        </Text>
      </StackItem>
      <Text type="supporting" color="secondary">
        {data?.kind}
      </Text>
    </HStack>
  );
}

/**
 * Astryx leaves every search result unselected. When the settled results are a
 * single task, make it active so Enter opens it; anything else waits for an
 * explicit choice, so Enter never runs an action or overrides what the arrows
 * picked. Enter stays inert while a newer query is still loading so a stale
 * option cannot run.
 */
function PaletteInput({ onType }: { onType: () => void }) {
  const ctx = useCommandPaletteContext();
  const settledResultsRef = useRef<readonly unknown[] | null>(null);
  const isLoadingRef = useRef(false);

  useEffect(() => {
    if (!ctx || ctx.isBusy) return;
    if (settledResultsRef.current === ctx.searchResults) return;
    settledResultsRef.current = ctx.searchResults;
    isLoadingRef.current = false;
    const [only, ...others] = ctx.selectableItems;
    if (others.length === 0 && only?.value.startsWith("task:")) ctx.setHighlightedIndex(0);
  }, [ctx]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || isImeKeyEvent(event.nativeEvent)) return;
    if (ctx?.isBusy || isLoadingRef.current) event.preventDefault();
  };

  return (
    <CommandPaletteInput
      label="Buscar tarefa, cliente ou comando"
      placeholder="Buscar tarefa, cliente ou comando"
      onKeyDown={handleKeyDown}
      onValueChange={(value) => {
        isLoadingRef.current = true;
        onType();
        ctx?.setSearch(value);
      }}
    />
  );
}

/**
 * Command palette launcher: "Buscar" on top of every screen (its drawing alone below 1280 px), Ctrl K / Cmd K shortcut and the Astryx
 * CommandPalette dialog. Opening and bootstrap are local and immediate; task search waits 200 ms after
 * the last keystroke and goes through a read-only server action.
 */
export function CommandPalette({
  clients,
  hasClientsFailed = false,
  onOpenTask,
  onOpenClient,
  onOpenView,
  onNewTask,
}: {
  clients: ClientSummary[];
  /** The clients could not be read: not finding one says nothing about it. */
  hasClientsFailed?: boolean;
  onOpenTask: (code: string) => void;
  onOpenClient: (slug: string) => void;
  onOpenView: (view: WorkspaceView) => void;
  onNewTask: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [hasSearchFailed, setHasSearchFailed] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const selectedRef = useRef(false);
  const isCompact = useIsCompact();
  const { mode, toggleMode } = useThemeMode();

  const searchSource = useMemo(
    () =>
      createPaletteSearchSource({
        read: () => ({ mode, clients }),
        searchTasks: async (query) => {
          const result = await searchTasksAction(query);
          if (!result.ok) throw new Error("task search failed");
          return result.data;
        },
        onTasksSettled: (hasRead) => setHasSearchFailed(!hasRead),
      }),
    [clients, mode],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.shiftKey) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() !== "k") return;
      if (isTextEntryTarget(event.target)) return;
      event.preventDefault();
      setIsOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const open = () => {
    selectedRef.current = false;
    setIsOpen(true);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setIsOpen(nextOpen);
    setHasSearchFailed(false);
    if (!nextOpen && !selectedRef.current) triggerRef.current?.focus();
  };

  const select = (value: string) => {
    selectedRef.current = true;
    if (value.startsWith("task:")) {
      onOpenTask(value.slice("task:".length));
      return;
    }
    if (value.startsWith("client:")) {
      onOpenClient(value.slice("client:".length));
      return;
    }
    if (value === PALETTE_ACTION_IDS.today) onOpenView("today");
    else if (value === PALETTE_ACTION_IDS.tasks) onOpenView("tasks");
    else if (value === PALETTE_ACTION_IDS.clients) onOpenView("clients");
    else if (value === PALETTE_ACTION_IDS.alerts) onOpenView("alerts");
    else if (value === PALETTE_ACTION_IDS.director) onOpenView("director");
    else if (value === PALETTE_ACTION_IDS.theme) toggleMode();
    else if (value === PALETTE_ACTION_IDS.newTask) onNewTask();
  };

  const failure = hasSearchFailed
    ? "Não foi possível buscar tarefas agora. Mude o texto para tentar de novo."
    : hasClientsFailed
      ? "Os clientes não carregaram: um nome pode faltar aqui."
      : null;
  const emptyText = failure ?? EMPTY_TEXT;
  const triggerLabel = "Buscar ou executar um comando";

  return (
    <>
      <Button
        ref={triggerRef}
        className="inout-frame-search"
        variant="ghost"
        size="lg"
        isIconOnly={isCompact}
        label={triggerLabel}
        tooltip="Tarefa, cliente ou comando (Ctrl ou Cmd K)"
        icon={<Icon icon="search" />}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-keyshortcuts="Control+K Meta+K"
        onClick={open}
      >
        {isCompact ? undefined : "Buscar"}
      </Button>
      {isOpen ? (
        <AstryxCommandPalette
          isOpen
          onOpenChange={handleOpenChange}
          searchSource={searchSource}
          label="Buscar ou executar"
          input={<PaletteInput onType={() => setHasSearchFailed(false)} />}
          footer={
            <CommandPaletteFooter>
              {failure ? (
                <Text type="supporting" role="status">
                  {failure}
                </Text>
              ) : null}
              <HStack gap={4} vAlign="center" wrap="wrap">
                <HStack gap={1} vAlign="center">
                  <Kbd keys="up" />
                  <Kbd keys="down" />
                  <Text type="supporting" color="secondary">
                    navegar
                  </Text>
                </HStack>
                <HStack gap={1} vAlign="center">
                  <Kbd keys="enter" />
                  <Text type="supporting" color="secondary">
                    abrir
                  </Text>
                </HStack>
                <HStack gap={1} vAlign="center">
                  <Kbd keys="escape" />
                  <Text type="supporting" color="secondary">
                    fechar
                  </Text>
                </HStack>
              </HStack>
            </CommandPaletteFooter>
          }
          renderItem={renderPaletteItem}
          onValueChange={select}
          emptySearchText={emptyText}
          emptyBootstrapText={emptyText}
        />
      ) : null}
    </>
  );
}
