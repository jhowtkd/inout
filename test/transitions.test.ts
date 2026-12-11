import { describe, expect, it } from "vitest";
import {
  allowedTransitions,
  canTransition,
  isOpenStatus,
  nextPipelineStatus,
  previousPipelineStatus,
  STATUS_ORDER,
  STATUS_PHASE,
  TASK_STATUS_LABELS,
  transitionErrorMessage,
  type TaskPhase,
} from "@/data/transitions";
import { TASK_STATUSES, type TaskStatus } from "@/data/types";

describe("status pipeline", () => {
  it("orders the eight statuses from not started to done", () => {
    expect(STATUS_ORDER).toEqual(TASK_STATUSES);
    expect(TASK_STATUS_LABELS).toEqual({
      not_started: "Não iniciado",
      briefing: "Briefing",
      todo: "A fazer",
      in_progress: "Fazendo",
      internal_review: "Aprovação interna",
      client_review: "Aprovação cliente",
      awaiting_client: "Aguardando cliente",
      done: "Concluído",
    });
  });

  it("phases every status but done", () => {
    const phases: Record<TaskStatus, TaskPhase | null> = {
      not_started: "service",
      briefing: "service",
      todo: "execution",
      in_progress: "execution",
      internal_review: "review",
      client_review: "service",
      awaiting_client: "service",
      done: null,
    };
    expect(STATUS_PHASE).toEqual(phases);
  });

  it("walks one step forward and back", () => {
    expect(STATUS_ORDER.map(nextPipelineStatus)).toEqual([
      "briefing",
      "todo",
      "in_progress",
      "internal_review",
      "client_review",
      "awaiting_client",
      "done",
      null,
    ]);
    expect(STATUS_ORDER.map(previousPipelineStatus)).toEqual([
      null,
      "not_started",
      "briefing",
      "todo",
      "in_progress",
      "internal_review",
      "client_review",
      "awaiting_client",
    ]);
  });

  it("counts everything but done as open", () => {
    expect(STATUS_ORDER.map(isOpenStatus)).toEqual([true, true, true, true, true, true, true, false]);
  });
});

describe("allowedTransitions", () => {
  it("advances one step from every status but done", () => {
    for (const from of STATUS_ORDER.slice(0, -1)) {
      const next = nextPipelineStatus(from)!;
      expect(canTransition(from, next), `${from} -> ${next}`).toBe(true);
      expect(allowedTransitions(from)).toContain(next);
    }
    expect(allowedTransitions("done")).toEqual([]);
  });

  it("returns an incomplete briefing, a rejected review and a client change request to execution", () => {
    expect(allowedTransitions("todo")).toEqual(["in_progress", "briefing"]);
    expect(allowedTransitions("internal_review")).toEqual(["client_review", "todo"]);
    expect(allowedTransitions("client_review")).toEqual(["awaiting_client", "todo"]);
    expect(allowedTransitions("awaiting_client")).toEqual(["done", "todo"]);
  });

  it("jumps from execution to client review only when the type waives the internal review", () => {
    expect(allowedTransitions("in_progress")).toEqual(["internal_review"]);
    expect(allowedTransitions("in_progress", { skipsInternalReview: true })).toEqual([
      "internal_review",
      "client_review",
    ]);
    expect(canTransition("in_progress", "client_review", { skipsInternalReview: true })).toBe(true);
    expect(canTransition("in_progress", "client_review")).toBe(false);
  });

  it("refuses every other move", () => {
    const forbidden: Array<[TaskStatus, TaskStatus]> = [
      ["not_started", "todo"],
      ["not_started", "done"],
      ["briefing", "done"],
      ["todo", "done"],
      ["todo", "internal_review"],
      ["in_progress", "todo"],
      ["in_progress", "done"],
      ["internal_review", "done"],
      ["internal_review", "briefing"],
      ["client_review", "done"],
      ["client_review", "briefing"],
      ["awaiting_client", "client_review"],
      ["done", "awaiting_client"],
      ["done", "todo"],
    ];
    for (const [from, to] of forbidden) {
      expect(canTransition(from, to, { skipsInternalReview: true }), `${from} -> ${to}`).toBe(false);
    }
  });

  it("explains a refused move with the allowed next step", () => {
    expect(transitionErrorMessage("todo", "done")).toBe(
      "Não é possível mover de A fazer para Concluído. O próximo passo permitido é Fazendo.",
    );
    expect(transitionErrorMessage("not_started", "done")).toBe(
      "Não é possível mover de Não iniciado para Concluído. O próximo passo permitido é Briefing.",
    );
    expect(transitionErrorMessage("done", "todo")).toBe(
      "Não é possível mover de Concluído para A fazer: a tarefa já está concluída.",
    );
  });
});
