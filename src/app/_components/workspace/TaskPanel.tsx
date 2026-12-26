"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Layout";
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
import { scrollToTop } from "./ScreenKeeper";
import { TaskEditor } from "./TaskEditor";
import { useActionFeedback } from "./useActionFeedback";
import { useUndoAdvance } from "./useUndoAdvance";
import { useIsCompact, useIsPhone } from "./useViewport";

/** What the page loads for the direct link (?tarefa=IN-123); task is null when the code does not exist. */
export interface TaskPanelData {
  code: string;
  task: TaskWithDetails | null;
  /** Alert that created the task (source "agent"), when it still points to it; feeds the badge back to the alert. */
  sourceAlert?: AgentAlertListItem;
}

/** The open task while the navigation that opens it is still on the way. */
export interface TaskPanelView extends TaskPanelData {
  isLoading: boolean;
}

/**
 * The single forward step offered by the open task: the next step of the pipeline (or the client review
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

/** Whose task it is, and its code. */
function TaskPlace({ code, task }: { code: string; task: TaskWithDetails | null }) {
  return (
    <HStack gap={4} wrap="wrap">
      {task ? <Text color="secondary">{task.client.name}</Text> : null}
      <Text color="secondary">{code}</Text>
    </HStack>
  );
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
  /** Opens another task in this same place (the top-level task a subtask sits under). */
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
            tooltip="Abrir a tarefa principal"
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
 * The open task (#173), in the place of the screen it was opened from: beside the menu and the agent from 1280 px on,
 * a whole page with the way back on top below that. The address (?tarefa=IN-123) and the editor are the ones of
 * always. Each opening mounts it anew: closing with the X, "voltar" or Escape keeps the stored draft for the next
 * time, while "Fechar edição" clears it.
 */
export function TaskPanel({
  panel: view,
  backLabel,
  today,
  activityTypes,
  workstreams,
  clients,
  onClose,
  onOpenAlert,
  onOpenTask,
}: {
  /** The requested code, the loaded task (or null when missing) and whether it is loading. */
  panel: TaskPanelView;
  /** The screen behind, by the name of the way back. */
  backLabel: string;
  /** The page's São Paulo day, forwarded to the editor's activity history. */
  today: string;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  clients: ClientSummary[];
  /** Closes the task: the address drops ?tarefa and the screen behind comes back. */
  onClose: () => void;
  /** Returns to the alert that created the task, in the alerts view. */
  onOpenAlert?: (alert: AgentAlertListItem) => void;
  /** Opens another task in this same place (the subtask's principal). */
  onOpenTask?: (code: string) => void;
}) {
  const isCompact = useIsCompact();
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const { task, isLoading, code } = view;

  useEffect(() => {
    scrollToTop(titleRef.current);
  }, []);
  // The focus starts at the title, which a screen reader then says. When the task arrives its title is another
  // element, and takes the focus again unless the person already moved on.
  const hasStarted = useRef(false);
  useEffect(() => {
    if (hasStarted.current && document.activeElement !== document.body) return;
    hasStarted.current = true;
    titleRef.current?.focus({ preventScroll: true });
  }, [isLoading]);

  // On window, after every layer had its turn: an Escape that closes a menu or a dialog over the task is theirs.
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const title = isLoading ? "Carregando tarefa…" : task ? task.title : "Tarefa não encontrada";
  const backName = `Voltar para ${backLabel}`;
  return (
    <Card
      role="region"
      aria-label={`Detalhe da tarefa ${code}${task ? `: ${task.title}` : ""}`}
      className="inout-task inout-panel-enter"
      elevation="high"
      padding={0}
    >
      <HStack className="inout-task-top" gap={4} vAlign="center" hAlign="between">
        {isCompact ? (
          <Button
            size="lg"
            variant="ghost"
            label={backName}
            icon={<Icon icon="chevronLeft" color="inherit" />}
            onClick={onClose}
          >
            {backLabel}
          </Button>
        ) : (
          <>
            <TaskPlace code={code} task={task} />
            <Button
              variant="ghost"
              isIconOnly
              label="Fechar"
              icon={<Icon icon="close" color="inherit" />}
              onClick={onClose}
            />
          </>
        )}
      </HStack>
      {isCompact ? <TaskPlace code={code} task={task} /> : null}
      <Heading key={String(isLoading)} ref={titleRef} level={1} tabIndex={-1} className="inout-task-title">
        {title}
      </Heading>
      {isLoading ? (
        <HStack gap={2} vAlign="center" role="status" aria-live="polite">
          <Spinner size="sm" aria-label="Carregando tarefa" />
          <Text type="supporting" color="secondary">
            Carregando tarefa…
          </Text>
        </HStack>
      ) : task ? (
        <TaskPanelDetails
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
        <VStack gap={4} hAlign="start">
          <Text color="secondary">Não existe uma tarefa com o código {code}.</Text>
          <Button variant="secondary" label={backName} onClick={onClose} />
        </VStack>
      )}
    </Card>
  );
}
