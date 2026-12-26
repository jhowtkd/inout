import { toAgentDayKey } from "@/agent/calendar";
import {
  getAgentAlertForTask,
  getClientPage,
  getClientsOverview,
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
  listTaskGroupLines,
  listTasksBehind,
  listWorkspaceTaskGroups,
  listWorkstreams,
} from "@/data";
import type {
  ActivityType,
  AgentAlertListItem,
  AgentRun,
  AgentRunRequestWithRun,
  ClientPage,
  ClientSummary,
  ClientsOverview,
  CompanionSummary,
  DirectorOverdue,
  DirectorSummaryData,
  OverdueTask,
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
import {
  alertsNotice,
  clientNotice,
  clientsNotice,
  directorNotice,
  taskNotice,
  todayNotice,
  type AgentNotice,
} from "./_components/workspace/agentNotice";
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
  /** The screen "Clientes" for the viewer; null without one. */
  clientsOverview: ClientsOverview | null;
  /** What the agent says in "Clientes"; null when no rule applies. */
  clientsNotice: AgentNotice | null;
  /** The page of the client in the address, or why there is none; null when the address needs neither. */
  clientPage: ClientPage | null;
  /** What the agent says in the page of a client; null when no rule applies. */
  clientNotice: AgentNotice | null;
  /** Accounts of the director summary: month spend through yesterday, budget and pace. */
  director: DirectorSummaryData;
  /** What the agent says in "Diretoria"; null when no rule applies. */
  directorNotice: AgentNotice | null;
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
  /** Title of the topic that cuts that list (?assunto=); null without one. */
  overdueTopicTitle: string | null;
  /** Latest Meta Ads round, or null when the agent never ran. */
  agentRun: AgentRun | null;
  /** When `agentRun` was read, so the screen judges lateness against it and not the browser clock. */
  agentRunReadAt: Date;
  /** Latest "Verificar agora" request with the round that answered it, or null when nobody ever asked. */
  agentRunRequest: AgentRunRequestWithRun | null;
  /** Newest sync instant the agent recorded in its alerts, for the source line; null when none did. */
  agentSyncedAt: Date | null;
  /** The filter of the address. Its client may be gone (archived, unknown): `clientPage` says so. */
  filter: WorkspaceFilter;
  /** The client the address asked for, even in a shape no client has. */
  pageClientSlug: string | null;
  /** Active view requested in the address (?visao=hoje|tarefas|clientes|alertas|diretoria, or ?cliente= alone). */
  initialView: WorkspaceView;
  /** Task requested by the direct link (?tarefa=IN-123); null task means the code does not exist. */
  taskPanel: TaskPanelData | null;
}

/** Title of the task with a code; null when there is none. */
async function titleOf(code: string): Promise<string | null> {
  try {
    return (await getTaskByCode(code)).title;
  } catch (error) {
    if (isDataError(error) && error.code === "not_found") return null;
    throw error;
  }
}

/**
 * Builds the workspace props for an address. When it names a client that is not listed (archived elsewhere, unknown),
 * no list falls back to every client: they come empty and `clientPage` says why. The requested slug still travels, so
 * the quick create bar knows the draft lost its destination instead of falling back to another client.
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

  const initialView = parseWorkspaceView(searchParams);
  // A client the address asked for in a shape no slug has is a missing one too, not "every client".
  const askedClient = searchParams[FILTER_PARAMS.client];
  const askedSlug = filter.clientSlug ?? ((Array.isArray(askedClient) ? askedClient[0] : askedClient)?.trim() || null);
  const isClientGone = askedSlug !== null && !selectedClient;
  const isOnClient = initialView === "client" || (initialView === "tasks" && isClientGone);

  const taskCode = filter.taskCode;
  const taskPanelPromise: Promise<TaskPanelData | null> = taskCode
    ? getTaskByCode(taskCode)
        .then(async (task): Promise<TaskPanelData> => {
          // A task born from an alert carries the alert back, so the panel badge leads to it.
          const sourceAlert = task.source === "agent" ? await getAgentAlertForTask(task.id) : null;
          return { code: taskCode, task, ...(sourceAlert ? { sourceAlert } : {}), notice: taskNotice(task, sourceAlert) };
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
  const hasNoList = initialView === "tasks" && isClientGone;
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
    taskPanel,
    overview,
    overdueList,
    overdueTopicTitle,
    agenda,
    worstAlert,
    linesBehind,
    resolvedAlerts,
    clientsOverview,
    clientPage,
  ] = await Promise.all([
      isByStage && !hasNoList ? listWorkspaceTaskGroups(taskFilter) : null,
      isByStage || hasNoList ? null : listTaskGroupLines(viewer, {
            ...taskFilter,
            ...(filter.group ? { group: filter.group } : {}),
            ...(filter.late ? { late: filter.late } : {}),
          }, now),
      // Only the open count and the first deadline warnings: the open tasks themselves stay on the server
      getCompanionSummary(now),
      listActivityTypes(),
      listWorkstreams(undefined, { includeArchived: true }),
      listAgentAlerts({ state: "open" }),
      getDirectorSummary(toAgentDayKey(now)),
      getLastAgentRun("meta_ads"),
      getLatestAgentRunRequest("meta_ads"),
      getLastAgentSync("meta_ads"),
      taskPanelPromise,
      overviewPromise,
      // A client in the address that is gone (archived, unknown) must not widen the list to every client.
      viewer && filter.overdue && isClientGone
        ? []
        : viewer && filter.overdue
        ? overviewPromise.then((overview) =>
            listOverdueTasks(
              viewer,
              {
                slice: filter.overdue!,
                ...(filter.holder ? { holder: filter.holder } : {}),
                ...(filter.topicCode ? { topicCode: filter.topicCode } : {}),
                ...(selectedClient ? { clientId: selectedClient.id } : {}),
                ...(filter.otherClients
                  ? { otherClients: true, namedClientIds: overview!.today.clients.map((row) => row.clientId) }
                  : {}),
              },
              now,
            ),
          )
        : null,
      filter.overdue && filter.topicCode ? titleOf(filter.topicCode) : null,
      viewer ? getTodayAgenda(viewer, now) : null,
      viewer ? getWorstOpenAlert(viewer) : null,
      viewer && filter.behind ? listTasksBehind(viewer, filter.behind, now) : null,
      getResolvedAlerts(),
      viewer ? getClientsOverview(viewer, now) : null,
      viewer && askedSlug && isOnClient ? getClientPage(viewer, askedSlug, now) : null,
    ]);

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
    clientsOverview,
    clientsNotice: clientsOverview && clientsNotice(clientsOverview),
    clientPage,
    clientNotice: clientPage && clientNotice(clientPage),
    director,
    directorNotice: directorNotice(director),
    todayOverview: overview?.today ?? null,
    directorOverdue: overview?.overdue ?? null,
    overdueList,
    overdueTopicTitle,
    agenda,
    todayNotice: todayNotice(worstAlert),
    linesBehind,
    agentRun,
    agentRunReadAt: new Date(),
    agentRunRequest,
    agentSyncedAt,
    filter,
    pageClientSlug: askedSlug,
    initialView,
    taskPanel,
  };
}
