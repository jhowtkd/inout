// What the agent says beside a screen: one fixed rule per screen, decided on the server from what is in the database.
// Nothing here reaches OpenAI, spends quota or reads the text of a task. Each redesigned screen adds its rule here.
import type { AgentAlertListItem, WorstAlert } from "@/data/types";
import { formatDayKeyPlain, toDayKey } from "./dates";

/** One message with at most one action. */
export interface AgentNotice {
  text: string;
  action?: { label: string; view: "alerts" };
}

/** "Hoje": the most severe open alert the person answers for. */
export function todayNotice(alert: WorstAlert | null): AgentNotice | null {
  if (!alert) return null;
  // Most titles already name the account; the client is what tells two of them apart.
  const about = alert.clientName && !alert.title.includes(alert.clientName) ? `${alert.clientName}: ` : "";
  return { text: `${about}${alert.title}`, action: { label: "Ver alertas", view: "alerts" } };
}

/** The most alerts that share a value, when at least two do; the first ones of the list win a tie. */
function largestGroup(alerts: readonly AgentAlertListItem[], keyOf: (alert: AgentAlertListItem) => string | null) {
  const groups = new Map<string, AgentAlertListItem[]>();
  for (const alert of alerts) {
    const key = keyOf(alert);
    if (key) groups.set(key, [...(groups.get(key) ?? []), alert]);
  }
  const [largest] = [...groups.values()].sort((a, b) => b.length - a.length);
  return largest && largest.length > 1 ? largest : null;
}

/** "Alertas": the client that open alerts have in common or, without one, the day they started. */
export function alertsNotice(alerts: readonly AgentAlertListItem[], today: string): AgentNotice | null {
  const sameClient = largestGroup(alerts, (alert) => alert.clientId);
  const group = sameClient ?? largestGroup(alerts, (alert) => toDayKey(alert.createdAt));
  if (!group) return null;
  const which =
    group.length < alerts.length ? `${group.length} dos ${alerts.length}` : `Os ${group.length === 2 ? "dois" : group.length}`;
  const what = sameClient
    ? `são do mesmo cliente, ${group[0].clientName}`
    : `começaram no mesmo dia, ${formatDayKeyPlain(toDayKey(group[0].createdAt), today)}`;
  return { text: `${which} alertas abertos ${what}. Vale conferir se a causa é a mesma.` };
}
