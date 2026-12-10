"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { createTaskAction } from "@/app/actions";
import { isOpenStatus } from "@/data/transitions";
import type { TaskWithDetails } from "@/data/types";
import { errorStatus, withoutError } from "./fieldErrors";
import { STATUS_DOT_VARIANT, STATUS_LABELS } from "./labels";
import { clearEditorDraft } from "./taskEditorState";
import { useActionFeedback } from "./useActionFeedback";

function shownStatus(task: TaskWithDetails) {
  return task.derivedStatus ?? task.status;
}

/** One child row: status, code + title, type, and its own inline editor behind "Editar". */
export function ChildTaskRow({
  child,
  editor,
}: {
  child: TaskWithDetails;
  /** The child's own editor, rendered by the parent so this list stays free of import cycles. */
  editor: (child: TaskWithDetails, onClose: () => void) => ReactNode;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const status = shownStatus(child);
  const isDone = !isOpenStatus(status);

  return (
    <VStack gap={1}>
      <HStack gap={2} vAlign="center" hAlign="between">
        <HStack gap={2} vAlign="center" wrap="wrap">
          <StatusDot variant={STATUS_DOT_VARIANT[status]} label={STATUS_LABELS[status]} />
          <Text type="code" color="secondary">
            {child.code}
          </Text>
          <Text weight="medium" hasStrikethrough={isDone}>
            {child.title}
          </Text>
          {child.activityType ? (
            <Text type="supporting" color="secondary">
              {child.activityType.name}
            </Text>
          ) : null}
        </HStack>
        <Button
          size="sm"
          variant="ghost"
          label={isExpanded ? "Fechar" : "Editar"}
          onClick={() => {
            // An explicit close drops the draft; a remount (server refresh) keeps it.
            if (isExpanded) clearEditorDraft(child.id);
            setIsExpanded((open) => !open);
          }}
        />
      </HStack>
      {isExpanded ? editor(child, () => setIsExpanded(false)) : null}
    </VStack>
  );
}

/** The children under a task row: each with title, status and type, opening its own editor. */
export function ChildTaskList({
  childTasks,
  editor,
}: {
  childTasks: TaskWithDetails[];
  editor: (child: TaskWithDetails, onClose: () => void) => ReactNode;
}) {
  if (childTasks.length === 0) return null;
  return (
    <VStack gap={2} paddingBlockStart={1} paddingInlineStart={1}>
      {childTasks.map((child) => (
        <ChildTaskRow
          key={child.id}
          child={child}
          editor={(task, onClose) => editor(task, onClose)}
        />
      ))}
    </VStack>
  );
}

/** One-line child creation of the task editor: a title is enough, the rest is inherited. */
export function AddChildInput({
  parentId,
  placeholder,
  isDisabled,
}: {
  parentId: string;
  placeholder: string;
  isDisabled: boolean;
}) {
  const runAction = useActionFeedback();
  const [title, setTitle] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  const add = async () => {
    if (isSaving || isDisabled) return;
    setIsSaving(true);
    const result = await runAction(createTaskAction({ parentId, title }), { hasInlineFieldErrors: true });
    setIsSaving(false);
    if (result.ok) {
      setTitle("");
      setFieldErrors({});
    } else {
      setFieldErrors(result.fieldErrors);
    }
  };

  return (
    <HStack gap={3} vAlign="start">
      <StackItem size="fill">
        <TextInput
          label="Adicionar filha"
          isLabelHidden
          size="sm"
          placeholder={placeholder}
          value={title}
          onChange={(value) => {
            setTitle(value);
            setFieldErrors((errors) => withoutError(errors, "title"));
          }}
          onEnter={add}
          width="100%"
          status={errorStatus(fieldErrors.title)}
          isDisabled={isDisabled}
        />
      </StackItem>
      <Button
        size="sm"
        variant="secondary"
        label="Adicionar"
        isLoading={isSaving}
        isDisabled={isDisabled}
        onClick={add}
      />
    </HStack>
  );
}
