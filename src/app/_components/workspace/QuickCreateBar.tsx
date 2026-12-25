"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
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
import { useIsPhone } from "./useViewport";

/**
 * One-line task creation (prototype): title, client (only when no client is selected), front (optional, of
 * the destination client), priority, optional due date (D9), "Adicionar". Enter in the title also creates.
 * Each client keeps its own draft; destination and draft come only from the reducer in quickCreateClient.ts.
 * Below 1280 px it folds into a button over the list; in the three box layout it is the body of the dialog
 * "Nova tarefa" opens on any screen (QuickCreateDialog).
 */
export function QuickCreateBar({
  clients,
  today,
  workstreams,
  focusSignal = 0,
  onFocusHandled,
  quickCreate,
  isInDialog = false,
  onDone,
}: {
  clients: ClientSummary[];
  /** The page's São Paulo day, forwarded to the due date field. */
  today: string;
  workstreams: Workstream[];
  /** Increments when the command palette "Nova tarefa" action asks for the title field. */
  focusSignal?: number;
  /** Called once the field took the request, so a later mount of the bar does not take it again. */
  onFocusHandled?: () => void;
  /** Held above the bar (useQuickCreate) so it survives view switches. */
  quickCreate: QuickCreate;
  /** The dialog brings its own box and opening: the form is always there, with the focus on the title. */
  isInDialog?: boolean;
  /** The task was created with the form still open, and nobody started typing the next one. */
  onDone?: () => void;
}) {
  const runAction = useActionFeedback();
  const isPhone = useIsPhone();
  const titleRef = useRef<HTMLInputElement | null>(null);
  const dueRef = useRef<HTMLInputElement | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  // A new command-palette request expands the phone bar while rendering, so the focus effect below finds the field
  // Starts at zero so a bar that mounts with a pending request (coming from "Hoje") expands too.
  const [seenFocusSignal, setSeenFocusSignal] = useState(0);
  if (focusSignal !== seenFocusSignal) {
    setSeenFocusSignal(focusSignal);
    if (focusSignal > 0 && !isExpanded) setIsExpanded(true);
  }
  const focusedSignalRef = useRef(0);
  useEffect(() => {
    if (focusSignal <= 0 || focusSignal === focusedSignalRef.current) return;
    if (!isInDialog && !isExpanded) return;
    focusedSignalRef.current = focusSignal;
    titleRef.current?.focus();
    onFocusHandled?.();
  }, [focusSignal, isInDialog, isExpanded, onFocusHandled]);
  const { state, dispatch, latestRef, shownRef } = quickCreate;

  const clientId = quickCreateDestinationId(state);
  const draftKey = quickCreateDraftKey(state);
  const { title, priority: chosenPriority, workstreamId, dueDay, rejectedDue } = quickCreateDraft(state);
  const priority = chosenPriority ?? "normal";
  const fieldErrors = state.errors[draftKey] ?? {};
  const isSaving = state.sending !== null;
  const showClientSelector = clientId === null || state.pageClientId === null;

  const front = workstreamId
    ? (workstreams.find((candidate) => candidate.id === workstreamId && candidate.clientId === clientId) ?? null)
    : null;
  const destinationFronts = clientId ? workstreams.filter((candidate) => candidate.clientId === clientId) : [];

  const isFormShown = isInDialog || isExpanded;
  const frontId = front?.id ?? null;
  useLayoutEffect(() => {
    shownRef.current = isFormShown
      ? { key: draftKey, destinationId: clientId, hasClientSelector: showClientSelector, frontId }
      : null;
    return () => {
      shownRef.current = null;
    };
  }, [shownRef, isFormShown, draftKey, clientId, showClientSelector, frontId]);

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
        // The dialog opens over any screen, so the new task may have no list to show up in.
        ...(isInDialog ? { success: `Tarefa criada: ${title.trim()}` } : {}),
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

  const form = (
    <VStack gap={2}>
      <HStack gap={3} wrap="wrap" vAlign="start">
        <StackItem size="fill" style={isInDialog ? { flexBasis: "100%" } : undefined}>
          <TextInput
            ref={titleRef}
            label="Nova tarefa"
            isLabelHidden
            size={isPhone ? "lg" : "md"}
            placeholder="Nova tarefa"
            value={title}
            onChange={(value) => {
              dispatch({ type: "draftChanged", patch: { title: value } });
            }}
            onEnter={create}
            hasAutoFocus={isInDialog}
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
            }}
            width={170}
            // The refused front left the bar: its error was announced and has no value to sit on.
            status={errorStatus(front ? fieldErrors.workstreamId : undefined)}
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
        <DueDateInput
          // The field keeps unfinished text of its own: a new one per draft, so it never changes client.
          key={draftKey}
          today={today}
          isLabelHidden
          size={isPhone ? "lg" : "md"}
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
  );

  if (isInDialog) return form;
  return (
    <VStack gap={2}>
      <Button
        variant="secondary"
        size={isPhone ? "lg" : "md"}
        width="100%"
        label="Nova tarefa"
        aria-expanded={isExpanded}
        onClick={() => setIsExpanded((open) => !open)}
      />
      {isExpanded ? <Card padding={4}>{form}</Card> : null}
    </VStack>
  );
}
