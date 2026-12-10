"use client";

import { useState, type ComponentProps } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { DateInput } from "@astryxdesign/core/DateInput";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { deleteTaskAction, updateTaskAction } from "@/app/actions";
import type { ActivityType, TaskPriority, TaskStatus, TaskWithDetails, Workstream } from "@/data/types";
import { dayKeyToDueAt, formatDay, formatDateTime } from "./dates";
import { errorStatus, withoutError } from "./fieldErrors";
import {
  LINK_FIELDS,
  PRIORITY_OPTIONS,
  eventActorLabel,
  eventDescription,
  isTaskPriority,
  isTaskStatus,
  statusOptionsFor,
  type LinkFieldKey,
} from "./labels";
import { buildTaskChanges, snapshotTask, type TaskEditorField } from "./taskEditorState";
import { AddChildInput } from "./ChildTaskList";
import { useActionFeedback } from "./useActionFeedback";

// The day format DateInput works with (YYYY-MM-DD); toDayKey produces exactly that
type IsoDay = NonNullable<ComponentProps<typeof DateInput>["value"]>;

/** The "Atividade" section: who did what and when, newest first. */
export function TaskActivity({ task }: { task: TaskWithDetails }) {
  if (task.events.length === 0) {
    return (
      <Text type="supporting" color="secondary">
        Nenhuma atividade registrada.
      </Text>
    );
  }
  return (
    <VStack gap={2}>
      {task.events.map((event) => (
        <HStack key={event.id} gap={2} vAlign="center" wrap="wrap">
          <Text weight="medium">{eventActorLabel(event)}</Text>
          <Text type="supporting">{eventDescription(event)}</Text>
          <Text type="supporting" color="secondary">
            {formatDateTime(event.createdAt)}
          </Text>
        </HStack>
      ))}
    </VStack>
  );
}

/**
 * The editor fields on their own: status, priority, due date, type, front, title, description, links and the
 * child line. The disabled state arrives as a prop so tests can render both states and read every control.
 */
export function TaskEditorFields({
  taskId,
  status,
  priority,
  dueDay,
  title,
  description,
  activityTypeId,
  workstreamId,
  links,
  activityTypes,
  workstreams,
  savedLinks,
  fieldErrors,
  isDisabled,
  canAddChildren,
  addChildPlaceholder,
  isWorkstreamLocked,
  onStatusChange,
  onPriorityChange,
  onDueDayChange,
  onActivityTypeChange,
  onWorkstreamChange,
  onTitleChange,
  onDescriptionChange,
  onLinkChange,
  onSave,
}: {
  taskId: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDay: IsoDay | undefined;
  title: string;
  description: string;
  activityTypeId: string | null;
  workstreamId: string | null;
  links: Record<LinkFieldKey, string>;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  /** The stored links: each opens in a new tab. */
  savedLinks: Record<LinkFieldKey, string | null>;
  fieldErrors: Record<string, string>;
  isDisabled: boolean;
  canAddChildren: boolean;
  addChildPlaceholder: string;
  /** A child inherits the front of its mother: the selector shows it but does not change it. */
  isWorkstreamLocked: boolean;
  onStatusChange: (value: string) => void;
  onPriorityChange: (value: string) => void;
  onDueDayChange: (value: IsoDay | undefined) => void;
  onActivityTypeChange: (value: string | null) => void;
  onWorkstreamChange: (value: string | null) => void;
  onTitleChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onLinkChange: (key: LinkFieldKey, value: string) => void;
  onSave: () => void;
}) {
  const selectedType = activityTypes.find((type) => type.id === activityTypeId) ?? null;
  const isUmbrella = selectedType?.isUmbrella ?? false;
  const statusOptions = isUmbrella
    ? [{ value: status, label: `Calculado das filhas` }]
    : statusOptionsFor(status, selectedType?.skipsInternalReview ?? false);

  return (
    <>
      <HStack gap={3} wrap="wrap" vAlign="center">
        <Selector
          label="Status"
          size="sm"
          value={status}
          options={statusOptions}
          onChange={onStatusChange}
          width={190}
          isDisabled={isDisabled || isUmbrella}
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
      <HStack gap={3} wrap="wrap" vAlign="center">
        <Selector
          label="Tipo de atividade"
          size="sm"
          value={activityTypeId}
          hasClear
          hasSearch
          placeholder="Sem tipo"
          options={activityTypes.map((type) => ({ value: type.id, label: type.name }))}
          onChange={onActivityTypeChange}
          width={220}
          isDisabled={isDisabled}
          status={errorStatus(fieldErrors.activityTypeId)}
        />
        <Selector
          label="Frente"
          size="sm"
          value={workstreamId}
          hasClear
          placeholder="Sem frente"
          options={workstreams.map((front) => ({ value: front.id, label: front.name }))}
          onChange={onWorkstreamChange}
          width={200}
          isDisabled={isDisabled || isWorkstreamLocked}
          status={errorStatus(fieldErrors.workstreamId)}
        />
      </HStack>
      {isUmbrella ? (
        <Text type="supporting" color="secondary">
          Tarefa guarda-chuva: o status dela é calculado das filhas e não pode ser mudado aqui.
        </Text>
      ) : null}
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
      {LINK_FIELDS.map((field) => (
        <HStack key={field.key} gap={2} vAlign="center" wrap="wrap">
          <TextInput
            label={field.label}
            size="sm"
            isOptional
            placeholder="https://…"
            value={links[field.key]}
            onChange={(value) => onLinkChange(field.key, value)}
            width={320}
            status={errorStatus(fieldErrors[field.key])}
            isDisabled={isDisabled}
          />
          {savedLinks[field.key] ? (
            <Link href={savedLinks[field.key]!} isExternalLink>
              Abrir
            </Link>
          ) : null}
        </HStack>
      ))}
      {canAddChildren ? (
        <AddChildInput parentId={taskId} placeholder={addChildPlaceholder} isDisabled={isDisabled} />
      ) : null}
    </>
  );
}

/**
 * Inline editor opened by "Editar" on a task row. Every field saves with "Salvar" in a single update, so
 * changing the status never drops a title draft typed in the same session.
 */
export function TaskEditor({
  task,
  activityTypes,
  workstreams,
  depth,
  onClose,
}: {
  task: TaskWithDetails;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  /** How deep this editor sits (0 for a top task): only levels 0 and 1 may gain children. */
  depth: number;
  onClose: () => void;
}) {
  const runAction = useActionFeedback();
  const [initial] = useState(() => snapshotTask(task));
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [dueDay, setDueDay] = useState<IsoDay | undefined>(initial.dueDay as IsoDay | undefined);
  const [status, setStatus] = useState(initial.status);
  const [priority, setPriority] = useState(initial.priority);
  const [activityTypeId, setActivityTypeId] = useState(initial.activityTypeId);
  const [workstreamId, setWorkstreamId] = useState(initial.workstreamId);
  const [links, setLinks] = useState<Record<LinkFieldKey, string>>({
    copyUrl: initial.copyUrl,
    kvUrl: initial.kvUrl,
    creativeUrl: initial.creativeUrl,
    landingPageUrl: initial.landingPageUrl,
  });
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
    if (!touched.has("activityType")) setActivityTypeId(fresh.activityTypeId);
    if (!touched.has("workstream")) setWorkstreamId(fresh.workstreamId);
    for (const field of LINK_FIELDS) {
      if (!touched.has(field.key)) setLinks((previous) => ({ ...previous, [field.key]: fresh[field.key] }));
    }
  }

  const touch = (field: TaskEditorField) => {
    setTouched((previous) => (previous.has(field) ? previous : new Set(previous).add(field)));
  };

  const draft = { title, description, dueDay, status, priority, activityTypeId, workstreamId, ...links };
  const changes = buildTaskChanges(original, draft, touched);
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
    setOriginal({
      title: title.trim(),
      description: description.trim(),
      dueDay,
      status,
      priority,
      activityTypeId,
      workstreamId,
      copyUrl: links.copyUrl,
      kvUrl: links.kvUrl,
      creativeUrl: links.creativeUrl,
      landingPageUrl: links.landingPageUrl,
    });
    setTouched(new Set());
  };

  const remove = async () => {
    setIsDeleting(true);
    const result = await runAction(deleteTaskAction(task.id), { success: `${task.code} excluída.` });
    setIsDeleting(false);
    setIsConfirmingDelete(false);
    if (result.ok) onClose();
  };

  const clientFronts = workstreams.filter((front) => front.clientId === task.clientId);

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
        activityTypeId={activityTypeId}
        workstreamId={workstreamId}
        links={links}
        activityTypes={activityTypes}
        workstreams={task.parentId ? clientFronts.filter((front) => front.id === workstreamId) : clientFronts}
        savedLinks={{
          copyUrl: task.copyUrl,
          kvUrl: task.kvUrl,
          creativeUrl: task.creativeUrl,
          landingPageUrl: task.landingPageUrl,
        }}
        fieldErrors={fieldErrors}
        isDisabled={isSaving}
        canAddChildren={depth < 2}
        addChildPlaceholder={depth === 0 ? "Adicionar entrega..." : "Adicionar etapa..."}
        isWorkstreamLocked={task.parentId !== null}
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
        onActivityTypeChange={(value) => {
          setActivityTypeId(value);
          touch("activityType");
          setFieldErrors((errors) => withoutError(errors, "activityTypeId"));
        }}
        onWorkstreamChange={(value) => {
          setWorkstreamId(value);
          touch("workstream");
          setFieldErrors((errors) => withoutError(errors, "workstreamId"));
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
        onLinkChange={(key, value) => {
          setLinks((previous) => ({ ...previous, [key]: value }));
          touch(key);
          setFieldErrors((errors) => withoutError(errors, key));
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
      <Divider />
      <VStack gap={2}>
        <Heading level={4}>Atividade</Heading>
        <TaskActivity task={task} />
      </VStack>
      <AlertDialog
        isOpen={isConfirmingDelete}
        onOpenChange={(isOpen) => !isOpen && setIsConfirmingDelete(false)}
        title={`Excluir ${task.code}?`}
        description="A tarefa e as filhas dela são apagadas de vez."
        actionLabel="Excluir"
        cancelLabel="Cancelar"
        isActionLoading={isDeleting}
        onAction={remove}
      />
    </VStack>
  );
}
