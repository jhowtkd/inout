"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List } from "@astryxdesign/core/List";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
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
import { useChildEditors } from "./ChildTaskList";
import { STATUS_DOT_VARIANT, STATUS_GROUP_ORDER, STATUS_LABELS } from "./labels";
import { TaskItem } from "./TaskItem";

interface ExtraGroupPage {
  items: WorkspaceTask[];
  nextOffset: number;
  hasMore: boolean;
}

const MAX_REFRESH_LIMIT = 100;

/** Tasks grouped by status (prototype): a collapsible header with a count, and the rows inside a Card. */
export function TaskGroups({
  tasks,
  clients,
  today,
  activityTypes,
  workstreams,
  statusCounts,
  filter,
  selectedClientId,
}: {
  tasks: WorkspaceTask[];
  clients: ClientSummary[];
  today: string;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  statusCounts?: Partial<Record<TaskStatus, number>>;
  filter?: WorkspaceFilter;
  selectedClientId?: string | null;
}) {
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  // A deletion can finish after the user has switched editors.
  const expandedTaskRef = useRef<string | null>(null);
  const [expandedRowChildrenIds, setExpandedRowChildrenIds] = useState<ReadonlySet<string>>(() => new Set());
  // Keep the row and editor lists independent, even when a group move remounts both.
  const rowChildren = useChildEditors();
  const editorChildren = useChildEditors();
  const channelByClient = new Map<string, ClientChannel>(clients.map((client) => [client.id, client.channel]));

  const filterKey = JSON.stringify({
    clientId: selectedClientId ?? null,
    status: filter?.status ?? null,
    workstreamId: filter?.workstreamId ?? null,
    search: filter?.search ?? "",
  });

  const [syncedFilterKey, setSyncedFilterKey] = useState(filterKey);
  const [openOverrides, setOpenOverrides] = useState<Partial<Record<TaskStatus, boolean>>>({});
  const [extraPages, setExtraPages] = useState<Partial<Record<TaskStatus, ExtraGroupPage>>>({});
  const [loadingByStatus, setLoadingByStatus] = useState<Partial<Record<TaskStatus, boolean>>>({});
  const [errorByStatus, setErrorByStatus] = useState<Partial<Record<TaskStatus, boolean>>>({});

  if (filterKey !== syncedFilterKey) {
    setSyncedFilterKey(filterKey);
    setOpenOverrides({});
    setExtraPages({});
    setLoadingByStatus({});
    setErrorByStatus({});
  }

  const activeFilterKeyRef = useRef(filterKey);
  const requestIdsRef = useRef<Partial<Record<TaskStatus, number>>>({});
  const isMountedRef = useRef(true);
  const extraPagesRef = useRef(extraPages);
  const openOverridesRef = useRef(openOverrides);
  const previousRefreshRef = useRef<{ filterKey: string; tasks: WorkspaceTask[] }>({ filterKey, tasks });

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
    openOverridesRef.current = openOverrides;
  }, [openOverrides]);

  useEffect(() => {
    if (activeFilterKeyRef.current !== filterKey) {
      activeFilterKeyRef.current = filterKey;
      for (const status of TASK_STATUSES) {
        requestIdsRef.current[status] = (requestIdsRef.current[status] ?? 0) + 1;
      }
    }
  }, [filterKey]);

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
      let result: Awaited<ReturnType<typeof listTaskGroupAction>>;
      try {
        result = await listTaskGroupAction({
          ...(selectedClientId ? { clientId: selectedClientId } : {}),
          ...(filter?.workstreamId ? { workstreamId: filter.workstreamId } : {}),
          ...(filter?.search ? { search: filter.search } : {}),
          status,
          limit,
          offset,
        });
      } catch {
        if (
          !isMountedRef.current ||
          requestIdsRef.current[status] !== id ||
          activeFilterKeyRef.current !== capturedFilterKey
        ) {
          return;
        }
        setLoadingByStatus((prev) => ({ ...prev, [status]: false }));
        setErrorByStatus((prev) => ({ ...prev, [status]: true }));
        return;
      }
      if (
        !isMountedRef.current ||
        requestIdsRef.current[status] !== id ||
        activeFilterKeyRef.current !== capturedFilterKey
      ) {
        return;
      }
      setLoadingByStatus((prev) => ({ ...prev, [status]: false }));
      if (!result.ok) {
        setErrorByStatus((prev) => ({ ...prev, [status]: true }));
        return;
      }
      setErrorByStatus((prev) => ({ ...prev, [status]: false }));
      setExtraPages((prev) => {
        const previous = append ? (prev[status]?.items ?? []) : [];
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
          [status]: {
            items: merged,
            nextOffset: offset + result.data.tasks.length,
            hasMore: result.data.hasMore,
          },
        };
      });
    },
    [selectedClientId, filter?.workstreamId, filter?.search],
  );

  const loadGroupPage = (
    status: TaskStatus,
    offset: number,
    append: boolean,
    limit = TASK_GROUP_PAGE_SIZE,
  ) => {
    activeFilterKeyRef.current = filterKey;
    setLoadingByStatus((prev) => ({ ...prev, [status]: true }));
    setErrorByStatus((prev) => ({ ...prev, [status]: false }));
    void fetchGroupPage(status, offset, append, limit, filterKey);
  };

  useEffect(() => {
    const prev = previousRefreshRef.current;
    previousRefreshRef.current = { filterKey, tasks };
    if (prev.filterKey !== filterKey || prev.tasks === tasks) return;

    const currentExtra = extraPagesRef.current;
    const isDoneExpanded =
      (openOverridesRef.current.done ?? filter?.status === "done") && (statusCounts?.done ?? 0) > 0;
    const statusesToRefresh = new Set<TaskStatus>(Object.keys(currentExtra) as TaskStatus[]);
    if (isDoneExpanded && filter?.status !== "done") statusesToRefresh.add("done");

    for (const status of statusesToRefresh) {
      if (statusCounts && (statusCounts[status] ?? 0) === 0) continue;
      const baseCount = tasks.filter((task) => (task.derivedStatus ?? task.status) === status).length;
      const prevItemsCount = currentExtra[status]?.items.length ?? 0;
      const reloadLimit = Math.min(MAX_REFRESH_LIMIT, Math.max(TASK_GROUP_PAGE_SIZE, prevItemsCount));
      void fetchGroupPage(status, baseCount, false, reloadLimit, filterKey);
    }
  }, [filterKey, tasks, filter?.status, statusCounts, fetchGroupPage]);

  const setRowChildrenExpanded = (taskId: string, expanded: boolean) => {
    setExpandedRowChildrenIds((current) => {
      const has = current.has(taskId);
      if (has === expanded) return current;
      const next = new Set(current);
      if (expanded) next.add(taskId);
      else next.delete(taskId);
      return next;
    });
  };

  return (
    <VStack gap={5}>
      {STATUS_GROUP_ORDER.map((status) => {
        const baseGroup = tasks.filter((task) => (task.derivedStatus ?? task.status) === status);
        const extra = extraPages[status];
        const baseIds = new Set(baseGroup.map((task) => task.id));
        const extraItems = extra ? extra.items.filter((task) => !baseIds.has(task.id)) : [];
        const total = statusCounts ? (statusCounts[status] ?? 0) : baseGroup.length + extraItems.length;
        const visible = statusCounts && total === 0 ? [] : [...baseGroup, ...extraItems];
        if (total === 0 && visible.length === 0) return null;

        const isOpen = openOverrides[status] ?? (status !== "done" || filter?.status === "done");
        const isLoading = Boolean(loadingByStatus[status]);
        const hasError = Boolean(errorByStatus[status]);
        const hasMore = extra ? extra.hasMore : visible.length < total;
        const nextOffset = extra?.nextOffset ?? baseGroup.length;

        return (
          <Collapsible
            key={status}
            isOpen={isOpen}
            onOpenChange={(next) => {
              setOpenOverrides((prev) => ({ ...prev, [status]: next }));
              if (next && visible.length === 0 && total > 0 && !isLoading) {
                loadGroupPage(status, 0, false);
              }
            }}
            trigger={
              <HStack gap={2} vAlign="center">
                <StatusDot variant={STATUS_DOT_VARIANT[status]} label={STATUS_LABELS[status]} />
                <Text weight="semibold">{STATUS_LABELS[status]}</Text>
                <Badge label={String(total)} />
              </HStack>
            }
          >
            {isOpen ? (
              <VStack gap={2}>
                {visible.length > 0 ? (
                  <Card padding={0}>
                    <List hasDividers edge="bleed" density="balanced">
                      {visible.map((task) => (
                        <TaskItem
                          key={task.id}
                          task={task}
                          clientChannel={channelByClient.get(task.clientId) ?? null}
                          today={today}
                          isExpanded={expandedTaskId === task.id}
                          onExpandedChange={(expanded) => {
                            if (!expanded && expandedTaskRef.current !== task.id) return;
                            expandedTaskRef.current = expanded ? task.id : null;
                            setExpandedTaskId(expandedTaskRef.current);
                            editorChildren.collapseAll();
                          }}
                          isChildrenExpanded={expandedRowChildrenIds.has(task.id)}
                          onChildrenExpandedChange={(expanded) => setRowChildrenExpanded(task.id, expanded)}
                          activityTypes={activityTypes}
                          workstreams={workstreams}
                          clients={clients}
                          rowChildren={rowChildren}
                          editorChildren={editorChildren}
                          depth={0}
                        />
                      ))}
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
                {visible.length > 0 && hasError ? (
                  <HStack hAlign="center" gap={2} vAlign="center" paddingBlockStart={1} wrap="wrap">
                    <Text type="supporting" color="secondary">
                      Não foi possível carregar mais tarefas.
                    </Text>
                    <Button
                      size="sm"
                      variant="secondary"
                      label="Tentar de novo"
                      onClick={() => loadGroupPage(status, nextOffset, true)}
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
