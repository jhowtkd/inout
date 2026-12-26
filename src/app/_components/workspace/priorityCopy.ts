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
