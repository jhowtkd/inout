"use client";

import { useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Divider } from "@astryxdesign/core/Divider";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { ListItem } from "@astryxdesign/core/List";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { getTaskAction, setTaskStatusAction } from "@/app/actions";
import { isOpenStatus, nextPipelineStatus } from "@/data/transitions";
import {
  hasTaskDetails,
  type ActivityType,
  type ClientChannel,
  type ClientSummary,
  type TaskListItem,
  type TaskStatus,
  type TaskWithDetails,
  type Workstream,
  type WorkspaceTask,
} from "@/data/types";
import { taskEditorVersion } from "@/task-editor-version";
import { ChildTaskList, type ChildEditors } from "./ChildTaskList";
import { dueLabel, dueState } from "./dates";
import {
  CHANNEL_LABELS,
  HEALTH_DOT_VARIANT,
  PRIORITY_DOT_VARIANT,
  PRIORITY_LABELS,
  statusOptionsFor,
} from "./labels";
import { TaskEditor } from "./TaskEditor";
import { clearEditorDraft, type DraftOrigin } from "./taskEditorState";
import { useActionFeedback } from "./useActionFeedback";
import { SearchMatchContext, searchMatchesBelow } from "./useListExpansion";
import { useUndoAdvance } from "./useUndoAdvance";
import { COMPLETION_HOLD_MS, prefersReducedMotion } from "./useTaskMotion";
import { useIsPhone } from "./useViewport";

/**
 * The done checkbox on its own: locked while the editor of that task is open, because flipping the status there
 * would move the task to another group and reopen the editor, discarding the draft. The disabled state arrives
 * as a prop so tests can render both states and read the checkbox.
 */
export function TaskRowToggle({
  title,
  isDone,
  isDisabled,
  isLoading = false,
  onChange,
}: {
  title: string;
  isDone: boolean;
  isDisabled: boolean;
  isLoading?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <CheckboxInput
      className="inout-task-toggle"
      label={title}
      isLabelHidden
      value={isDone}
      onChange={onChange}
      isDisabled={isDisabled}
      isLoading={isLoading}
    />
  );
}

function shownStatus(task: Pick<WorkspaceTask, "status" | "derivedStatus">): TaskStatus {
  return task.derivedStatus ?? task.status;
}

/** Counts the direct children (deliveries of a top task, steps of a delivery), done by displayed status. */
function childCounts(task: WorkspaceTask): { done: number; total: number } {
  const total = task.children.length;
  const done = task.children.filter((child) => !isOpenStatus(shownStatus(child))).length;
  return { done, total };
}

/** Each task below the row with its saved date: a rename further down keeps the same ids. */
function descendantSaves(task: WorkspaceTask): string[] {
  return task.children.flatMap((child) => [`${child.id}@${child.updatedAt.getTime()}`, ...descendantSaves(child)]);
}

function sameSaves(one: readonly string[], other: readonly string[]): boolean {
  const saves = new Set(one);
  return one.length === other.length && other.every((save) => saves.has(save));
}

function LeanTaskEditorLoader({
  task,
  draftOrigin,
  childEditors,
  activityTypes,
  workstreams,
  clients,
  depth,
  onClose,
}: {
  task: TaskListItem;
  draftOrigin?: DraftOrigin;
  childEditors?: ChildEditors;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  clients: ClientSummary[];
  depth: number;
  onClose: () => void;
}) {
  const controlSize = useIsPhone() ? "md" : "sm";
  // The details with the list version they were asked for.
  const [loaded, setLoaded] = useState<{ task: TaskWithDetails; refreshKey: string } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const listedSaves = descendantSaves(task);
  const refreshKey = taskEditorVersion(task.updatedAt, task.activityType, false, listedSaves);

  useEffect(() => {
    let cancelled = false;
    void getTaskAction(task.id)
      .then((result) => {
        if (cancelled) return;
        setIsLoading(false);
        if (result.ok) {
          setError(null);
          setLoaded({ task: result.data, refreshKey });
        } else {
          setError(result.error);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setIsLoading(false);
        setError("Não foi possível carregar os detalhes da tarefa.");
      });
    return () => {
      cancelled = true;
    };
  }, [task.id, refreshKey, attempt]);

  // Details can be newer than the list they answered (someone saved in between). The list decides what matches
  // the search, so it is read again, once per difference: a refresh that changes nothing must not loop.
  const loadedSaves = loaded?.refreshKey === refreshKey ? descendantSaves(loaded.task) : listedSaves;
  const newerSaves = sameSaves(loadedSaves, listedSaves) ? null : loadedSaves.join();
  const router = useRouter();
  const lastRefresh = useRef<string | null>(null);
  useEffect(() => {
    if (newerSaves === null || newerSaves === lastRefresh.current) return;
    lastRefresh.current = newerSaves;
    router.refresh();
  }, [newerSaves, router]);

  if (loaded) {
    // The editor keeps its place whether or not the notice shows, so nothing open or typed in it is lost.
    return (
      <VStack gap={2} paddingBlockStart={error === null ? 0 : 3}>
        {error === null ? null : (
          <Banner
            status="warning"
            title="Não foi possível atualizar os detalhes"
            description="O que aparece abaixo pode estar desatualizado."
            collapsible={false}
            endContent={
              <Button
                size={controlSize}
                variant="secondary"
                label="Tentar de novo"
                isLoading={isLoading}
                onClick={() => {
                  setIsLoading(true);
                  setAttempt((count) => count + 1);
                }}
              />
            }
          />
        )}
        <TaskEditor
          task={loaded.task}
          draftOrigin={draftOrigin}
          childEditors={childEditors}
          activityTypes={activityTypes}
          workstreams={workstreams}
          clients={clients}
          depth={depth}
          onClose={onClose}
        />
      </VStack>
    );
  }
  if (isLoading) {
    return (
      <VStack gap={2} paddingBlockStart={3}>
        <Divider />
        <Text type="supporting" color="secondary">
          Carregando detalhes…
        </Text>
      </VStack>
    );
  }
  return (
    <VStack gap={2} paddingBlockStart={3}>
      <Divider />
      <HStack gap={2} vAlign="center" wrap="wrap">
        <Text type="supporting" color="secondary">
          {error ?? "Não foi possível carregar os detalhes da tarefa."}
        </Text>
        <Button
          size="sm"
          variant="secondary"
          label="Tentar de novo"
          onClick={() => {
            setError(null);
            setIsLoading(true);
            setAttempt((count) => count + 1);
          }}
        />
      </HStack>
    </VStack>
  );
}

function LazyTaskEditor({
  task,
  draftOrigin,
  childEditors,
  activityTypes,
  workstreams,
  clients,
  depth,
  onClose,
}: {
  task: WorkspaceTask;
  draftOrigin?: DraftOrigin;
  childEditors?: ChildEditors;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  clients: ClientSummary[];
  depth: number;
  onClose: () => void;
}) {
  if (hasTaskDetails(task)) {
    return (
      <TaskEditor
        task={task}
        draftOrigin={draftOrigin}
        childEditors={childEditors}
        activityTypes={activityTypes}
        workstreams={workstreams}
        clients={clients}
        depth={depth}
        onClose={onClose}
      />
    );
  }
  return (
    <LeanTaskEditorLoader
      key={task.id}
      task={task}
      draftOrigin={draftOrigin}
      childEditors={childEditors}
      activityTypes={activityTypes}
      workstreams={workstreams}
      clients={clients}
      depth={depth}
      onClose={onClose}
    />
  );
}

/** One task row (prototype): done checkbox, code + title, client and priority line, children, "Editar". */
export function TaskItem({
  task,
  clientChannel,
  today,
  isExpanded,
  onExpandedChange,
  isChildrenExpanded,
  onChildrenExpandedChange,
  activityTypes,
  workstreams,
  clients,
  rowChildren,
  editorChildren,
  depth,
  isCompleting: isCompletingProp = false,
  isEnteringAgent = false,
  onCompleting,
  onCompletionCancelled,
}: {
  task: WorkspaceTask;
  clientChannel: ClientChannel | null;
  today: string;
  isExpanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  isChildrenExpanded?: boolean;
  onChildrenExpandedChange?: (expanded: boolean) => void;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  clients: ClientSummary[];
  rowChildren?: ChildEditors;
  editorChildren?: ChildEditors;
  depth: number;
  /** Parent holds this row in place while the completion animation runs. */
  isCompleting?: boolean;
  /** Fresh task created by the agent: shows the blue source flash once. */
  isEnteringAgent?: boolean;
  onCompleting?: (task: WorkspaceTask) => void;
  onCompletionCancelled?: (taskId: string) => void;
}) {
  const runAction = useActionFeedback();
  const showUndo = useUndoAdvance();
  const controlSize = useIsPhone() ? "md" : "sm";
  const [isPending, startTransition] = useTransition();
  const [status, setOptimisticStatus] = useOptimistic<TaskStatus>(task.status);
  // A failed advance belongs to this saved version of the task: a newer server copy clears the notice.
  const taskVersion = `${task.id}:${task.status}:${String(task.updatedAt)}`;
  const [failedVersion, setFailedVersion] = useState<string | null>(null);
  const saveFailed = failedVersion === taskVersion;
  const [localChildrenExpanded, setLocalChildrenExpanded] = useState(false);
  const childrenExpanded = isChildrenExpanded ?? localChildrenExpanded;
  const setChildrenExpanded = onChildrenExpandedChange ?? setLocalChildrenExpanded;
  const [isCompletingLocally, setIsCompletingLocally] = useState(false);
  const completionTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (completionTimerRef.current !== null) window.clearTimeout(completionTimerRef.current);
    };
  }, []);
  const shown = task.derivedStatus ?? status;
  const isDone = !isOpenStatus(shown);
  const isCompleting = isCompletingLocally || isCompletingProp;
  const isUmbrella = task.activityType?.isUmbrella ?? false;
  const { done: doneChildren, total: totalChildren } = childCounts(task);
  const searchMatches = useMemo(() => searchMatchesBelow(task), [task]);

  // The checkbox advances one pipeline step (skipping the internal review when the type waives it). A
  // finished task stays locked: done has no outgoing transition, so offering an uncheck would only fail.
  // Umbrellas have no status of their own.
  const skips = task.activityType?.skipsInternalReview ?? false;
  const nextStatus = shown === "in_progress" && skips ? "client_review" : nextPipelineStatus(shown);
  // Same rule as the editor selector (statusOptionsFor): Briefing without a type does not offer A fazer,
  // so the checkbox stays locked instead of offering an advance the server refuses.
  const canAdvance =
    nextStatus !== null &&
    statusOptionsFor(shown, skips, task.activityTypeId !== null).some((option) => option.value === nextStatus);
  const stopCompleting = () => {
    if (completionTimerRef.current !== null) {
      window.clearTimeout(completionTimerRef.current);
      completionTimerRef.current = null;
    }
    setIsCompletingLocally(false);
  };
  const advance = () => {
    if (isUmbrella || isDone || !canAdvance || !nextStatus) return;
    const next = nextStatus;
    const previous = shown;
    // The completion moment only plays when the task reaches done; with reduced motion the row
    // changes in place and leaves with the server update, with no animation.
    const completes = next === "done" && !prefersReducedMotion();
    if (completes) {
      setIsCompletingLocally(true);
      onCompleting?.(task);
      if (completionTimerRef.current !== null) window.clearTimeout(completionTimerRef.current);
      completionTimerRef.current = window.setTimeout(() => {
        completionTimerRef.current = null;
        setIsCompletingLocally(false);
      }, COMPLETION_HOLD_MS);
    }
    startTransition(async () => {
      setFailedVersion(null);
      setOptimisticStatus(next);
      const result = await runAction(setTaskStatusAction(task.id, next), {
        errorToastId: `task:advance:${task.id}`,
      });
      if (!result.ok) {
        setFailedVersion(taskVersion);
        if (completes) {
          stopCompleting();
          onCompletionCancelled?.(task.id);
        }
      } else {
        showUndo({ id: task.id, code: task.code }, previous, next);
      }
    });
  };

  const toggleExpanded = () => {
    // An explicit close drops the draft; a remount (group move) keeps it.
    if (isExpanded) clearEditorDraft(task.id);
    onExpandedChange(!isExpanded);
  };

  const isOverdue = !isDone && dueState(task.dueAt, today) === "overdue";
  const dueText = dueLabel(task.dueAt, today, { isDone });
  const rowClassName = [
    isCompleting ? "inout-task-completing" : "",
    isEnteringAgent ? "inout-agent-enter" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <SearchMatchContext value={searchMatches}>
      <ListItem
        itemKey={task.id}
        className={rowClassName || undefined}
        align="start"
        isSelected={isExpanded}
        startContent={
          <TaskRowToggle
            title={task.title}
            isDone={isDone}
            isDisabled={isExpanded || isUmbrella || isDone || !canAdvance}
            isLoading={isPending}
            onChange={advance}
          />
        }
        label={
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Text type="code" color="secondary">
              {task.code}
            </Text>
            <Text
              weight="semibold"
              hasStrikethrough={isDone}
              className={isDone ? "inout-task-title inout-task-title-done" : "inout-task-title"}
            >
              {task.title}
            </Text>
            {task.source === "agent" ? <Badge variant="purple" label="do agente" /> : null}
          </HStack>
        }
        description={
          <VStack gap={2} paddingBlockStart={1}>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <StatusDot variant={HEALTH_DOT_VARIANT[task.client.healthStatus]} label={task.client.name} />
              <Text type="supporting" color="secondary">
                {clientChannel ? `${task.client.name} · ${CHANNEL_LABELS[clientChannel]}` : task.client.name}
              </Text>
              <StatusDot variant={PRIORITY_DOT_VARIANT[task.priority]} label={PRIORITY_LABELS[task.priority]} />
              <Text type="supporting" color="secondary">
                {PRIORITY_LABELS[task.priority]}
                {" · "}
                <Text
                  type="supporting"
                  color={isOverdue ? "error" : "secondary"}
                  weight={isOverdue ? "semibold" : undefined}
                >
                  {dueText}
                </Text>
                {task.activityType ? ` · ${task.activityType.name}` : null}
              </Text>
            </HStack>
            {saveFailed ? (
              <HStack gap={2} vAlign="center" wrap="wrap">
                <Text type="supporting" color="error" weight="semibold">
                  Não salvou
                </Text>
                <Button size={controlSize} variant="ghost" label="Tentar de novo" onClick={advance} />
              </HStack>
            ) : null}
            {totalChildren > 0 ? (
              <HStack hAlign="start">
                <Button
                  size={controlSize}
                  variant="ghost"
                  label={`${childrenExpanded ? "Ocultar" : "Mostrar"} ${totalChildren === 1 ? "filha" : "filhas"} (${doneChildren}/${totalChildren})`}
                  aria-label={`${childrenExpanded ? "Ocultar" : "Mostrar"} ${totalChildren === 1 ? "filha" : "filhas"} de ${task.code} — ${task.title} (${doneChildren} de ${totalChildren})`}
                  aria-expanded={childrenExpanded}
                  onClick={() => setChildrenExpanded(!childrenExpanded)}
                />
              </HStack>
            ) : null}
            {totalChildren > 0 && childrenExpanded ? (
              <ChildTaskList<WorkspaceTask>
                childTasks={task.children}
                editors={rowChildren}
                origin="row"
                editor={(child, origin, onClose) => (
                  <LazyTaskEditor
                    task={child}
                    draftOrigin={origin}
                    childEditors={rowChildren}
                    activityTypes={activityTypes}
                    workstreams={workstreams}
                    clients={clients}
                    // A search also lists matching steps here, and a step takes no children.
                    depth={task.children.some(({ id }) => id === child.id) ? depth + 1 : depth + 2}
                    onClose={onClose}
                  />
                )}
              />
            ) : null}
            {isExpanded ? (
              <LazyTaskEditor
                task={task}
                childEditors={editorChildren}
                activityTypes={activityTypes}
                workstreams={workstreams}
                clients={clients}
                depth={depth}
                onClose={() => onExpandedChange(false)}
              />
            ) : null}
          </VStack>
        }
        endContent={
          <Button
            size={controlSize}
            variant="ghost"
            label={isExpanded ? "Fechar" : "Editar"}
            aria-label={`${isExpanded ? "Fechar" : "Editar"} tarefa ${task.code} — ${task.title}`}
            onClick={toggleExpanded}
          />
        }
      />
    </SearchMatchContext>
  );
}
