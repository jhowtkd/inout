"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { Collapsible } from "@astryxdesign/core/Collapsible";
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
import { deleteTaskAction, listTaskEventsAction, setTaskStatusAction, updateTaskAction } from "@/app/actions";
import { isOpenStatus } from "@/data/transitions";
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
import { nextStep, TaskStage } from "./TaskStage";
import { useActionFeedback } from "./useActionFeedback";
import { useUndoAdvance } from "./useUndoAdvance";
import { useIsPhone } from "./useViewport";

/** How many activity events the editor loads at once; older ones arrive page by page. */
export const TASK_ACTIVITY_PAGE_SIZE = 5;

/**
 * The "Histórico" section, folded: who did what and when, newest first. The list carries no events, so this
 * loads the first page on mount, folded or not (its version tells a stale page), and older pages on demand. The editor keys it by task and version.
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
        Carregando histórico…
      </Text>
    );
  }
  if (events.length === 0) {
    return (
      <Text type="supporting" color="secondary">
        Nada registrado.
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

/** The stages the selector offers: the saved one and where it may go, plus a draft that no longer fits. */
function stageOptions(
  status: TaskStatus,
  savedStatus: TaskStatus,
  type: Pick<ActivityType, "isUmbrella" | "skipsInternalReview"> | null,
  hasActivityType: boolean,
) {
  if (type?.isUmbrella) return [{ value: status, label: `Calculado das filhas` }];
  const offered = statusOptionsFor(savedStatus, type?.skipsInternalReview ?? false, hasActivityType);
  // The draft may sit outside the offered options (its saved status moved on while it was unsaved):
  // keep it selectable instead of showing a blank selector.
  return offered.some((option) => option.value === status) ? offered : [{ value: status, label: STATUS_LABELS[status] }, ...offered];
}

/** The type of the task: among the fields or, while it is what stops the task, in the box of the stage. */
function ActivityTypeField(
  props: Pick<ComponentProps<typeof Selector>, "size" | "width" | "isDisabled" | "status"> & {
    value: string | null;
    activityTypes: ActivityType[];
    onChange: (value: string | null) => void;
  },
) {
  const { activityTypes, ...field } = props;
  return (
    <Selector
      label="Tipo de atividade"
      hasClear
      hasSearch
      placeholder="Sem tipo"
      options={activityTypes.map((type) => ({ value: type.id, label: type.name }))}
      {...field}
    />
  );
}

/** A group of fields of the open task (task-page.css); in a row of the list, just the fields. */
function Block({ isPage, children }: { isPage: boolean; children: ReactNode }) {
  return isPage ? (
    <VStack gap={3} className="inout-task-block">
      {children}
    </VStack>
  ) : (
    children
  );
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
  isPage = false,
  hidesType = false,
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
  /** In the open task: the stage has a box of its own, and the fields come in groups. */
  isPage?: boolean;
  /** The type is being asked for in the box of the stage. */
  hidesType?: boolean;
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
  // Two by two in the open task, one per line where they do not fit (task-page.css).
  const fieldsClass = isPage ? "inout-task-fields" : undefined;
  const [isReadingOpen, setIsReadingOpen] = useState(false);
  const selectedType = typeForStatus(activityTypeId, activityTypes, savedActivityType);
  const isUmbrella = selectedType?.isUmbrella ?? false;
  const shownStatus = validEditorStatus(status, savedStatus, activityTypeId);

  return (
    <>
      <Block isPage={isPage}>
        <HStack gap={3} wrap="wrap" vAlign={isPage ? "start" : "center"} className={fieldsClass}>
          {isPage ? null : (
            <Selector
              label="Status"
              size={controlSize}
              value={shownStatus}
              options={stageOptions(shownStatus, savedStatus, selectedType, activityTypeId !== null)}
              onChange={onStatusChange}
              width={190}
              isDisabled={isDisabled || isUmbrella}
              status={errorStatus(fieldErrors.status)}
            />
          )}
          <Selector
            label="Prioridade"
            size={controlSize}
            value={priority}
            options={PRIORITY_OPTIONS}
            onChange={onPriorityChange}
            width={isPage ? "100%" : 130}
            isDisabled={isDisabled}
          />
          <DueDateInput
            size={controlSize}
            today={today}
            value={dueDay}
            rejected={rejectedDue}
            onChange={onDueDayChange}
            inputRef={dueInputRef}
            width={isPage ? "100%" : 200}
            isDisabled={isDisabled}
            error={fieldErrors.dueAt}
          />
        </HStack>
        <HStack gap={3} wrap="wrap" vAlign={isPage ? "start" : "center"} className={fieldsClass}>
          {hidesType ? null : (
            <ActivityTypeField
              size={controlSize}
              value={activityTypeId}
              activityTypes={activityTypes}
              onChange={onActivityTypeChange}
              width={isPage ? "100%" : 220}
              isDisabled={isDisabled}
              status={errorStatus(fieldErrors.activityTypeId)}
            />
          )}
          <Selector
            label="Frente"
            size={controlSize}
            value={workstreamId}
            hasClear
            placeholder="Sem frente"
            options={workstreamOptions}
            onChange={onWorkstreamChange}
            width={isPage ? "100%" : 200}
            isDisabled={isDisabled || isWorkstreamLocked}
            status={errorStatus(fieldErrors.workstreamId)}
          />
        </HStack>
        {isUmbrella && !isPage ? (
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
      </Block>
      <Block isPage={isPage}>
        <TextArea
          label="Descrição"
          size={controlSize}
          isOptional
          rows={isPage ? 6 : 3}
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
      </Block>
      <Block isPage={isPage}>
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
      </Block>
      {canAddChildren && !isPage ? (
        <AddChildInput parentId={taskId} placeholder={addChildPlaceholder} isDisabled={isDisabled} />
      ) : null}
    </>
  );
}

/**
 * The editor of a task: the whole of the open task (`draftOrigin="panel"`, depth 0), with the box of the stage on top,
 * or inline, opened by "Editar" on a row. Every field saves with "Salvar" in a single update, so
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
  onOpenTask,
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
  /** In the open task: opens a subtask in the same place. */
  onOpenTask?: (code: string) => void;
}) {
  const isPage = draftOrigin === "panel" && depth === 0;
  const runAction = useActionFeedback();
  const showUndo = useUndoAdvance();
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
  // Every editor except the panel root (TaskPanel starts at the title): take focus
  // to the first field on open so Tab walks the fields in reading order instead of starting from the
  // row button the editor was inserted before, and give it back to that button on unmount. The opener
  // comes from the click handler (`opener`); without it, the fallback trusts a focused BUTTON or
  // `body` — body means nothing is focused, which is exactly the remount case (the row remounted in
  // a new group, its opener state reset and the previously focused node gone), where the reopened
  // editor must still take focus. The deps are stable while mounted, so the cleanup below runs on
  // unmount, not mid-edit.
  useEffect(() => {
    if (isPage) return;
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
  }, [isPage, opener]);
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

  // The box of the stage. It starts from what is saved; only a missing type is taken from the draft, and saved first.
  const savedStage = task.derivedStatus ?? task.status;
  const isTypeMissing = savedStage === "briefing" && task.activityTypeId === null;
  const hasStageDraft = !selectedType?.isUmbrella && validStatus !== original.status;
  const step = nextStep(savedStage, isTypeMissing || selectedType?.isUmbrella ? selectedType : task.activityType);
  const [isAdvancing, setIsAdvancing] = useState(false);
  const advance = async () => {
    if (!step.to || step.why || isAdvancing || isSaving) return;
    setIsAdvancing(true);
    try {
      if (isTypeMissing) {
        // An update of its own: in a single one both events would have the same instant, and "Desfazer" asks for the
        // advance to be the last thing that happened to the task.
        const typed = await runAction(updateTaskAction(task.id, { activityTypeId }, savedStage), {
          errorToastId: `task:advance:${task.id}`,
          hasInlineFieldErrors: true,
        });
        if (!typed.ok) {
          setFieldErrors(typed.fieldErrors);
          return;
        }
        setOriginal((previous) => ({ ...previous, activityTypeId }));
        setTouched((previous) => new Set([...previous].filter((field) => field !== "activityType")));
      }
      const result = await runAction(setTaskStatusAction(task.id, step.to, savedStage), {
        errorToastId: `task:advance:${task.id}`,
      });
      if (result.ok) showUndo({ id: task.id, code: task.code }, savedStage, step.to);
    } finally {
      setIsAdvancing(false);
    }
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

  const changeStatus = (value: string) => {
    if (!isTaskStatus(value)) return;
    setStatus(value);
    touch("status");
  };
  const changeActivityType = (value: string | null) => {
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
  };
  const addChild =
    depth < 2 ? (
      <AddChildInput
        parentId={task.id}
        placeholder={depth === 0 ? "Adicionar entrega..." : "Adicionar etapa..."}
        isDisabled={isSaving}
      />
    ) : null;
  const history = (
    <Collapsible trigger="Histórico" defaultIsOpen={false}>
      <TaskActivity key={activityKey} taskId={task.id} today={today} onVersion={checkVersion} />
    </Collapsible>
  );
  const children =
    task.children.length > 0 ? (
      <ChildTaskList
        childTasks={task.children}
        editors={childEditors}
        origin={draftOrigin ?? "editor"}
        today={today}
        onOpenTask={onOpenTask}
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
            onOpenTask={onOpenTask}
          />
        )}
      />
    ) : null;

  return (
    <VStack ref={rootRef} data-task-editor-root="" gap={isPage ? 6 : 3} paddingBlockStart={isPage ? 0 : 3}>
      {isPage ? (
        <TaskStage
          status={hasStageDraft ? validStatus : savedStage}
          options={
            selectedType?.isUmbrella ? [] : stageOptions(validStatus, original.status, selectedType, activityTypeId !== null)
          }
          step={hasStageDraft && step.to ? { to: step.to, why: "Salve para gravar a etapa escolhida." } : step}
          error={fieldErrors.status}
          isDisabled={isSaving}
          isAdvancing={isAdvancing}
          onStatusChange={changeStatus}
          onAdvance={() => void advance()}
        >
          {isTypeMissing ? (
            <ActivityTypeField
              size="lg"
              value={activityTypeId}
              activityTypes={activityTypes}
              onChange={changeActivityType}
              width="100%"
              isDisabled={isSaving || isAdvancing}
              status={errorStatus(fieldErrors.activityTypeId)}
            />
          ) : null}
        </TaskStage>
      ) : (
        <Divider />
      )}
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
        isPage={isPage}
        hidesType={isPage && isTypeMissing}
        onStatusChange={changeStatus}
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
        onActivityTypeChange={changeActivityType}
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
      {isPage && (children || addChild) ? (
        <VStack as="section" aria-labelledby="task-children" gap={2}>
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Heading level={2} id="task-children" className="inout-task-heading">
              Subtarefas
            </Heading>
            {task.children.length > 0 ? (
              <Text color="secondary">
                {task.children.filter((child) => !isOpenStatus(child.derivedStatus ?? child.status)).length} de{" "}
                {task.children.length} concluídas
              </Text>
            ) : null}
          </HStack>
          <VStack gap={3} className="inout-task-block">
            {children}
            {addChild}
          </VStack>
        </VStack>
      ) : (
        children
      )}
      {isPage ? history : null}
      {/* Inline: in flow, not sticky — a sticky footer floats over whichever field is under it in the
          page scroll (UX-05), covering its centre at 320/390 px. Open task: sticky, with a place of its own
          (task-page.css), because Salvar must stay reachable through the long form. */}
      <Section
        variant="section"
        paddingBlock={2}
        paddingInline={0}
        dividers={["top"]}
        className={isPage ? "inout-task-foot" : undefined}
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
                variant={isPage ? "ghost" : "secondary"}
                label="Fechar edição"
                isDisabled={isSaving || isDeleting}
                onClick={close}
              />
            </StackItem>
            <StackItem size="static">
              <Button
                size={controlSize}
                // In the open task the main button is the one that takes it forward.
                variant={isPage ? "secondary" : "primary"}
                label="Salvar"
                isDisabled={!hasChanges && rejectedDue === undefined}
                isLoading={isSaving}
                onClick={save}
              />
            </StackItem>
          </HStack>
        </HStack>
      </Section>
      {isPage ? null : (
        <>
          <Divider />
          {history}
        </>
      )}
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
