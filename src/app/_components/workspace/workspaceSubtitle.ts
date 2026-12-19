import type { WorkspaceFilter } from "@/app/workspace-filter";
import {
  OPEN_TASK_STATUSES,
  TASK_STATUSES,
  type ClientSummary,
  type CompanionSummary,
  type TaskStatus,
  type WorkspaceTask,
} from "@/data/types";
import type { NavView } from "./AppSideNav";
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

/** Header subtitle of the work area, aligned to the active navigation view and task filters. */
export function formatWorkspaceSubtitle({
  navView,
  selectedClient,
  filter,
  statusCounts,
  tasks,
  summary,
  openAlertCount,
  isAgencyWide = false,
}: {
  navView: NavView;
  selectedClient: ClientSummary | null;
  filter: WorkspaceFilter;
  statusCounts?: Partial<Record<TaskStatus, number>>;
  tasks: readonly WorkspaceTask[];
  summary: CompanionSummary;
  openAlertCount: number;
  /** Whose numbers the "Hoje" view shows: the agency's (admin) or the viewer's own. */
  isAgencyWide?: boolean;
}): string {
  if (navView === "today") {
    return `${isAgencyWide ? "Agência toda" : "Suas tarefas"} · números calculados agora, sem IA`;
  }
  if (navView === "director") {
    return "Consolidado por cliente · inclui tarefas principais, entregas e etapas";
  }
  if (navView === "alerts") {
    return openAlertCount === 0
      ? "Nenhum alerta aberto em mídia paga"
      : `${formatCount(openAlertCount)} ${openAlertCount === 1 ? "alerta aberto" : "alertas abertos"} em mídia paga`;
  }

  const clientPrefix = selectedClient
    ? [
        CHANNEL_LABELS[selectedClient.channel],
        HEALTH_LABELS[selectedClient.healthStatus],
        selectedClient.slaTargetMinutes ? `SLA de ${formatSla(selectedClient.slaTargetMinutes)}` : null,
      ].filter((value): value is string => Boolean(value))
    : [];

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
    const rootOpen = summary.openRootTaskCount ?? (statusCounts ? openMatching : summary.openTaskCount);
    parts = [
      openScope(rootOpen, summary.openTaskCount),
      `${formatCount(openAlertCount)} ${openAlertCount === 1 ? "alerta" : "alertas"} em mídia paga`,
    ];
  }

  return [...clientPrefix, ...parts].join(" · ");
}
