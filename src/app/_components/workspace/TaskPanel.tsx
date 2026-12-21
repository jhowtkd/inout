"use client";

import { useState, type RefObject } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Drawer, DrawerHeader } from "@astryxdesign/core/Drawer";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack, Layout, LayoutContent, VStack } from "@astryxdesign/core/Layout";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Step, Stepper } from "@astryxdesign/core/Stepper";
import { Text } from "@astryxdesign/core/Text";
import { setTaskStatusAction } from "@/app/actions";
import { allowedTransitions, nextPipelineStatus, STATUS_ORDER } from "@/data/transitions";
import type {
  ActivityType,
  AgentAlertListItem,
  ClientSummary,
  TaskStatus,
  TaskWithDetails,
  Workstream,
} from "@/data/types";
import { STATUS_LABELS, statusOptionsFor } from "./labels";
import { TaskEditor } from "./TaskEditor";
import { useActionFeedback } from "./useActionFeedback";
import { useUndoAdvance } from "./useUndoAdvance";
import { useIsPhone } from "./useViewport";

/** What the page loads for the direct link (?tarefa=IN-123); task is null when the code does not exist. */
export interface TaskPanelData {
  code: string;
  task: TaskWithDetails | null;
  /** Alert that created the task (source "agent"), when it still points to it; feeds the badge back to the alert. */
  sourceAlert?: AgentAlertListItem;
}

/** The panel view while the navigation that opens a task is still on the way. */
export interface TaskPanelView extends TaskPanelData {
  isLoading: boolean;
}

/**
 * The single forward step offered by the panel: the next step of the pipeline (or the client review
 * directly when the type skips the internal one), checked against the same table the server enforces.
 * An umbrella task has no status of its own, a briefing without a type cannot move to A fazer, and a
 * done task has nowhere to go.
 */
function nextStep(task: TaskWithDetails): TaskStatus | null {
  if (task.activityType?.isUmbrella) return null;
  const shown = task.derivedStatus ?? task.status;
  if (shown === "done") return null;
  const skipsInternalReview = task.activityType?.skipsInternalReview ?? false;
  const candidate = shown === "in_progress" && skipsInternalReview ? "client_review" : nextPipelineStatus(shown);
  if (!candidate) return null;
  const allowed = allowedTransitions(shown, { skipsInternalReview }).includes(candidate);
  const offered = statusOptionsFor(shown, skipsInternalReview, task.activityTypeId !== null).some(
    (option) => option.value === candidate,
  );
  return allowed && offered ? candidate : null;
}

function TaskPanelDetails({
  task,
  today,
  sourceAlert,
  activityTypes,
  workstreams,
  clients,
  onClose,
  onOpenAlert,
  onOpenTask,
}: {
  task: TaskWithDetails;
  today: string;
  sourceAlert?: AgentAlertListItem;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  clients: ClientSummary[];
  onClose: () => void;
  onOpenAlert?: (alert: AgentAlertListItem) => void;
  /** Opens another task in this same panel (the top-level task a subtask sits under). */
  onOpenTask?: (code: string) => void;
}) {
  const isPhone = useIsPhone();
  const controlSize = isPhone ? "md" : "sm";
  const runAction = useActionFeedback();
  const showUndo = useUndoAdvance();
  const [isAdvancing, setIsAdvancing] = useState(false);
  const shownStatus = task.derivedStatus ?? task.status;
  const stepIndex = Math.max(0, STATUS_ORDER.indexOf(shownStatus));
  const forward = nextStep(task);

  const advance = async () => {
    if (!forward || isAdvancing) return;
    const previous = shownStatus;
    setIsAdvancing(true);
    const result = await runAction(setTaskStatusAction(task.id, forward), {
      errorToastId: `task:advance:${task.id}`,
    });
    setIsAdvancing(false);
    if (result.ok) showUndo({ id: task.id, code: task.code }, previous, forward);
  };

  return (
    <VStack gap={4}>
      {task.rootTask && onOpenTask ? (
        <HStack gap={2} hAlign="start">
          <Button
            size={controlSize}
            variant="ghost"
            label={`Principal ${task.rootTask.code} — ${task.rootTask.title}`}
            tooltip="Abrir a tarefa principal no painel"
            onClick={() => onOpenTask(task.rootTask!.code)}
          />
        </HStack>
      ) : null}
      {task.source === "agent" ? (
        sourceAlert && onOpenAlert ? (
          <HStack gap={2} hAlign="start">
            <Button
              size={controlSize}
              variant="ghost"
              label="Criada a partir de um aviso do agente — abrir o aviso"
              tooltip="Abrir o aviso que originou esta tarefa"
              onClick={() => onOpenAlert(sourceAlert)}
            >
              <Badge variant="purple" label="Criada a partir de um aviso do agente" />
            </Button>
          </HStack>
        ) : (
          <Badge variant="purple" label="Criada a partir de um aviso do agente" />
        )
      ) : null}
      <VStack gap={2}>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <Text weight="semibold">{STATUS_LABELS[shownStatus]}</Text>
          <Text type="supporting" color="secondary">
            etapa {stepIndex + 1} de {STATUS_ORDER.length}
          </Text>
        </HStack>
        <Stepper
          activeStep={stepIndex}
          label="Etapas da tarefa"
          density="compact"
          indicatorPosition="on-track"
          horizontalOptions={{ minimumStepWidth: 112, collapsedVariant: "hiddenLabel" }}
        >
          {STATUS_ORDER.map((status, index) => (
            <Step key={status} step={index} label={STATUS_LABELS[status]} />
          ))}
        </Stepper>
        {forward ? (
          <HStack gap={2}>
            <Button
              size={controlSize}
              variant="primary"
              label={forward === "done" ? "Concluir tarefa" : `Avançar para ${STATUS_LABELS[forward]}`}
              isLoading={isAdvancing}
              onClick={() => void advance()}
            />
          </HStack>
        ) : null}
      </VStack>
      <TaskEditor
        task={task}
        today={today}
        activityTypes={activityTypes}
        workstreams={workstreams}
        clients={clients}
        depth={0}
        draftOrigin="panel"
        onClose={onClose}
      />
    </VStack>
  );
}

/**
 * Detail panel opened by the direct link (?tarefa=IN-123), the priority block and the alerts. Desktop
 * uses a non-modal Drawer so the task list stays usable behind it; phones use a BottomSheet. The form
 * is the same TaskEditor used inline (only the draft origin differs), so the embedded editor remains
 * the primary path until the panel has been in use for a while.
 */
export function TaskPanel({
  isOpen,
  panel,
  today,
  activityTypes,
  workstreams,
  clients,
  returnFocusRef,
  onClose,
  onOpenAlert,
  onOpenTask,
}: {
  isOpen: boolean;
  /** Current panel: the requested code, the loaded task (or null when missing) and whether it is loading. */
  panel: TaskPanelView | null;
  /** The page's São Paulo day, forwarded to the editor's activity history. */
  today: string;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  clients: ClientSummary[];
  /** Element focus returns to on phone screens (the desktop Drawer remembers its opener itself). */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** Closes the panel: the address drops ?tarefa and focus goes back to whoever opened it. */
  onClose: () => void;
  /** Returns to the alert that created the task: closes the panel and focuses the alert in the alerts view. */
  onOpenAlert?: (alert: AgentAlertListItem) => void;
  /** Opens another task in this panel, keeping the list and filters behind it (the subtask's principal). */
  onOpenTask?: (code: string) => void;
}) {
  const isPhone = useIsPhone();
  // Keep the last content while the panel slides out, so the exit never flashes an empty sheet.
  const [shown, setShown] = useState<TaskPanelView | null>(panel);
  if (
    panel &&
    (!shown ||
      shown.code !== panel.code ||
      shown.task !== panel.task ||
      shown.sourceAlert !== panel.sourceAlert ||
      shown.isLoading !== panel.isLoading)
  ) {
    setShown(panel);
  }
  // Each opening remounts the editor: closing with Esc/X keeps the stored draft for the next open,
  // while "Fechar edição" (which clears the draft inside the editor) really starts fresh.
  const [wasOpen, setWasOpen] = useState(isOpen);
  const [session, setSession] = useState(0);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) setSession((count) => count + 1);
  }

  const view = panel ?? shown;
  if (!view) return null;

  const task = view.task;
  const title = view.isLoading ? "Carregando tarefa…" : task ? task.title : view.code;
  const subtitle = task ? `${task.client.name} · ${task.code}` : task === null && !view.isLoading ? "Detalhe da tarefa" : view.code;
  const label = task ? `Detalhe da tarefa ${task.code}: ${task.title}` : title;
  const header = (
    <DrawerHeader
      title={title}
      subtitle={subtitle}
      hasDivider
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    />
  );
  const body = view.isLoading ? (
    <HStack gap={2} vAlign="center" role="status" aria-live="polite">
      <Spinner size="sm" aria-label="Carregando tarefa" />
      <Text type="supporting" color="secondary">
        Carregando tarefa…
      </Text>
    </HStack>
  ) : task ? (
    <TaskPanelDetails
      key={`${task.id}:${session}`}
      task={task}
      today={today}
      sourceAlert={view.sourceAlert}
      activityTypes={activityTypes}
      workstreams={workstreams}
      clients={clients}
      onClose={onClose}
      onOpenAlert={onOpenAlert}
      onOpenTask={onOpenTask}
    />
  ) : (
    <EmptyState
      title="Tarefa não encontrada"
      description={`Não existe uma tarefa com o código ${view.code}.`}
      headingLevel={3}
      isCompact
      actions={<Button size="sm" variant="secondary" label="Fechar" onClick={() => onClose()} />}
    />
  );

  // The panel body takes the initial focus through data-autofocus: focusing the header close button
  // instead would pop its tooltip, and the first Escape would dismiss the tooltip rather than the panel.
  // The focused body is also the labelled group a screen reader announces on entry (#125), with a name
  // distinct from the dialog's so the panel does not double as a landmark: the desktop Drawer stays
  // non-modal (the list behind it keeps working), so no aria-modal is claimed there; the phone
  // BottomSheet is a real modal, whose background is inert while it is open.
  const content = (
    <LayoutContent isScrollable>
      <VStack
        gap={4}
        role="group"
        aria-label={`Conteúdo do painel: ${label}`}
        data-autofocus=""
        tabIndex={-1}
        className={isPhone ? undefined : "inout-panel-enter"}
        style={{ outline: "none" }}
      >
        {body}
      </VStack>
    </LayoutContent>
  );

  if (isPhone) {
    return (
      <BottomSheet
        isOpen={isOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) onClose();
        }}
        finalFocusRef={returnFocusRef}
        label={label}
        purpose="info"
        height="tall"
        padding={0}
      >
        <Layout padding={4} header={header} content={content} />
      </BottomSheet>
    );
  }

  return (
    <Drawer
      isOpen={isOpen}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      label={label}
      side="end"
      width={480}
      hasScrim={false}
      purpose="info"
    >
      <Layout header={header} content={content} />
    </Drawer>
  );
}
