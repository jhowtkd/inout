"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { createWorkstreamAction, updateWorkstreamAction } from "@/app/actions";
import type { ClientSummary, Workstream } from "@/data/types";
import { ResponsiveDialog } from "./ResponsiveDialog";
import { errorStatus, withoutError } from "./fieldErrors";
import { useActionFeedback } from "./useActionFeedback";

function RenameRow({ front, isDisabled }: { front: Workstream; isDisabled: boolean }) {
  const runAction = useActionFeedback();
  const [isEditing, setIsEditing] = useState(false);
  const [name, setName] = useState(front.name);
  const [error, setError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);

  if (!isEditing) {
    return (
      <HStack gap={2} vAlign="center" hAlign="between">
        <Text>{front.name}</Text>
        <HStack gap={2}>
          <Button size="sm" variant="ghost" label="Renomear" isDisabled={isDisabled} onClick={() => {
            setName(front.name);
            setError(undefined);
            setIsEditing(true);
          }} />
          <Button
            size="sm"
            variant="ghost"
            label="Arquivar"
            isDisabled={isDisabled}
            onClick={() => {
              void runAction(updateWorkstreamAction(front.id, { archived: true }), {
                errorToastId: `workstream:archive:${front.id}`,
                success: `Frente ${front.name} arquivada.`,
              });
            }}
          />
        </HStack>
      </HStack>
    );
  }

  const save = async () => {
    if (name.trim() === front.name) {
      setIsEditing(false);
      return;
    }
    setIsSaving(true);
    const result = await runAction(updateWorkstreamAction(front.id, { name }), {
      errorToastId: `workstream:rename:${front.id}`,
      hasInlineFieldErrors: true,
    });
    setIsSaving(false);
    if (result.ok) {
      setIsEditing(false);
      setError(undefined);
    } else {
      setError(result.fieldErrors.name ?? result.error);
    }
  };

  return (
    <HStack gap={2} vAlign="start">
      <StackItem size="fill">
        <TextInput
          label={`Nome da frente ${front.name}`}
          isLabelHidden
          size="sm"
          value={name}
          hasAutoFocus
          onChange={(value) => {
            setName(value);
            setError(undefined);
          }}
          onEnter={save}
          onKeyDown={(event) => {
            if (event.key === "Escape") setIsEditing(false);
          }}
          width="100%"
          status={errorStatus(error)}
        />
      </StackItem>
      <Button label="Salvar" size="sm" variant="primary" isLoading={isSaving} onClick={save} />
      <Button label="Cancelar" size="sm" variant="ghost" onClick={() => setIsEditing(false)} />
    </HStack>
  );
}

/** The fronts of one client: create, rename, archive and unarchive. Rendered only for administrators. */
export function WorkstreamDialog({
  client,
  workstreams,
  onClose,
}: {
  client: ClientSummary;
  workstreams: Workstream[];
  onClose: () => void;
}) {
  const runAction = useActionFeedback();
  const [name, setName] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  const active = workstreams.filter((front) => !front.archivedAt);
  const archived = workstreams.filter((front) => front.archivedAt);

  const create = async () => {
    if (isSaving) return;
    setIsSaving(true);
    const result = await runAction(createWorkstreamAction({ clientId: client.id, name }), {
      errorToastId: `workstream:create:${client.id}`,
      hasInlineFieldErrors: true,
    });
    setIsSaving(false);
    if (result.ok) {
      setName("");
      setFieldErrors({});
    } else {
      setFieldErrors(result.fieldErrors);
    }
  };

  return (
    <ResponsiveDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      title={`Frentes de ${client.name}`}
      subtitle="A tarefa herda o cliente da frente dela."
      footer={
        <HStack gap={2} hAlign="end" wrap="wrap">
          <Button label="Fechar" variant="secondary" onClick={onClose} />
        </HStack>
      }
    >
      <VStack gap={3}>
        <HStack gap={2} vAlign="start">
          <StackItem size="fill">
            <TextInput
              label="Nova frente"
              size="sm"
              placeholder="Ex.: Graduação, Pós-graduação, Institucional"
              value={name}
              onChange={(value) => {
                setName(value);
                setFieldErrors((errors) => withoutError(errors, "name"));
              }}
              onEnter={create}
              width="100%"
              status={errorStatus(fieldErrors.name)}
            />
          </StackItem>
          <Button size="sm" variant="primary" label="Criar" isLoading={isSaving} onClick={create} />
        </HStack>
        {active.length > 0 ? (
          <VStack gap={2}>
            {active.map((front) => (
              <RenameRow key={front.id} front={front} isDisabled={isSaving} />
            ))}
          </VStack>
        ) : (
          <Text type="supporting" color="secondary">
            Nenhuma frente ainda. Crie a primeira acima.
          </Text>
        )}
        {archived.length > 0 ? (
          <VStack gap={2}>
            <Text weight="semibold">Arquivadas</Text>
            {archived.map((front) => (
              <HStack key={front.id} gap={2} vAlign="center" hAlign="between">
                <Text color="secondary">{front.name}</Text>
                <Button
                  size="sm"
                  variant="ghost"
                  label="Desarquivar"
                  onClick={() => {
                    void runAction(updateWorkstreamAction(front.id, { archived: false }), {
                      errorToastId: `workstream:restore:${front.id}`,
                      success: `Frente ${front.name} de volta.`,
                    });
                  }}
                />
              </HStack>
            ))}
          </VStack>
        ) : null}
      </VStack>
    </ResponsiveDialog>
  );
}
