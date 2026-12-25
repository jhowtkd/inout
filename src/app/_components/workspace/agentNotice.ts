// What the agent says beside a screen: one fixed rule per screen, decided on the server from what is in the database.
// Nothing here reaches OpenAI, spends quota or reads the text of a task. Each redesigned screen adds its rule here.
import type { WorstAlert } from "@/data/types";

/** One message with at most one action. */
export interface AgentNotice {
  text: string;
  action: { label: string; view: "alerts" };
}

/** "Hoje": the most severe open alert the person answers for. */
export function todayNotice(alert: WorstAlert | null): AgentNotice | null {
  if (!alert) return null;
  // Most titles already name the account; the client is what tells two of them apart.
  const about = alert.clientName && !alert.title.includes(alert.clientName) ? `${alert.clientName}: ` : "";
  return { text: `${about}${alert.title}`, action: { label: "Ver alertas", view: "alerts" } };
}
