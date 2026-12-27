"use client";

import { useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { createTaskAction } from "@/app/actions";
import { isOpenStatus } from "@/data/transitions";
import type { WorkspaceTask } from "@/data/types";
import { dueLabel, dueState, overdueDescendantCount, overdueDescendantsText } from "./dates";
import { errorStatus, withoutError } from "./fieldErrors";
import { STATUS_DOT_VARIANT, STATUS_LABELS } from "./labels";
import type { DraftOrigin } from "./taskEditorState";
import { StageMark } from "./StageMark";
import { dueWords } from "./todayCopy";
import { useActionFeedback } from "./useActionFeedback";
import { SearchMatchContext } from "./useListExpansion";
import { useIsPhone } from "./useViewport";

function shownStatus(task: WorkspaceTask) {
  return task.derivedStatus ?? task.status;
}

export type ChildEditorTask = Pick<WorkspaceTask, "id"> & {
  children: ReadonlyArray<{ id: string }>;
};

export interface ChildEditors {
  openIds: ReadonlySet<string>;
  setExpanded: (child: ChildEditorTask, origin: DraftOrigin, expanded: boolean) => void;
  collapseAll: () => void;
}

export function useChildEditors(): ChildEditors {
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set<string>());
  const setExpanded = useCallback((child: ChildEditorTask, origin: DraftOrigin, expanded: boolean) => {
    setOpenIds((current) => {
      const next = new Set(current);
      if (expanded) {
        next.add(child.id);
      } else {
        next.delete(child.id);
        if (origin === "editor") {
          for (const subtask of child.children) next.delete(subtask.id);
        }
      }
      return next;
    });
  }, []);
  const collapseAll = useCallback(() => {
    setOpenIds((current) => (current.size === 0 ? current : new Set()));
  }, []);
  return useMemo(() => ({ openIds, setExpanded, collapseAll }), [openIds, setExpanded, collapseAll]);
}

type ChildEditor<T extends WorkspaceTask> = (
  child: T,
  origin: DraftOrigin,
  onClose: () => void,
  /** This row's "Editar" button, captured on click so the editor can return focus to it. */
  opener: HTMLElement | null,
) => ReactNode;

/** One child row: status, code + title, type, and its own inline editor behind "Editar". */
export function ChildTaskRow<T extends WorkspaceTask>({
  child,
  editors,
  origin,
  editor,
  today,
  onOpenTask,
}: {
  child: T;
  origin: DraftOrigin;
  editors: ChildEditors;
  /** The child's own editor, rendered by the parent so this list stays free of import cycles. */
  editor: ChildEditor<T>;
  /** The page's São Paulo day key, so the deadline is judged against the same day on server and browser. */
  today: string;
  /** In the open task: the title opens the subtask, the stage is drawn, and late work is a date in neutral words. */
  onOpenTask?: (code: string) => void;
}) {
  const controlSize = useIsPhone() ? "md" : "sm";
  const isExpanded = editors.openIds.has(child.id);
  const status = shownStatus(child);
  const isDone = !isOpenStatus(status);
  const day = today;
  const isLoud = !onOpenTask && !isDone && dueState(child.dueAt, day) === "overdue";
  const overdueBelow = overdueDescendantCount(child, day);
  const matches = useContext(SearchMatchContext);
  // Steps only show inside the editor, so a search opens the matching ones right under their delivery.
  const matchingSteps =
    origin === "row" && !isExpanded ? (child.children.filter((step) => matches.has(step.id)) as T[]) : [];
  const [opener, setOpener] = useState<HTMLElement | null>(null);

  return (
    <VStack gap={1}>
      <HStack className="inout-child-row" gap={2} vAlign="center" hAlign="between">
        {onOpenTask ? <StageMark status={status} isHighlighted /> : null}
        {/* The content takes the slack (and wraps); the action below never shrinks under it. */}
        <StackItem size="fill">
          {onOpenTask ? (
            <Link color="primary" weight="medium" className="inout-task-child" onClick={() => onOpenTask(child.code)}>
              {child.title}
            </Link>
          ) : null}
          <HStack gap={2} vAlign="center" wrap="wrap">
            {onOpenTask ? null : <StatusDot variant={STATUS_DOT_VARIANT[status]} label={STATUS_LABELS[status]} />}
            <Text type="code" color="secondary">
              {child.code}
            </Text>
            {onOpenTask ? null : (
              <Text weight="medium" hasStrikethrough={isDone}>
                {child.title}
              </Text>
            )}
            {child.activityType ? (
              <Text type="supporting" color="secondary">
                {child.activityType.name}
              </Text>
            ) : null}
            <Text type="supporting" color={isLoud ? "error" : "secondary"} weight={isLoud ? "semibold" : undefined}>
              {onOpenTask && !isDone ? dueWords(child.dueAt, day) : dueLabel(child.dueAt, day, { isDone })}
            </Text>
            {overdueBelow > 0 && !isExpanded ? (
              <Text type="supporting" color={onOpenTask ? "secondary" : "error"} weight={onOpenTask ? undefined : "semibold"}>
                {`${overdueDescendantsText(overdueBelow)} abaixo`}
              </Text>
            ) : null}
            {matches.get(child.id) === child.updatedAt.getTime() ? (
              <Text type="supporting" color="accent" weight="semibold">
                Corresponde à busca
              </Text>
            ) : null}
          </HStack>
        </StackItem>
        <Button
          size={controlSize}
          variant="ghost"
          style={{ flexShrink: 0 }}
          label={isExpanded ? "Fechar" : "Editar"}
          aria-label={`${isExpanded ? "Fechar" : "Editar"} subtarefa ${child.code} — ${child.title}`}
          onClick={(event) => {
            if (!isExpanded) setOpener(event.currentTarget);
            editors.setExpanded(child, origin, !isExpanded);
          }}
        />
      </HStack>
      {isExpanded ? editor(child, origin, () => editors.setExpanded(child, origin, false), opener) : null}
      {matchingSteps.length > 0 ? (
        <ChildTaskList childTasks={matchingSteps} editors={editors} origin={origin} editor={editor} today={day} />
      ) : null}
    </VStack>
  );
}

/** The children under a task row: each with title, status and type, opening its own editor. */
export function ChildTaskList<T extends WorkspaceTask>({
  childTasks,
  editors,
  origin,
  editor,
  today,
  onOpenTask,
}: {
  childTasks: readonly T[];
  origin: DraftOrigin;
  editors?: ChildEditors;
  editor: ChildEditor<T>;
  today: string;
  onOpenTask?: (code: string) => void;
}) {
  const localEditors = useChildEditors();
  if (childTasks.length === 0) return null;
  return (
    <VStack gap={2} paddingBlockStart={1} paddingInlineStart={1}>
      {childTasks.map((child) => (
        <ChildTaskRow
          key={child.id}
          child={child}
          origin={origin}
          editors={editors ?? localEditors}
          editor={editor}
          today={today}
          onOpenTask={onOpenTask}
        />
      ))}
    </VStack>
  );
}

/** One-line child creation of the task editor: a title is enough, the rest is inherited. */
export function AddChildInput({
  parentId,
  placeholder,
}: {
  parentId: string;
  placeholder: string;
}) {
  const runAction = useActionFeedback();
  const controlSize = useIsPhone() ? "md" : "sm";
  const [title, setTitle] = useState("");
  const saving = useRef(false);
  const latest = useRef("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  const add = async () => {
    if (saving.current) return;
    saving.current = true;
    setIsSaving(true);
    let result;
    try {
      result = await runAction(createTaskAction({ parentId, title }), {
        errorToastId: `task:add-child:${parentId}`,
        hasInlineFieldErrors: true,
        hiddenFieldNotice: (errors) => latest.current === title
          ? null
          : `A filha “${title}” não foi criada: ${Object.values(errors).join(" ")}`,
      });
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
    if (latest.current !== title) return;
    if (result.ok) {
      latest.current = "";
      setTitle("");
      setFieldErrors({});
    } else {
      setFieldErrors(result.fieldErrors);
    }
  };

  return (
    <HStack className="inout-add-child" gap={3} vAlign="start">
      <StackItem size="fill">
        <TextInput
          label="Adicionar filha"
          isLabelHidden
          size={controlSize}
          placeholder={placeholder}
          value={title}
          onChange={(value) => {
            latest.current = value;
            setTitle(value);
            setFieldErrors((errors) => withoutError(errors, "title"));
          }}
          onEnter={add}
          width="100%"
          status={errorStatus(fieldErrors.title)}
        />
      </StackItem>
      <StackItem size="static">
        <Button
          size={controlSize}
          variant="secondary"
          label="Adicionar"
          isLoading={isSaving}
          onClick={add}
        />
      </StackItem>
    </HStack>
  );
}
