"use client";

import { useOptimistic, useTransition } from "react";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { ListItem } from "@astryxdesign/core/List";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { setTaskStatusAction } from "@/app/actions";
import { isOpenStatus, nextPipelineStatus } from "@/data/transitions";
import type {
  ActivityType,
  ClientChannel,
  ClientSummary,
  TaskStatus,
  TaskWithDetails,
  Workstream,
} from "@/data/types";
import { ChildTaskList, type ChildEditors } from "./ChildTaskList";
import { dueLabel } from "./dates";
import {
  CHANNEL_LABELS,
  HEALTH_DOT_VARIANT,
  PRIORITY_DOT_VARIANT,
  PRIORITY_LABELS,
  STATUS_LABELS,
  statusOptionsFor,
} from "./labels";
import { TaskEditor } from "./TaskEditor";
import { clearEditorDraft } from "./taskEditorState";
import { useActionFeedback } from "./useActionFeedback";

/**
 * The done checkbox on its own: locked while the editor of that task is open, because flipping the status there
 * would move the task to another group and reopen the editor, discarding the draft. The disabled state arrives
 * as a prop so tests can render both states and read the checkbox.
 */
export function TaskRowToggle({
  title,
  isDone,
  isDisabled,
  onChange,
}: {
  title: string;
  isDone: boolean;
  isDisabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <CheckboxInput label={title} isLabelHidden value={isDone} onChange={onChange} isDisabled={isDisabled} />
  );
}

function shownStatus(task: Pick<TaskWithDetails, "status" | "derivedStatus">): TaskStatus {
  return task.derivedStatus ?? task.status;
}

/** Counts the direct children (deliveries of a top task, steps of a delivery), done by displayed status. */
function childCounts(task: TaskWithDetails): { done: number; total: number } {
  const total = task.children.length;
  const done = task.children.filter((child) => !isOpenStatus(shownStatus(child))).length;
  return { done, total };
}

/** One task row (prototype): done checkbox, code + title, client and priority line, children, "Editar". */
export function TaskItem({
  task,
  clientChannel,
  today,
  isExpanded,
  onExpandedChange,
  activityTypes,
  workstreams,
  clients,
  rowChildren,
  editorChildren,
  depth,
}: {
  task: TaskWithDetails;
  clientChannel: ClientChannel | null;
  today: string;
  isExpanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  clients: ClientSummary[];
  rowChildren?: ChildEditors;
  editorChildren?: ChildEditors;
  depth: number;
}) {
  const runAction = useActionFeedback();
  const [, startTransition] = useTransition();
  const [status, setOptimisticStatus] = useOptimistic<TaskStatus>(task.status);
  const shown = task.derivedStatus ?? status;
  const isDone = !isOpenStatus(shown);
  const isUmbrella = task.activityType?.isUmbrella ?? false;
  const { done: doneChildren, total: totalChildren } = childCounts(task);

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
  const advance = () => {
    if (isUmbrella || isDone || !canAdvance || !nextStatus) return;
    const next = nextStatus;
    startTransition(async () => {
      setOptimisticStatus(next);
      await runAction(setTaskStatusAction(task.id, next), {
        errorToastId: `task:advance:${task.id}`,
        success: `${task.code} → ${STATUS_LABELS[next]}`,
      });
    });
  };

  const toggleExpanded = () => {
    // An explicit close drops the draft; a remount (group move) keeps it.
    if (isExpanded) clearEditorDraft(task.id);
    onExpandedChange(!isExpanded);
  };

  const meta = [
    PRIORITY_LABELS[task.priority],
    dueLabel(task.dueAt, today),
    task.activityType ? task.activityType.name : null,
    totalChildren > 0 ? `${doneChildren}/${totalChildren} filhas` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <ListItem
      align="start"
      startContent={
        <TaskRowToggle
          title={task.title}
          isDone={isDone}
          isDisabled={isExpanded || isUmbrella || isDone || !canAdvance}
          onChange={advance}
        />
      }
      label={
        <HStack gap={2} vAlign="center" wrap="wrap">
          <Text type="code" color="secondary">
            {task.code}
          </Text>
          <Text weight="semibold" hasStrikethrough={isDone}>
            {task.title}
          </Text>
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
              {meta}
            </Text>
          </HStack>
          <ChildTaskList
            childTasks={task.children}
            editors={rowChildren}
            origin="row"
            editor={(child, origin, onClose) => (
              <TaskEditor
                task={child}
                draftOrigin={origin}
                childEditors={rowChildren}
                activityTypes={activityTypes}
                workstreams={workstreams}
                clients={clients}
                depth={depth + 1}
                onClose={onClose}
              />
            )}
          />
          {isExpanded ? (
            <TaskEditor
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
          size="sm"
          variant="ghost"
          label={isExpanded ? "Fechar" : "Editar"}
          onClick={toggleExpanded}
        />
      }
    />
  );
}
