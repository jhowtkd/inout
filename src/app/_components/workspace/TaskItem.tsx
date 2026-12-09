"use client";

import { useOptimistic, useTransition } from "react";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { ListItem } from "@astryxdesign/core/List";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { setTaskStatusAction } from "@/app/actions";
import type { ClientChannel, TaskStatus, TaskWithDetails } from "@/data/types";
import { dueLabel } from "./dates";
import { CHANNEL_LABELS, HEALTH_DOT_VARIANT, PRIORITY_DOT_VARIANT, PRIORITY_LABELS, STATUS_LABELS } from "./labels";
import { SubtaskChecklist } from "./SubtaskList";
import { TaskEditor } from "./TaskEditor";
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

/** One task row (prototype): done checkbox, code + title, client and priority line, subtasks, "Editar". */
export function TaskItem({
  task,
  clientChannel,
  today,
  isExpanded,
  onToggleExpanded,
}: {
  task: TaskWithDetails;
  clientChannel: ClientChannel | null;
  today: string;
  isExpanded: boolean;
  onToggleExpanded: () => void;
}) {
  const runAction = useActionFeedback();
  const [, startTransition] = useTransition();
  const [status, setOptimisticStatus] = useOptimistic<TaskStatus>(task.status);
  const isDone = status === "done";
  const doneSubtasks = task.subtasks.filter((subtask) => subtask.done).length;

  const setDone = (checked: boolean) => {
    // Unchecking a finished task puts it back in progress (prototype)
    const next: TaskStatus = checked ? "done" : "in_progress";
    startTransition(async () => {
      setOptimisticStatus(next);
      await runAction(setTaskStatusAction(task.id, next), { success: `${task.code} → ${STATUS_LABELS[next]}` });
    });
  };

  const meta = [
    PRIORITY_LABELS[task.priority],
    dueLabel(task.dueAt, today),
    task.subtasks.length > 0 ? `${doneSubtasks}/${task.subtasks.length} subtarefas` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <ListItem
      align="start"
      startContent={
        <TaskRowToggle title={task.title} isDone={isDone} isDisabled={isExpanded} onChange={setDone} />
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
          <SubtaskChecklist subtasks={task.subtasks} isEditing={isExpanded} />
          {isExpanded ? <TaskEditor task={task} onClose={onToggleExpanded} /> : null}
        </VStack>
      }
      endContent={
        <Button
          size="sm"
          variant="ghost"
          label={isExpanded ? "Fechar" : "Editar"}
          onClick={onToggleExpanded}
        />
      }
    />
  );
}
