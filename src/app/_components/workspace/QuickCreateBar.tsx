"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { DateInput } from "@astryxdesign/core/DateInput";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { createTaskAction } from "@/app/actions";
import type { ClientSummary, Workstream } from "@/data/types";
import { PRIORITY_OPTIONS, isTaskPriority } from "./labels";
import { dayKeyToDueAt, formatDay } from "./dates";
import { errorStatus, withoutError } from "./fieldErrors";
import {
  NO_CLIENT_KEY,
  hiddenClientErrorNotice,
  quickCreateDestinationId,
  quickCreateDraft,
} from "./quickCreateClient";
import { useActionFeedback } from "./useActionFeedback";
import { useQuickCreate, type QuickCreate } from "./useQuickCreate";
import { useIsPhone } from "./useViewport";

/**
 * One-line task creation (prototype): title, client (only when no client is selected), front (optional, of
 * the destination client), priority, optional due date (D9), "Adicionar". Enter in the title also creates.
 * Each client keeps its own draft; destination and draft come only from the reducer in quickCreateClient.ts.
 */
export function QuickCreateBar({
  clients,
  selectedClient,
  pageClientSlug,
  workstreams,
  focusSignal = 0,
  onFocusHandled,
  quickCreate,
}: {
  clients: ClientSummary[];
  selectedClient: ClientSummary | null;
  /** The client slug from the address, even when that client is no longer listed. */
  pageClientSlug: string | null;
  workstreams: Workstream[];
  /** Increments when the command palette "Nova tarefa" action asks for the title field. */
  focusSignal?: number;
  /** Called once the field took the request, so a later mount of the bar does not take it again. */
  onFocusHandled?: () => void;
  /** State held above the bar so it survives view switches; the bar keeps its own when omitted. */
  quickCreate?: QuickCreate;
}) {
  const runAction = useActionFeedback();
  const isPhone = useIsPhone();
  const titleRef = useRef<HTMLInputElement | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  // A new command-palette request expands the phone bar while rendering, so the focus effect below finds the field
  // Starts at zero so a bar that mounts with a pending request (coming from "Hoje") expands too.
  const [seenFocusSignal, setSeenFocusSignal] = useState(0);
  if (focusSignal !== seenFocusSignal) {
    setSeenFocusSignal(focusSignal);
    if (isPhone && focusSignal > 0 && !isExpanded) setIsExpanded(true);
  }
  const focusedSignalRef = useRef(0);
  useEffect(() => {
    if (focusSignal <= 0 || focusSignal === focusedSignalRef.current) return;
    if (isPhone && !isExpanded) return;
    focusedSignalRef.current = focusSignal;
    titleRef.current?.focus();
    onFocusHandled?.();
  }, [focusSignal, isPhone, isExpanded, onFocusHandled]);
  const ownQuickCreate = useQuickCreate({ clients, selectedClient, pageClientSlug });
  const { state, dispatch, isSaving, setIsSaving, errors, setErrors } = quickCreate ?? ownQuickCreate;

  const clientId = quickCreateDestinationId(state);
  const draftKey = clientId ?? NO_CLIENT_KEY;
  const { title, priority, workstreamId, dueDay } = quickCreateDraft(state);
  const fieldErrors = errors.key === draftKey ? errors.fields : {};
  const clearError = (field: string) =>
    setErrors((current) =>
      current.key === draftKey ? { key: draftKey, fields: withoutError(current.fields, field) } : current,
    );
  const showClientSelector = clientId === null || state.pageClientId === null;

  const front = workstreamId
    ? (workstreams.find((candidate) => candidate.id === workstreamId && candidate.clientId === clientId) ?? null)
    : null;
  const destinationFronts = clientId ? workstreams.filter((candidate) => candidate.clientId === clientId) : [];

  const create = async () => {
    if (isSaving) return;
    if (!clientId) {
      setErrors({
        key: NO_CLIENT_KEY,
        fields: { clientId: clients.length === 0 ? "Cadastre um cliente primeiro." : "Escolha um cliente." },
      });
      return;
    }
    setIsSaving(true);
    const errorToastId = `task:create:${clientId}:${front?.id ?? ""}`;
    const result = await runAction(
      createTaskAction({
        clientId,
        title,
        priority,
        ...(front ? { workstreamId: front.id } : {}),
        ...(dueDay ? { dueAt: dayKeyToDueAt(dueDay) } : {}),
      }),
      {
        hasInlineFieldErrors: true,
        errorToastId,
        hiddenFieldNotice: (errors) => hiddenClientErrorNotice(showClientSelector, errors),
      },
    );
    setIsSaving(false);
    if (result.ok) {
      dispatch({ type: "submitSucceeded", clientId, title, dueDay });
      setErrors((current) => (current.key === clientId ? { key: clientId, fields: {} } : current));
      return;
    }
    setErrors({ key: clientId, fields: result.fieldErrors });
  };

  const trigger = isPhone ? (
    <Button
      variant="secondary"
      size="lg"
      width="100%"
      label="Nova tarefa"
      aria-expanded={isExpanded}
      onClick={() => setIsExpanded((open) => !open)}
    />
  ) : null;

  const form = (
    <Card padding={4}>
      <VStack gap={2}>
        <HStack gap={3} wrap="wrap" vAlign="start">
          <StackItem size="fill">
            <TextInput
              ref={titleRef}
              label="Nova tarefa"
              isLabelHidden
              size={isPhone ? "lg" : "md"}
              placeholder="Nova tarefa"
              value={title}
              onChange={(value) => {
                dispatch({ type: "draftChanged", patch: { title: value } });
                clearError("title");
              }}
              onEnter={create}
              enterKeyHint="done"
              width="100%"
              status={errorStatus(fieldErrors.title)}
            />
          </StackItem>
          {showClientSelector ? (
            <Selector
              label="Cliente"
              isLabelHidden
              size={isPhone ? "lg" : "md"}
              placeholder="Cliente"
              options={clients.map((client) => ({ value: client.id, label: client.name }))}
              value={clientId ?? undefined}
              onChange={(value) => {
                dispatch({ type: "clientChosen", clientId: value });
                clearError("clientId");
              }}
              width={170}
              status={errorStatus(fieldErrors.clientId)}
            />
          ) : null}
          {destinationFronts.length > 0 ? (
            <Selector
              label="Frente"
              isLabelHidden
              size={isPhone ? "lg" : "md"}
              placeholder="Frente"
              hasClear
              options={destinationFronts.map((candidate) => ({ value: candidate.id, label: candidate.name }))}
              value={front?.id ?? null}
              onChange={(value) => {
                dispatch({ type: "draftChanged", patch: { workstreamId: value } });
                clearError("workstreamId");
              }}
              width={170}
              status={errorStatus(fieldErrors.workstreamId)}
            />
          ) : null}
          <Selector
            label="Prioridade"
            isLabelHidden
            size={isPhone ? "lg" : "md"}
            options={PRIORITY_OPTIONS}
            value={priority}
            onChange={(value) => {
              if (isTaskPriority(value)) dispatch({ type: "draftChanged", patch: { priority: value } });
            }}
            width={130}
          />
          <DateInput
            label="Prazo"
            isLabelHidden
            size={isPhone ? "lg" : "md"}
            value={dueDay}
            onChange={(value) => {
              dispatch({ type: "draftChanged", patch: { dueDay: value } });
              clearError("dueAt");
            }}
            hasClear
            format={(value) => formatDay(new Date(dayKeyToDueAt(value)))}
            placeholder="Sem prazo"
            width={150}
            status={errorStatus(fieldErrors.dueAt)}
          />
          <StackItem size="static">
            <Button
              size={isPhone ? "lg" : "md"}
              variant="primary"
              label="Adicionar"
              isLoading={isSaving}
              isDisabled={!clientId}
              onClick={create}
            />
          </StackItem>
        </HStack>
        <Text type="supporting" color="secondary">
          {!clientId && showClientSelector
            ? clients.length === 0
              ? "Cadastre um cliente para adicionar tarefas."
              : isPhone
                ? "Escolha um cliente e toque em Adicionar."
                : "Escolha um cliente e tecle Enter ou clique em Adicionar."
            : isPhone
              ? "Toque em Adicionar para criar a tarefa."
              : "Tecle Enter para adicionar."}
        </Text>
      </VStack>
    </Card>
  );

  if (isPhone) {
    return (
      <VStack gap={2}>
        {trigger}
        {isExpanded ? form : null}
      </VStack>
    );
  }
  return form;
}
