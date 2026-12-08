"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { TextInput } from "@astryxdesign/core/TextInput";
import { createSubtaskAction, deleteSubtaskAction, updateSubtaskAction } from "@/app/actions";
import type { Subtask } from "@/data/types";
import { errorStatus, withoutError } from "./fieldErrors";
import { openSubtaskRename, subtaskRenameChanged, type SubtaskRenameDraft } from "./subtaskRename";
import { useActionFeedback } from "./useActionFeedback";

function subtaskLabel(subtask: Subtask): string {
  return subtask.source === "agent" ? `${subtask.label} (sugerida pelo agente)` : subtask.label;
}

function SubtaskRow({ subtask, isEditing }: { subtask: Subtask; isEditing: boolean }) {
  const runAction = useActionFeedback();
  const [, startTransition] = useTransition();
  const [done, setOptimisticDone] = useOptimistic(subtask.done);
  // The rename draft lives only while the field is open: opening captures the label the row shows right then,
  // so another person's rename that landed first is what the field shows, not a copy from mount time
  const [renameDraft, setRenameDraft] = useState<SubtaskRenameDraft | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);

  const toggle = (checked: boolean) => {
    startTransition(async () => {
      setOptimisticDone(checked);
      // The checkbox writes the desired state, so two tabs checking the same subtask both leave it done
      await runAction(updateSubtaskAction(subtask.id, { done: checked }));
    });
  };

  const rename = async () => {
    if (!renameDraft || !subtaskRenameChanged(renameDraft)) {
      setRenameDraft(null);
      return;
    }
    setIsSaving(true);
    const result = await runAction(updateSubtaskAction(subtask.id, { label: renameDraft.text }), {
      hasInlineFieldErrors: true,
    });
    setIsSaving(false);
    if (result.ok) {
      setRenameDraft(null);
      setError(undefined);
    } else {
      setError(result.fieldErrors.label);
    }
  };

  const cancelRename = () => {
    setRenameDraft(null);
    setError(undefined);
  };

  if (renameDraft) {
    return (
      <HStack gap={2} vAlign="start">
        <StackItem size="fill">
          <TextInput
            label="Nome da subtarefa"
            isLabelHidden
            size="sm"
            value={renameDraft.text}
            hasAutoFocus
            onChange={(value) => {
              setRenameDraft({ ...renameDraft, text: value });
              setError(undefined);
            }}
            onEnter={rename}
            onKeyDown={(event) => {
              if (event.key === "Escape") cancelRename();
            }}
            width="100%"
            status={errorStatus(error)}
          />
        </StackItem>
        <Button label="Salvar" size="sm" variant="primary" isLoading={isSaving} onClick={rename} />
        <Button label="Cancelar" size="sm" variant="ghost" onClick={cancelRename} />
      </HStack>
    );
  }

  return (
    <HStack gap={2} vAlign="center" hAlign="between">
      <CheckboxInput size="sm" label={subtaskLabel(subtask)} value={done} onChange={toggle} />
      {isEditing ? (
        <MoreMenu
          label={`Ações da subtarefa ${subtask.label}`}
          size="sm"
          alignment="end"
          items={[
            { label: "Renomear", onClick: () => setRenameDraft(openSubtaskRename(subtask.label)) },
            {
              label: "Excluir",
              variant: "destructive",
              onClick: () => {
                void runAction(deleteSubtaskAction(subtask.id), { success: "Subtarefa excluída." });
              },
            },
          ]}
        />
      ) : null}
    </HStack>
  );
}

/** Checklist under a task row (prototype). Rename and delete appear while the task is being edited. */
export function SubtaskChecklist({ subtasks, isEditing }: { subtasks: Subtask[]; isEditing: boolean }) {
  if (subtasks.length === 0) return null;
  return (
    <VStack gap={1.5} paddingBlockStart={1} paddingInlineStart={1}>
      {subtasks.map((subtask) => (
        <SubtaskRow key={subtask.id} subtask={subtask} isEditing={isEditing} />
      ))}
    </VStack>
  );
}

/** "Adicionar subtarefa manual..." line of the task editor (prototype). */
export function AddSubtaskInput({ taskId, isDisabled }: { taskId: string; isDisabled: boolean }) {
  const runAction = useActionFeedback();
  const [label, setLabel] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  const add = async () => {
    if (isSaving || isDisabled) return;
    setIsSaving(true);
    const result = await runAction(createSubtaskAction({ taskId, label }), { hasInlineFieldErrors: true });
    setIsSaving(false);
    if (result.ok) {
      setLabel("");
      setFieldErrors({});
    } else {
      setFieldErrors(result.fieldErrors);
    }
  };

  return (
    <HStack gap={3} vAlign="start">
      <StackItem size="fill">
        <TextInput
          label="Adicionar subtarefa"
          isLabelHidden
          size="sm"
          placeholder="Adicionar subtarefa manual..."
          value={label}
          onChange={(value) => {
            setLabel(value);
            setFieldErrors((errors) => withoutError(errors, "label"));
          }}
          onEnter={add}
          width="100%"
          status={errorStatus(fieldErrors.label)}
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
