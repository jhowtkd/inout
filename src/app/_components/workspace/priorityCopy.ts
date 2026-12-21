// Interface wording (pt-BR) for the priority queue. Presentation only: the score and the order come from the
// data layer (src/data/priorities.ts); this file only says, in words, why each item is there.
import type { PriorityItem, PriorityReason } from "@/data/types";
import { formatDay } from "./dates";

const REASON_LABELS: Record<Exclude<PriorityReason, "overdue" | "alert_without_task">, string> = {
  due_today: "Vence hoje",
  urgent: "Urgente",
  high: "Prioridade alta",
  client_critical_alert: "Cliente com alerta crítico",
  client_warning_alert: "Cliente com alerta de atenção",
  from_agent: "Criada pelo agente",
  awaiting_client: "Aguardando o cliente",
};

/** The reasons of an item as short phrases, in the order the data layer listed them. */
export function priorityReasonLabels(item: PriorityItem, today: string): string[] {
  return item.reasons.map((reason) => {
    // The server decided it is late (São Paulo day); the date only says since when
    if (reason === "overdue") {
      return item.kind === "task" && item.task.dueAt
        ? `Atrasada desde ${formatDay(item.task.dueAt, today)}`
        : "Atrasada";
    }
    if (reason === "alert_without_task") {
      return item.kind === "alert" && item.alert.severity === "critical"
        ? "Alerta crítico ainda sem tarefa"
        : "Alerta ainda sem tarefa";
    }
    return REASON_LABELS[reason];
  });
}

/** The reasons alone, as one line: "Atrasada desde 17 de dez. · Urgente". */
export function priorityReasons(item: PriorityItem, today: string): string {
  return priorityReasonLabels(item, today).join(" · ");
}

/** Where the item belongs and why it is in the queue: "Cliente · motivo · motivo". */
export function priorityWhy(item: PriorityItem, today: string): string {
  const owner = item.kind === "task" ? item.task.clientName : (item.alert.clientName ?? "Agente");
  // A child is found in the list under its top-level task
  const under = item.kind === "task" && item.task.rootCode ? `em ${item.task.rootCode}` : null;
  return [owner, under, ...priorityReasonLabels(item, today)].filter(Boolean).join(" · ");
}

/**
 * The highlighted first item's context line: client, code (and the task it sits under, when it is a
 * child) and deadline. An alert shows its owner and that it came from the agent.
 */
export function priorityContext(item: PriorityItem, today: string): string {
  if (item.kind === "alert") {
    return [item.alert.clientName ?? "Agente", "Aviso do agente"].join(" · ");
  }
  const task = item.task;
  const code = task.rootCode ? `${task.code} em ${task.rootCode}` : task.code;
  const due = task.dueAt ? `Prazo ${formatDay(task.dueAt, today)}` : "Sem prazo";
  return [task.clientName, code, due].join(" · ");
}

/** Red for what is already failing (late, or a critical alert on the client), amber for the rest. */
export function priorityTone(item: PriorityItem): "error" | "warning" {
  if (item.kind === "alert") return item.alert.severity === "critical" ? "error" : "warning";
  return item.reasons.includes("overdue") || item.reasons.includes("client_critical_alert") ? "error" : "warning";
}

export function priorityToneLabel(item: PriorityItem): string {
  return priorityTone(item) === "error" ? "Precisa de você agora" : "Pede atenção";
}
