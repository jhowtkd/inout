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
import { deleteTaskAction, updateTaskAction } from "@/app/actions";
import type { TaskPriority, TaskStatus, TaskWithDetails } from "@/data/types";
import { dayKeyToDueAt, formatDay } from "./dates";
import { errorStatus, withoutError } from "./fieldErrors";
import { PRIORITY_OPTIONS, STATUS_OPTIONS, isTaskPriority, isTaskStatus } from "./labels";
import { buildTaskChanges, snapshotTask, type TaskEditorField } from "./taskEditorState";
import { AddSubtaskInput } from "./SubtaskList";
import { useActionFeedback } from "./useActionFeedback";

// The day format DateInput works with (YYYY-MM-DD); toDayKey produces exactly that
type IsoDay = NonNullable<ComponentProps<typeof DateInput>["value"]>;

/**
 * The editor fields on their own: status, priority, due date, title, description and the subtask line. The
 * disabled state arrives as a prop so tests can render both states and read every control.
 */
export function TaskEditorFields({
  taskId,
  status,
  priority,
  dueDay,
  title,
  description,
  fieldErrors,
  isDisabled,
  onStatusChange,
  onPriorityChange,
  onDueDayChange,
  onTitleChange,
  onDescriptionChange,
  onSave,
}: {
  taskId: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDay: IsoDay | undefined;
  title: string;
  description: string;
  fieldErrors: Record<string, string>;
  isDisabled: boolean;
  onStatusChange: (value: string) => void;
  onPriorityChange: (value: string) => void;
  onDueDayChange: (value: IsoDay | undefined) => void;
  onTitleChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onSave: () => void;
}) {
  return (
    <>
      <HStack gap={3} wrap="wrap" vAlign="center">
        <Selector
          label="Status"
          size="sm"
          value={status}
          options={STATUS_OPTIONS}
          onChange={onStatusChange}
          width={150}
          isDisabled={isDisabled}
        />
        <Selector
          label="Prioridade"
          size="sm"
          value={priority}
          options={PRIORITY_OPTIONS}
          onChange={onPriorityChange}
          width={130}
          isDisabled={isDisabled}
        />
        <DateInput
          label="Prazo"
          size="sm"
          value={dueDay}
          onChange={onDueDayChange}
          hasClear
          isDisabled={isDisabled}
          format={(value) => formatDay(new Date(dayKeyToDueAt(value)))}
          placeholder="Sem prazo"
          status={errorStatus(fieldErrors.dueAt)}
        />
      </HStack>
      <TextInput
        label="Título"
        size="sm"
        value={title}
        onChange={onTitleChange}
        onEnter={onSave}
        width="100%"
        status={errorStatus(fieldErrors.title)}
        isDisabled={isDisabled}
      />
      <TextArea
        label="Descrição"
        size="sm"
        isOptional
        rows={3}
        value={description}
        onChange={onDescriptionChange}
        status={errorStatus(fieldErrors.description)}
        isDisabled={isDisabled}
      />
      <AddSubtaskInput taskId={taskId} isDisabled={isDisabled} />
    </>
  );
}

/**
 * Inline editor opened by "Editar" on a task row. Status, priority, title, description and due date all save
 * with "Salvar" in a single update, so changing the status never drops a title draft typed in the same session.
 */
export function TaskEditor({ task, onClose }: { task: TaskWithDetails; onClose: () => void }) {
  const runAction = useActionFeedback();
  const [initial] = useState(() => snapshotTask(task));
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [dueDay, setDueDay] = useState<IsoDay | undefined>(initial.dueDay as IsoDay | undefined);
  const [status, setStatus] = useState(initial.status);
  const [priority, setPriority] = useState(initial.priority);
  const [touched, setTouched] = useState<ReadonlySet<TaskEditorField>>(new Set());
  // What "Salvar" compares against: the session start, then whatever the last save wrote
  const [original, setOriginal] = useState(initial);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // A server refresh (another person's edit, our own save echoing back) updates the fields this session
  // did not touch; touched fields keep what the person typed so their draft is never clobbered
  const [syncedTask, setSyncedTask] = useState(task);
  if (task !== syncedTask) {
    setSyncedTask(task);
    const fresh = snapshotTask(task);
    if (!touched.has("title")) setTitle(fresh.title);
    if (!touched.has("description")) setDescription(fresh.description);
    if (!touched.has("dueAt")) setDueDay(fresh.dueDay as IsoDay | undefined);
    if (!touched.has("status")) setStatus(fresh.status);
    if (!touched.has("priority")) setPriority(fresh.priority);
  }

  const touch = (field: TaskEditorField) => {
    setTouched((previous) => (previous.has(field) ? previous : new Set(previous).add(field)));
  };

  const changes = buildTaskChanges(original, { title, description, dueDay, status, priority }, touched);
  const hasChanges = Object.keys(changes).length > 0;

  const save = async () => {
    if (isSaving || !hasChanges) return;
    setIsSaving(true);
    const result = await runAction(updateTaskAction(task.id, changes), {
      hasInlineFieldErrors: true,
      success: `${task.code} atualizada.`,
    });
    setIsSaving(false);
    if (!result.ok) {
      setFieldErrors(result.fieldErrors);
      return;
    }
    setFieldErrors({});
    // The draft is now the baseline: later server edits sync into every field again
    setOriginal({ title: title.trim(), description: description.trim(), dueDay, status, priority });
    setTouched(new Set());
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
      <TaskEditorFields
        taskId={task.id}
        status={status}
        priority={priority}
        dueDay={dueDay}
        title={title}
        description={description}
        fieldErrors={fieldErrors}
        isDisabled={isSaving}
        onStatusChange={(value) => {
          if (isTaskStatus(value)) {
            setStatus(value);
            touch("status");
          }
        }}
        onPriorityChange={(value) => {
          if (isTaskPriority(value)) {
            setPriority(value);
            touch("priority");
          }
        }}
        onDueDayChange={(value) => {
          setDueDay(value);
          touch("dueAt");
          setFieldErrors((errors) => withoutError(errors, "dueAt"));
        }}
        onTitleChange={(value) => {
          setTitle(value);
          touch("title");
          setFieldErrors((errors) => withoutError(errors, "title"));
        }}
        onDescriptionChange={(value) => {
          setDescription(value);
          touch("description");
          setFieldErrors((errors) => withoutError(errors, "description"));
        }}
        onSave={save}
      />
      <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap">
        <Button size="sm" variant="destructive" label="Excluir tarefa" onClick={() => setIsConfirmingDelete(true)} />
        <Button
          size="sm"
          variant="primary"
          label="Salvar"
          isDisabled={!hasChanges}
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
