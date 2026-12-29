"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { listOverdueTasksAction } from "@/app/actions";
import { normalizeSearch } from "@/app/workspace-filter";
import type { WorkspaceProps } from "@/app/workspace-props";
import { OVERDUE_SLICES, TASK_GROUP_PAGE_SIZE, type ClientSummary, type OverdueHolder, type OverdueSlice, type TaskLine } from "@/data/types";
import { STATUS_LABELS, formatCount, plural } from "./labels";
import { StageMark } from "./StageMark";
import { dueWords, subtaskOf } from "./todayCopy";
import { useLoadMoreFocus } from "./useLoadMoreFocus";
import { useIsPhone } from "./useViewport";

const SLICE_LABELS: Record<OverdueSlice, string | null> = {
  todas: null,
  ate7: "há até 7 dias",
  "8a30": "de 8 a 30 dias",
  mais30: "há mais de 30 dias",
};

const HOLDER_LABELS: Record<OverdueHolder, string> = { agency: "com a agência", client: "com o cliente" };

/** Header subtitle of the overdue list: how many, which slice and whose, in the words of the "Hoje" view. */
export function overdueSubtitle(
  total: number,
  slice: OverdueSlice,
  isAgencyWide: boolean,
  isScoped = false,
  holder?: OverdueHolder,
  topic?: string,
): string {
  // A list cut to some clients is everyone's work there, not the whole agency's.
  const whose = !isAgencyWide ? "atribuídas a você" : isScoped ? "de toda a equipe" : "na agência toda";
  return [
    `${formatCount(total)} ${total === 1 ? "tarefa atrasada" : "tarefas atrasadas"}`,
    holder ? HOLDER_LABELS[holder] : null,
    SLICE_LABELS[slice],
    topic ? `assunto ${topic}` : null,
    `${whose}, contando subtarefas`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The tasks behind a number of the "Hoje" view or of Diretoria. Flat on purpose: a subtask is a line of its own, as it is in
 * the count. A line opens the detail panel, where the task is edited and advanced. Overdue rows come 50 at a time.
 */
export function OverdueList({
  tasks,
  page,
  clients,
  today,
  onOpenTask,
  backLabel,
  onBack,
  emptyText = "Nenhuma tarefa atrasada neste recorte.",
}: {
  tasks: readonly TaskLine[];
  page?: WorkspaceProps["overduePage"];
  clients: readonly ClientSummary[];
  today: string;
  onOpenTask: (code: string) => void;
  /** Names the screen the list was opened from. */
  backLabel: string;
  onBack: () => void;
  emptyText?: string;
}) {
  const isPhone = useIsPhone();
  const size = isPhone ? "lg" : "md";
  const [shown, setShown] = useState(TASK_GROUP_PAGE_SIZE);
  const moreFrom = useRef<number | null>(null);
  const [filters, setFilters] = useState({ search: "", slice: "todas" as OverdueSlice, clientId: "" });
  const [loaded, setLoaded] = useState<{
    source: readonly TaskLine[];
    filters: typeof filters;
    shown: number;
    lines: readonly TaskLine[];
    total: number;
    failed: boolean;
  } | null>(null);
  const { announcement, afterBatchLoaded, afterBatchFailed, retryRefFor, clearLoadMoreFocus } = useLoadMoreFocus<"more">();
  const change = (patch: Partial<typeof filters>) => {
    setFilters({ ...filters, ...patch });
    setLoaded(null);
    moreFrom.current = null;
    setShown(TASK_GROUP_PAGE_SIZE);
    clearLoadMoreFocus();
  };
  const search = normalizeSearch(filters.search);
  const narrowed = Boolean(search || filters.clientId || filters.slice !== "todas");
  const initial = !page || (!narrowed && shown === TASK_GROUP_PAGE_SIZE);
  const current = initial ? null : loaded;
  const lines = current?.lines ?? tasks;
  const total = current?.total ?? page?.total ?? tasks.length;
  const pending = !initial && (current?.source !== tasks || current.filters !== filters || current.shown !== shown);
  const failed = !pending && current?.failed;
  const left = total - (page && pending ? lines.length : shown);

  const startingRows = useEffectEvent(() => loaded);
  useEffect(() => {
    if (!page || initial) return;
    let cancelled = false;
    const previous = startingRows();
    const appending = previous?.source === tasks && previous.filters === filters && previous.shown < shown;
    const load = async () => {
      // After a page refresh reload every extra batch before replacing any of the visible rows.
      const result = appending ? [...previous.lines] : narrowed ? [] : [...tasks];
      const start = result.length;
      let count = narrowed ? Infinity : page.total;
      const seen = new Set(result.map((line) => line.id));
      for (let offset = start; offset < Math.min(shown, count); offset += TASK_GROUP_PAGE_SIZE) {
        const answer = await listOverdueTasksAction({
          ...page.filter,
          ...(filters.clientId ? { clientId: filters.clientId } : {}),
          ...(filters.slice !== "todas" ? { slice: filters.slice } : {}),
          search,
          offset,
        }).catch(() => null);
        if (cancelled) return;
        if (!answer?.ok) {
          setLoaded({ source: tasks, filters, shown, lines: previous?.lines ?? tasks, total: previous?.total ?? page.total, failed: true });
          if (moreFrom.current !== null) afterBatchFailed("more");
          return;
        }
        count = answer.data.total;
        for (const line of answer.data.lines) {
          if (!seen.has(line.id)) result.push(line);
          seen.add(line.id);
        }
      }
      setLoaded({ source: tasks, filters, shown, lines: result, total: count, failed: false });
      if (moreFrom.current !== null) {
        afterBatchLoaded(result[moreFrom.current]?.id ?? null, result.length - moreFrom.current);
        moreFrom.current = null;
      }
    };
    const timer = setTimeout(() => void load(), search && shown === TASK_GROUP_PAGE_SIZE ? 200 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tasks, page, filters, shown, initial, search, narrowed, afterBatchFailed, afterBatchLoaded]);

  const showMore = () => {
    setShown(shown + TASK_GROUP_PAGE_SIZE);
    if (page) moreFrom.current = lines.length;
    else afterBatchLoaded(tasks[shown].id, Math.min(left, TASK_GROUP_PAGE_SIZE));
  };
  return (
    <VStack gap={3} paddingBlockEnd={6}>
      <HStack>
        <Button size={isPhone ? "lg" : "sm"} variant="secondary" label={backLabel} onClick={onBack} />
      </HStack>
      {page && page.total > 0 ? (
        <VStack gap={2}>
          <TextInput label="Buscar nas atrasadas" type="search" size={size} width="100%" startIcon="search"
            placeholder="Título ou código" hasClear value={filters.search} onChange={(value) => change({ search: value })} />
          <HStack gap={2} wrap="wrap">
            {!page.filter.clientId && clients.length > 1 ? (
              <Selector label="Cliente" size={size} width={isPhone ? "100%" : "50%"}
                options={[{ value: "all", label: "Todos os clientes" }, ...clients.map(({ id, name }) => ({ value: id, label: name }))]}
                value={filters.clientId || "all"} onChange={(value) => change({ clientId: value === "all" ? "" : value })} />
            ) : null}
            {page.filter.slice === "todas" ? (
              <Selector label="Atraso" size={size} width={isPhone ? "100%" : "45%"}
                options={OVERDUE_SLICES.map((value) => ({ value, label: SLICE_LABELS[value] ?? "Todas as faixas" }))}
                value={filters.slice} onChange={(value) => change({ slice: OVERDUE_SLICES.find((item) => item === value) ?? "todas" })} />
            ) : null}
          </HStack>
          <HStack vAlign="center" hAlign="between" gap={2} wrap="wrap">
            <Text role="status" type="supporting" color="secondary">
              {pending ? "Buscando tarefas…" : failed ? "Não foi possível carregar as tarefas." : plural(total, "tarefa encontrada", "tarefas encontradas")}
            </Text>
            {narrowed ? <Button label="Limpar filtros" variant="ghost" size={size} onClick={() => change({ search: "", slice: "todas", clientId: "" })} /> : null}
          </HStack>
        </VStack>
      ) : null}
      {lines.length === 0 ? (
        <Card padding={4}>
          <Text color="secondary">{emptyText}</Text>
        </Card>
      ) : (
        <Card padding={0}>
          <List hasDividers edge="bleed" density="balanced">
            {lines.slice(0, shown).map((task) => (
              <ListItem
                key={task.id}
                data-task-row-id={task.id}
                align="start"
                startContent={<StageMark status={task.status} />}
                label={task.title}
                // A Text wraps: a plain string is cut to one line, and on a phone that hides the parent task.
                description={
                  <Text type="supporting" color="secondary">
                    {[
                      task.clientName,
                      dueWords(task.dueAt, today),
                      task.code,
                      STATUS_LABELS[task.status],
                      subtaskOf(task),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                }
                onClick={() => onOpenTask(task.code)}
              />
            ))}
          </List>
        </Card>
      )}
      <VisuallyHidden role="status">{announcement}</VisuallyHidden>
      {failed ? (
        <Button ref={retryRefFor("more")} size="lg" variant="secondary" label="Tentar de novo" onClick={() => setFilters({ ...filters })} />
      ) : left > 0 ? (
        <Button size="lg" variant="secondary" label={`Mostrar mais (${formatCount(left)})`} isLoading={pending} onClick={showMore} />
      ) : null}
    </VStack>
  );
}
