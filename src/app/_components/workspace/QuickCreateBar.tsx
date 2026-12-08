"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { HStack, StackItem } from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { createTaskAction } from "@/app/actions";
import type { ClientSummary, TaskPriority } from "@/data/types";
import { PRIORITY_OPTIONS, isTaskPriority } from "./labels";
import { errorStatus, withoutError } from "./fieldErrors";
import { useActionFeedback } from "./useActionFeedback";

/**
 * One-line task creation (prototype): title, client (only when no client is selected), priority, "Adicionar".
 * Enter in the title also creates.
 */
export function QuickCreateBar({
  clients,
  selectedClient,
}: {
  clients: ClientSummary[];
  selectedClient: ClientSummary | null;
}) {
  const runAction = useActionFeedback();
  const [title, setTitle] = useState("");
  const [chosenClientId, setChosenClientId] = useState<string | null>(clients[0]?.id ?? null);
  const [priority, setPriority] = useState<TaskPriority>("normal");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  // The chosen client may have been archived or deleted since: fall back to the first one
  const fallbackClientId = clients.some((client) => client.id === chosenClientId) ? chosenClientId : (clients[0]?.id ?? null);
  const clientId = selectedClient?.id ?? fallbackClientId;

  const create = async () => {
    if (isSaving) return;
    if (!clientId) {
      setFieldErrors({ clientId: "Cadastre um cliente primeiro." });
      return;
    }
    setIsSaving(true);
    const result = await runAction(createTaskAction({ clientId, title, priority }), {
      hasInlineFieldErrors: true,
    });
    setIsSaving(false);
    if (result.ok) {
      setTitle("");
      setFieldErrors({});
      return;
    }
    setFieldErrors(result.fieldErrors);
  };

  return (
    <Card padding={4}>
      <HStack gap={3} wrap="wrap" vAlign="start">
        <StackItem size="fill">
          <TextInput
            label="Nova tarefa"
            isLabelHidden
            size="md"
            placeholder="+ Nova tarefa e tecle Enter..."
            value={title}
            onChange={(value) => {
              setTitle(value);
              setFieldErrors((errors) => withoutError(errors, "title"));
            }}
            onEnter={create}
            enterKeyHint="done"
            width="100%"
            status={errorStatus(fieldErrors.title)}
          />
        </StackItem>
        {selectedClient ? null : (
          <Selector
            label="Cliente"
            isLabelHidden
            size="md"
            placeholder="Cliente"
            options={clients.map((client) => ({ value: client.id, label: client.name }))}
            value={clientId ?? undefined}
            onChange={(value) => {
              setChosenClientId(value);
              setFieldErrors((errors) => withoutError(errors, "clientId"));
            }}
            width={170}
            status={errorStatus(fieldErrors.clientId)}
          />
        )}
        <Selector
          label="Prioridade"
          isLabelHidden
          size="md"
          options={PRIORITY_OPTIONS}
          value={priority}
          onChange={(value) => {
            if (isTaskPriority(value)) setPriority(value);
          }}
          width={130}
        />
        <Button size="md" variant="primary" label="Adicionar" isLoading={isSaving} onClick={create} />
      </HStack>
    </Card>
  );
}
