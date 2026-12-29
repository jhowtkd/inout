"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { listTaskGroupAction } from "@/app/actions";
import type { WorkspaceFilter } from "@/app/workspace-filter";
import {
  TASK_GROUP_PAGE_SIZE,
  TASK_STATUSES,
  type ActivityType,
  type ClientChannel,
  type ClientSummary,
  type TaskStatus,
  type WorkspaceTask,
  type Workstream,
} from "@/data/types";
import { useChildEditors, type ChildEditorTask, type ChildEditors } from "./ChildTaskList";
import { STATUS_DOT_VARIANT, STATUS_GROUP_ORDER, STATUS_LABELS } from "./labels";
import { TaskItem } from "./TaskItem";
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
const noop = () => {};

const TaskGroupRow = memo(function TaskGroupRow({
  task,
  clientChannel,
  today,
  isExpanded,
  onToggleExpanded,
  isChildrenExpanded,
  onToggleChildrenExpanded,
  openRowChildIds,
  onSetRowChildExpanded,
  editorChildren,
  activityTypes,
  workstreams,
  clients,
  rowIndex,
  isCompleting,
  isEnteringAgent,
  onCompleting,
  onCompletionCancelled,
}: {
  task: WorkspaceTask;
  clientChannel: ClientChannel | null;
  today: string;
  isExpanded: boolean;
  onToggleExpanded: (taskId: string, expanded: boolean) => void;
  isChildrenExpanded: boolean;
  onToggleChildrenExpanded: (taskId: string, expanded: boolean) => void;
  openRowChildIds: ReadonlySet<string>;
  onSetRowChildExpanded: (rootId: string, child: ChildEditorTask, origin: DraftOrigin, expanded: boolean) => void;
  editorChildren: ChildEditors | undefined;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  clients: ClientSummary[];
  rowIndex: number;
  isCompleting: boolean;
  isEnteringAgent: boolean;
  onCompleting?: (task: WorkspaceTask, index: number) => void;
  onCompletionCancelled?: (taskId: string) => void;
}) {
  const rowEditors = useMemo<ChildEditors>(
    () => ({
      openIds: openRowChildIds,
      setExpanded: (child, origin, expanded) => onSetRowChildExpanded(task.id, child, origin, expanded),
      collapseAll: noop,
    }),
    [openRowChildIds, onSetRowChildExpanded, task.id],
  );
  const onExpandedChange = useCallback(
    (expanded: boolean) => onToggleExpanded(task.id, expanded),
    [onToggleExpanded, task.id],
  );
  const onChildrenExpandedChange = useCallback(
    (expanded: boolean) => onToggleChildrenExpanded(task.id, expanded),
    [onToggleChildrenExpanded, task.id],
  );
  const handleCompleting = useCallback(
    (doneTask: WorkspaceTask) => onCompleting?.(doneTask, rowIndex),
    [onCompleting, rowIndex],
  );

  return (
    <TaskItem
      task={task}
      clientChannel={clientChannel}
      today={today}
      isExpanded={isExpanded}
      onExpandedChange={onExpandedChange}
      isChildrenExpanded={isChildrenExpanded}
      onChildrenExpandedChange={onChildrenExpandedChange}
      activityTypes={activityTypes}
      workstreams={workstreams}
      clients={clients}
      rowChildren={rowEditors}
      editorChildren={editorChildren}
      depth={0}
      isCompleting={isCompleting}
      isEnteringAgent={isEnteringAgent}
      onCompleting={handleCompleting}
      onCompletionCancelled={onCompletionCancelled}
    />
  );
});

/** Tasks grouped by status (prototype): a collapsible header with a count, and the rows inside a Card. */
export function TaskGroups({
  tasks,
  clients,
  today,
  activityTypes,
  workstreams,
  statusCounts,
  onGroupTotal,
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
  statusCounts?: Partial<Record<TaskStatus, number>>;
  onGroupTotal?: (status: TaskStatus, total: number) => void;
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
  const lingeringByStatus = useMemo(() => {
    const byStatus = new Map<TaskStatus, LingeringCompletion[]>();
    for (const entry of lingering.values()) {
      const status = entry.group;
      const entries = byStatus.get(status);
      if (entries) entries.push(entry);
      else byStatus.set(status, [entry]);
    }
    return byStatus;
  }, [lingering]);
  const lingeringIds = useMemo(() => new Set(lingering.keys()), [lingering]);
  const handleCompleting = useCallback(
    (doneTask: WorkspaceTask, index: number) => {
      hold(doneTask.derivedStatus ?? doneTask.status, doneTask, index);
    },
    [hold],
  );

  const [syncedFilterKey, setSyncedFilterKey] = useState(filterKey);
  const [extraPages, setExtraPages] = useState<Partial<Record<TaskStatus, ExtraGroupPage>>>({});
  const [loadingByStatus, setLoadingByStatus] = useState<Partial<Record<TaskStatus, boolean>>>({});
  const [errorByStatus, setErrorByStatus] = useState<
    Partial<Record<TaskStatus, { offset: number; append: boolean; limit: number }>>
  >({});

  const { announcement, afterBatchLoaded, afterBatchFailed, retryRefFor, clearLoadMoreFocus } =
    useLoadMoreFocus<TaskStatus>();

  if (filterKey !== syncedFilterKey) {
    setSyncedFilterKey(filterKey);
    setExtraPages({});
    setLoadingByStatus({});
    setErrorByStatus({});
    clearLoadMoreFocus();
  }

  const activeFilterKeyRef = useRef(filterKey);
  const requestIdsRef = useRef<Partial<Record<TaskStatus, number>>>({});
  const isMountedRef = useRef(true);
  const extraPagesRef = useRef(extraPages);
  // A click on "Carregar mais" waits here for the committed batch it asked for: the effect
  // below derives the new rows by comparing committed extra pages, never a speculative write.
  const pendingAppendRef = useRef<Partial<Record<TaskStatus, number>>>({});
  const committedExtraRef = useRef<Partial<Record<TaskStatus, ExtraGroupPage>>>({});
  const isDoneOpen = expansion.isGroupOpen("status:done", filter?.status === "done");
  const isDoneOpenRef = useRef(isDoneOpen);
  const previousRefreshRef = useRef<{ filterKey: string; tasks: WorkspaceTask[] }>({ filterKey, tasks });
  // The completed group can be open without its rows: a remembered choice brings it back after a filter change
  // dropped them, and nobody clicks then.
  const needsDoneRows =
    isDoneOpen &&
    (statusCounts?.done ?? 0) > 0 &&
    !extraPages.done &&
    !errorByStatus.done &&
    !tasks.some((task) => (task.derivedStatus ?? task.status) === "done");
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
    for (const status of TASK_STATUSES) {
      const page = extraPages[status];
      if (page && !page.hasMore && page !== committedExtraRef.current[status] && onGroupTotal) {
        const base = tasks.filter((task) => (task.derivedStatus ?? task.status) === status);
        const total = new Set([...base, ...page.items].map((task) => task.id)).size;
        if (total !== statusCounts?.[status]) onGroupTotal(status, total);
      }
      const pendingId = pendingAppendRef.current[status];
      if (pendingId === undefined) continue;
      // A refresh page (its own, newer request) supersedes the click's fetch, which the requestId
      // guard then discards: drop the pending without announcing somebody else's rows.
      if (!page || (page.requestId !== undefined && page.requestId > pendingId)) {
        delete pendingAppendRef.current[status];
        continue;
      }
      if (page.requestId !== pendingId) continue;
      delete pendingAppendRef.current[status];
      const known = new Set([...(committedExtraRef.current[status]?.items ?? []), ...tasks].map((task) => task.id));
      const added = page.items.filter((task) => {
        if (known.has(task.id)) return false;
        known.add(task.id);
        return true;
      });
      afterBatchLoaded(added[0]?.id ?? null, added.length);
    }
    committedExtraRef.current = extraPages;
  }, [extraPages, tasks, afterBatchLoaded, statusCounts, onGroupTotal]);

  useEffect(() => {
    isDoneOpenRef.current = isDoneOpen;
  }, [isDoneOpen]);

  useEffect(() => {
    if (activeFilterKeyRef.current !== filterKey) {
      activeFilterKeyRef.current = filterKey;
      requestedDoneRef.current = null;
      pendingAppendRef.current = {};
      for (const status of TASK_STATUSES) {
        requestIdsRef.current[status] = (requestIdsRef.current[status] ?? 0) + 1;
      }
    }
  }, [filterKey]);

  const { workstreamId, search } = filter ?? {};
  const fetchGroupPage = useCallback(
    async (
      status: TaskStatus,
      offset: number,
      append: boolean,
      limit: number,
      capturedFilterKey: string,
    ): Promise<void> => {
      const id = (requestIdsRef.current[status] ?? 0) + 1;
      requestIdsRef.current[status] = id;
      if (append) pendingAppendRef.current[status] = id;
      const isCurrent = () =>
        isMountedRef.current && requestIdsRef.current[status] === id && activeFilterKeyRef.current === capturedFilterKey;
      const items: WorkspaceTask[] = [];
      let hasMore = true;
      // Keep the old rows mounted until the whole refresh succeeds, even when it takes several requests.
      while (hasMore && items.length < limit) {
        const batchSize = Math.min(MAX_REFRESH_LIMIT, limit - items.length);
        let result: Awaited<ReturnType<typeof listTaskGroupAction>> | null;
        try {
          result = await listTaskGroupAction({
            ...(selectedClientId ? { clientId: selectedClientId } : {}),
            ...(workstreamId ? { workstreamId } : {}),
            ...(search ? { search } : {}),
            status,
            limit: batchSize,
            offset: offset + items.length,
          });
        } catch {
          result = null;
        }
        if (!isCurrent()) return;
        if (!result?.ok) {
          setLoadingByStatus((prev) => ({ ...prev, [status]: false }));
          setErrorByStatus((prev) => ({ ...prev, [status]: { offset, append, limit } }));
          if (append) {
            delete pendingAppendRef.current[status];
            afterBatchFailed(status);
          }
          return;
        }
        items.push(...result.data.tasks);
        hasMore = result.data.hasMore;
        if (result.data.tasks.length < batchSize) break;
      }
      setLoadingByStatus((prev) => ({ ...prev, [status]: false }));
      setErrorByStatus((prev) => ({ ...prev, [status]: undefined }));
      setExtraPages((prev) => {
        const previous = append ? (prev[status]?.items ?? []) : [];
        const seen = new Set(previous.map((item) => item.id));
        const merged = [...previous];
        for (const item of items) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return {
          ...prev,
          [status]: {
            items: merged,
            nextOffset: offset + items.length,
            hasMore,
            requestId: id,
          },
        };
      });
    },
    [selectedClientId, workstreamId, search, afterBatchFailed],
  );

  const loadGroupPage = (
    status: TaskStatus,
    offset: number,
    append: boolean,
    limit = TASK_GROUP_PAGE_SIZE,
  ) => {
    activeFilterKeyRef.current = filterKey;
    setLoadingByStatus((prev) => ({ ...prev, [status]: true }));
    setErrorByStatus((prev) => ({ ...prev, [status]: undefined }));
    void fetchGroupPage(status, offset, append, limit, filterKey);
  };

  useEffect(() => {
    const prev = previousRefreshRef.current;
    previousRefreshRef.current = { filterKey, tasks };
    if (prev.filterKey !== filterKey || prev.tasks === tasks) return;

    const currentExtra = extraPagesRef.current;
    const isDoneExpanded = isDoneOpenRef.current && (statusCounts?.done ?? 0) > 0;
    const statusesToRefresh = new Set<TaskStatus>(Object.keys(currentExtra) as TaskStatus[]);
    if (isDoneExpanded && filter?.status !== "done" && !filter?.search) statusesToRefresh.add("done");
    // This reload covers a completed group that only now has something to show.
    if (statusesToRefresh.has("done")) requestedDoneRef.current = filterKey;

    for (const status of statusesToRefresh) {
      if (statusCounts && (statusCounts[status] ?? 0) === 0) continue;
      const baseCount = tasks.filter((task) => (task.derivedStatus ?? task.status) === status).length;
      const prevItemsCount = currentExtra[status]?.items.length ?? 0;
      const reloadLimit = Math.max(TASK_GROUP_PAGE_SIZE, prevItemsCount);
      void fetchGroupPage(status, baseCount, false, reloadLimit, filterKey);
    }
  }, [filterKey, tasks, filter?.status, filter?.search, statusCounts, fetchGroupPage]);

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
      {STATUS_GROUP_ORDER.map((status) => {
        const baseGroup = tasks.filter(
          (task) => (task.derivedStatus ?? task.status) === status && !lingeringIds.has(task.id),
        );
        const extra = extraPages[status];
        const baseIds = new Set(baseGroup.map((task) => task.id));
        const extraItems = extra
          ? extra.items.filter((task) => !baseIds.has(task.id) && !lingeringIds.has(task.id))
          : [];
        const total = statusCounts ? (statusCounts[status] ?? 0) : baseGroup.length + extraItems.length;
        const pinned = lingeringByStatus.get(status);
        const pinnedCount = pinned?.length ?? 0;
        const visible = total === 0 && pinnedCount === 0 ? [] : pinLingering([...baseGroup, ...extraItems], pinned);
        if (total === 0 && visible.length === 0) return null;
        const badgeTotal = extra && !extra.hasMore
          ? visible.length
          : Math.max(total, visible.length);

        const isOpen = expansion.isGroupOpen(`status:${status}`, status !== "done" || filter?.status === "done");
        const isLoading = Boolean(loadingByStatus[status]) || (status === "done" && needsDoneRows);
        const failedPage = errorByStatus[status];
        const hasMore = extra ? extra.hasMore : visible.length < total;
        const nextOffset = extra?.nextOffset ?? baseGroup.length;

        return (
          <Collapsible
            animatedLayout={animatedLayout}
            key={status}
            isOpen={isOpen}
            onOpenChange={(next) => {
              expansion.setGroupOpen(`status:${status}`, next);
              // The first completed page has its own effect; a click only repeats one that brought no row.
              const cameEmpty = failedPage || extra?.items.length === 0;
              if (next && visible.length === 0 && total > 0 && !isLoading && (status !== "done" || cameEmpty)) {
                loadGroupPage(status, 0, false);
              }
            }}
            trigger={
              <HStack gap={2} vAlign="center">
                <StatusDot variant={STATUS_DOT_VARIANT[status]} label={STATUS_LABELS[status]} />
                <Text weight="semibold">{STATUS_LABELS[status]}</Text>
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
                ) : failedPage ? (
                  <Card padding={4}>
                    <HStack gap={2} vAlign="center" wrap="wrap">
                      <Text type="supporting" color="secondary">
                        Não foi possível carregar este grupo.
                      </Text>
                      <Button
                        size="sm"
                        variant="secondary"
                        label="Tentar de novo"
                        onClick={() => loadGroupPage(status, 0, false)}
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
                {visible.length > 0 && failedPage ? (
                  <HStack hAlign="center" gap={2} vAlign="center" paddingBlockStart={1} wrap="wrap">
                    <Text type="supporting" color="secondary">
                      Não foi possível carregar mais tarefas.
                    </Text>
                    <Button
                      size="sm"
                      variant="secondary"
                      label="Tentar de novo"
                      ref={retryRefFor(status)}
                      onClick={() => loadGroupPage(status, failedPage.offset, failedPage.append, failedPage.limit)}
                    />
                  </HStack>
                ) : visible.length > 0 && hasMore ? (
                  <HStack hAlign="center" paddingBlockStart={1}>
                    <Button
                      size="sm"
                      variant="secondary"
                      label="Carregar mais"
                      isLoading={isLoading}
                      onClick={() => loadGroupPage(status, nextOffset, true)}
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
