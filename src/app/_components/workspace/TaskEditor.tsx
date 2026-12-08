"use client";

import { useState, type ComponentProps } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { DateInput } from "@astryxdesign/core/DateInput";
import { Divider } from "@astryxdesign/core/Divider";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  deleteTaskAction,
  setTaskPriorityAction,
  setTaskStatusAction,
  updateTaskAction,
} from "@/app/actions";
import type { TaskWithDetails, UpdateTaskInput } from "@/data/types";
import { dayKeyToDueAt, formatDay, toDayKey } from "./dates";
import { errorStatus, withoutError } from "./fieldErrors";
import { PRIORITY_LABELS, PRIORITY_OPTIONS, STATUS_LABELS, STATUS_OPTIONS, isTaskPriority, isTaskStatus } from "./labels";
import { AddSubtaskInput } from "./SubtaskList";
import { useActionFeedback } from "./useActionFeedback";

// The day format DateInput works with (YYYY-MM-DD); toDayKey produces exactly that
type IsoDay = NonNullable<ComponentProps<typeof DateInput>["value"]>;

/**
 * Inline editor opened by "Editar" on a task row. Status and priority save on change (prototype);
 * title, description and due date save with "Salvar".
 */
export function TaskEditor({ task, onClose }: { task: TaskWithDetails; onClose: () => void }) {
  const runAction = useActionFeedback();
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? "");
  const originalDueDay = task.dueAt ? (toDayKey(task.dueAt) as IsoDay) : undefined;
  const [dueDay, setDueDay] = useState<IsoDay | undefined>(originalDueDay);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const isDirty =
    title.trim() !== task.title || description.trim() !== (task.description ?? "") || dueDay !== originalDueDay;

  const save = async () => {
    if (isSaving || !isDirty) return;
    const changes: UpdateTaskInput = {};
    if (title.trim() !== task.title) changes.title = title;
    if (description.trim() !== (task.description ?? "")) changes.description = description;
    if (dueDay !== originalDueDay) changes.dueAt = dueDay ? dayKeyToDueAt(dueDay) : null;
    setIsSaving(true);
    const result = await runAction(updateTaskAction(task.id, changes), {
      hasInlineFieldErrors: true,
      success: `${task.code} atualizada.`,
    });
    setIsSaving(false);
    if (result.ok) setFieldErrors({});
    else setFieldErrors(result.fieldErrors);
  };

  const remove = async () => {
    setIsDeleting(true);
    const result = await runAction(deleteTaskAction(task.id), { success: `${task.code} excluída.` });
    setIsDeleting(false);
    setIsConfirmingDelete(false);
    if (result.ok) onClose();
  };

  return (
    <VStack gap={3} paddingBlockStart={3}>
      <Divider />
      <HStack gap={3} wrap="wrap" vAlign="center">
        <Selector
          label="Status"
          size="sm"
          value={task.status}
          options={STATUS_OPTIONS}
          onChange={(value) => {
            if (isTaskStatus(value) && value !== task.status) {
              void runAction(setTaskStatusAction(task.id, value), {
                success: `${task.code} → ${STATUS_LABELS[value]}`,
              });
            }
          }}
          width={150}
        />
        <Selector
          label="Prioridade"
          size="sm"
          value={task.priority}
          options={PRIORITY_OPTIONS}
          onChange={(value) => {
            if (isTaskPriority(value) && value !== task.priority) {
              void runAction(setTaskPriorityAction(task.id, value), {
                success: `${task.code}: prioridade ${PRIORITY_LABELS[value]}`,
              });
            }
          }}
          width={130}
        />
        <DateInput
          label="Prazo"
          size="sm"
          value={dueDay}
          onChange={(value) => {
            setDueDay(value);
            setFieldErrors((errors) => withoutError(errors, "dueAt"));
          }}
          hasClear
          format={(value) => formatDay(new Date(dayKeyToDueAt(value)))}
          placeholder="Sem prazo"
          status={errorStatus(fieldErrors.dueAt)}
        />
      </HStack>
      <TextInput
        label="Título"
        size="sm"
        value={title}
        onChange={(value) => {
          setTitle(value);
          setFieldErrors((errors) => withoutError(errors, "title"));
        }}
        onEnter={save}
        width="100%"
        status={errorStatus(fieldErrors.title)}
      />
      <TextArea
        label="Descrição"
        size="sm"
        isOptional
        rows={3}
        value={description}
        onChange={(value) => {
          setDescription(value);
          setFieldErrors((errors) => withoutError(errors, "description"));
        }}
        status={errorStatus(fieldErrors.description)}
      />
      <AddSubtaskInput taskId={task.id} />
      <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap">
        <Button size="sm" variant="destructive" label="Excluir tarefa" onClick={() => setIsConfirmingDelete(true)} />
        <Button
          size="sm"
          variant="primary"
          label="Salvar"
          isDisabled={!isDirty}
          isLoading={isSaving}
          onClick={save}
        />
      </HStack>
      <AlertDialog
        isOpen={isConfirmingDelete}
        onOpenChange={(isOpen) => !isOpen && setIsConfirmingDelete(false)}
        title={`Excluir ${task.code}?`}
        description="A tarefa e as subtarefas dela são apagadas de vez."
        actionLabel="Excluir"
        cancelLabel="Cancelar"
        isActionLoading={isDeleting}
        onAction={remove}
      />
    </VStack>
  );
}
