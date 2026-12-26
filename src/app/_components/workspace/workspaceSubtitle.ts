import type { WorkspaceFilter } from "@/app/workspace-filter";
import {
  OPEN_TASK_STATUSES,
  TASK_STATUSES,
  type ClientSummary,
  type CompanionSummary,
  type TaskStatus,
  type WorkspaceTask,
} from "@/data/types";
import { CHANNEL_LABELS, HEALTH_LABELS, STATUS_LABELS, formatCount, formatSla } from "./labels";

function openScope(root: number, all: number | undefined): string {
  if (all !== undefined && all !== root) {
    return `${formatCount(root)} ${root === 1 ? "principal aberta" : "principais abertas"} (${formatCount(all)} com filhas)`;
  }
  return `${formatCount(root)} ${root === 1 ? "aberta" : "abertas"}`;
}

function tallyByStatus(
  statusCounts: Partial<Record<TaskStatus, number>> | undefined,
  tasks: readonly WorkspaceTask[],
): Record<TaskStatus, number> {
  const counts = Object.fromEntries(TASK_STATUSES.map((status) => [status, 0])) as Record<TaskStatus, number>;
  if (statusCounts) {
    for (const status of TASK_STATUSES) counts[status] = statusCounts[status] ?? 0;
    return counts;
  }
  for (const task of tasks) {
    const status = task.derivedStatus ?? task.status;
    counts[status] += 1;
  }
  return counts;
}

/** Channel, health and SLA of a client, for the line under its name. */
export function clientFacts(client: ClientSummary): string[] {
  return [
    CHANNEL_LABELS[client.channel],
    HEALTH_LABELS[client.healthStatus],
    client.slaTargetMinutes ? `SLA de ${formatSla(client.slaTargetMinutes)}` : null,
  ].filter((value): value is string => Boolean(value));
}

/** Header subtitle of every screen but "Hoje" (todayCopy.ts), Clientes (clientsCopy.ts), Alertas (alertPhrases.ts), Diretoria (directorCopy.ts) and the groups of Tarefas, aligned to the active view and task filters. */
export function formatWorkspaceSubtitle({
  selectedClient,
  filter,
  statusCounts,
  tasks,
  summary,
  openAlertCount,
}: {
  selectedClient: ClientSummary | null;
  filter: WorkspaceFilter;
  statusCounts?: Partial<Record<TaskStatus, number>>;
  tasks: readonly WorkspaceTask[];
  /** Null when the open tasks could not be counted. */
  summary: CompanionSummary | null;
  /** Null when the alerts could not be read. */
  openAlertCount: number | null;
}): string {
  const clientPrefix = selectedClient ? clientFacts(selectedClient) : [];

  const counts = tallyByStatus(statusCounts, tasks);
  const totalMatching = TASK_STATUSES.reduce((sum, status) => sum + counts[status], 0);
  const openMatching = OPEN_TASK_STATUSES.reduce((sum, status) => sum + counts[status], 0);
  const doneMatching = counts.done;

  let parts: string[];
  if (filter.workstreamId || filter.search) {
    const statusSuffix = filter.status ? ` em ${STATUS_LABELS[filter.status]}` : "";
    parts = [
      `${formatCount(totalMatching)} ${totalMatching === 1 ? "tarefa encontrada" : "tarefas encontradas"}${statusSuffix}`,
    ];
  } else if (filter.status === "done") {
    parts = [`${formatCount(doneMatching)} ${doneMatching === 1 ? "concluída" : "concluídas"}`];
  } else if (filter.status !== null) {
    parts = [`${formatCount(totalMatching)} em ${STATUS_LABELS[filter.status]}`];
  } else if (selectedClient) {
    const rootOpen = selectedClient.openRootTaskCount ?? (statusCounts ? openMatching : selectedClient.openTaskCount);
    parts = [openScope(rootOpen, selectedClient.openTaskCount)];
  } else {
    parts = [
      summary
        ? openScope(summary.openRootTaskCount ?? (statusCounts ? openMatching : summary.openTaskCount), summary.openTaskCount)
        : "total de abertas não carregado",
      openAlertCount === null
        ? "alertas não carregados"
        : `${formatCount(openAlertCount)} ${openAlertCount === 1 ? "alerta" : "alertas"} em mídia paga`,
    ];
  }

  return [...clientPrefix, ...parts].join(" · ");
}
