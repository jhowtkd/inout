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
  getTopicChases,
  getTaskChases,
  listCollectionTopics,
  listOverdueTasks,
  type OverdueListFilter,
  listPeople,
  listTaskGroupLines,
  listTasksBehind,
  listWorkspaceTaskGroups,
  listWorkstreams,
} from "@/data";
import type {
  ActivityType,
  AgentAlertListItem,
  AgentRunRequestWithRun,
  ClientPage,
  CollectionTopic,
  ClientSummary,
  ClientsOverview,
  CompanionSummary,
  DirectorOverdue,
  DirectorSummaryData,
  OverdueTask,
  Person,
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
import type { AgentRunRead } from "./_components/workspace/quietState";
import type { TaskPanelData } from "./_components/workspace/TaskPanel";
import {
  FILTER_PARAMS,
  opensPlainList,
  parseWorkspaceFilter,
  parseWorkspaceView,
  type WorkspaceFilter,
  type WorkspaceView,
} from "./workspace-filter";
import { partReader, type WorkspacePart } from "./workspace-parts";

/** The props the home page hands to the workspace, built from the address and the database. */
export interface WorkspaceProps {
  /** The parts that could not be read (#167). Their props come empty, and the screen says so instead of showing them. */
  failedParts: WorkspacePart[];
  clients: ClientSummary[];
  tasks: WorkspaceTask[];
  /** Counts of the list by stage; left out, like its tasks, when Tarefas shows the groups. */
  statusCounts?: TaskStatusCounts;
  /** The open group of Tarefas and the count of all four; null when Tarefas is the list by stage. */
  taskGroupList: TaskGroupList | null;
  /** Open tasks of the whole agency; null when they could not be counted. */
  summary: CompanionSummary | null;
  activityTypes: ActivityType[];
  /** Every front, including archived ones (the client menu offers to unarchive them). */
  workstreams: Workstream[];
  /** Open agent alerts, critical first; the alerts view pages the other states on demand. */
  alerts: AgentAlertListItem[];
  /** The last resolved alerts, summed up for the alerts view; null when they could not be read. */
  resolvedAlerts: ResolvedAlerts | null;
  /** What the agent says in "Alertas"; null when no rule applies. */
  alertsNotice: AgentNotice | null;
  /** The screen "Clientes" for the viewer; null without one. */
  clientsOverview: ClientsOverview | null;
  /** What the agent says in "Clientes"; null when no rule applies. */
  clientsNotice: AgentNotice | null;
  /** The page of the client in the address, or why there is none; null when the address needs neither. */
  clientPage: ClientPage | null;
  topics: CollectionTopic[] | null;
  /** What the agent says in the page of a client; null when no rule applies. */
  clientNotice: AgentNotice | null;
  /** Accounts of the director summary: month spend through yesterday, budget and pace; null when they could not be read. */
  director: DirectorSummaryData | null;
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
  overduePage?: { filter: OverdueListFilter; total: number };
  /** Title of the topic that cuts that list (?assunto=); null without one. */
  overdueTopicTitle: string | null;
  /** Latest Meta Ads round, null when the agent never ran, or "failed" when that could not be read. */
  agentRun: AgentRunRead;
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
  /** Who may be responsible for the open task; empty without one, and when they could not be read. */
  people: Person[];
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
 * Each part of the page is read on its own (#167): one that fails is named in `failedParts` and leaves the others whole.
 *
 * `now` is the instant every day-dependent number refers to; a parameter so tests can fix it.
 */
export async function getWorkspaceProps(
  searchParams: Record<string, string | string[] | undefined>,
  viewer: PriorityViewer | null = null,
  now: Date = new Date(),
): Promise<WorkspaceProps> {
  const filter = parseWorkspaceFilter(searchParams);

  const { read, failed } = partReader();

  // What a task is made with. Without it there is no way to edit a task, nor to tell which client the address names.
  const catalog = await read(
    "catalog",
    Promise.all([listClients(), listActivityTypes(), listWorkstreams(undefined, { includeArchived: true })]),
  );
  const [clients, activityTypes, workstreams] = catalog ?? [[], [], []];
  const selectedClient = filter.clientSlug ? (clients.find((client) => client.slug === filter.clientSlug) ?? null) : null;

  // Never narrow the list by a front that the filter picker can no longer show.
  if (catalog && filter.workstreamId && !workstreams.some((front) =>
    front.id === filter.workstreamId && !front.archivedAt && (!selectedClient || front.clientId === selectedClient.id)
  )) filter.workstreamId = null;

  const initialView = parseWorkspaceView(searchParams);
  // A client the address asked for in a shape no slug has is a missing one too, not "every client".
  const askedClient = searchParams[FILTER_PARAMS.client];
  const askedSlug = filter.clientSlug ?? ((Array.isArray(askedClient) ? askedClient[0] : askedClient)?.trim() || null);
  const isClientGone = catalog !== null && askedSlug !== null && !selectedClient;
  const needsTopics = initialView === "topics" || initialView === "chase";
  const isOnClient = initialView === "client" || ((initialView === "tasks" || needsTopics) && isClientGone);

  const readTask = async (code: string): Promise<TaskPanelData> => {
    try {
      const task = await getTaskByCode(code);
      const chase = (await read("taskChase", getTaskChases([task.id], now)))?.[0];
      task.lastChase = chase?.last ? { at: chase.last.at, by: chase.last.author?.name || chase.last.author?.email || "usuário removido" } : null;
      // A task born from an alert carries the alert back, so the panel badge leads to it.
      const sourceAlert = task.source === "agent" ? await read("taskAlert", getAgentAlertForTask(task.id)) : null;
      return {
        code,
        task,
        ...(sourceAlert ? { sourceAlert } : {}),
        notice: taskNotice(task, failed.has("taskAlert") ? "failed" : sourceAlert),
      };
    } catch (error) {
      if (isDataError(error) && error.code === "not_found") return { code, task: null };
      throw error;
    }
  };

  const taskFilter = {
    ...(selectedClient ? { clientId: selectedClient.id } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.workstreamId ? { workstreamId: filter.workstreamId } : {}),
    ...(filter.search ? { search: filter.search } : {}),
  };
  // The groups hold open work only, so the completed ones always come by stage.
  const isByStage = viewer === null || filter.byStage || filter.status === "done";
  const hasNoList = initialView === "tasks" && isClientGone;
  const overdueFilter: OverdueListFilter | null = filter.overdue
    ? {
        slice: filter.overdue,
        ...(filter.holder ? { holder: filter.holder } : {}),
        ...(filter.topicCode ? { topicCode: filter.topicCode } : {}),
        ...(selectedClient ? { clientId: selectedClient.id } : {}),
        ...(filter.otherClients ? { otherClients: true } : {}),
      }
    : filter.behind?.group === "overdue" ? { slice: "todas", holder: "agency", except: filter.behind.except } : null;
  const overviewPromise = viewer ? getOverdueOverview(viewer, now) : Promise.resolve(null);
  const readOverdue = async () => {
    if (!viewer || !overdueFilter || isClientGone) return null;
    const named = overdueFilter.otherClients ? (await overviewPromise)!.today.clients.map((row) => row.clientId) : undefined;
    return listOverdueTasks(viewer, overdueFilter, now, named);
  };
  const readTasks = async () => {
    const [stageGroups, taskGroupList, overdueList, overdueTopicTitle, linesBehind] = await Promise.all([
      isByStage && !hasNoList ? listWorkspaceTaskGroups(taskFilter) : null,
      isByStage || hasNoList
        ? null
        : listTaskGroupLines(
            viewer,
            {
              ...taskFilter,
              ...(filter.group ? { group: filter.group } : {}),
              ...(filter.late ? { late: filter.late } : {}),
            },
            now,
          ),
      readOverdue(),
      filter.overdue && filter.topicCode ? titleOf(filter.topicCode) : null,
      viewer && filter.behind && !overdueFilter ? listTasksBehind(viewer, filter.behind, now) : null,
    ]);
    return { stageGroups, taskGroupList, overdueList, overdueTopicTitle, linesBehind };
  };
  // Without the clients, a list of one of them would come out as the list of everyone.
  const canListTasks = catalog !== null || (askedSlug === null && opensPlainList(filter));
  if (!canListTasks) failed.add("tasks");

  async function loadTopics(person: PriorityViewer, clientId: string) {
    const rows = await listCollectionTopics(person, "most_tasks", now, { clientId, withItems: initialView === "chase" });
    if (!rows.length) return rows;
    const statuses = await read("topicChases", getTopicChases(rows.map(({ id }) => id), now));
    if (!statuses) return rows;
    return rows.map((row, index) => {
      const { chasedToday, last } = statuses[index];
      return chasedToday ? { ...row, chasedByToday: last?.author?.name || last?.author?.email || "usuário removido" } : row;
    });
  }

  const [lists, summary, alerts, director, agent, taskPanel, people, overview, agenda, worstAlert, resolvedAlerts, clientsOverview, clientPage, topics] =
    await Promise.all([
      canListTasks ? read("tasks", readTasks()) : null,
      // Only the open count and the first deadline warnings: the open tasks themselves stay on the server
      read("summary", getCompanionSummary(now)),
      read("alerts", listAgentAlerts({ state: "open" })),
      read("director", getDirectorSummary(toAgentDayKey(now))),
      read("agent", Promise.all([getLastAgentRun("meta_ads"), getLatestAgentRunRequest("meta_ads"), getLastAgentSync("meta_ads")])),
      filter.taskCode && catalog ? read("task", readTask(filter.taskCode)) : null,
      filter.taskCode ? read("people", listPeople()) : null,
      read("overdue", overviewPromise),
      viewer ? read("today", getTodayAgenda(viewer, now)) : null,
      viewer ? read("todayNotice", getWorstOpenAlert(viewer)) : null,
      read("resolvedAlerts", getResolvedAlerts()),
      viewer ? read("clients", getClientsOverview(viewer, now)) : null,
      viewer && askedSlug && isOnClient ? read("client", getClientPage(viewer, askedSlug, now)) : null,
      viewer && needsTopics && selectedClient
        ? read("topics", loadTopics(viewer, selectedClient.id))
        : null,
    ]);
  const [agentRun, agentRunRequest, agentSyncedAt] = agent ?? ["failed" as const, null, null];

  return {
    failedParts: [...failed],
    clients,
    tasks: lists?.stageGroups?.tasks ?? [],
    ...(lists?.stageGroups ? { statusCounts: lists.stageGroups.statusCounts } : {}),
    taskGroupList: lists?.taskGroupList ?? null,
    summary,
    activityTypes,
    workstreams,
    alerts: alerts ?? [],
    resolvedAlerts,
    alertsNotice: alertsNotice(alerts ?? [], toAgentDayKey(now)),
    clientsOverview,
    clientsNotice: clientsOverview && clientsNotice(clientsOverview),
    clientPage,
    topics,
    clientNotice: clientPage && clientNotice(clientPage),
    director,
    directorNotice: director && directorNotice(director),
    todayOverview: overview?.today ?? null,
    directorOverdue: overview?.overdue ?? null,
    overdueList: filter.overdue && viewer && lists ? lists.overdueList?.lines ?? [] : null,
    ...(overdueFilter && lists?.overdueList ? { overduePage: { filter: overdueFilter, total: lists.overdueList.total } } : {}),
    overdueTopicTitle: lists?.overdueTopicTitle ?? null,
    agenda,
    todayNotice: todayNotice(failed.has("todayNotice") ? "failed" : worstAlert),
    linesBehind: filter.behind && viewer && lists ? lists.linesBehind ?? lists.overdueList?.lines ?? [] : null,
    agentRun,
    agentRunReadAt: new Date(),
    agentRunRequest,
    agentSyncedAt,
    filter,
    pageClientSlug: askedSlug,
    initialView,
    taskPanel: filter.taskCode ? (taskPanel ?? { code: filter.taskCode, task: null, hasFailed: true }) : null,
    people: people ?? [],
  };
}
