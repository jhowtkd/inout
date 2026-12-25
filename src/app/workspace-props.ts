import { toAgentDayKey } from "@/agent/calendar";
import {
  getAgentAlertForTask,
  getCompanionSummary,
  getDirectorSummary,
  getLastAgentRun,
  getLastAgentSync,
  getLatestAgentRunRequest,
  getOverdueOverview,
  getResolvedAlerts,
  getTaskByCode,
  getTodayAgenda,
  getWorstOpenAlert,
  isDataError,
  listActivityTypes,
  listAgentAlerts,
  listClients,
  listOverdueTasks,
  listPriorityQueue,
  listTaskGroupLines,
  listTasksBehind,
  listWorkspaceTaskGroups,
  listWorkstreams,
} from "@/data";
import type {
  ActivityType,
  AgentAlertListItem,
  AgentAlertSeverity,
  AgentRun,
  AgentRunRequestWithRun,
  ClientSummary,
  CompanionSummary,
  DirectorOverdue,
  DirectorSummaryData,
  OverdueTask,
  PriorityItem,
  PriorityViewer,
  ResolvedAlerts,
  TaskGroupList,
  TaskLine,
  TaskStatusCounts,
  TodayAgenda,
  TodayOverview,
  WorkspaceTask,
  Workstream,
} from "@/data/types";
import { alertsNotice, todayNotice, type AgentNotice } from "./_components/workspace/agentNotice";
import type { TaskPanelData } from "./_components/workspace/TaskPanel";
import { FILTER_PARAMS, parseWorkspaceFilter, parseWorkspaceView, type WorkspaceFilter, type WorkspaceView } from "./workspace-filter";

/** The props the home page hands to the workspace, built from the address and the database. */
export interface WorkspaceProps {
  clients: ClientSummary[];
  tasks: WorkspaceTask[];
  /** Counts of the list by stage; left out, like its tasks, when Tarefas shows the groups. */
  statusCounts?: TaskStatusCounts;
  /** The open group of Tarefas and the count of all four; null when Tarefas is the list by stage. */
  taskGroupList: TaskGroupList | null;
  summary: CompanionSummary;
  activityTypes: ActivityType[];
  /** Every front, including archived ones (the client menu offers to unarchive them). */
  workstreams: Workstream[];
  /** Open agent alerts, critical first; the alerts view pages the other states on demand. */
  alerts: AgentAlertListItem[];
  /** The last resolved alerts, summed up for the alerts view. */
  resolvedAlerts: ResolvedAlerts;
  /** What the agent says in "Alertas"; null when no rule applies. */
  alertsNotice: AgentNotice | null;
  /** Accounts of the director summary: month spend through yesterday, budget and pace. */
  director: DirectorSummaryData;
  /** The day of the viewer, for "Hoje"; null without one. */
  agenda: TodayAgenda | null;
  /** What the agent says in "Hoje"; null when no rule applies. */
  todayNotice: AgentNotice | null;
  /** The list behind a number of "Hoje" (?lista=, ?dia=); null on any other list. */
  linesBehind: TaskLine[] | null;
  /** Late work by age and by client, for Diretoria and its lists, scoped to the viewer; null without one. */
  todayOverview: TodayOverview | null;
  /** Overdue block of Diretoria, scoped to the viewer like "Hoje"; null without one. */
  directorOverdue: DirectorOverdue | null;
  /** The overdue list asked for in the address (?atraso=); null on any other list. */
  overdueList: OverdueTask[] | null;
  /** Latest Meta Ads round, or null when the agent never ran. */
  agentRun: AgentRun | null;
  /** When `agentRun` was read, so the screen judges lateness against it and not the browser clock. */
  agentRunReadAt: Date;
  /** Latest "Verificar agora" request with the round that answered it, or null when nobody ever asked. */
  agentRunRequest: AgentRunRequestWithRun | null;
  /** Newest sync instant the agent recorded in its alerts, for the source line; null when none did. */
  agentSyncedAt: Date | null;
  /** Worst open alert severity per client, for the side navigation dots. */
  clientAlertSeverity: Partial<Record<string, AgentAlertSeverity>>;
  /** "Comece por aqui": the few items ranked first for whoever is looking; empty under a narrowing filter. */
  priorities: PriorityItem[];
  /** The effective filter: the client slug is kept only when that client is still listed. */
  filter: WorkspaceFilter;
  /** The client slug from the address, before the lookup erases it when the client left the list. */
  pageClientSlug: string | null;
  /** Active view requested in the address (?visao=hoje|tarefas|alertas|diretoria). */
  initialView: WorkspaceView;
  /** Task requested by the direct link (?tarefa=IN-123); null task means the code does not exist. */
  taskPanel: TaskPanelData | null;
}

const SEVERITY_RANK: Record<AgentAlertSeverity, number> = { critical: 0, warning: 1, info: 2 };

/** Worst open alert severity per client, used to color the sidebar status dots. */
export function buildClientAlertSeverity(
  alerts: readonly AgentAlertListItem[],
): Partial<Record<string, AgentAlertSeverity>> {
  const clientAlertSeverity: Partial<Record<string, AgentAlertSeverity>> = {};
  for (const alert of alerts) {
    if (alert.state !== "open" || !alert.clientId) continue;
    const current = clientAlertSeverity[alert.clientId];
    if (!current || SEVERITY_RANK[alert.severity] < SEVERITY_RANK[current]) {
      clientAlertSeverity[alert.clientId] = alert.severity;
    }
  }
  return clientAlertSeverity;
}

/**
 * Builds the workspace props for an address. When the address names a client that is no longer listed
 * (archived elsewhere), the task list keeps showing the unfiltered view, but the requested slug still travels
 * separately so the quick create bar knows the draft lost its destination instead of falling back to another
 * client.
 *
 * The priority queue depends on who is looking (an admin sees every client, anyone else their own tasks), so it
 * is only built when the viewer is given. It follows the selected client and is left out while a status, front
 * or search filter is on: the person is then looking for something specific, not asking where to start.
 *
 * `now` is the instant every day-dependent number refers to; a parameter so tests can fix it.
 */
export async function getWorkspaceProps(
  searchParams: Record<string, string | string[] | undefined>,
  viewer: PriorityViewer | null = null,
  now: Date = new Date(),
): Promise<WorkspaceProps> {
  const filter = parseWorkspaceFilter(searchParams);

  const clients = await listClients();
  const selectedClient = filter.clientSlug ? (clients.find((client) => client.slug === filter.clientSlug) ?? null) : null;

  const wantsPriorities = viewer !== null && selectedClient !== null && !filter.status && !filter.workstreamId && !filter.search;

  const taskCode = filter.taskCode;
  const taskPanelPromise: Promise<TaskPanelData | null> = taskCode
    ? getTaskByCode(taskCode)
        .then(async (task): Promise<TaskPanelData> => {
          // A task born from an alert carries the alert back, so the panel badge leads to it.
          const sourceAlert = task.source === "agent" ? await getAgentAlertForTask(task.id) : null;
          return { code: taskCode, task, ...(sourceAlert ? { sourceAlert } : {}) };
        })
        .catch((error: unknown) => {
          if (isDataError(error) && error.code === "not_found") return { code: taskCode, task: null };
          throw error;
        })
    : Promise.resolve(null);

  const taskFilter = {
    ...(selectedClient ? { clientId: selectedClient.id } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.workstreamId ? { workstreamId: filter.workstreamId } : {}),
    ...(filter.search ? { search: filter.search } : {}),
  };
  // The groups hold open work only, so the completed ones always come by stage.
  const isByStage = viewer === null || filter.byStage || filter.status === "done";
  const overviewPromise = viewer ? getOverdueOverview(viewer, now) : Promise.resolve(null);
  // A client the address asked for in a shape no slug has is a missing one too, not "every client".
  const askedClient = searchParams[FILTER_PARAMS.client];
  const rejectedClient =
    filter.overdue && !filter.clientSlug ? (Array.isArray(askedClient) ? askedClient[0] : askedClient)?.trim() : undefined;
  const [
    stageGroups,
    taskGroupList,
    summary,
    activityTypes,
    workstreams,
    alerts,
    director,
    agentRun,
    agentRunRequest,
    agentSyncedAt,
    priorities,
    taskPanel,
    overview,
    overdueList,
    agenda,
    worstAlert,
    linesBehind,
    resolvedAlerts,
  ] = await Promise.all([
      isByStage ? listWorkspaceTaskGroups(taskFilter) : null,
      isByStage ? null : listTaskGroupLines(viewer, { ...taskFilter, ...(filter.group ? { group: filter.group } : {}) }, now),
      // Only the open count and the first deadline warnings: the open tasks themselves stay on the server
      getCompanionSummary(now),
      listActivityTypes(),
      listWorkstreams(undefined, { includeArchived: true }),
      listAgentAlerts({ state: "open" }),
      getDirectorSummary(toAgentDayKey(now)),
      getLastAgentRun("meta_ads"),
      getLatestAgentRunRequest("meta_ads"),
      getLastAgentSync("meta_ads"),
      wantsPriorities ? listPriorityQueue(viewer, { clientId: selectedClient.id }, now) : [],
      taskPanelPromise,
      overviewPromise,
      // A client in the address that is gone (archived, unknown) must not widen the list to every client.
      viewer && filter.overdue && ((filter.clientSlug && !selectedClient) || rejectedClient)
        ? []
        : viewer && filter.overdue
        ? overviewPromise.then((overview) =>
            listOverdueTasks(
              viewer,
              {
                slice: filter.overdue!,
                ...(filter.holder ? { holder: filter.holder } : {}),
                ...(selectedClient ? { clientId: selectedClient.id } : {}),
                ...(filter.otherClients
                  ? { otherClients: true, namedClientIds: overview!.today.clients.map((row) => row.clientId) }
                  : {}),
              },
              now,
            ),
          )
        : null,
      viewer ? getTodayAgenda(viewer, now) : null,
      viewer ? getWorstOpenAlert(viewer) : null,
      viewer && filter.behind ? listTasksBehind(viewer, filter.behind, now) : null,
      getResolvedAlerts(),
    ]);

  const clientAlertSeverity = buildClientAlertSeverity(alerts);

  return {
    clients,
    tasks: stageGroups?.tasks ?? [],
    ...(stageGroups ? { statusCounts: stageGroups.statusCounts } : {}),
    taskGroupList,
    summary,
    activityTypes,
    workstreams,
    alerts,
    resolvedAlerts,
    alertsNotice: alertsNotice(alerts, toAgentDayKey(now)),
    director,
    todayOverview: overview?.today ?? null,
    directorOverdue: overview?.overdue ?? null,
    overdueList,
    agenda,
    todayNotice: todayNotice(worstAlert),
    linesBehind,
    agentRun,
    agentRunReadAt: new Date(),
    agentRunRequest,
    agentSyncedAt,
    clientAlertSeverity,
    priorities,
    // The overdue list keeps a client that is gone, so closing a task in it does not widen it to every client.
    filter: { ...filter, clientSlug: selectedClient?.slug ?? (filter.overdue ? filter.clientSlug : null) },
    pageClientSlug: filter.clientSlug ?? (rejectedClient || null),
    initialView: parseWorkspaceView(searchParams),
    taskPanel,
  };
}
