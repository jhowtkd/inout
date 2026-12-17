// The single status transition table of the agency pipeline: which moves are allowed from each status,
// which phase each status belongs to, and the Portuguese wording of a refused move. Pure module (no database
// import), so the data layer and the interface share it; the server validates every change against it.
import { TASK_STATUSES } from "./enums";
import type { TaskStatus } from "./types";

/** The pipeline order, shared with the database enum: advancing means moving to the next entry. */
export const STATUS_ORDER: readonly TaskStatus[] = TASK_STATUSES;

/** Which team owns a status. Exported as data for the rule-based assignment of the next delivery. */
export type TaskPhase = "service" | "execution" | "review";

export const STATUS_PHASE: Record<TaskStatus, TaskPhase | null> = {
  not_started: "service",
  briefing: "service",
  todo: "execution",
  in_progress: "execution",
  internal_review: "review",
  client_review: "service",
  awaiting_client: "service",
  done: null,
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  not_started: "Não iniciado",
  briefing: "Briefing",
  todo: "A fazer",
  in_progress: "Fazendo",
  internal_review: "Aprovação interna",
  client_review: "Aprovação cliente",
  awaiting_client: "Aguardando cliente",
  done: "Concluído",
};

/** Open means anything but done; umbrella tasks are checked against their derived status. */
export function isOpenStatus(status: TaskStatus): boolean {
  return status !== "done";
}

/** The next status in the pipeline order, or null past the end. */
export function nextPipelineStatus(from: TaskStatus): TaskStatus | null {
  const next = STATUS_ORDER[STATUS_ORDER.indexOf(from) + 1];
  return next ?? null;
}

/** The previous status in the pipeline order, or null before the start. */
export function previousPipelineStatus(from: TaskStatus): TaskStatus | null {
  const index = STATUS_ORDER.indexOf(from);
  return index > 0 ? STATUS_ORDER[index - 1]! : null;
}

export interface TransitionContext {
  /** True when the task's activity type waives the internal review. */
  skipsInternalReview: boolean;
}

const DEFAULT_CONTEXT: TransitionContext = { skipsInternalReview: false };

/**
 * Every status reachable from `from`: the next step forward, plus the returns (an incomplete briefing goes
 * back, a rejected review goes back to execution, a client change request goes back to execution). A task
 * whose activity type waives the internal review may also jump from execution straight to client review.
 */
export function allowedTransitions(from: TaskStatus, context: TransitionContext = DEFAULT_CONTEXT): TaskStatus[] {
  const next: TaskStatus[] = [];
  const forward = nextPipelineStatus(from);
  if (forward) next.push(forward);
  if (from === "in_progress" && context.skipsInternalReview) next.push("client_review");
  if (from === "todo") next.push("briefing");
  if (from === "internal_review" || from === "client_review" || from === "awaiting_client") next.push("todo");
  return next;
}

export function canTransition(
  from: TaskStatus,
  to: TaskStatus,
  context: TransitionContext = DEFAULT_CONTEXT,
): boolean {
  return allowedTransitions(from, context).includes(to);
}

/**
 * Why a move was refused: where it started, where it tried to go, and which step is allowed next. The
 * message names only the forward step, which is the single "next step" of the pipeline.
 */
export function transitionErrorMessage(from: TaskStatus, to: TaskStatus): string {
  const fromLabel = TASK_STATUS_LABELS[from];
  const toLabel = TASK_STATUS_LABELS[to];
  const forward = nextPipelineStatus(from);
  if (!forward) {
    return `Não é possível mover de ${fromLabel} para ${toLabel}: a tarefa já está concluída.`;
  }
  return `Não é possível mover de ${fromLabel} para ${toLabel}. O próximo passo permitido é ${TASK_STATUS_LABELS[forward]}.`;
}
