"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { DateInput } from "@astryxdesign/core/DateInput";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { createTaskAction } from "@/app/actions";
import type { ClientSummary, TaskPriority, Workstream } from "@/data/types";
import { PRIORITY_OPTIONS, isTaskPriority } from "./labels";
import { dayKeyToDueAt, formatDay } from "./dates";
import { errorStatus, withoutError } from "./fieldErrors";
import {
  createQuickCreateState,
  hiddenClientErrorNotice,
  quickCreateDestinationId,
  quickCreateReducer,
} from "./quickCreateClient";
import { useActionFeedback } from "./useActionFeedback";
import { useIsPhone } from "./useViewport";

// The day format DateInput works with (YYYY-MM-DD), as in TaskEditor.
type IsoDay = NonNullable<ComponentProps<typeof DateInput>["value"]>;

/**
 * One-line task creation (prototype): title, client (only when no client is selected), front (optional, of
 * the destination client), priority, optional due date (D9), "Adicionar". Enter in the title also creates.
 * The destination is decided only by the reducer in quickCreateClient.ts.
 */
export function QuickCreateBar({
  clients,
  selectedClient,
  pageClientSlug,
  workstreams,
  focusSignal = 0,
  onFocusHandled,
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
  const [title, setTitle] = useState("");
  const [destination, setDestination] = useState(() =>
    createQuickCreateState({
      availableClientIds: clients.map((client) => client.id),
      pageClientId: selectedClient?.id ?? null,
      pageClientSlug,
    }),
  );
  const [priority, setPriority] = useState<TaskPriority>("normal");
  const [workstreamId, setWorkstreamId] = useState<string | null>(null);
  const [dueDay, setDueDay] = useState<IsoDay | undefined>(undefined);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  // Latest list and page client arrive as one sync, so the reducer checks the loss against the previous
  // destination before adopting anything new; adjusting state during render keeps the committed bar on
  // the synced destination.
  const syncedDestination = quickCreateReducer(destination, {
    type: "sync",
    availableClientIds: clients.map((client) => client.id),
    pageClientId: selectedClient?.id ?? null,
    pageClientSlug,
  });
  if (syncedDestination !== destination) {
    setDestination(syncedDestination);
  }

  const clientId = quickCreateDestinationId(syncedDestination);
  const showClientSelector =
    clientId === null || syncedDestination.pageClientId === null || clientId !== syncedDestination.pageClientId;

  // The front belongs to the destination client: a destination change that strands it clears it
  const front = workstreamId ? (workstreams.find((candidate) => candidate.id === workstreamId) ?? null) : null;
  if (front && front.clientId !== clientId) {
    setWorkstreamId(null);
  }
  const destinationFronts = clientId ? workstreams.filter((candidate) => candidate.clientId === clientId) : [];

  const create = async () => {
    if (isSaving) return;
    if (!clientId) {
      setFieldErrors({ clientId: clients.length === 0 ? "Cadastre um cliente primeiro." : "Escolha um cliente." });
      return;
    }
    setIsSaving(true);
    // Resolved here (not from the render above): the destination may have moved since that render
    const current = workstreamId ? (workstreams.find((candidate) => candidate.id === workstreamId) ?? null) : null;
    const errorToastId = `task:create:${clientId}:${current?.id ?? ""}`;
    const result = await runAction(
      createTaskAction({
        clientId,
        title,
        priority,
        ...(current && current.clientId === clientId ? { workstreamId: current.id } : {}),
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
      setDestination((state) => quickCreateReducer(state, { type: "submitSucceeded" }));
      setTitle("");
      setDueDay(undefined);
      setFieldErrors({});
      return;
    }
    setFieldErrors(result.fieldErrors);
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
                setTitle(value);
                setDestination((state) => quickCreateReducer(state, { type: "titleChanged", title: value }));
                setFieldErrors((errors) => withoutError(errors, "title"));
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
                setDestination((state) => quickCreateReducer(state, { type: "clientChosen", clientId: value }));
                setFieldErrors((errors) => withoutError(errors, "clientId"));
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
                setWorkstreamId(value);
                setFieldErrors((errors) => withoutError(errors, "workstreamId"));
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
              if (isTaskPriority(value)) setPriority(value);
            }}
            width={130}
          />
          <DateInput
            label="Prazo"
            isLabelHidden
            size={isPhone ? "lg" : "md"}
            value={dueDay}
            onChange={(value) => {
              setDueDay(value);
              setFieldErrors((errors) => withoutError(errors, "dueAt"));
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
