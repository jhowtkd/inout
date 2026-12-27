"use client";

import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Divider } from "@astryxdesign/core/Divider";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { Section } from "@astryxdesign/core/Section";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useToast } from "@astryxdesign/core/Toast";
import { useAnnounce } from "@astryxdesign/core/hooks";
import { deleteTaskAction, listTaskEventsAction, setTaskStatusAction } from "@/app/actions";
import { isOpenStatus, STATUS_ORDER } from "@/data/transitions";
import { taskEditorVersion } from "@/task-editor-version";
import type {
  ActivityType,
  ClientSummary,
  Person,
  TaskEventWithAuthor,
  TaskStatus,
  TaskWithDetails,
  Workstream,
} from "@/data/types";
import { AssigneeField, describeAssignee } from "./AssigneeField";
import { formatDateTime, formatDayKeyBR, formatDayKeyShort, toDayKey } from "./dates";
import { DueDateInput, type IsoDay } from "./DueDateInput";
import { errorStatus } from "./fieldErrors";
import { OpenUpIcon, PlusIcon } from "./FrameMarks";
import {
  LINK_FIELDS,
  PRIORITY_LABELS,
  PRIORITY_OPTIONS,
  STATUS_LABELS,
  eventActorLabel,
  eventDescription,
  isTaskPriority,
  isTaskStatus,
  statusOptionsFor,
} from "./labels";
import {
  editField,
  confirmField,
  inTaskOrder,
  saveAll,
  saveField,
  sayLeftUnsaved,
  startTyping,
  stopTyping,
} from "./taskAutosave";
import {
  discardSessions,
  editorDraftKey,
  EditorSession,
  findSession,
  keepSession,
  releaseSessions,
  storedValue,
  subscribeSessions,
  type DraftOrigin,
  type TaskEditorField,
} from "./taskEditorState";
import { AddChildInput, ChildTaskList, type ChildEditors } from "./ChildTaskList";
import { ResponsiveDialog } from "./ResponsiveDialog";
import { fieldMessage, SavedField, SaveMark, SaveState } from "./TaskSaving";
import { nextStep, TaskStage } from "./TaskStage";
import { useActionFeedback } from "./useActionFeedback";
import { useUndoAdvance } from "./useUndoAdvance";
import { useIsCompact, useIsPhone } from "./useViewport";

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

// The catalogue only offers active types. An archived type still governs its saved task.
function typeForStatus(
  id: string | null,
  choices: ActivityType[],
  saved: TaskWithDetails["activityType"] = null,
) {
  return choices.find((type) => type.id === id) ?? (saved?.id === id ? saved : null);
}

/** The stages the selector offers: the saved one and where it may go, plus a choice that no longer fits. */
function stageOptions(
  status: TaskStatus,
  savedStatus: TaskStatus,
  type: Pick<ActivityType, "isUmbrella" | "skipsInternalReview"> | null,
  hasActivityType: boolean,
) {
  if (type?.isUmbrella) return [{ value: status, label: `Calculado das filhas` }];
  const offered = statusOptionsFor(savedStatus, type?.skipsInternalReview ?? false, hasActivityType);
  // The choice may sit outside the offered options (it was refused, or the saved status moved on meanwhile):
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

const FIELD_LABELS: Record<TaskEditorField, string> = {
  title: "Título",
  description: "Descrição",
  dueAt: "Prazo",
  status: "Etapa",
  priority: "Prioridade",
  assignee: "Responsável",
  activityType: "Tipo de atividade",
  workstream: "Frente",
  ...(Object.fromEntries(LINK_FIELDS.map((link) => [link.key, link.label])) as Record<
    (typeof LINK_FIELDS)[number]["key"],
    string
  >),
};

/** The fields an open task leaves out while empty, in the order "Adicionar" offers them. */
const OPTIONAL_FIELDS: TaskEditorField[] = [
  "dueAt",
  "assignee",
  "activityType",
  "workstream",
  "description",
  ...LINK_FIELDS.map((link) => link.key),
];

/** A value of a field, as said in a sentence. */
function describeValue(
  field: TaskEditorField,
  value: string | null,
  activityTypes: ActivityType[],
  workstreams: Workstream[],
  people: Person[],
): string {
  if (field === "assignee") return describeAssignee(value, people);
  if (value === null) return "vazio";
  if (field === "status" && isTaskStatus(value)) return `“${STATUS_LABELS[value]}”`;
  if (field === "priority" && isTaskPriority(value)) return `“${PRIORITY_LABELS[value]}”`;
  if (field === "dueAt") return formatDayKeyBR(value);
  if (field === "activityType" || field === "workstream") {
    const choices: { id: string; name: string }[] = field === "activityType" ? activityTypes : workstreams;
    const name = choices.find((choice) => choice.id === value)?.name;
    return name ? `“${name}”` : "outra opção";
  }
  return `“${value.length > 160 ? `${value.slice(0, 160).trimEnd()}…` : value}”`;
}

/** The editor session of this task, created with it and kept while there is something to save. */
function useEditorSession(task: TaskWithDetails, key: string) {
  const [session] = useState(() => findSession(key) ?? new EditorSession(task));
  const state = useSyncExternalStore(subscribeSessions, session.getState, session.getState);
  useLayoutEffect(() => {
    keepSession(key, session);
    const unmount = session.mount();
    return () => {
      unmount();
      saveAll(session);
      // Moving to another group mounts it again at once: only then is it known whether the task was closed.
      setTimeout(() => {
        if (session.mounts === 0) sayLeftUnsaved(session);
        releaseSessions();
      });
    };
  }, [key, session]);
  useLayoutEffect(() => session.sync(task), [session, task]);
  return { session, state };
}

/**
 * The fields of the task: status, priority, due date, type, front, title, description, links and the child line.
 * Each one saves by itself (taskAutosave.ts), and none is ever locked by a save.
 */
export function TaskEditorFields({
  session,
  task,
  today,
  activityTypes,
  workstreams,
  workstreamOptions,
  people = [],
  hasPeopleFailed = false,
  canAddChildren,
  addChildPlaceholder,
  isPage = false,
  isShown = () => true,
  onStatusChange,
  onActivityTypeChange,
}: {
  session: EditorSession;
  task: TaskWithDetails;
  /** The page's São Paulo day, forwarded to the due date field. */
  today: string;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  /** The front options, already grouped; the editor builds them from the clients and fronts. */
  workstreamOptions: ComponentProps<typeof Selector>["options"];
  /** Who may be responsible, and whether they could not be read; only the open task has the field. */
  people?: Person[];
  hasPeopleFailed?: boolean;
  canAddChildren: boolean;
  addChildPlaceholder: string;
  /** In the open task: the stage has a box of its own, and the fields come in groups. */
  isPage?: boolean;
  /** Whether the field has its place here now: in the open task, an empty one waits under "Adicionar". */
  isShown?: (field: TaskEditorField) => boolean;
  onStatusChange: (value: string) => void;
  onActivityTypeChange: (value: string | null) => void;
}) {
  const controlSize = useIsPhone() ? "md" : "sm";
  // Two by two in the open task, one per line where they do not fit (task-page.css).
  const fieldsClass = isPage ? "inout-task-fields" : undefined;
  const [isReadingOpen, setIsReadingOpen] = useState(false);
  const dueInputRef = useRef<HTMLInputElement | null>(null);
  const { values, saved } = session.state;
  const selectedType = typeForStatus(values.activityTypeId, activityTypes, task.activityType);
  const isUmbrella = selectedType?.isUmbrella ?? false;
  const statusOf = (field: TaskEditorField) =>
    errorStatus(fieldMessage(session, field, (value) => describeValue(field, value, activityTypes, workstreams, people)));
  /** A choice saves at once. */
  const choose = (field: TaskEditorField, change: Parameters<typeof editField>[2]) => {
    editField(session, field, change);
    saveField(session, field);
  };
  const typingProps = (field: TaskEditorField) => ({
    onFocus: () => startTyping(session, field),
    onBlur: () => stopTyping(session, field),
  });
  const wrap = (field: TaskEditorField, control: ReactNode) =>
    isShown(field) ? (
      <SavedField session={session} field={field} label={FIELD_LABELS[field]}>
        {control}
      </SavedField>
    ) : null;
  const description = wrap(
    "description",
    <>
      <TextArea
        label="Descrição"
        size={controlSize}
        isOptional
        rows={isPage ? 6 : 3}
        value={values.description}
        onChange={(value) => editField(session, "description", { description: value }, { savesOnPause: true })}
        {...typingProps("description")}
        status={statusOf("description")}
      />
      {values.description.trim() ? (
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
            {values.description}
          </Text>
        </ResponsiveDialog>
      ) : null}
    </>,
  );
  const links = LINK_FIELDS.filter((link) => isShown(link.key)).map(({ key, label }) => (
    <HStack key={key} gap={2} vAlign="center" wrap="wrap" className="inout-task-link">
      {wrap(
        key,
        <TextInput
          label={label}
          size={controlSize}
          isOptional
          placeholder="https://…"
          value={values[key]}
          onChange={(value) => editField(session, key, { [key]: value }, { savesOnPause: true })}
          onEnter={() => saveField(session, key)}
          {...typingProps(key)}
          width={isPage ? "100%" : 320}
          status={statusOf(key)}
        />,
      )}
      {saved[key] ? (
        <Link href={saved[key]} isExternalLink>
          Abrir
        </Link>
      ) : null}
    </HStack>
  ));

  return (
    <>
      <Block isPage={isPage}>
        <HStack gap={3} wrap="wrap" vAlign="start" className={fieldsClass}>
          {isPage
            ? null
            : wrap(
                "status",
                <Selector
                  label="Status"
                  size={controlSize}
                  value={isUmbrella ? saved.status : values.status}
                  options={stageOptions(
                    isUmbrella ? saved.status : values.status,
                    saved.status,
                    selectedType,
                    values.activityTypeId !== null,
                  )}
                  onChange={onStatusChange}
                  width={190}
                  isDisabled={isUmbrella}
                  status={statusOf("status")}
                />,
              )}
          {wrap(
            "priority",
            <Selector
              label="Prioridade"
              size={controlSize}
              value={values.priority}
              options={PRIORITY_OPTIONS}
              onChange={(value) => isTaskPriority(value) && choose("priority", { priority: value })}
              width={isPage ? "100%" : 130}
              status={statusOf("priority")}
            />,
          )}
          {wrap(
            "dueAt",
            <DueDateInput
              size={controlSize}
              today={today}
              value={values.dueDay as IsoDay | undefined}
              rejected={values.rejectedDue}
              onChange={(dueDay, rejectedDue) =>
                editField(session, "dueAt", { dueDay, rejectedDue }, {
                  // The phone's own date field only gives whole dates, and may keep the focus for long.
                  savesOnPause: dueInputRef.current?.type === "date",
                })
              }
              onSettle={() => saveField(session, "dueAt")}
              inputRef={dueInputRef}
              width={isPage ? "100%" : 200}
              error={statusOf("dueAt")?.message}
            />,
          )}
        </HStack>
        {(isPage && isShown("assignee")) || isShown("activityType") || isShown("workstream") ? (
          <HStack gap={3} wrap="wrap" vAlign="start" className={fieldsClass}>
            {isPage
              ? wrap(
                  "assignee",
                  <AssigneeField
                    size={controlSize}
                    value={values.assigneeId}
                    people={people}
                    hasFailed={hasPeopleFailed}
                    onChange={(value) => choose("assignee", { assigneeId: value })}
                    width="100%"
                    status={statusOf("assignee")}
                  />,
                )
              : null}
            {wrap(
              "activityType",
              <ActivityTypeField
                size={controlSize}
                value={values.activityTypeId}
                activityTypes={activityTypes}
                onChange={onActivityTypeChange}
                width={isPage ? "100%" : 220}
                status={statusOf("activityType")}
              />,
            )}
            {wrap(
              "workstream",
              <Selector
                label="Frente"
                size={controlSize}
                value={values.workstreamId}
                hasClear
                placeholder="Sem frente"
                options={workstreamOptions}
                onChange={(value) => choose("workstream", { workstreamId: value })}
                width={isPage ? "100%" : 200}
                // A child inherits the front of its mother: the selector shows it but does not change it.
                isDisabled={task.parentId !== null}
                status={statusOf("workstream")}
              />,
            )}
          </HStack>
        ) : null}
        {isUmbrella && !isPage ? (
          <Text type="supporting" color="secondary">
            Tarefa guarda-chuva: o status dela é calculado das filhas e não pode ser mudado aqui.
          </Text>
        ) : null}
        {wrap(
          "title",
          <TextInput
            label="Título"
            size={controlSize}
            value={values.title}
            onChange={(value) => editField(session, "title", { title: value }, { savesOnPause: true })}
            onEnter={() => saveField(session, "title")}
            {...typingProps("title")}
            width="100%"
            status={statusOf("title")}
          />,
        )}
      </Block>
      {description ? <Block isPage={isPage}>{description}</Block> : null}
      {links.length > 0 ? <Block isPage={isPage}>{links}</Block> : null}
      {canAddChildren && !isPage ? <AddChildInput parentId={task.id} placeholder={addChildPlaceholder} /> : null}
    </>
  );
}

/** "Mais ações" of a task: today, deleting it for good, after a confirmation. */
export function TaskMoreActions({
  task,
  alignment = "start",
  onDeleted,
}: {
  task: TaskWithDetails;
  alignment?: ComponentProps<typeof MoreMenu>["alignment"];
  onDeleted: () => void;
}) {
  const runAction = useActionFeedback();
  const isPhone = useIsPhone();
  const isCompact = useIsCompact();
  const isOnTop = alignment === "end";
  const [isConfirming, setIsConfirming] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const remove = async () => {
    setIsDeleting(true);
    // After whatever is being saved: a save that arrived later would only find a task that is gone.
    await inTaskOrder(task.id, async () => {
      const result = await runAction(deleteTaskAction(task.id), {
        errorToastId: `task:delete:${task.id}`,
        success: `${task.code} excluída.`,
      });
      setIsDeleting(false);
      setIsConfirming(false);
      if (!result.ok) return;
      for (const gone of [task, ...task.children, ...task.children.flatMap((child) => child.children)]) {
        discardSessions(gone.id);
      }
      onDeleted();
    });
  };
  return (
    <>
      <MoreMenu
        label={`Mais ações para ${task.code}`}
        variant={isOnTop ? "ghost" : "secondary"}
        size={isOnTop ? (isCompact ? "lg" : "md") : isPhone ? "md" : "sm"}
        alignment={alignment}
        items={[{ label: "Excluir tarefa", variant: "destructive", onClick: () => setIsConfirming(true) }]}
      />
      <AlertDialog
        isOpen={isConfirming}
        onOpenChange={(isOpen) => !isOpen && !isDeleting && setIsConfirming(false)}
        title={`Excluir ${task.code}?`}
        description="A tarefa e as filhas dela são apagadas de vez."
        actionLabel="Excluir"
        cancelLabel={isDeleting ? "Aguarde…" : "Cancelar"}
        isActionLoading={isDeleting}
        onAction={remove}
      />
    </>
  );
}

/**
 * The editor of a task: the whole of the open task (`draftOrigin="panel"`, depth 0), with the box of the stage on top,
 * or inline, opened by "Editar" on a row. There is nothing to press: each field saves by itself, and closing keeps
 * whatever could not be saved.
 */
export function TaskEditor({
  task,
  activityTypes,
  workstreams,
  clients,
  people = [],
  hasPeopleFailed = false,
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
  /** Who may be responsible, and whether they could not be read: for the open task, the only editor with the field. */
  people?: Person[];
  hasPeopleFailed?: boolean;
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
  const showToast = useToast();
  const announce = useAnnounce();
  const router = useRouter();
  const controlSize = useIsPhone() ? "md" : "sm";
  const footSize = useIsCompact() ? "lg" : "md";
  const draftKey = editorDraftKey(task.id, draftOrigin);
  const { session, state } = useEditorSession(task, draftKey);
  const { values, saved, touched, pending, notes, announcements, lastSaved } = state;
  const rootRef = useRef<HTMLElement | null>(null);

  // What the saving says when it ends, with the task open or already closed.
  useEffect(() => {
    session.listen({
      stageSaved: (from, to) => {
        if (STATUS_ORDER.indexOf(to) > STATUS_ORDER.indexOf(from)) showUndo({ id: task.id, code: task.code }, from, to);
      },
      conflict: () => router.refresh(),
      leftUnsaved: (fields) =>
        showToast({
          body: `${task.code}: ${fields.map((field) => FIELD_LABELS[field]).join(", ")} ${
            fields.length === 1 ? "não foi gravado e ficou guardado" : "não foram gravados e ficaram guardados"
          }. Abra a tarefa de novo para resolver.`,
          type: "error",
          uniqueID: `task:unsaved:${task.id}`,
        }),
    });
  }, [session, task.id, task.code, showUndo, showToast, router]);

  const said = useRef(announcements);
  const say = useEffectEvent(() => {
    if (lastSaved) announce(`${FIELD_LABELS[lastSaved]}: salvo`);
  });
  useEffect(() => {
    if (announcements !== said.current) say();
    said.current = announcements;
  }, [announcements]);

  // Every editor except the open task (TaskPanel starts at the title): take focus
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

  // The box of the stage. It starts from what is saved; only a missing type is taken from what was just chosen.
  const selectedType = typeForStatus(values.activityTypeId, activityTypes, task.activityType);
  const savedStage = task.derivedStatus ?? saved.status;
  const isStageOpen = !selectedType?.isUmbrella && touched.has("status");
  const shownStage = isStageOpen ? values.status : savedStage;
  const isTypeMissing = savedStage === "briefing" && saved.activityTypeId === null;
  // Asked for in the box of the stage, the type stays there while it is what the next step needs: it saves as soon as
  // it is chosen, and would otherwise leave from under the focus.
  const [wasTypeMissing, setWasTypeMissing] = useState(isTypeMissing);
  if (isTypeMissing && !wasTypeMissing) setWasTypeMissing(true);
  const asksType = isPage && savedStage === "briefing" && (isTypeMissing || wasTypeMissing);
  // A choice the server does not have yet, because it failed or was refused, holds the next step.
  const unsaved = notes.status
    ? "A etapa escolhida ainda não foi gravada."
    : notes.activityType
      ? "O tipo de atividade ainda não foi gravado."
      : null;
  const next = nextStep(shownStage, selectedType);
  const step = unsaved && next.to ? { to: next.to, why: unsaved } : next;
  const [isAdvancing, setIsAdvancing] = useState(false);
  const advance = async () => {
    // Both as they were on the screen at the click: the page may bring another stage while this waits for its turn, and
    // then it is for the server to refuse.
    const { to } = step;
    const shown = shownStage;
    if (!to || step.why || isAdvancing) return;
    setIsAdvancing(true);
    // What is typed goes first: "Desfazer" asks for the advance to be the last thing that happened to the task. The
    // type goes before it too, in an update of its own, because the server wants one to leave the briefing.
    saveAll(session);
    await inTaskOrder(task.id, async () => {
      if (session.state.touched.has("activityType")) return;
      const result = await runAction(setTaskStatusAction(task.id, to, shown), { errorToastId: `task:advance:${task.id}` });
      if (!result.ok) return;
      if (!session.state.touched.has("status")) session.edit("status", { status: to });
      confirmField(session, "status", { ...session.state.values, status: to }, result.data);
      showUndo({ id: task.id, code: task.code }, shown, to);
    });
    setIsAdvancing(false);
  };

  // A top-level task may move to any active front (the server moves the client with it); a child shows
  // only its own front, locked.
  const activeFronts = workstreams.filter((front) => !front.archivedAt);
  const workstreamOptions: ComponentProps<typeof Selector>["options"] =
    task.parentId !== null
      ? activeFronts
          .filter((front) => front.id === values.workstreamId)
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
    editField(session, "status", { status: value });
    saveField(session, "status");
  };
  const changeActivityType = (value: string | null) => {
    // The new type may withdraw a stage that was chosen and refused (clearing it withdraws Briefing -> A fazer,
    // an umbrella withdraws every step): the saved one comes back.
    const nextType = typeForStatus(value, activityTypes, task.activityType);
    const stillOffered =
      !nextType?.isUmbrella &&
      statusOptionsFor(saved.status, nextType?.skipsInternalReview ?? false, value !== null).some(
        (option) => option.value === values.status,
      );
    if (!stillOffered && touched.has("status")) session.settle("status");
    editField(session, "activityType", { activityTypeId: value });
    saveField(session, "activityType");
  };

  // In the open task an empty field waits under "Adicionar"; once here it stays, even emptied, until the task closes.
  const [shownFields, setShownFields] = useState<ReadonlySet<TaskEditorField>>(new Set());
  const [askedField, setAskedField] = useState<TaskEditorField | null>(null);
  const isFilled = (field: TaskEditorField) =>
    storedValue(values, field) !== null ||
    touched.has(field) ||
    (field === "dueAt" && values.rejectedDue !== undefined) ||
    // Without the people there is no telling who it is with, and the field says so.
    (field === "assignee" && hasPeopleFailed);
  const arrived = OPTIONAL_FIELDS.filter((field) => !shownFields.has(field) && isFilled(field));
  if (arrived.length > 0) setShownFields(new Set([...shownFields, ...arrived]));
  const isShown = (field: TaskEditorField) => {
    if (!isPage) return true;
    if (field === "activityType" && asksType) return false;
    return !OPTIONAL_FIELDS.includes(field) || shownFields.has(field) || isFilled(field);
  };
  const missingFields = OPTIONAL_FIELDS.filter(
    (field) =>
      !isShown(field) &&
      !(field === "activityType" && asksType) &&
      // A subtask has the front of its mother: there is none to choose.
      !(field === "workstream" && task.parentId !== null),
  );
  useEffect(() => {
    if (!askedField) return;
    const place = rootRef.current?.querySelector(`[data-task-field="${askedField}"]`);
    // The menu gives the focus back to its button as it closes: the field takes it after that.
    const timer = setTimeout(() => {
      place?.querySelector<HTMLElement>("input, textarea, button")?.focus();
      setAskedField(null);
    });
    return () => clearTimeout(timer);
  }, [askedField]);

  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const activity = <TaskActivity key={activityKey} taskId={task.id} today={today} onVersion={checkVersion} />;
  const addChildPlaceholder = depth === 0 ? "Adicionar entrega..." : "Adicionar etapa...";
  const addChild = depth < 2 ? <AddChildInput parentId={task.id} placeholder={addChildPlaceholder} /> : null;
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
  const messageOf = (field: TaskEditorField) =>
    fieldMessage(session, field, (value) => describeValue(field, value, activityTypes, workstreams, people));
  const fields = (
    <TaskEditorFields
      session={session}
      task={task}
      today={today}
      activityTypes={activityTypes}
      workstreams={workstreams}
      workstreamOptions={workstreamOptions}
      people={people}
      hasPeopleFailed={hasPeopleFailed}
      canAddChildren={depth < 2}
      addChildPlaceholder={addChildPlaceholder}
      isPage={isPage}
      isShown={isShown}
      onStatusChange={changeStatus}
      onActivityTypeChange={changeActivityType}
    />
  );

  if (!isPage) {
    return (
      <VStack ref={rootRef} data-task-editor-root="" gap={3} paddingBlockStart={3}>
        <Divider />
        {fields}
        {children}
        {/* In flow, not sticky: a sticky footer floats over whichever field is under it in the page scroll (UX-05),
            covering its centre at 320/390 px. */}
        <Section variant="section" paddingBlock={2} paddingInline={0} dividers={["top"]}>
          <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap">
            <StackItem size="static">
              <TaskMoreActions task={task} onDeleted={onClose} />
            </StackItem>
            <HStack gap={3} vAlign="center" wrap="wrap">
              <SaveState sessionKey={draftKey} />
              <Button size={controlSize} variant="secondary" label="Fechar edição" onClick={onClose} />
            </HStack>
          </HStack>
        </Section>
        <Divider />
        <Collapsible trigger="Histórico" defaultIsOpen={false}>
          {activity}
        </Collapsible>
      </VStack>
    );
  }
  return (
    <VStack ref={rootRef} data-task-editor-root="" gap={6} className="inout-task-editor">
      <SavedField session={session} field="status" label="Etapa" hasMark={false}>
        <TaskStage
          status={shownStage}
          options={
            selectedType?.isUmbrella
              ? []
              : stageOptions(shownStage, saved.status, selectedType, values.activityTypeId !== null)
          }
          step={step}
          error={messageOf("status")}
          mark={<SaveMark session={session} field="status" />}
          isWaiting={pending.has("status")}
          isAdvancing={isAdvancing}
          onStatusChange={changeStatus}
          onAdvance={() => void advance()}
        >
          {asksType ? (
            <SavedField session={session} field="activityType" label="Tipo de atividade">
              <ActivityTypeField
                size="lg"
                value={values.activityTypeId}
                activityTypes={activityTypes}
                onChange={changeActivityType}
                width="100%"
                status={errorStatus(messageOf("activityType"))}
              />
            </SavedField>
          ) : null}
        </TaskStage>
      </SavedField>
      {task.lastChase ? (
        <Text color="secondary">
          Cobrada em {formatDayKeyShort(toDayKey(task.lastChase.at))} por {task.lastChase.by}
        </Text>
      ) : null}
      {fields}
      {children || addChild ? (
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
      ) : null}
      <VStack gap={2} className="inout-task-foot">
        <HStack gap={2} hAlign={missingFields.length > 0 ? "between" : "end"} vAlign="center" wrap="wrap">
          {missingFields.length > 0 ? (
            <DropdownMenu
              button={{
                label: "Adicionar",
                "aria-label": "Adicionar campo",
                variant: "ghost",
                size: footSize,
                icon: <Icon icon={PlusIcon} color="inherit" />,
              }}
              hasChevron={false}
              items={missingFields.map((field) => ({
                id: field,
                label: FIELD_LABELS[field],
                onClick: () => {
                  setShownFields(new Set(shownFields).add(field));
                  setAskedField(field);
                },
              }))}
            />
          ) : null}
          <Button
            variant="ghost"
            size={footSize}
            label="Histórico"
            aria-expanded={isHistoryOpen}
            aria-controls="task-history"
            endContent={<Icon icon={isHistoryOpen ? OpenUpIcon : "chevronDown"} color="inherit" />}
            onClick={() => setIsHistoryOpen(!isHistoryOpen)}
          />
        </HStack>
        <VStack id="task-history" hidden={!isHistoryOpen}>
          {activity}
        </VStack>
      </VStack>
    </VStack>
  );
}
