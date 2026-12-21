"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import type { AnimatedLayout } from "@astryxdesign/core/hooks";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List } from "@astryxdesign/core/List";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { listTaskDueGroupAction } from "@/app/actions";
import type { WorkspaceFilter } from "@/app/workspace-filter";
import {
  TASK_DUE_GROUPS,
  TASK_GROUP_PAGE_SIZE,
  type ActivityType,
  type ClientChannel,
  type ClientSummary,
  type TaskDueGroup,
  type WorkspaceTask,
  type Workstream,
} from "@/data/types";
import { useChildEditors, type ChildEditorTask } from "./ChildTaskList";
import { dueGroupForTask } from "./dates";
import { DUE_GROUP_DOT_VARIANT, DUE_GROUP_LABELS, DUE_GROUP_ORDER } from "./labels";
import { TaskGroupRow } from "./TaskGroups";
import type { DraftOrigin } from "./taskEditorState";
import { useListExpansion, type ListExpansion } from "./useListExpansion";
import { useLoadMoreFocus } from "./useLoadMoreFocus";
import {
  pinLingering,
  useAgentEntryIds,
  useCompletionLinger,
  type LingeringCompletion,
} from "./useTaskMotion";

interface ExtraGroupPage {
  items: WorkspaceTask[];
  nextOffset: number;
  hasMore: boolean;
  /** The fetch that produced this page; only that fetch may consume a pending "Carregar mais". */
  requestId?: number;
}

const MAX_REFRESH_LIMIT = 100;
const EMPTY_IDS: ReadonlySet<string> = new Set();

/**
 * Tasks grouped by due bucket (?grupo=prazo): late, today, this week (up to Sunday, São Paulo time),
 * later, no due date, and completed collapsed at the end. Sibling of TaskGroups, with the same
 * pagination and lazy loading; rows and editors are the same TaskGroupRow.
 */
export function TaskDueGroups({
  tasks,
  clients,
  today,
  activityTypes,
  workstreams,
  dueCounts,
  filter,
  selectedClientId,
  animatedLayout,
  expansion: sharedExpansion,
}: {
  tasks: WorkspaceTask[];
  clients: ClientSummary[];
  today: string;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  dueCounts?: Partial<Record<TaskDueGroup, number>>;
  filter?: WorkspaceFilter;
  selectedClientId?: string | null;
  animatedLayout?: AnimatedLayout;
  /** Passed by the task area, which outlives this list; a list on its own keeps its own. */
  expansion?: ListExpansion;
}) {
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  // A deletion can finish after the user has switched editors.
  const expandedTaskRef = useRef<string | null>(null);
  const ownExpansion = useListExpansion(filter, selectedClientId);
  const expansion = sharedExpansion ?? ownExpansion;
  // Keep row children isolated per root task so opening a delivery only re-renders its campaign row.
  const [rowChildIdsByRoot, setRowChildIdsByRoot] = useState<ReadonlyMap<string, ReadonlySet<string>>>(() => new Map());
  const editorChildren = useChildEditors();
  const collapseEditorChildren = editorChildren.collapseAll;
  const channelByClient = useMemo(
    () => new Map<string, ClientChannel>(clients.map((client) => [client.id, client.channel])),
    [clients],
  );

  const filterKey = JSON.stringify({
    clientId: selectedClientId ?? null,
    status: filter?.status ?? null,
    workstreamId: filter?.workstreamId ?? null,
    search: filter?.search ?? "",
  });

  const { lingering, hold, cancel } = useCompletionLinger();
  const enteringAgent = useAgentEntryIds(tasks, filterKey);
  const lingeringByGroup = useMemo(() => {
    const byGroup = new Map<TaskDueGroup, LingeringCompletion[]>();
    for (const entry of lingering.values()) {
      const group = entry.group as TaskDueGroup;
      const entries = byGroup.get(group);
      if (entries) entries.push(entry);
      else byGroup.set(group, [entry]);
    }
    return byGroup;
  }, [lingering]);
  const lingeringIds = useMemo(() => new Set(lingering.keys()), [lingering]);
  const handleCompleting = useCallback(
    (doneTask: WorkspaceTask, index: number) => {
      hold(dueGroupForTask(doneTask, today), doneTask, index);
    },
    [hold, today],
  );

  const [syncedFilterKey, setSyncedFilterKey] = useState(filterKey);
  const [extraPages, setExtraPages] = useState<Partial<Record<TaskDueGroup, ExtraGroupPage>>>({});
  const [loadingByGroup, setLoadingByGroup] = useState<Partial<Record<TaskDueGroup, boolean>>>({});
  const [errorByGroup, setErrorByGroup] = useState<Partial<Record<TaskDueGroup, boolean>>>({});

  const { announcement, afterBatchLoaded, afterBatchFailed, retryRefFor, clearLoadMoreFocus } =
    useLoadMoreFocus<TaskDueGroup>();

  if (filterKey !== syncedFilterKey) {
    setSyncedFilterKey(filterKey);
    setExtraPages({});
    setLoadingByGroup({});
    setErrorByGroup({});
    clearLoadMoreFocus();
  }

  const activeFilterKeyRef = useRef(filterKey);
  const requestIdsRef = useRef<Partial<Record<TaskDueGroup, number>>>({});
  const isMountedRef = useRef(true);
  const extraPagesRef = useRef(extraPages);
  // A click on "Carregar mais" waits here for the committed batch it asked for: the effect
  // below derives the new rows by comparing committed extra pages, never a speculative write.
  const pendingAppendRef = useRef<Partial<Record<TaskDueGroup, number>>>({});
  const committedExtraRef = useRef<Partial<Record<TaskDueGroup, ExtraGroupPage>>>({});
  const isDoneOpen = expansion.isGroupOpen("due:done", filter?.status === "done");
  const isDoneOpenRef = useRef(isDoneOpen);
  const previousRefreshRef = useRef<{ filterKey: string; tasks: WorkspaceTask[] }>({ filterKey, tasks });
  // The completed group can be open without its rows: a remembered choice brings it back after a filter change
  // dropped them, and nobody clicks then.
  const needsDoneRows =
    isDoneOpen &&
    (dueCounts?.done ?? 0) > 0 &&
    !extraPages.done &&
    !errorByGroup.done &&
    !tasks.some((task) => dueGroupForTask(task, today) === "done");
  /** The filter the first completed page was already asked under. */
  const requestedDoneRef = useRef<string | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    extraPagesRef.current = extraPages;
  }, [extraPages]);

  useEffect(() => {
    for (const group of TASK_DUE_GROUPS) {
      const pendingId = pendingAppendRef.current[group];
      if (pendingId === undefined) continue;
      const page = extraPages[group];
      // A refresh page (its own, newer request) supersedes the click's fetch, which the requestId
      // guard then discards: drop the pending without announcing somebody else's rows.
      if (!page || (page.requestId !== undefined && page.requestId > pendingId)) {
        delete pendingAppendRef.current[group];
        continue;
      }
      if (page.requestId !== pendingId) continue;
      delete pendingAppendRef.current[group];
      const known = new Set([...(committedExtraRef.current[group]?.items ?? []), ...tasks].map((task) => task.id));
      const added = page.items.filter((task) => {
        if (known.has(task.id)) return false;
        known.add(task.id);
        return true;
      });
      afterBatchLoaded(added[0]?.id ?? null, added.length);
    }
    committedExtraRef.current = extraPages;
  }, [extraPages, tasks, afterBatchLoaded]);

  useEffect(() => {
    isDoneOpenRef.current = isDoneOpen;
  }, [isDoneOpen]);

  useEffect(() => {
    if (activeFilterKeyRef.current !== filterKey) {
      activeFilterKeyRef.current = filterKey;
      requestedDoneRef.current = null;
      pendingAppendRef.current = {};
      for (const group of TASK_DUE_GROUPS) {
        requestIdsRef.current[group] = (requestIdsRef.current[group] ?? 0) + 1;
      }
    }
  }, [filterKey]);

  const fetchGroupPage = useCallback(
    async (
      group: TaskDueGroup,
      offset: number,
      append: boolean,
      limit: number,
      capturedFilterKey: string,
    ): Promise<void> => {
      const id = (requestIdsRef.current[group] ?? 0) + 1;
      requestIdsRef.current[group] = id;
      if (append) pendingAppendRef.current[group] = id;
      let result: Awaited<ReturnType<typeof listTaskDueGroupAction>>;
      try {
        result = await listTaskDueGroupAction({
          ...(selectedClientId ? { clientId: selectedClientId } : {}),
          ...(filter?.workstreamId ? { workstreamId: filter.workstreamId } : {}),
          ...(filter?.search ? { search: filter.search } : {}),
          ...(filter?.status ? { status: filter.status } : {}),
          group,
          limit,
          offset,
        });
      } catch {
        if (
          !isMountedRef.current ||
          requestIdsRef.current[group] !== id ||
          activeFilterKeyRef.current !== capturedFilterKey
        ) {
          return;
        }
        setLoadingByGroup((prev) => ({ ...prev, [group]: false }));
        setErrorByGroup((prev) => ({ ...prev, [group]: true }));
        if (append) {
          delete pendingAppendRef.current[group];
          afterBatchFailed(group);
        }
        return;
      }
      if (
        !isMountedRef.current ||
        requestIdsRef.current[group] !== id ||
        activeFilterKeyRef.current !== capturedFilterKey
      ) {
        return;
      }
      setLoadingByGroup((prev) => ({ ...prev, [group]: false }));
      if (!result.ok) {
        setErrorByGroup((prev) => ({ ...prev, [group]: true }));
        if (append) {
          delete pendingAppendRef.current[group];
          afterBatchFailed(group);
        }
        return;
      }
      setErrorByGroup((prev) => ({ ...prev, [group]: false }));
      setExtraPages((prev) => {
        const previous = append ? (prev[group]?.items ?? []) : [];
        const seen = new Set(previous.map((item) => item.id));
        const merged = [...previous];
        for (const item of result.data.tasks) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return {
          ...prev,
          [group]: {
            items: merged,
            nextOffset: offset + result.data.tasks.length,
            hasMore: result.data.hasMore,
            requestId: id,
          },
        };
      });
    },
    [selectedClientId, filter?.workstreamId, filter?.search, filter?.status, afterBatchFailed],
  );

  const loadGroupPage = (
    group: TaskDueGroup,
    offset: number,
    append: boolean,
    limit = TASK_GROUP_PAGE_SIZE,
  ) => {
    activeFilterKeyRef.current = filterKey;
    setLoadingByGroup((prev) => ({ ...prev, [group]: true }));
    setErrorByGroup((prev) => ({ ...prev, [group]: false }));
    void fetchGroupPage(group, offset, append, limit, filterKey);
  };

  useEffect(() => {
    const prev = previousRefreshRef.current;
    previousRefreshRef.current = { filterKey, tasks };
    if (prev.filterKey !== filterKey || prev.tasks === tasks) return;

    const currentExtra = extraPagesRef.current;
    const isDoneExpanded = isDoneOpenRef.current && (dueCounts?.done ?? 0) > 0;
    const groupsToRefresh = new Set<TaskDueGroup>(Object.keys(currentExtra) as TaskDueGroup[]);
    if (isDoneExpanded && filter?.status !== "done" && !filter?.search) groupsToRefresh.add("done");
    // This reload covers a completed group that only now has something to show.
    if (groupsToRefresh.has("done")) requestedDoneRef.current = filterKey;

    for (const group of groupsToRefresh) {
      if (dueCounts && (dueCounts[group] ?? 0) === 0) continue;
      const baseCount = tasks.filter((task) => dueGroupForTask(task, today) === group).length;
      const prevItemsCount = currentExtra[group]?.items.length ?? 0;
      const reloadLimit = Math.min(MAX_REFRESH_LIMIT, Math.max(TASK_GROUP_PAGE_SIZE, prevItemsCount));
      void fetchGroupPage(group, baseCount, false, reloadLimit, filterKey);
    }
  }, [filterKey, tasks, filter?.status, filter?.search, dueCounts, fetchGroupPage, today]);

  useEffect(() => {
    if (!needsDoneRows || requestedDoneRef.current === filterKey) return;
    requestedDoneRef.current = filterKey;
    void fetchGroupPage("done", 0, false, TASK_GROUP_PAGE_SIZE, filterKey);
  }, [needsDoneRows, filterKey, fetchGroupPage]);

  const setRowChildExpanded = useCallback(
    (rootId: string, child: ChildEditorTask, _origin: DraftOrigin, expanded: boolean) => {
      setRowChildIdsByRoot((current) => {
        const existing = current.get(rootId);
        const hasChild = existing?.has(child.id) ?? false;
        if (hasChild === expanded) return current;
        const nextRoot = new Set(existing);
        if (expanded) nextRoot.add(child.id);
        else nextRoot.delete(child.id);
        const next = new Map(current);
        if (nextRoot.size === 0) next.delete(rootId);
        else next.set(rootId, nextRoot);
        return next;
      });
    },
    [],
  );

  const handleToggleExpanded = useCallback(
    (taskId: string, expanded: boolean) => {
      if (!expanded && expandedTaskRef.current !== taskId) return;
      expandedTaskRef.current = expanded ? taskId : null;
      setExpandedTaskId(expandedTaskRef.current);
      collapseEditorChildren();
    },
    [collapseEditorChildren],
  );

  return (
    <VStack gap={5}>
      <VisuallyHidden as="div">
        <HStack role="status" aria-live="polite" aria-atomic="true">
          <Text>{announcement}</Text>
        </HStack>
      </VisuallyHidden>
      {DUE_GROUP_ORDER.map((group) => {
        const baseGroup = tasks.filter(
          (task) => dueGroupForTask(task, today) === group && !lingeringIds.has(task.id),
        );
        const extra = extraPages[group];
        const baseIds = new Set(baseGroup.map((task) => task.id));
        const extraItems = extra
          ? extra.items.filter((task) => !baseIds.has(task.id) && !lingeringIds.has(task.id))
          : [];
        const total = dueCounts ? (dueCounts[group] ?? 0) : baseGroup.length + extraItems.length;
        const pinned = lingeringByGroup.get(group);
        const pinnedCount = pinned?.length ?? 0;
        const visible = total === 0 && pinnedCount === 0 ? [] : pinLingering([...baseGroup, ...extraItems], pinned);
        if (total === 0 && visible.length === 0) return null;
        const badgeTotal = Math.max(total, pinnedCount);

        const isOpen = expansion.isGroupOpen(`due:${group}`, group !== "done" || filter?.status === "done");
        const isLoading = Boolean(loadingByGroup[group]) || (group === "done" && needsDoneRows);
        const hasError = Boolean(errorByGroup[group]);
        const hasMore = extra ? extra.hasMore : visible.length < total;
        const nextOffset = extra?.nextOffset ?? baseGroup.length;

        return (
          <Collapsible
            animatedLayout={animatedLayout}
            key={group}
            isOpen={isOpen}
            onOpenChange={(next) => {
              expansion.setGroupOpen(`due:${group}`, next);
              // The first completed page has its own effect; a click only repeats one that brought no row.
              const cameEmpty = hasError || extra?.items.length === 0;
              if (next && visible.length === 0 && total > 0 && !isLoading && (group !== "done" || cameEmpty)) {
                loadGroupPage(group, 0, false);
              }
            }}
            trigger={
              <HStack gap={2} vAlign="center">
                <StatusDot variant={DUE_GROUP_DOT_VARIANT[group]} label={DUE_GROUP_LABELS[group]} />
                <Text weight="semibold">{DUE_GROUP_LABELS[group]}</Text>
                <Badge label={String(badgeTotal)} />
              </HStack>
            }
          >
            {isOpen ? (
              <VStack gap={2}>
                {visible.length > 0 ? (
                  <Card padding={0}>
                    <List hasDividers edge="bleed" density="balanced" animatedLayout={animatedLayout}>
                      {visible.map((task, index) => {
                        const rowExpanded = expandedTaskId === task.id;
                        return (
                          <TaskGroupRow
                            key={task.id}
                            task={task}
                            clientChannel={channelByClient.get(task.clientId) ?? null}
                            today={today}
                            isExpanded={rowExpanded}
                            onToggleExpanded={handleToggleExpanded}
                            isChildrenExpanded={expansion.isRowOpen(task)}
                            onToggleChildrenExpanded={expansion.setRowOpen}
                            openRowChildIds={rowChildIdsByRoot.get(task.id) ?? EMPTY_IDS}
                            onSetRowChildExpanded={setRowChildExpanded}
                            editorChildren={rowExpanded ? editorChildren : undefined}
                            activityTypes={activityTypes}
                            workstreams={workstreams}
                            clients={clients}
                            rowIndex={index}
                            isCompleting={lingering.has(task.id)}
                            isEnteringAgent={enteringAgent.has(task.id)}
                            onCompleting={handleCompleting}
                            onCompletionCancelled={cancel}
                          />
                        );
                      })}
                    </List>
                  </Card>
                ) : isLoading ? (
                  <Card padding={4}>
                    <Text type="supporting" color="secondary">
                      Carregando tarefas…
                    </Text>
                  </Card>
                ) : hasError ? (
                  <Card padding={4}>
                    <HStack gap={2} vAlign="center" wrap="wrap">
                      <Text type="supporting" color="secondary">
                        Não foi possível carregar este grupo.
                      </Text>
                      <Button
                        size="sm"
                        variant="secondary"
                        label="Tentar de novo"
                        onClick={() => loadGroupPage(group, 0, false)}
                      />
                    </HStack>
                  </Card>
                ) : (
                  <Card padding={4}>
                    <Text type="supporting" color="secondary">
                      Nenhuma tarefa neste grupo.
                    </Text>
                  </Card>
                )}
                {visible.length > 0 && hasError ? (
                  <HStack hAlign="center" gap={2} vAlign="center" paddingBlockStart={1} wrap="wrap">
                    <Text type="supporting" color="secondary">
                      Não foi possível carregar mais tarefas.
                    </Text>
                    <Button
                      size="sm"
                      variant="secondary"
                      label="Tentar de novo"
                      ref={retryRefFor(group)}
                      onClick={() => loadGroupPage(group, nextOffset, true)}
                    />
                  </HStack>
                ) : visible.length > 0 && hasMore ? (
                  <HStack hAlign="center" paddingBlockStart={1}>
                    <Button
                      size="sm"
                      variant="secondary"
                      label="Carregar mais"
                      isLoading={isLoading}
                      onClick={() => loadGroupPage(group, nextOffset, true)}
                    />
                  </HStack>
                ) : null}
              </VStack>
            ) : null}
          </Collapsible>
        );
      })}
    </VStack>
  );
}
