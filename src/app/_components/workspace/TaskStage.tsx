"use client";

import { useEffect, useId, useRef, type ComponentProps, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { allowedTransitions, nextPipelineStatus, STATUS_ORDER } from "@/data/transitions";
import type { ActivityType, TaskStatus } from "@/data/types";
import { errorStatus } from "./fieldErrors";
import { STATUS_LABELS, statusOptionsFor } from "./labels";
import { StageMark } from "./StageMark";
import { useIsCompact } from "./useViewport";

/** The one way forward of a task, and what holds it. */
export interface StageStep {
  /** Null when there is no next stage to offer. */
  to: TaskStatus | null;
  /** Why there is no button, or why it is blocked; null when it can be pressed. */
  why: string | null;
}

/**
 * The single forward step of the open task: the next stage of the pipeline (or the client review directly when the
 * type skips the internal one), checked against the same table the server enforces.
 */
export function nextStep(
  status: TaskStatus,
  type: Pick<ActivityType, "isUmbrella" | "skipsInternalReview"> | null,
): StageStep {
  if (type?.isUmbrella) {
    return { to: null, why: "Tarefa guarda-chuva: a etapa vem das subtarefas, por isso não há botão para avançar." };
  }
  if (status === "done") return { to: null, why: "Tarefa concluída: não há próxima etapa." };
  const skipsInternalReview = type?.skipsInternalReview ?? false;
  const to = status === "in_progress" && skipsInternalReview ? "client_review" : nextPipelineStatus(status);
  if (!to || !allowedTransitions(status, { skipsInternalReview }).includes(to)) return { to: null, why: null };
  const isOffered = statusOptionsFor(status, skipsInternalReview, type !== null).some((option) => option.value === to);
  return { to, why: isOffered ? null : "Escolha o tipo de atividade para avançar." };
}

/**
 * The box of the stage (#173): its name and position in words, eight segments, the selector with the stages allowed
 * from here and a single button for the next one. What is missing to advance (the type) is asked for right here.
 */
export function TaskStage({
  status,
  options,
  step,
  error,
  mark,
  children,
  isWaiting,
  isAdvancing,
  onStatusChange,
  onAdvance,
}: {
  /** What the selector shows: the saved stage, or the one chosen and not saved yet. */
  status: TaskStatus;
  options: ComponentProps<typeof Selector>["options"];
  step: StageStep;
  /** Why the server refused the chosen stage. */
  error?: string;
  /** Whether the chosen stage is being saved, or was. */
  mark?: ReactNode;
  /** The field that is missing, over the blocked button. */
  children?: ReactNode;
  /** The chosen stage is on its way to the server: the next step waits for it. */
  isWaiting: boolean;
  isAdvancing: boolean;
  onStatusChange: (value: string) => void;
  onAdvance: () => void;
}) {
  const controlSize = useIsCompact() ? "lg" : "md";
  const whyId = useId();
  const position = STATUS_ORDER.indexOf(status) + 1;
  // The last advance takes the button away: the focus stays in the box instead of falling to the page.
  const boxRef = useRef<HTMLDivElement | null>(null);
  const hasButton = step.to !== null;
  const hadButton = useRef(hasButton);
  useEffect(() => {
    if (hadButton.current && !hasButton && document.activeElement === document.body) boxRef.current?.focus();
    hadButton.current = hasButton;
  }, [hasButton]);
  return (
    <Card ref={boxRef} role="group" aria-label="Etapa" tabIndex={-1} className="inout-task-stage" padding={0}>
      <VStack gap={4}>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <StackItem size="fill">
            <HStack gap={2} vAlign="center">
              <StageMark status={status} isHighlighted />
              {options.length > 1 ? (
                <Selector
                  label="Etapa"
                  isLabelHidden
                  variant="ghost"
                  size={controlSize}
                  value={status}
                  options={options}
                  onChange={onStatusChange}
                  status={errorStatus(error)}
                />
              ) : (
                <Text size="lg" weight="bold">
                  {STATUS_LABELS[status]}
                </Text>
              )}
            </HStack>
          </StackItem>
          {mark}
          <Text color="secondary">
            etapa {position} de {STATUS_ORDER.length}
          </Text>
        </HStack>
        <HStack className="inout-stage-track" gap={1} aria-hidden="true">
          {STATUS_ORDER.map((stage, index) => (
            <StackItem key={stage} size="fill" data-done={index < position ? "" : undefined} />
          ))}
        </HStack>
        {/* Always mounted, so what blocks or frees the button is said when it changes. */}
        <Text id={whyId} role="status" className="inout-stage-why" color={hasButton ? "primary" : "secondary"}>
          {step.why}
        </Text>
        {children}
        {step.to ? (
          <Button
            size="lg"
            variant="primary"
            width="100%"
            label={step.to === "done" ? "Concluir tarefa" : `Avançar para ${STATUS_LABELS[step.to]}`}
            aria-describedby={step.why ? whyId : undefined}
            isDisabled={step.why !== null || isWaiting}
            isLoading={isAdvancing}
            onClick={onAdvance}
          />
        ) : null}
      </VStack>
    </Card>
  );
}
