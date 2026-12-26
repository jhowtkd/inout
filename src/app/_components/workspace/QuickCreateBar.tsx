"use client";

import { useLayoutEffect, useRef } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { createTaskAction } from "@/app/actions";
import type { ClientSummary, Workstream } from "@/data/types";
import { PRIORITY_OPTIONS, isTaskPriority } from "./labels";
import { dayKeyToDueAt } from "./dates";
import { DueDateInput } from "./DueDateInput";
import { errorStatus } from "./fieldErrors";
import {
  hiddenClientErrorNotice,
  quickCreateDestinationId,
  quickCreateDraft,
  quickCreateDraftKey,
  refusalIsOnScreen,
} from "./quickCreateClient";
import { useActionFeedback } from "./useActionFeedback";
import type { QuickCreate } from "./useQuickCreate";
import { useIsCompact, useIsPhone } from "./useViewport";

/**
 * One-line task creation (prototype): title, client (only when no client is selected), front (optional, of
 * the destination client), priority, optional due date (D9), "Adicionar". Enter in the title also creates.
 * Each client keeps its own draft; destination and draft come only from the reducer in quickCreateClient.ts.
 * It is the body of what "Nova tarefa" opens on any screen (QuickCreateDialog), with the focus on the title.
 */
export function QuickCreateBar({
  clients,
  today,
  workstreams,
  quickCreate,
  onDone,
}: {
  clients: ClientSummary[];
  /** The page's São Paulo day, forwarded to the due date field. */
  today: string;
  workstreams: Workstream[];
  /** Held above the bar (useQuickCreate) so it survives view switches. */
  quickCreate: QuickCreate;
  /** The task was created with the form still open, and nobody started typing the next one. */
  onDone?: () => void;
}) {
  const runAction = useActionFeedback();
  const isCompact = useIsCompact();
  const isPhone = useIsPhone();
  const titleRef = useRef<HTMLInputElement | null>(null);
  const dueRef = useRef<HTMLInputElement | null>(null);
  const { state, dispatch, latestRef, shownRef } = quickCreate;

  const clientId = quickCreateDestinationId(state);
  const draftKey = quickCreateDraftKey(state);
  const { title, priority: chosenPriority, workstreamId, dueDay, rejectedDue } = quickCreateDraft(state);
  const priority = chosenPriority ?? "normal";
  const fieldErrors = state.errors[draftKey] ?? {};
  const isSaving = state.sending !== null;
  const showClientSelector = clientId === null || state.pageClientId === null;

  // With no selector to show the destination, the form says it.
  const fixedDestination = showClientSelector
    ? undefined
    : `Cliente: ${clients.find((candidate) => candidate.id === clientId)?.name}`;

  const front = workstreamId
    ? (workstreams.find((candidate) => candidate.id === workstreamId && candidate.clientId === clientId) ?? null)
    : null;
  const destinationFronts = clientId ? workstreams.filter((candidate) => candidate.clientId === clientId) : [];

  const frontId = front?.id ?? null;
  useLayoutEffect(() => {
    shownRef.current = { key: draftKey, destinationId: clientId, hasClientSelector: showClientSelector, frontId };
    return () => {
      shownRef.current = null;
    };
  }, [shownRef, draftKey, clientId, showClientSelector, frontId]);

  const create = async () => {
    if (isSaving) return;
    if (!clientId) {
      dispatch({
        type: "submitBlocked",
        message: clients.length === 0 ? "Cadastre um cliente primeiro." : "Escolha um cliente.",
      });
      return;
    }
    if (rejectedDue !== undefined) {
      dueRef.current?.focus();
      return;
    }
    dispatch({ type: "submitStarted" });
    const clientName = clients.find((client) => client.id === clientId)?.name ?? "outro cliente";
    const sent = { clientId, frontId, hasClientSelector: showClientSelector };
    const errorToastId = `task:create:${clientId}:${frontId ?? ""}`;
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
        // The form opens over any screen, so the new task may have no list to show up in.
        success: `Tarefa criada: ${title.trim()}`,
        // Read when the answer arrives: the draft, or one of its fields, may no longer be where it was.
        hiddenFieldNotice: (errors) => {
          const shown = shownRef.current;
          return refusalIsOnScreen({ state: latestRef.current, shown, sent, fieldErrors: errors })
            ? hiddenClientErrorNotice(shown!.hasClientSelector, errors)
            : `A tarefa de ${clientName} não foi criada: ${Object.values(errors).join(" ")}`;
        },
      },
    );
    // Read before the reducer clears the title. Closed meanwhile, the form has no field left.
    const isDone = result.ok && titleRef.current !== null && quickCreateDraft(latestRef.current).title === title;
    dispatch(result.ok ? { type: "submitSucceeded" } : { type: "submitFailed", fieldErrors: result.fieldErrors });
    if (isDone) onDone?.();
  };

  return (
    <VStack gap={2}>
      {fixedDestination ? <Text aria-hidden>{fixedDestination}</Text> : null}
      <HStack gap={3} wrap="wrap" vAlign="start">
        <StackItem size="fill" style={{ flexBasis: "100%" }}>
          <TextInput
            ref={titleRef}
            label="Nova tarefa"
            isLabelHidden
            // The field has the focus as the form opens: this is how a screen reader hears the destination.
            description={fixedDestination}
            size={isCompact ? "lg" : "md"}
            placeholder="Nova tarefa"
            value={title}
            onChange={(value) => {
              dispatch({ type: "draftChanged", patch: { title: value } });
            }}
            onEnter={create}
            hasAutoFocus
            enterKeyHint="done"
            width="100%"
            status={errorStatus(fieldErrors.title)}
          />
        </StackItem>
        {showClientSelector ? (
          <Selector
            label="Cliente"
            isLabelHidden
            size={isCompact ? "lg" : "md"}
            placeholder="Cliente"
            options={clients.map((client) => ({ value: client.id, label: client.name }))}
            value={clientId ?? undefined}
            onChange={(value) => {
              dispatch({ type: "clientChosen", clientId: value });
            }}
            width={170}
            status={errorStatus(fieldErrors.clientId)}
          />
        ) : null}
        {destinationFronts.length > 0 ? (
          <Selector
            label="Frente"
            isLabelHidden
            size={isCompact ? "lg" : "md"}
            placeholder="Frente"
            hasClear
            options={destinationFronts.map((candidate) => ({ value: candidate.id, label: candidate.name }))}
            value={front?.id ?? null}
            onChange={(value) => {
              dispatch({ type: "draftChanged", patch: { workstreamId: value } });
            }}
            width={170}
            // The refused front left the bar: its error was announced and has no value to sit on.
            status={errorStatus(front ? fieldErrors.workstreamId : undefined)}
          />
        ) : null}
        <Selector
          label="Prioridade"
          isLabelHidden
          size={isCompact ? "lg" : "md"}
          options={PRIORITY_OPTIONS}
          value={priority}
          onChange={(value) => {
            if (isTaskPriority(value)) dispatch({ type: "draftChanged", patch: { priority: value } });
          }}
          width={130}
        />
        <DueDateInput
          // The field keeps unfinished text of its own: a new one per draft, so it never changes client.
          key={draftKey}
          today={today}
          isLabelHidden
          size={isCompact ? "lg" : "md"}
          value={dueDay}
          rejected={rejectedDue}
          onChange={(day, rejected) => {
            dispatch({ type: "draftChanged", patch: { dueDay: day, rejectedDue: rejected } });
          }}
          inputRef={dueRef}
          // DateInput never gets narrower than 180: less than that and it covers the next control.
          width={200}
          error={fieldErrors.dueAt}
        />
        <StackItem size="static">
          <Button
            size={isCompact ? "lg" : "md"}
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
  );
}
