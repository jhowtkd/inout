"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Text } from "@astryxdesign/core/Text";
import { useClipboard } from "@astryxdesign/core/hooks";
import type {
  ActivityType,
  AgentAlertListItem,
  ClientSummary,
  Person,
  TaskWithDetails,
  Workstream,
} from "@/data/types";
import type { AgentNotice } from "./agentNotice";
import { LinkIcon } from "./FrameMarks";
import { PartFailure } from "./PartFailure";
import { scrollToTop } from "./ScreenKeeper";
import { TaskEditor, TaskMoreActions } from "./TaskEditor";
import { editorDraftKey } from "./taskEditorState";
import { SaveState } from "./TaskSaving";
import { useIsCompact, useIsPhone } from "./useViewport";

/** What the page loads for the direct link (?tarefa=IN-123); task is null when the code does not exist. */
export interface TaskPanelData {
  code: string;
  task: TaskWithDetails | null;
  /**
   * The task, or what it takes to edit it, could not be read: it may well exist (#167). With a task, it is the one that
   * was open before (useOpenTask).
   */
  hasFailed?: boolean;
  /** Alert that created the task (source "agent"), when it still points to it; feeds the badge back to the alert. */
  sourceAlert?: AgentAlertListItem;
  /** What the agent says about this task; null when no rule applies. */
  notice?: AgentNotice | null;
}

/** The open task while the navigation that opens it is still on the way. */
export interface TaskPanelView extends TaskPanelData {
  chaseFailed?: boolean;
  isLoading: boolean;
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

/** Copies the address of the task alone, without the filters of whoever copies it. */
function CopyLinkButton({ code }: { code: string }) {
  const { copy, isCopied } = useClipboard({ announce: "Link copiado" });
  return (
    <Button
      size={useIsCompact() ? "lg" : "md"}
      variant="ghost"
      isIconOnly
      label="Copiar link"
      tooltip="Copiar link"
      icon={<Icon icon={isCopied ? "check" : LinkIcon} color="inherit" />}
      onClick={() => void copy(`${window.location.origin}/?tarefa=${code}`)}
    />
  );
}

/** What there is to do with the task as a whole, and whether all of it is saved. */
function TaskTopActions({ task, onDeleted }: { task: TaskWithDetails; onDeleted: () => void }) {
  return (
    <>
      <SaveState sessionKey={editorDraftKey(task.id, "panel")} />
      <CopyLinkButton code={task.code} />
      <TaskMoreActions task={task} alignment="end" onDeleted={onDeleted} />
    </>
  );
}

function TaskPanelDetails({
  task,
  today,
  sourceAlert,
  activityTypes,
  workstreams,
  clients,
  people,
  hasPeopleFailed,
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
  people: Person[];
  hasPeopleFailed: boolean;
  onClose: () => void;
  onOpenAlert?: (alert: AgentAlertListItem) => void;
  /** Opens another task in this same place (the top-level task a subtask sits under). */
  onOpenTask?: (code: string) => void;
}) {
  const controlSize = useIsPhone() ? "md" : "sm";
  return (
    <VStack gap={4} className="inout-task-body">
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
      <TaskEditor
        task={task}
        today={today}
        activityTypes={activityTypes}
        workstreams={workstreams}
        clients={clients}
        people={people}
        hasPeopleFailed={hasPeopleFailed}
        depth={0}
        draftOrigin="panel"
        onClose={onClose}
        onOpenTask={onOpenTask}
      />
    </VStack>
  );
}

/**
 * The open task (#173), in the place of the screen it was opened from: beside the menu and the agent from 1280 px on,
 * a whole page with the way back on top below that. The address (?tarefa=IN-123) and the editor are the ones of
 * always. Everything in it saves by itself (#174): closing with the X, "voltar" or Escape loses nothing.
 */
export function TaskPanel({
  panel: view,
  backLabel,
  today,
  activityTypes,
  workstreams,
  clients,
  people = [],
  hasPeopleFailed = false,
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
  /** Who may be responsible for the task; defaulted so tests focused elsewhere omit it. */
  people?: Person[];
  /** They could not be read (#167): `people` holds the last ones that came, if any. */
  hasPeopleFailed?: boolean;
  /** Closes the task: the address drops ?tarefa and the screen behind comes back. */
  onClose: () => void;
  /** Returns to the alert that created the task, in the alerts view. */
  onOpenAlert?: (alert: AgentAlertListItem) => void;
  /** Opens another task in this same place (the subtask's principal). */
  onOpenTask?: (code: string) => void;
}) {
  const isCompact = useIsCompact();
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const { task, isLoading, code, hasFailed = false } = view;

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

  const title = isLoading ? "Carregando tarefa…" : task ? task.title : hasFailed ? `Tarefa ${code}` : "Tarefa não encontrada";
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
          <>
            <Button
              size="lg"
              variant="ghost"
              label={backName}
              icon={<Icon icon="chevronLeft" color="inherit" />}
              onClick={onClose}
            >
              {backLabel}
            </Button>
            {task ? (
              <HStack gap={1} vAlign="center">
                <TaskTopActions task={task} onDeleted={onClose} />
              </HStack>
            ) : null}
          </>
        ) : (
          <>
            <TaskPlace code={code} task={task} />
            <HStack vAlign="center">
              {task ? <TaskTopActions task={task} onDeleted={onClose} /> : null}
              <Button
                variant="ghost"
                isIconOnly
                label="Fechar"
                icon={<Icon icon="close" color="inherit" />}
                onClick={onClose}
              />
            </HStack>
          </>
        )}
      </HStack>
      {isCompact ? <TaskPlace code={code} task={task} /> : null}
      <Heading key={String(isLoading)} ref={titleRef} level={1} tabIndex={-1} className="inout-task-title">
        {title}
      </Heading>
      {task && view.chaseFailed ? <PartFailure title="Não foi possível conferir a última cobrança desta tarefa" /> : null}
      {task && hasFailed ? (
        <PartFailure
          title="Não foi possível atualizar esta tarefa"
          description="O que aparece aqui é de quando ela carregou pela última vez. Você pode continuar editando."
        />
      ) : null}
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
          people={people}
          hasPeopleFailed={hasPeopleFailed}
          onClose={onClose}
          onOpenAlert={onOpenAlert}
          onOpenTask={onOpenTask}
        />
      ) : hasFailed ? (
        <PartFailure title="Não foi possível abrir esta tarefa" description="O que já foi salvo continua lá." />
      ) : (
        <VStack gap={4} hAlign="start">
          <Text color="secondary">Não existe uma tarefa com o código {code}.</Text>
          <Button variant="secondary" label={backName} onClick={onClose} />
        </VStack>
      )}
    </Card>
  );
}
