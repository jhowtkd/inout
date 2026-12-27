// What the agent says beside a screen: one fixed rule per screen, decided on the server from what is in the database.
// Nothing here reaches OpenAI, spends quota or reads the text of a task. Each redesigned screen adds its rule here.
import { rankClientsBySpend } from "@/data/director-spend";
import type { AgentAlertListItem, ClientPage, ClientsOverview, DirectorSummaryData, TaskWithDetails, WorstAlert } from "@/data/types";
import { formatDayKeyPlain, toDayKey } from "./dates";
import { monthName, roundMoney } from "./directorCopy";
import { formatCount, plural } from "./labels";

/** One message with at most one action. */
export interface AgentNotice {
  text: string;
  /**
   * A screen to open, with the alert the message talks about (`alertId`); "director" is already there, so it leads to
   * the accounts without a budget.
   */
  action?: { label: string; view: "alerts" | "director" | "topics" | "chase" | "formal"; alertId?: string; clientSlug?: string };
}

/** Keep the destination tied to the same snapshot as the notice, including when the catalog fails. */
export function withChase(notice: AgentNotice | null, clientSlug?: string): AgentNotice | null {
  return notice && clientSlug
    ? { ...notice, action: { label: "Preparar cobrança", view: "chase", clientSlug } }
    : notice;
}

/** "Hoje": the most severe open alert the person answers for. */
export function todayNotice(alert: WorstAlert | null | "failed"): AgentNotice | null {
  if (alert === "failed") return { text: "Os alertas não carregaram. Atualize a página." };
  if (!alert) return null;
  // Most titles already name the account; the client is what tells two of them apart.
  const about = alert.clientName && !alert.title.includes(alert.clientName) ? `${alert.clientName}: ` : "";
  return { text: `${about}${alert.title}`, action: { label: "Ver alertas", view: "alerts", alertId: alert.id } };
}

/** The open task: what stops it or, when nothing does, where it came from. */
export function taskNotice(
  task: Pick<TaskWithDetails, "status" | "activityTypeId" | "lastChase"> & Partial<Pick<TaskWithDetails, "updatedAt">>,
  sourceAlert: Pick<AgentAlertListItem, "title"> | null | "failed",
): AgentNotice | null {
  if (task.status === "briefing" && task.activityTypeId === null) {
    return { text: "Falta o tipo de atividade para a tarefa avançar. Ele define o caminho dela." };
  }
  if (!sourceAlert) {
    return task.lastChase && task.updatedAt && task.updatedAt <= task.lastChase.at
      ? { text: "Tarefa já cobrada e sem mudança desde então." }
      : null;
  }
  if (sourceAlert === "failed") {
    return { text: "Esta tarefa veio de um alerta que não carregou. Atualize a página." };
  }
  return { text: `Esta tarefa veio de um alerta: ${sourceAlert.title}.`, action: { label: "Ver o alerta", view: "alerts" } };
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

const listFormat = new Intl.ListFormat("pt-BR");

/** "Clientes": how much of the late work that waits on an answer sits with the clients that hold most of it. */
export function clientsNotice({ mostWaiting, waitingTasks }: ClientsOverview): AgentNotice | null {
  if (mostWaiting.length === 0) return null;
  const names = listFormat.format(mostWaiting.map(({ clientName }) => clientName));
  const held = mostWaiting.reduce((sum, { taskCount }) => sum + taskCount, 0);
  const verb = mostWaiting.length === 1 ? "tem" : "somam";
  if (held < waitingTasks) {
    return { text: `${names} ${verb} ${formatCount(held)} das ${formatCount(waitingTasks)} tarefas atrasadas que esperam resposta.` };
  }
  const tasks = plural(held, "tarefa atrasada que espera resposta", "tarefas atrasadas que esperam resposta");
  return { text: `${names} ${verb} ${tasks}. ${mostWaiting.length === 1 ? "É o único cliente" : "São os únicos clientes"} nessa situação.` };
}

/** "Diretoria": the client that spends most among the ones with an account without a budget. */
export function directorNotice({ accounts, month }: DirectorSummaryData): AgentNotice | null {
  const ranked = rankClientsBySpend(accounts);
  const client = ranked.find(({ spendCents, accountsWithoutBudget }) => spendCents && accountsWithoutBudget > 0);
  if (!client) return null;
  const spent = roundMoney(client.spendCents!);
  const lacks = client.accountsWithoutBudget === client.accountCount ? "está sem verba definida" : "tem conta sem verba definida";
  return {
    text:
      client === ranked[0]
        ? `${client.clientName} tem o maior gasto de ${monthName(month)}, ${spent}, e ${lacks}.`
        : `Entre os clientes com conta sem verba, ${client.clientName} é o que mais gastou em ${monthName(month)}: ${spent}.`,
    action: { label: "Definir verbas", view: "director" },
  };
}

/** The page of a client: the topic that has been waiting on the client for the longest, by the date and never the text. */
export function clientNotice(page: ClientPage): AgentNotice | null {
  if (page.state !== "active" || !page.oldestTopic) return null;
  const { title, oldestDue } = page.oldestTopic;
  const since = formatDayKeyPlain(toDayKey(oldestDue), page.today);
  const rank = page.topicCount === 1 ? "é o único assunto parado com o cliente" : "é o assunto parado há mais tempo";
  return { text: `${title} ${rank}: espera resposta desde ${since}.` };
}
