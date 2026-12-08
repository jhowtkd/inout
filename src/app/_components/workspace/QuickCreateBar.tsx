"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { HStack, StackItem } from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useToast } from "@astryxdesign/core/Toast";
import { createTaskAction } from "@/app/actions";
import type { ClientSummary, TaskPriority } from "@/data/types";
import { PRIORITY_OPTIONS, isTaskPriority } from "./labels";
import { errorStatus, withoutError } from "./fieldErrors";
import { hiddenClientErrorNotice, resolveQuickCreateClient } from "./quickCreateClient";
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
  const showToast = useToast();
  const [title, setTitle] = useState("");
  const [chosenClientId, setChosenClientId] = useState<string | null>(null);
  const [hasChosen, setHasChosen] = useState(false);
  // The default target while the person never chose: the first client shown, captured once so a reorder of
  // the list never moves a draft to another client
  const [initialClientId] = useState<string | null>(() => clients[0]?.id ?? null);
  const [priority, setPriority] = useState<TaskPriority>("normal");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  // A choice or an initial client that disappeared from the list leaves the selection blank and blocks
  // creation until the person picks another client; the typed title stays so nothing they wrote is lost
  const clientId = resolveQuickCreateClient({
    pageClientId: selectedClient?.id ?? null,
    chosenClientId,
    initialClientId,
    availableClientIds: clients.map((client) => client.id),
    hasChosen,
  });

  const create = async () => {
    if (isSaving) return;
    if (!clientId) {
      setFieldErrors({ clientId: clients.length === 0 ? "Cadastre um cliente primeiro." : "Escolha um cliente." });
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
    const notice = hiddenClientErrorNotice(!selectedClient, result.fieldErrors);
    if (notice) showToast({ body: notice, type: "error" });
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
              setHasChosen(true);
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
