"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { Section } from "@astryxdesign/core/Section";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { deleteTaskAction, listTaskEventsAction, updateTaskAction } from "@/app/actions";
import { taskEditorVersion } from "@/task-editor-version";
import type {
  ActivityType,
  ClientSummary,
  TaskEventWithAuthor,
  TaskPriority,
  TaskStatus,
  TaskWithDetails,
  Workstream,
} from "@/data/types";
import { formatDateTime } from "./dates";
import { DueDateInput, type IsoDay } from "./DueDateInput";
import { errorStatus, withoutError } from "./fieldErrors";
import {
  LINK_FIELDS,
  PRIORITY_OPTIONS,
  STATUS_LABELS,
  eventActorLabel,
  eventDescription,
  isTaskPriority,
  isTaskStatus,
  statusOptionsFor,
  type LinkFieldKey,
} from "./labels";
import {
  applyStoredDraft,
  buildTaskChanges,
  clearEditorDraft,
  clearTaskEditorDrafts,
  editorDraftKey,
  type DraftOrigin,
  loadEditorDraft,
  saveEditorDraft,
  snapshotTask,
  type TaskEditorField,
} from "./taskEditorState";
import { AddChildInput, ChildTaskList, type ChildEditors } from "./ChildTaskList";
import { ResponsiveDialog } from "./ResponsiveDialog";
import { useActionFeedback } from "./useActionFeedback";
import { useIsPhone } from "./useViewport";

/** How many activity events the editor loads at once; older ones arrive page by page. */
export const TASK_ACTIVITY_PAGE_SIZE = 5;

/**
 * The "Atividade" section: who did what and when, newest first. The list carries no events, so this
 * loads the first page on mount and older pages on demand. The editor keys it by task and version.
 */
export function TaskActivity({ taskId, today, onVersion }: {
  taskId: string;
  today: string;
  onVersion: (version: string | null) => void;
}) {
  const runAction = useActionFeedback();
  const controlSize = useIsPhone() ? "md" : "sm";
  const [events, setEvents] = useState<TaskEventWithAuthor[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void runAction(listTaskEventsAction(taskId, undefined, TASK_ACTIVITY_PAGE_SIZE), {
      errorToastId: `task:activity:${taskId}`,
    }).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        const { events, version } = result.data;
        if (version !== undefined) onVersion(version);
        setEvents(events);
        setHasMore(events.length === TASK_ACTIVITY_PAGE_SIZE);
      } else {
        setEvents([]);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [taskId, onVersion, runAction]);

  if (events === null) {
    return (
      <Text type="supporting" color="secondary">
        Carregando atividade...
      </Text>
    );
  }
  if (events.length === 0) {
    return (
      <Text type="supporting" color="secondary">
        Nenhuma atividade registrada.
      </Text>
    );
  }
  const loadMore = async () => {
    const last = events[events.length - 1];
    if (!last || isLoadingMore) return;
    setIsLoadingMore(true);
    const result = await runAction(listTaskEventsAction(taskId, last.id, TASK_ACTIVITY_PAGE_SIZE), {
      errorToastId: `task:activity:${taskId}`,
    });
    setIsLoadingMore(false);
    if (result.ok) {
      setEvents((previous) => [...(previous ?? []), ...result.data.events]);
      setHasMore(result.data.events.length === TASK_ACTIVITY_PAGE_SIZE);
    }
  };
  return (
    <VStack gap={2}>
      {events.map((event) => (
        <HStack key={event.id} gap={2} vAlign="center" wrap="wrap">
          <Text weight="medium">{eventActorLabel(event)}</Text>
          <Text type="supporting">{eventDescription(event, today)}</Text>
          <Text type="supporting" color="secondary">
            {formatDateTime(event.createdAt)}
          </Text>
        </HStack>
      ))}
      {hasMore ? (
        <Button
          size={controlSize}
          variant="secondary"
          label="Mostrar mais"
          isLoading={isLoadingMore}
          onClick={loadMore}
        />
      ) : null}
    </VStack>
  );
}

/**
 * The status the selector shows and "Salvar" sends, computed in one place: Briefing offers A fazer only
 * with a type (the server requires one), so a draft left at A fazer after the type was cleared — here, by
 * another person's refresh, or in a restored draft — falls back to the saved status.
 */
function validEditorStatus(
  status: TaskStatus,
  savedStatus: TaskStatus,
  activityTypeId: string | null,
): TaskStatus {
  return savedStatus === "briefing" && status === "todo" && activityTypeId === null ? savedStatus : status;
}

// The catalogue only offers active types. An archived type still governs its saved task.
function typeForStatus(
  id: string | null,
  choices: ActivityType[],
  saved: TaskWithDetails["activityType"] = null,
) {
  return choices.find((type) => type.id === id) ?? (saved?.id === id ? saved : null);
}

/**
 * The editor fields on their own: status, priority, due date, type, front, title, description, links and the
 * child line. The disabled state arrives as a prop so tests can render both states and read every control.
 */
export function TaskEditorFields({
  taskId,
  today,
  status,
  savedStatus,
  priority,
  dueDay,
  rejectedDue,
  dueInputRef,
  title,
  description,
  activityTypeId,
  savedActivityType,
  workstreamId,
  links,
  activityTypes,
  workstreamOptions,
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
  /** The page's São Paulo day, forwarded to the due date field. */
  today: string;
  /** The draft status: what the selector shows. */
  status: TaskStatus;
  /** The saved status: what the offered transitions start from (the server still sees this one). */
  savedStatus: TaskStatus;
  priority: TaskPriority;
  dueDay: IsoDay | undefined;
  /** Text in the due date field that is not a date. */
  rejectedDue?: string;
  dueInputRef: RefObject<HTMLInputElement | null>;
  title: string;
  description: string;
  activityTypeId: string | null;
  savedActivityType?: TaskWithDetails["activityType"];
  workstreamId: string | null;
  links: Record<LinkFieldKey, string>;
  activityTypes: ActivityType[];
  /** The front options, already grouped; the editor builds them from the clients and fronts. */
  workstreamOptions: ComponentProps<typeof Selector>["options"];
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
  onDueDayChange: (value: IsoDay | undefined, rejected?: string) => void;
  onActivityTypeChange: (value: string | null) => void;
  onWorkstreamChange: (value: string | null) => void;
  onTitleChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onLinkChange: (key: LinkFieldKey, value: string) => void;
  onSave: () => void;
}) {
  const controlSize = useIsPhone() ? "md" : "sm";
  const [isReadingOpen, setIsReadingOpen] = useState(false);
  const selectedType = typeForStatus(activityTypeId, activityTypes, savedActivityType);
  const isUmbrella = selectedType?.isUmbrella ?? false;
  const offered = isUmbrella
    ? [{ value: status, label: `Calculado das filhas` }]
    : statusOptionsFor(savedStatus, selectedType?.skipsInternalReview ?? false, activityTypeId !== null);
  const shownStatus = validEditorStatus(status, savedStatus, activityTypeId);
  // The draft may sit outside the offered options (its saved status moved on while it was unsaved):
  // keep it selectable instead of showing a blank selector.
  const statusOptions =
    offered.some((option) => option.value === shownStatus) || isUmbrella
      ? offered
      : [{ value: shownStatus, label: STATUS_LABELS[shownStatus] }, ...offered];

  return (
    <>
      <HStack gap={3} wrap="wrap" vAlign="center">
        <Selector
          label="Status"
          size={controlSize}
          value={shownStatus}
          options={statusOptions}
          onChange={onStatusChange}
          width={190}
          isDisabled={isDisabled || isUmbrella}
          status={errorStatus(fieldErrors.status)}
        />
        <Selector
          label="Prioridade"
          size={controlSize}
          value={priority}
          options={PRIORITY_OPTIONS}
          onChange={onPriorityChange}
          width={130}
          isDisabled={isDisabled}
        />
        <DueDateInput
          size={controlSize}
          today={today}
          value={dueDay}
          rejected={rejectedDue}
          onChange={onDueDayChange}
          inputRef={dueInputRef}
          width={200}
          isDisabled={isDisabled}
          error={fieldErrors.dueAt}
        />
      </HStack>
      <HStack gap={3} wrap="wrap" vAlign="center">
        <Selector
          label="Tipo de atividade"
          size={controlSize}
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
          size={controlSize}
          value={workstreamId}
          hasClear
          placeholder="Sem frente"
          options={workstreamOptions}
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
        size={controlSize}
        value={title}
        onChange={onTitleChange}
        onEnter={onSave}
        width="100%"
        status={errorStatus(fieldErrors.title)}
        isDisabled={isDisabled}
      />
      <TextArea
        label="Descrição"
        size={controlSize}
        isOptional
        rows={3}
        value={description}
        onChange={onDescriptionChange}
        status={errorStatus(fieldErrors.description)}
        isDisabled={isDisabled}
      />
      {description.trim() ? (
        <HStack gap={2} wrap="wrap">
          <Button
            size={controlSize}
            variant="ghost"
            label="Ampliar leitura"
            aria-label="Ampliar leitura da descrição"
            onClick={() => setIsReadingOpen(true)}
          />
        </HStack>
      ) : null}
      {/* Mounted only while open: a closed dialog would leave stray buttons in the editor. */}
      {isReadingOpen ? (
        <ResponsiveDialog
        isOpen={isReadingOpen}
        onOpenChange={setIsReadingOpen}
        title="Descrição"
        footer={
          <HStack gap={2} wrap="wrap">
            <Button
              size={controlSize}
              variant="secondary"
              label="Fechar"
              onClick={() => setIsReadingOpen(false)}
            />
          </HStack>
        }
      >
        {/* Reading only: the text is shown as typed, with its real breaks, and never rewritten. */}
        <Text
          as="p"
          type="large"
          size="xl"
          display="block"
          style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        >
          {description}
          </Text>
        </ResponsiveDialog>
      ) : null}
      {LINK_FIELDS.map((field) => (
        <HStack key={field.key} gap={2} vAlign="center" wrap="wrap">
          <TextInput
            label={field.label}
            size={controlSize}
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
  clients,
  depth,
  today,
  childEditors,
  draftOrigin,
  opener,
  onClose,
}: {
  task: TaskWithDetails;
  /** The page's São Paulo day, for the deadline shown in the activity history. */
  today: string;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  /** Every client, for the front groups of a top-level task. */
  clients: ClientSummary[];
  /** How deep this editor sits (0 for a top task): only levels 0 and 1 may gain children. */
  depth: number;
  childEditors?: ChildEditors;
  draftOrigin?: DraftOrigin;
  /** The row's "Editar" button, captured on click by the caller: focus returns to it on close. */
  opener?: HTMLElement | null;
  onClose: () => void;
}) {
  const runAction = useActionFeedback();
  const controlSize = useIsPhone() ? "md" : "sm";
  const draftKey = editorDraftKey(task.id, draftOrigin);
  // A remount (the task moved groups) restores the typed fields over the fresh server values; untouched
  // fields always show what the server just sent. The baseline stays the fresh snapshot either way.
  const [session] = useState(() => {
    const fresh = snapshotTask(task);
    const stored = loadEditorDraft(draftKey);
    return { fresh, restored: stored && stored.touched.size > 0 ? applyStoredDraft(fresh, stored) : null };
  });
  const start = session.restored?.values ?? session.fresh;
  const [title, setTitle] = useState(start.title);
  const [description, setDescription] = useState(start.description);
  const [dueDay, setDueDay] = useState<IsoDay | undefined>(start.dueDay as IsoDay | undefined);
  const [rejectedDue, setRejectedDue] = useState(start.rejectedDue);
  const dueInputRef = useRef<HTMLInputElement | null>(null);
  const [status, setStatus] = useState(start.status);
  const [priority, setPriority] = useState(start.priority);
  const [activityTypeId, setActivityTypeId] = useState(start.activityTypeId);
  const [workstreamId, setWorkstreamId] = useState(start.workstreamId);
  const [links, setLinks] = useState<Record<LinkFieldKey, string>>({
    copyUrl: start.copyUrl,
    kvUrl: start.kvUrl,
    creativeUrl: start.creativeUrl,
    landingPageUrl: start.landingPageUrl,
  });
  const [touched, setTouched] = useState<ReadonlySet<TaskEditorField>>(
    session.restored?.touched ?? new Set(),
  );
  // What "Salvar" compares against: the session start, then whatever the last save wrote
  const [original, setOriginal] = useState(session.fresh);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const rootRef = useRef<HTMLElement | null>(null);
  // Every editor except the panel root (the Drawer/BottomSheet already manages its focus): take focus
  // to the first field on open so Tab walks the fields in reading order instead of starting from the
  // row button the editor was inserted before, and give it back to that button on unmount. The opener
  // comes from the click handler (`opener`); without it, the fallback trusts a focused BUTTON or
  // `body` — body means nothing is focused, which is exactly the remount case (the row remounted in
  // a new group, its opener state reset and the previously focused node gone), where the reopened
  // editor must still take focus. The deps are stable while mounted, so the cleanup below runs on
  // unmount, not mid-edit.
  useEffect(() => {
    if (draftOrigin === "panel" && depth === 0) return;
    const root = rootRef.current;
    const fromProp = opener ?? null;
    const openerElement = fromProp ?? document.activeElement;
    if (!root || !(openerElement instanceof HTMLElement) || !openerElement.isConnected) return;
    if (!fromProp && openerElement.tagName !== "BUTTON" && openerElement !== document.body) return;
    // Inside our own fields: already editing (remount) — leave focus alone. Inside a nested editor:
    // that editor mounted first and owns the focus, but we still register the way back.
    const nearest = openerElement.closest<HTMLElement>("[data-task-editor-root]");
    if (nearest === root) return;
    const nestedOwnsFocus = nearest !== null && root.contains(nearest);
    if (!nestedOwnsFocus) {
      let first: HTMLElement | null = null;
      for (const candidate of root.querySelectorAll<HTMLElement>(
        'button, input, textarea, select, [tabindex]:not([tabindex="-1"])',
      )) {
        if ((candidate as HTMLButtonElement).disabled || candidate.getAttribute("aria-disabled") === "true") continue;
        first = candidate;
        break;
      }
      first?.focus();
      first?.scrollIntoView?.({ block: "nearest" });
    }
    return () => {
      if (openerElement.isConnected) openerElement.focus();
    };
  }, [draftOrigin, depth, opener]);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const skipDraftSaveRef = useRef(false);
  // Every change lands in the draft store, so a remount (group move, server refresh) restores it.
  useEffect(() => {
    if (skipDraftSaveRef.current) return;
    saveEditorDraft(
      draftKey,
      { title, description, dueDay, rejectedDue, status, priority, activityTypeId, workstreamId, ...links },
      touched,
    );
  });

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
    // The baseline follows the untouched fields: without this, clearing a link someone else just saved
    // would compare against the empty session start and leave "Salvar" disabled.
    setOriginal((previous) => ({
      ...previous,
      ...(touched.has("title") ? {} : { title: fresh.title }),
      ...(touched.has("description") ? {} : { description: fresh.description }),
      ...(touched.has("dueAt") ? {} : { dueDay: fresh.dueDay }),
      ...(touched.has("status") ? {} : { status: fresh.status }),
      ...(touched.has("priority") ? {} : { priority: fresh.priority }),
      ...(touched.has("activityType") ? {} : { activityTypeId: fresh.activityTypeId }),
      ...(touched.has("workstream") ? {} : { workstreamId: fresh.workstreamId }),
      ...(touched.has("copyUrl") ? {} : { copyUrl: fresh.copyUrl }),
      ...(touched.has("kvUrl") ? {} : { kvUrl: fresh.kvUrl }),
      ...(touched.has("creativeUrl") ? {} : { creativeUrl: fresh.creativeUrl }),
      ...(touched.has("landingPageUrl") ? {} : { landingPageUrl: fresh.landingPageUrl }),
    }));
  }

  const touch = (field: TaskEditorField) => {
    setTouched((previous) => (previous.has(field) ? previous : new Set(previous).add(field)));
  };

  // The same valid status the selector shows: "Salvar" must not send an advance the fields fell back from.
  const selectedType = typeForStatus(activityTypeId, activityTypes, task.activityType);
  const validStatus = selectedType?.isUmbrella ? original.status : validEditorStatus(status, original.status, activityTypeId);
  const draft = {
    title,
    description,
    dueDay,
    status: validStatus,
    priority,
    activityTypeId,
    workstreamId,
    ...links,
  };
  const changes = buildTaskChanges(original, draft, touched);
  const hasChanges = Object.keys(changes).length > 0;

  const save = async () => {
    if (isSaving) return;
    if (rejectedDue !== undefined) {
      dueInputRef.current?.focus();
      return;
    }
    if (!hasChanges) return;
    setIsSaving(true);
    const result = await runAction(updateTaskAction(task.id, changes), {
      errorToastId: `task:update:${task.id}`,
      hasInlineFieldErrors: true,
      success: `${task.code} atualizada.`,
    });
    setIsSaving(false);
    if (!result.ok) {
      setFieldErrors(result.fieldErrors);
      return;
    }
    setFieldErrors({});
    clearEditorDraft(draftKey);
    // The draft is now the baseline: later server edits sync into every field again
    setOriginal({
      title: title.trim(),
      description: description.trim(),
      dueDay,
      status: validStatus,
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

  const close = () => {
    skipDraftSaveRef.current = true;
    clearEditorDraft(draftKey);
    onClose();
  };

  const remove = async () => {
    setIsDeleting(true);
    const result = await runAction(deleteTaskAction(task.id), {
      errorToastId: `task:delete:${task.id}`,
      success: `${task.code} excluída.`,
    });
    setIsDeleting(false);
    setIsConfirmingDelete(false);
    if (result.ok) {
      skipDraftSaveRef.current = true;
      clearTaskEditorDrafts(task.id);
      onClose();
    }
  };

  // A top-level task may move to any active front (the server moves the client with it); a child shows
  // only its own front, locked.
  const activeFronts = workstreams.filter((front) => !front.archivedAt);
  const workstreamOptions: ComponentProps<typeof Selector>["options"] =
    task.parentId !== null
      ? activeFronts
          .filter((front) => front.id === workstreamId)
          .map((front) => ({ value: front.id, label: front.name }))
      : clients.flatMap((entry) => {
          const fronts = activeFronts
            .filter((front) => front.clientId === entry.id)
            .map((front) => ({ value: front.id, label: front.name }));
          return fronts.length === 0
            ? []
            : [{ type: "section" as const, title: entry.name, options: fronts }];
        });

  // Compare saved data, never the draft. Only active types are in the catalogue.
  const activeType = activityTypes.find((type) => type.id === task.activityTypeId);
  const version = taskEditorVersion(
    task.updatedAt,
    activeType ?? task.activityType,
    task.activityTypeId !== null && !activeType,
    task.children.map((child) => child.id),
  );
  // Remount activity to discard the old page and any "Mostrar mais" in flight.
  const activityKey = `${task.id}-${version}`;
  // Keep the guard above that key: even a remount can still report the same deletion.
  const router = useRouter();
  const lastRefresh = useRef<string | null | undefined>(undefined);
  const checkVersion = useCallback((current: string | null) => {
    if (current === version) {
      lastRefresh.current = undefined;
    } else if (current !== lastRefresh.current) {
      lastRefresh.current = current;
      router.refresh();
    }
  }, [router, version]);

  return (
    <VStack ref={rootRef} data-task-editor-root="" gap={3} paddingBlockStart={3}>
      <Divider />
      <TaskEditorFields
        taskId={task.id}
        today={today}
        status={validStatus}
        savedStatus={original.status}
        priority={priority}
        dueDay={dueDay}
        rejectedDue={rejectedDue}
        dueInputRef={dueInputRef}
        title={title}
        description={description}
        activityTypeId={activityTypeId}
        savedActivityType={task.activityType}
        workstreamId={workstreamId}
        links={links}
        activityTypes={activityTypes}
        workstreamOptions={workstreamOptions}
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
        onDueDayChange={(value, rejected) => {
          setDueDay(value);
          setRejectedDue(rejected);
          touch("dueAt");
          setFieldErrors((errors) => withoutError(errors, "dueAt"));
        }}
        onActivityTypeChange={(value) => {
          setActivityTypeId(value);
          touch("activityType");
          setFieldErrors((errors) => withoutError(errors, "activityTypeId"));
          // The new type may withdraw the chosen next step (clearing it withdraws Briefing -> A fazer,
          // an umbrella withdraws every step): revert the form status to the saved one, which always saves.
          const nextType = typeForStatus(value, activityTypes, task.activityType);
          const stillOffered =
            !nextType?.isUmbrella &&
            statusOptionsFor(original.status, nextType?.skipsInternalReview ?? false, value !== null).some(
              (option) => option.value === status,
            );
          if (!stillOffered && status !== original.status) setStatus(original.status);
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
      {task.children.length > 0 ? (
        <ChildTaskList
          childTasks={task.children}
          editors={childEditors}
          origin={draftOrigin ?? "editor"}
          today={today}
          editor={(child, origin, onCloseChild, childOpener) => (
            <TaskEditor
              task={child}
              draftOrigin={origin}
              opener={childOpener}
              childEditors={childEditors}
              activityTypes={activityTypes}
              workstreams={workstreams}
              clients={clients}
              depth={depth + 1}
              today={today}
              onClose={onCloseChild}
            />
          )}
        />
      ) : null}
      {/* Inline: in flow, not sticky — a sticky footer floats over whichever field is under it in the
          page scroll (UX-05), covering its centre at 320/390 px. Panel: sticky, its scroll container
          is the panel body and Salvar must stay reachable through the long form. */}
      <Section
        variant="section"
        paddingBlock={2}
        paddingInline={0}
        dividers={["top"]}
        style={draftOrigin === "panel" ? { position: "sticky", bottom: 0, zIndex: 1 } : undefined}
      >
        <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap">
          <StackItem size="static">
            <MoreMenu
              label={`Mais ações para ${task.code}`}
              variant="secondary"
              size={controlSize}
              alignment="start"
              items={[
                {
                  label: "Excluir tarefa",
                  variant: "destructive",
                  onClick: () => setIsConfirmingDelete(true),
                },
              ]}
            />
          </StackItem>
          <HStack gap={2} vAlign="center" wrap="wrap">
            <StackItem size="static">
              <Button
                size={controlSize}
                variant="secondary"
                label="Fechar edição"
                isDisabled={isSaving || isDeleting}
                onClick={close}
              />
            </StackItem>
            <StackItem size="static">
              <Button
                size={controlSize}
                variant="primary"
                label="Salvar"
                isDisabled={!hasChanges && rejectedDue === undefined}
                isLoading={isSaving}
                onClick={save}
              />
            </StackItem>
          </HStack>
        </HStack>
      </Section>
      <Divider />
      <VStack gap={2}>
        <Heading level={4}>Atividade</Heading>
        <TaskActivity key={activityKey} taskId={task.id} today={today} onVersion={checkVersion} />
      </VStack>
      <AlertDialog
        isOpen={isConfirmingDelete}
        onOpenChange={(isOpen) => !isOpen && !isDeleting && setIsConfirmingDelete(false)}
        title={`Excluir ${task.code}?`}
        description="A tarefa e as filhas dela são apagadas de vez."
        actionLabel="Excluir"
        cancelLabel={isDeleting ? "Aguarde…" : "Cancelar"}
        isActionLoading={isDeleting}
        onAction={remove}
      />
    </VStack>
  );
}
