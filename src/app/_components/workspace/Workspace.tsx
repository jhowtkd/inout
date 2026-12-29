"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { useAnimatedLayout, type AnimatedLayout } from "@astryxdesign/core/hooks";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Text } from "@astryxdesign/core/Text";
import { useToast } from "@astryxdesign/core/Toast";
import { listAdAccountsAction } from "@/app/actions";
import {
  EMPTY_WORKSPACE_FILTER,
  listBehind,
  normalizeSearch,
  opensPlainList,
  workspaceAddress,
  workspaceFilterQuery,
  type WorkspaceFilter,
} from "@/app/workspace-filter";
import type { WorkspaceProps } from "@/app/workspace-props";
import type { WorkspacePart } from "@/app/workspace-parts";
import type { AuthUser } from "@/auth/users";
import type {
  ActivityType,
  AdAccount,
  AdAccountWithBudgets,
  AgentAlertListItem,
  AgentRunRequestWithRun,
  Client,
  ClientPage,
  CollectionTopic,
  ClientSummary,
  ClientsOverview,
  CompanionSummary,
  DirectorOverdue,
  DirectorSummaryData,
  OverdueTask,
  Person,
  ResolvedAlerts,
  TaskGroupList,
  TaskLine,
  TaskListSlice,
  TaskStatus,
  TodayAgenda,
  TodayOverview,
  WorkspaceTask,
  Workstream,
} from "@/data/types";
import { AdAccountsDialog } from "./AdAccountsDialog";
import { AgentAlertsView } from "./AgentAlertsView";
import { ClientActions } from "./ClientActions";
import { withChase, type AgentNotice } from "./agentNotice";
import { alertsSentence, alertsTitle } from "./alertPhrases";
import { quietState, type AgentRunRead } from "./quietState";
import type { NavView } from "./frameNav";
import { ClientFormDialog } from "./ClientFormDialog";
import { ClientPageView, ClientUnavailable } from "./ClientPageView";
import { clientSentence } from "./clientPageCopy";
import { clientsSentence } from "./clientsCopy";
import { ChaseView, chaseNotice, chaseSummary } from "./ChaseView";
import { TopicsView, useTopics } from "./TopicsView";
import { ClientsView } from "./ClientsView";
import { CommandPalette } from "./CommandPalette";
import { directorSentence, directorTitle } from "./directorCopy";
import { DirectorSummary, type DirectorHandle } from "./DirectorSummary";
import { BackIcon, DESTINATIONS } from "./FrameMarks";
import { NoClientsState, NoResultsState, NoTasksState } from "./EmptyStates";
import type { OverdueTarget } from "./OverdueAges";
import { OverdueList, overdueSubtitle } from "./OverdueList";
import { formatTodayTitle } from "./dates";
import { plural } from "./labels";
import { clientFacts, formatWorkspaceSubtitle } from "./workspaceSubtitle";
import {
  filterClickRequest,
  initialFilterSync,
  markFilterRequested,
  navigationBase,
  resolveFilterLanding,
  sameWorkspaceFilter,
} from "./filterSync";
import { PartFailure } from "./PartFailure";
import { QuickCreateDialog } from "./QuickCreateDialog";
import { useQuickCreate } from "./useQuickCreate";
import { useFilterNavigation } from "./useFilterNavigation";
import { initialSearchSync, markSearchSubmitted, resolveSearchSync } from "./searchSync";
import { AppliedFilters, TaskFilter } from "./TaskFilter";
import { TaskGroups } from "./TaskGroups";
import { TaskGroupTabs } from "./TaskGroupTabs";
import { useListExpansion } from "./useListExpansion";
import { TaskPanel, type TaskPanelData, type TaskPanelView } from "./TaskPanel";
import { dayTitle, daySubtitle, sliceSubtitle, sliceTitle } from "./todayCopy";
import { TodayView } from "./TodayView";
import type { AssistantQuota, Chat } from "@/assistant/history";
import { useAssistant } from "./useAssistant";
import { useCatalog, useOpenTask, usePeople } from "./useCatalog";
import { useToday } from "./useToday";
import { useIsCompact, useIsPhone } from "./useViewport";
import { WorkspaceFrame } from "./WorkspaceFrame";

const SEARCH_DEBOUNCE_MS = 300;

/** The same filter without the plain list a number opened. */
function withoutPlainList(filter: WorkspaceFilter): WorkspaceFilter {
  const next = { ...filter };
  delete next.overdue;
  delete next.otherClients;
  delete next.holder;
  delete next.origin;
  delete next.topicCode;
  delete next.behind;
  return next;
}

type ClientDialog = { mode: "create" } | { mode: "edit"; client: Client } | null;

/**
 * Central task area rendered on the home view: communicates route transitions in the task region without
 * flashing empty states.
 */
export function WorkspaceTaskArea({
  clients,
  selectedClient,
  workstreams,
  tasks,
  statusCounts,
  onGroupTotal,
  frame = (list) => list,
  filter,
  activityTypes,
  today,
  hasAnyTasks,
  hasNarrowingFilter,
  isNavigating,
  isSearching,
  onCreateClient,
  onClearFilters,
  animatedLayout,
}: {
  clients: ClientSummary[];
  selectedClient: ClientSummary | null;
  workstreams: Workstream[];
  tasks: WorkspaceTask[];
  statusCounts?: Partial<Record<TaskStatus, number>>;
  onGroupTotal?: (status: TaskStatus, total: number) => void;
  /** What goes around the list by stage, or in its place: "Filtrar", the tabs and the groups (TaskGroupTabs). */
  frame?: (listByStage: ReactNode) => ReactNode;
  /** Shared layout handle so task lists and collapsibles animate their size changes. */
  animatedLayout?: AnimatedLayout;
  filter: WorkspaceFilter;
  activityTypes: ActivityType[];
  today: string;
  hasAnyTasks: boolean;
  hasNarrowingFilter: boolean;
  isNavigating: boolean;
  isSearching: boolean;
  onCreateClient: () => void;
  onClearFilters: () => void;
}) {
  const isPhone = useIsPhone();
  // Held here so a search with no result, which takes the list off the screen, forgets nothing.
  const expansion = useListExpansion(filter, selectedClient?.id ?? null);
  return (
    <VStack gap={isPhone ? 4 : 5} paddingBlockEnd={6}>
      {clients.length === 0 ? (
        <NoClientsState onCreateClient={onCreateClient} />
      ) : frame(
        <VStack gap={3} aria-busy={isNavigating || undefined}>
          {isNavigating ? (
            <HStack gap={2} vAlign="center" role="status" aria-live="polite">
              <Spinner size="sm" aria-label={isSearching ? "Buscando tarefas" : "Carregando tarefas"} />
              <Text type="supporting" color="secondary">
                {isSearching ? "Buscando tarefas…" : "Carregando tarefas…"}
              </Text>
            </HStack>
          ) : null}
          {isNavigating && !hasAnyTasks ? (
            <Card padding={3}>
              <VStack gap={2}>
                <Skeleton height={52} radius={2} index={0} />
                <Skeleton height={52} radius={2} index={1} />
                <Skeleton height={52} radius={2} index={2} />
              </VStack>
            </Card>
          ) : hasAnyTasks ? (
            <VStack
              gap={0}
              style={
                isNavigating
                  ? { opacity: 0.55, transition: "opacity 150ms ease", pointerEvents: "none" }
                  : undefined
              }
            >
              <TaskGroups
                tasks={tasks}
                clients={clients}
                today={today}
                activityTypes={activityTypes}
                workstreams={workstreams}
                statusCounts={statusCounts}
                onGroupTotal={onGroupTotal}
                filter={filter}
                selectedClientId={selectedClient?.id ?? null}
                animatedLayout={animatedLayout}
                expansion={expansion}
              />
            </VStack>
          ) : hasNarrowingFilter ? (
            <NoResultsState onClear={onClearFilters} />
          ) : (
            <NoTasksState />
          )}
        </VStack>,
      )}
    </VStack>
  );
}

/**
 * The work area at "/": every screen inside the frame (WorkspaceFrame), with the menu and the agent beside it.
 * Data comes from the server page as props; filters live in the URL; mutations are server actions that refresh
 * the page. This component only fills the frame and keeps view state.
 */
export function Workspace({
  failedParts = [],
  user,
  initialChat = null,
  initialQuota = null,
  clients: landedClients,
  tasks,
  statusCounts: landedCounts,
  taskGroupList = null,
  summary,
  activityTypes: landedActivityTypes,
  workstreams: landedWorkstreams,
  alerts = [],
  resolvedAlerts,
  alertsNotice = null,
  clientsOverview = null,
  clientsNotice = null,
  clientPage = null,
  topics = null,
  clientNotice = null,
  director,
  directorNotice = null,
  directorOverdue = null,
  agentRun = null,
  agentRunReadAt,
  agentRunRequest = null,
  agentSyncedAt = null,
  filter,
  pageClientSlug,
  initialView = "tasks",
  taskPanel: landedTask = null,
  people: landedPeople = [],
  todayOverview = null,
  overdueList = null,
  overduePage,
  overdueTopicTitle = null,
  agenda = null,
  todayNotice = null,
  linesBehind = null,
}: {
  /** The parts the page could not read (#167): each says so in its own place, whatever its prop holds. */
  failedParts?: readonly WorkspacePart[];
  user: AuthUser;
  initialChat?: Chat | null;
  /** Questions left in the rolling hour when the assistant is configured; null when it is off. */
  initialQuota?: AssistantQuota | null;
  clients: ClientSummary[];
  tasks: WorkspaceTask[];
  statusCounts?: Partial<Record<TaskStatus, number>>;
  /** The open group of Tarefas and the count of all four; without it, Tarefas is the list by stage. */
  taskGroupList?: TaskGroupList | null;
  summary: CompanionSummary | null;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  /** Every agent alert; defaulted so tests focused elsewhere omit the agent. */
  alerts?: AgentAlertListItem[];
  /** The last resolved ones, summed up for "Alertas"; defaulted there. */
  resolvedAlerts?: ResolvedAlerts | null;
  /** What the agent says in "Alertas"; null when no rule applies. */
  alertsNotice?: AgentNotice | null;
  /** The screen "Clientes" for the viewer; defaulted so tests focused elsewhere omit it. */
  clientsOverview?: ClientsOverview | null;
  /** What the agent says in "Clientes"; null when no rule applies. */
  clientsNotice?: AgentNotice | null;
  /** The page of the client in the address, or why there is none; defaulted so tests focused elsewhere omit it. */
  clientPage?: ClientPage | null;
  topics?: CollectionTopic[] | null;
  /** What the agent says in the page of a client; null when no rule applies. */
  clientNotice?: AgentNotice | null;
  /** Director summary snapshot (accounts, spend through yesterday, budgets); defaulted for tests. */
  director?: DirectorSummaryData | null;
  /** What the agent says in "Diretoria"; null when no rule applies. */
  directorNotice?: AgentNotice | null;
  /** Overdue block of Diretoria; defaulted so tests focused elsewhere omit it. */
  directorOverdue?: DirectorOverdue | null;
  /** Latest Meta Ads round; defaulted so tests focused elsewhere omit the agent. */
  agentRun?: AgentRunRead;
  /** When `agentRun` was read; defaulted for tests. */
  agentRunReadAt?: Date;
  /** Latest "Verificar agora" request with its answering run; defaulted for tests. */
  agentRunRequest?: AgentRunRequestWithRun | null;
  /** Newest sync instant recorded in the agent alerts; defaulted so tests focused elsewhere omit the agent. */
  agentSyncedAt?: Date | null;
  filter: WorkspaceFilter;
  /** The client slug from the address, even when that client is no longer listed. */
  pageClientSlug: string | null;
  /** Initial view requested in the URL (?visao=hoje|tarefas|clientes|assuntos|cobranca|alertas|diretoria, or ?cliente= alone). */
  initialView?: NavView;
  /** Task requested by the direct link (?tarefa=IN-123); defaulted so tests focused elsewhere omit it. */
  taskPanel?: TaskPanelData | null;
  /** Who may be responsible for the open task; defaulted so tests focused elsewhere omit it. */
  people?: Person[];
  /** The day of the viewer, for "Hoje"; defaulted so tests focused elsewhere omit it. */
  agenda?: TodayAgenda | null;
  /** What the agent says in "Hoje"; null when no rule applies. */
  todayNotice?: AgentNotice | null;
  /** The list behind a number of "Hoje", when the address asks for one. */
  linesBehind?: TaskLine[] | null;
  /** Late work by age and client; defaulted so tests focused elsewhere omit it. */
  todayOverview?: TodayOverview | null;
  /** The overdue list asked for in the address; defaulted so tests focused elsewhere omit it. */
  overdueList?: OverdueTask[] | null;
  overduePage?: WorkspaceProps["overduePage"];
  /** Title of the topic that cuts that list, when one does. */
  overdueTopicTitle?: string | null;
}) {
  const hasFailed = (part: WorkspacePart) => failedParts.includes(part);
  const { clients, activityTypes, workstreams } = useCatalog(
    { clients: landedClients, activityTypes: landedActivityTypes, workstreams: landedWorkstreams },
    hasFailed("catalog"),
  );
  const taskPanel = useOpenTask(landedTask);
  const people = usePeople(landedPeople);
  const router = useRouter();
  const showToast = useToast();
  const isCompact = useIsCompact();
  const isPhone = useIsPhone();
  const [isNavigating, startNavigation] = useTransition();
  const today = useToday();
  const [navView, setNavView] = useState<NavView>(initialView);
  // The address is the source of truth on Back/Forward: when the landed view differs from the last one
  // synced, the screen follows it instead of keeping the optimistic local view.
  const [syncedView, setSyncedView] = useState<NavView>(initialView);
  // The screen the last in-app push left behind: an in-app back button may walk the history only when
  // the entry behind is exactly the screen it names; otherwise (sibling view, direct link) it replaces.
  // The list behind a number rides in the "tasks" view, so it needs its own key beside the views.
  type HistoryOrigin = NavView | "plainList";
  const historyOriginRef = useRef<HistoryOrigin | null>(null);
  const screenKey = (view: NavView, from: WorkspaceFilter): HistoryOrigin =>
    view === "tasks" && opensPlainList(from) ? "plainList" : view;
  if (initialView !== syncedView) {
    setSyncedView(initialView);
    setNavView(initialView);
  }
  const [isNewTaskOpen, setIsNewTaskOpen] = useState(false);
  const [clientDialog, setClientDialog] = useState<ClientDialog>(null);
  const [accountsClient, setAccountsClient] = useState<ClientSummary | null>(null);
  const [accounts, setAccounts] = useState<AdAccountWithBudgets[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountsError, setAccountsError] = useState(false);
  // The account an alert pointed to, and what had the focus when the dialog opened, to give it back.
  const [focusedAccountId, setFocusedAccountId] = useState<string | null>(null);
  const accountsOpenerRef = useRef<HTMLElement | null>(null);
  const directorRef = useRef<DirectorHandle | null>(null);
  // Client of the dialog on screen: a change confirmed late, after another client was opened, must not
  // load its accounts into that other dialog.
  const accountsClientIdRef = useRef<string | null>(null);
  // What else reloads when an account changes: the alerts list that asked for the dialog.
  const [accountsOnChanged, setAccountsOnChanged] = useState<{ run: (account: AdAccount) => void } | null>(null);
  const [quota, setQuota] = useState<AssistantQuota | null>(initialQuota);
  // It could not be read when the page opened, and now it was.
  if (!quota && initialQuota) setQuota(initialQuota);
  // Alert the task panel badge leads back to; the alerts view switches to its state and highlights it.
  const [focusedAlert, setFocusedAlert] = useState<AgentAlertListItem | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const animatedLayout = useAnimatedLayout({ containerRef: contentRef });

  // Ad accounts load only when the client's dialog opens; the home page no longer ships every account.
  const accountsRequest = useRef(0);
  const loadAccounts = async (clientId: string) => {
    const request = ++accountsRequest.current;
    setAccountsLoading(true);
    setAccountsError(false);
    try {
      const result = await listAdAccountsAction(clientId);
      if (accountsRequest.current !== request) return;
      if (result.ok) setAccounts(result.data);
      else setAccountsError(true);
    } catch {
      if (accountsRequest.current !== request) return;
      setAccountsError(true);
    } finally {
      if (accountsRequest.current === request) setAccountsLoading(false);
    }
  };

  const openAccounts = (
    client: ClientSummary,
    accountId: string | null = null,
    onChanged?: (account: AdAccount) => void,
  ) => {
    accountsClientIdRef.current = client.id;
    setAccountsOnChanged(onChanged ? { run: onChanged } : null);
    accountsOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFocusedAccountId(accountId);
    setAccounts([]);
    setAccountsError(false);
    setAccountsClient(client);
    void loadAccounts(client.id);
  };

  const reloadAccounts = () => {
    if (accountsClient && accountsClientIdRef.current === accountsClient.id) void loadAccounts(accountsClient.id);
  };

  // Deactivating an account resolves its alerts, so whoever opened the dialog hears about the change too.
  const handleAccountsChanged = (account: AdAccount) => {
    reloadAccounts();
    accountsOnChanged?.run(account);
  };

  const closeAccounts = () => {
    accountsRequest.current += 1;
    accountsClientIdRef.current = null;
    // Flushed so the dialog is gone before the focus returns: under a modal the page is inert.
    flushSync(() => {
      setAccountsClient(null);
      setAccounts([]);
      setAccountsError(false);
      setAccountsLoading(false);
    });
    // With its budget defined, an account leaves the list of the ones without, and "Definir verba" with it.
    if (accountsOpenerRef.current?.isConnected) accountsOpenerRef.current.focus();
    else directorRef.current?.focusAccounts();
  };

  // "Abrir conta" of an alert: the accounts of its client, over the alerts view, so the filter stays. The
  // account is found by id; the name in the alert is only text.
  const openAlertAccount = (alert: AgentAlertListItem, onChanged: (account: AdAccount) => void) => {
    const client = clients.find((candidate) => candidate.id === alert.clientId);
    if (!client) {
      showToast({
        body: hasFailed("catalog")
          ? "Não foi possível carregar os clientes. Atualize a página e tente de novo."
          : "O cliente deste aviso está arquivado ou não existe mais.",
      });
      return;
    }
    openAccounts(client, alert.adAccountId, onChanged);
  };

  // Search text is typed locally and reaches the URL after a short pause; only a URL change from outside
  // (clearing the filters, back/forward) rewrites the field, never one of our own late landings
  const [searchText, setSearchText] = useState(filter.search);
  const [syncState, setSyncState] = useState(() => initialSearchSync(filter.search));
  if (filter.search !== syncState.syncedSearch) {
    const { state, fieldText } = resolveSearchSync(syncState, filter.search);
    setSyncState(state);
    if (fieldText !== null) setSearchText(fieldText);
  }

  // Navigations base on the last filter asked for, never on the last one that landed: while a navigation is
  // still in flight, the next one builds on the newest request instead of the stale URL
  const [filterSync, setFilterSync] = useState(() => initialFilterSync(filter));
  if (!sameWorkspaceFilter(filter, filterSync.syncedFilter)) {
    setFilterSync(resolveFilterLanding(filterSync, filter));
  }

  // Important destinations (view switches, the overdue list) push a history entry so Back/Forward walk
  // between them; filters, search typing and the panel replace the current entry instead of flooding it.
  // shortcut: router doubles in older tests may omit push; the real router always has it, then replace.
  const writeAddress = (url: string, mode: "push" | "replace") => {
    if (mode === "push" && typeof router.push === "function") router.push(url, { scroll: false });
    else router.replace(url, { scroll: false });
  };

  const { submit, cancel, pending, blockedSearch, pendingMode, clearing } = useFilterNavigation(
    navView,
    navigationBase(filterSync, filter),
    ({ next, view, mode, clear }) => {
      if (clear) setSearchText("");
      setSyncState((state) => markSearchSubmitted(state, next.search));
      setFilterSync((state) => markFilterRequested(state, next));
      startNavigation(() => writeAddress(workspaceAddress(next, view), mode));
    },
    () => setSearchText(filter.search),
  );

  const go = (url: string, mode: "push" | "replace") => {
    cancel();
    writeAddress(url, mode);
  };

  const navigate = (next: WorkspaceFilter, mode: "push" | "replace" = "replace") => {
    setFilterSync((state) => markFilterRequested(state, next));
    startNavigation(() => go(workspaceAddress(next, "tasks"), mode));
  };

  // The detail panel (?tarefa=) opens at once from a click, before the server sends the task, so a
  // local override carries that optimistic open or close until the address lands. Direct links and
  // browser back/forward have no override: the address is the single source of truth there.
  const [panelOverride, setPanelOverride] = useState<{ code: string } | { closed: true } | null>(null);
  const [syncedUrlTaskCode, setSyncedUrlTaskCode] = useState(filter.taskCode);
  // The address of the entry behind the task, the screen it was opened from: closing walks back to it.
  const [behindTask, setBehindTask] = useState<WorkspaceFilter | null>(null);
  if (filter.taskCode !== syncedUrlTaskCode) {
    setSyncedUrlTaskCode(filter.taskCode);
    if (filter.taskCode === null) setBehindTask(null);
    setPanelOverride((current) => {
      if (!current) return null;
      if ("closed" in current) return filter.taskCode === null ? null : current;
      return filter.taskCode === current.code ? null : current;
    });
  }
  const panelCode =
    panelOverride === null
      ? filter.taskCode
      : "closed" in panelOverride
        ? null
        : panelOverride.code;
  // Covers both opening a task here and reaching it through browser history.
  if (panelCode && focusedAlert && focusedAlert.createdTaskCode !== panelCode) setFocusedAlert(null);
  const panel: TaskPanelView | null = panelCode
    ? taskPanel && taskPanel.code === panelCode
      ? {
          code: panelCode,
          task: taskPanel.task,
          hasFailed: taskPanel.hasFailed,
          chaseFailed: hasFailed("taskChase"),
          ...(taskPanel.sourceAlert ? { sourceAlert: taskPanel.sourceAlert } : {}),
          notice: taskPanel.notice,
          isLoading: false,
        }
      : { code: panelCode, task: null, isLoading: true }
    : null;

  // The view behind the task travels in the address, so a reload keeps it.
  const navigatePanel = (next: WorkspaceFilter, view: NavView = navView, mode: "push" | "replace" = "replace") => {
    setFilterSync((state) => markFilterRequested(state, next));
    go(workspaceAddress(next, view), mode);
  };

  // Compose rapid filter clicks while the probe runs, without recording a navigation until it succeeds.
  const requested = pending ?? navigationBase(filterSync, filter);
  const navigateFilter = (patch: Partial<WorkspaceFilter>) => {
    const { next } = filterClickRequest(requested, patch, patch.search ?? searchText);
    submit(next, "tasks", pendingMode, patch.search === "");
  };

  useEffect(() => {
    const search = normalizeSearch(searchText);
    if (clearing || search === requested.search || search === blockedSearch) return;
    const timer = setTimeout(() => submit({ ...requested, search }, navView, pendingMode), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchText, requested, blockedSearch, submit, navView, pendingMode, clearing]);

  const selectedClient = clients.find((client) => client.slug === filter.clientSlug) ?? null;
  // "Nova tarefa" goes to a client on its own only where the screen is of that client: its page and its tasks. The other
  // screens keep the filter of the list in the address for the way back, and the list behind a number is of every
  // client. It follows the last address asked for, so an answer that lands late does not change the destination.
  const isTopics = navView === "topics";
  const isChase = navView === "chase";
  const needsTopics = isTopics || isChase;
  const isOfOneClient = needsTopics || navView === "client" || (navView === "tasks" && !requested.behind);
  const quickCreate = useQuickCreate({
    clients,
    selectedClient: (isOfOneClient && clients.find((client) => client.slug === requested.clientSlug)) || null,
    pageClientSlug: !isOfOneClient ? null : requested.clientSlug === filter.clientSlug ? pageClientSlug : requested.clientSlug,
  });
  const openAlerts = alerts.filter((alert) => alert.state === "open");
  const hasNarrowingFilter = Boolean(filter.status || filter.workstreamId || filter.search || filter.late);
  // Same list while the fronts do not change, so typing in the quick create does not redraw the task rows.
  const activeWorkstreams = useMemo(() => workstreams.filter((front) => !front.archivedAt), [workstreams]);
  // A colleague can add or move a task between the first and the last page.
  const [recount, setRecount] = useState({ source: landedCounts, counts: landedCounts });
  const statusCounts = recount.source === landedCounts ? recount.counts : landedCounts;
  const hasAnyTasks = statusCounts
    ? Object.values(statusCounts).some((count) => (count ?? 0) > 0)
    : tasks.length > 0;

  const showAllTasks = (mode: "push" | "replace" = "replace", reason: "filter" | "removed" = "filter") => {
    if (mode === "push") historyOriginRef.current = screenKey(navView, navigationBase(filterSync, filter));
    setFocusedAlert(null);
    setNavView("tasks");
    if (panelCode) setPanelOverride({ closed: true });
    // The way of seeing the list is not a filter: it stays.
    const { byStage, group } = requested;
    const next = {
      clientSlug: null,
      status: null,
      workstreamId: null,
      search: "",
      taskCode: null,
      ...(byStage ? { byStage } : {}),
      ...(group ? { group } : {}),
    };
    // After a confirmed removal the old client is no longer a valid destination, even if a probe would fail.
    if (reason === "filter" && mode === "replace" && navView === "tasks" && !panelCode) {
      submit(next, "tasks", mode, true);
    } else {
      setSearchText("");
      navigate(next, mode);
    }
  };

  // The page of a client takes no filter: whatever the list was narrowed by stays behind.
  const openClient = (slug: string, mode: "push" | "replace" = "push") => {
    setFocusedAlert(null);
    if (panelCode) setPanelOverride({ closed: true });
    // With a task open, the entry behind is the task.
    if (mode === "push") historyOriginRef.current = panelCode ? null : screenKey(navView, navigationBase(filterSync, filter));
    setNavView("client");
    setSearchText("");
    const next = { ...EMPTY_WORKSPACE_FILTER, clientSlug: slug };
    setFilterSync((state) => markFilterRequested(state, next));
    startNavigation(() => go(workspaceAddress(next, "client"), mode));
  };

  const prepareChase = (slug: string) => {
    historyOriginRef.current = navView;
    setNavView("chase");
    navigatePanel({ ...EMPTY_WORKSPACE_FILTER, clientSlug: slug }, "chase", "push");
  };

  const openTaskPanel = (code: string) => {
    if (panelCode === code) return;
    setPanelOverride({ code });
    // From one task to another (a subtask to its principal) the entry is the same: Back leaves the task.
    if (panelCode === null) setBehindTask({ ...filter, taskCode: null });
    navigatePanel({ ...requested, taskCode: code }, navView, panelCode === null ? "push" : "replace");
  };

  const closeTaskPanel = () => {
    if (panelCode === null) return;
    setPanelOverride({ closed: true });
    const next = { ...navigationBase(filterSync, filter), taskCode: null };
    setBehindTask(null);
    // Only once the address with the task landed: before that there is nothing to walk back from. And only to the same
    // list: opening a task drops a filter still on its way, so the entry behind is the list without it.
    const isListBehind = behindTask !== null && sameWorkspaceFilter(behindTask, next);
    if (isListBehind && filter.taskCode !== null && typeof router.back === "function") {
      setFilterSync((state) => markFilterRequested(state, next));
      cancel();
      router.back();
    } else {
      // What is behind now may be this same screen.
      historyOriginRef.current = null;
      navigatePanel(next);
    }
  };

  // The badge of a task created by an agent alert, or the client an alert is about, leads to the alert: closes the
  // panel, goes to the alerts view and focuses that alert in its state.
  const openAlert = (alert: AgentAlertListItem) => {
    showView("alerts");
    setFocusedAlert({ ...alert });
  };

  // The view lives in the address, so every switch writes it: a reload opens what was on screen. Leaving the
  // overdue list, only reached through a number of another screen, drops its slice. Forward switches push
  // a history entry; an in-app back affordance replaces it, so browser Back does not return to the screen
  // the person just left in-app.
  const isListed = (slug: string | null) => clients.some((client) => client.slug === slug);
  const showView = (view: NavView, mode: "push" | "replace" = "push") => {
    setFocusedAlert(null);
    const base = requested;
    if (panelCode) setPanelOverride({ closed: true });
    if (opensPlainList(base)) {
      historyOriginRef.current = mode === "push" ? screenKey(navView, base) : null;
      // Its client was picked by the number clicked, so it does not survive the way back to the screen of that
      // number; a client that is gone does not survive the way out at all.
      const isWayBack = view === "today" || view === base.origin;
      const keepsClient = view === "client" || view === "topics" || (!isWayBack && isListed(base.clientSlug));
      const next = { ...withoutPlainList(base), ...(keepsClient ? {} : { clientSlug: null }), taskCode: null };
      if (view === "tasks") navigate(next, mode);
      else navigatePanel(next, view, mode);
    } else if (view !== navView || panelCode) {
      // With a task open, the entry behind is the task.
      historyOriginRef.current = mode === "push" && !panelCode ? screenKey(navView, base) : null;
      // The client of a page is that page's, not a filter the person chose for the next screen.
      const leavesClient = (navView === "client" || needsTopics) && view !== "client" && view !== "topics" && view !== "chase";
      const keepsClient = !leavesClient && isListed(base.clientSlug);
      navigatePanel({ ...base, ...(keepsClient ? {} : { clientSlug: null }), taskCode: null }, view, mode);
    }
    setNavView(view);
  };

  const goToView = (view: NavView) => {
    if (view === "tasks") {
      setFocusedAlert(null);
      const alreadyHere =
        navView === "tasks" && !panelCode && !opensPlainList(navigationBase(filterSync, filter));
      showAllTasks(alreadyHere ? "replace" : "push");
      return;
    }
    showView(view);
  };

  // The dock has no other way back to every task: Tarefas brings the list back as it was left, and pressed
  // again shows all of it. In the menu one press is always all of it.
  const openTab = (view: NavView) => {
    if (isCompact && view === "tasks" && (navView !== "tasks" || panelCode)) showView(view);
    else goToView(view);
  };

  // From another screen to a list of Tarefas, such as the one behind a number, with no other filter.
  const openList = (slice: Partial<WorkspaceFilter>) => {
    setFocusedAlert(null);
    // A task still loading would otherwise keep the panel waiting for an answer that never comes.
    if (panelCode) setPanelOverride({ closed: true });
    historyOriginRef.current = navView;
    setNavView("tasks");
    setSearchText("");
    navigate({ clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null, ...slice }, "push");
  };
  const openBehind = (slice: TaskListSlice) => openList(listBehind(slice));
  const openOverdue = ({ slice, clientSlug, otherClients, holder }: OverdueTarget, topicCode?: string) =>
    openList({
      clientSlug: clientSlug ?? null,
      overdue: slice,
      ...(otherClients ? { otherClients: true } : {}),
      ...(holder ? { holder } : {}),
      ...(topicCode ? { topicCode } : {}),
      ...(navView === "director" || navView === "clients" || navView === "client" || navView === "topics" ? { origin: navView } : {}),
    });

  // An in-app back button ("Voltar para Hoje", "Voltar para Clientes", "Voltar às tarefas"): when the entry behind is exactly
  // the screen it names (it was pushed from there in-app), walk back to it — no duplicate entry, and
  // Forward still restores this screen. Otherwise (sibling view behind, direct link) replace wins.
  // shortcut: router doubles in tests may omit back; the real router always has it, then replace.
  const backToView = (target: NavView) => {
    if (historyOriginRef.current === target && typeof router.back === "function") {
      if (panelCode) setPanelOverride({ closed: true });
      historyOriginRef.current = null;
      // Follow the popped address at once, like every other switch: heading/title track the target
      // while the server answers, instead of contradicting the URL that is already on screen.
      setNavView(target);
      cancel();
      startNavigation(() => router.back());
      return;
    }
    showView(target, "replace");
  };
  const behindList = navView === "tasks" && filter.behind && linesBehind ? { slice: filter.behind, lines: linesBehind } : null;
  const isOverdueList = navView === "tasks" && Boolean(filter.overdue) && overdueList !== null;
  // Another list, such as one a jump in the history lands on, starts again from its first lines.
  const plainListKey = workspaceFilterQuery({ ...filter, taskCode: null });
  const isOpeningPlainList = navView === "tasks" && !opensPlainList(filter) && opensPlainList(requested);
  // The page that landed is of the client asked for last; until then its name is all there is to show.
  const isClientLanded = filter.clientSlug === requested.clientSlug;
  const topicList = needsTopics && initialView === navView && isClientLanded ? topics : null;
  const choice = useTopics(topicList, user.id, requested.clientSlug, panelCode ?? navView, hasFailed("topicChases"));
  const page = navView === "client" && isClientLanded ? clientPage : null;
  const activePage = page?.state === "active" ? page : null;
  // Archived or unknown, on its page or in Tarefas: the screen says so, and no list stands in for it.
  const gonePage =
    clientPage && clientPage.state !== "active" && isClientLanded && (needsTopics || navView === "client" || (navView === "tasks" && !isNavigating && !filter.overdue))
      ? clientPage
      : null;
  const pageClient = navView === "client" ? (clients.find(({ slug }) => slug === requested.clientSlug) ?? null) : null;
  const overdueScope = selectedClient?.name ?? (filter.otherClients ? "outros clientes" : null);

  // "Hoje", Clientes, Diretoria and the list behind their numbers are counted on the server: once the day turns (or the tab comes back on
  // another day) they are yesterday's.
  const dataDay = agenda?.today ?? clientsOverview?.today ?? todayOverview?.today;
  const showsDayCounts =
    needsTopics || navView === "today" || navView === "clients" || navView === "client" || navView === "director" || (navView === "tasks" && opensPlainList(filter));
  const refreshedDay = useRef<string | null>(null);
  useEffect(() => {
    if (!showsDayCounts || !dataDay || dataDay === today || refreshedDay.current === today) return;
    refreshedDay.current = today;
    router.refresh();
  }, [showsDayCounts, dataDay, today, router]);

  const headerTitle =
    navView === "today"
      ? agenda
        ? dayTitle(agenda)
        : "Hoje"
      : gonePage
      ? gonePage.state === "archived"
        ? gonePage.name
        : "Cliente não encontrado"
      : isChase
      ? selectedClient ? `Cobrança para ${selectedClient.name}` : "Cobrança"
      : isTopics
      ? "Assuntos parados"
      : navView === "client"
      ? (activePage?.name ?? pageClient?.name ?? "Cliente")
      : navView === "clients"
      ? "Clientes"
      : navView === "director"
      ? director
        ? directorTitle(director)
        : "Diretoria"
      : navView === "alerts"
        ? hasFailed("alerts")
          ? "Alertas"
          : alertsTitle(openAlerts)
        : isOverdueList
          ? `Atrasadas${overdueScope ? ` · ${overdueScope}` : ""}`
          : behindList || (isOpeningPlainList && requested.behind)
            ? sliceTitle(behindList?.slice ?? requested.behind!, dataDay ?? today)
          : isOpeningPlainList
            ? "Atrasadas"
            : (selectedClient?.name ?? "Tarefas");

  // The tab names the screen (and the day); the phrase is for whoever is looking at it.
  const tabTitle =
    navView === "today"
      ? formatTodayTitle(dataDay ?? today)
      : navView === "alerts"
        ? "Alertas Preventivos do Agente"
        : navView === "director"
          ? "Resumo Executivo · Diretoria"
          : headerTitle;
  const pageTitle = panel?.task ? `${panel.task.title} (${panel.code})` : (panel?.code ?? tabTitle);
  useEffect(() => {
    document.title = `${pageTitle} · Inout`;
  }, [pageTitle]);

  useEffect(() => {
    const resetElement = (element: Element | null | undefined) => {
      if (!(element instanceof HTMLElement)) return;
      element.scrollTop = 0;
      if (typeof element.scrollTo === "function") element.scrollTo({ top: 0 });
    };
    const container = contentRef.current;
    if (!container) return;
    resetElement(container);
    // From 1280 px on it is the outer LayoutContent[role="main"] of the AppShell that scrolls; below, the page.
    resetElement(container.parentElement?.closest('[role="main"]'));
    resetElement(document.documentElement);
  }, [navView, filter.clientSlug, filter.overdue, filter.behind?.group, filter.behind?.day]);

  const isToday = navView === "today";
  // The redesigned screens open with a phrase about what is in them.
  const isClients = navView === "clients";
  const isClientPage = navView === "client" || gonePage !== null;
  const hasPhrase = needsTopics || isToday || isClients || isClientPage || navView === "alerts" || navView === "director";
  const isAgencyWide = agenda?.isAgencyWide ?? todayOverview?.isAgencyWide ?? user.role === "admin";
  const listSubtitle = formatWorkspaceSubtitle({
    selectedClient,
    filter,
    statusCounts,
    tasks,
    summary,
    openAlertCount: hasFailed("alerts") ? null : openAlerts.length,
  });
  // The address may name a client that is gone: the empty list is not "nothing late anywhere".
  const isMissingClient = isOverdueList && pageClientSlug !== null && !selectedClient;
  /** The list asked for could not be read: no number, filter or empty list stands in for it. */
  const hasTasksFailed = navView === "tasks" && hasFailed("tasks") && !isOpeningPlainList && !gonePage;
  const isGrouped = navView === "tasks" && taskGroupList !== null;
  /** The filters and the way of seeing the list; a list behind a number has neither. */
  const hasFilters = navView === "tasks" && !hasTasksFailed && !isOverdueList && !behindList && !isOpeningPlainList && !gonePage;
  /** The redesigned screens (#160); the list of one client is named after its page, smaller. */
  const hasLargeTitle =
    hasPhrase || (hasFilters && !selectedClient) || (hasTasksFailed && !filter.clientSlug && !opensPlainList(filter));
  const headerSubtitle = isOpeningPlainList
    ? "Carregando tarefas…"
    : hasTasksFailed
      ? null
    : isToday
      ? agenda && daySubtitle(agenda)
    : isClients
      ? clientsOverview && clientsSentence(clientsOverview)
    : isClientPage
      ? activePage
        ? clientSentence(activePage)
        : gonePage && (gonePage.state === "archived" ? "Este cliente está arquivado." : "Nenhum cliente tem este endereço.")
    : needsTopics
      ? topicList?.length ? (isChase ? chaseSummary(choice) : choice.subtitle) : null
    : navView === "alerts"
      ? !hasFailed("alerts") && alertsSentence(openAlerts, quietState(agentRun, agentRunReadAt ?? new Date()))
    : navView === "director"
      ? director && directorSentence(director)
    : behindList
      ? sliceSubtitle(overduePage?.total ?? behindList.lines.length, behindList.slice, isAgencyWide)
    : isGrouped && !isOverdueList
      ? selectedClient && clientFacts(selectedClient).join(" · ")
    : isMissingClient
      ? "Cliente não encontrado ou arquivado"
    : isOverdueList && filter.overdue
      ? overdueSubtitle(
          overduePage?.total ?? overdueList!.length,
          filter.overdue,
          isAgencyWide,
          overdueScope !== null,
          filter.holder,
          overdueTopicTitle ?? undefined,
        )
      : listSubtitle;

  const front = activeWorkstreams.find(f => f.id === filter.workstreamId);
  const assistant = useAssistant(
    initialChat,
    navView === "tasks"
      ? {
          client: selectedClient?.slug ?? clients.find(c => c.id === front?.clientId)?.slug ?? null,
          front: front?.id ?? null,
        }
      : { client: navView === "client" ? (selectedClient?.slug ?? null) : null, front: null },
    { quota, onQuota: setQuota },
  );
  const pendingFilter = filterSync.requested[filterSync.requested.length - 1] ?? null;
  const isSearching =
    isNavigating &&
    pendingFilter !== null &&
    pendingFilter.search !== filter.search &&
    pendingFilter.search !== "";
  const filterButtonRef = useRef<HTMLButtonElement | null>(null);
  const filterProps = {
    clients,
    workstreams: activeWorkstreams,
    filter: requested,
    onChange: (patch: Partial<WorkspaceFilter>) => {
      if (patch.search) setSearchText(patch.search);
      navigateFilter(patch);
    },
    onClear: () => showAllTasks(),
    buttonRef: filterButtonRef,
  };
  // What was pressed goes away with the list it was in.
  const focusFilter = () => filterButtonRef.current?.focus();
  const clearFilters = () => {
    showAllTasks();
    focusFilter();
  };
  const totalLeft = taskGroupList
    ? plural(Object.values(taskGroupList.counts).reduce((sum, count) => sum + count, 0), "tarefa", "tarefas")
    : plural(Object.values(statusCounts ?? {}).reduce((sum, count) => sum + count, 0), "tarefa principal", "tarefas principais");
  const taskFilter =
    hasFilters && clients.length > 0 ? (
      <TaskFilter {...filterProps} isCovered={panel !== null} searchText={searchText} onSearchChange={(value) => { if (clearing) cancel(); setSearchText(value); }} total={totalLeft} />
    ) : null;
  const taskArea = (
    <WorkspaceTaskArea
      clients={clients}
      selectedClient={selectedClient}
      workstreams={activeWorkstreams}
      tasks={tasks}
      statusCounts={statusCounts}
      onGroupTotal={landedCounts && ((status, total) => setRecount((prev) => ({
        source: landedCounts,
        counts: { ...(prev.source === landedCounts ? prev.counts : landedCounts), [status]: total },
      })))}
      frame={(listByStage) => (
        <TaskGroupTabs
          landed={taskGroupList}
          filter={{
            ...(selectedClient ? { clientId: selectedClient.id } : {}),
            ...(filter.workstreamId ? { workstreamId: filter.workstreamId } : {}),
            ...(filter.status ? { status: filter.status } : {}),
            ...(filter.search ? { search: filter.search } : {}),
            ...(filter.late ? { late: filter.late } : {}),
          }}
          today={today}
          requestedGroup={isNavigating ? requested.group : undefined}
          isAgencyWide={isAgencyWide}
          hasFilter={hasNarrowingFilter}
          isNavigating={isNavigating}
          onSelectGroup={(group) => navigateFilter({ group })}
          onOpenTask={openTaskPanel}
          onShowByStage={() => {
            navigateFilter({ byStage: true, late: undefined });
            focusFilter();
          }}
          onShowByGroup={() => {
            // The groups have no completed task to show.
            navigateFilter({ byStage: undefined, ...(requested.status === "done" ? { status: null } : {}) });
            focusFilter();
          }}
          onShowStalled={() => {
            historyOriginRef.current = screenKey(navView, requested);
            submit({ ...requested, group: "overdue", late: "paradas" }, "tasks", "push");
            focusFilter();
          }}
          onClearFilters={clearFilters}
          filterButton={isPhone ? null : taskFilter}
          appliedFilters={<AppliedFilters {...filterProps} onClear={clearFilters} />}
          total={totalLeft}
        >
          {listByStage}
        </TaskGroupTabs>
      )}
      filter={filter}
      activityTypes={activityTypes}
      today={today}
      hasAnyTasks={hasAnyTasks}
      hasNarrowingFilter={hasNarrowingFilter}
      isNavigating={isNavigating}
      isSearching={isSearching}
      onCreateClient={() => setClientDialog({ mode: "create" })}
      onClearFilters={clearFilters}
      animatedLayout={animatedLayout}
    />
  );

  const clientActions = (client: ClientSummary, isMenuOnly: boolean) => (
    <ClientActions
      client={client}
      workstreams={workstreams}
      isAdmin={user.role === "admin"}
      isMenuOnly={isMenuOnly}
      onEdit={() => setClientDialog({ mode: "edit", client })}
      onRemoved={isMenuOnly ? () => showView("clients", "replace") : () => showAllTasks("replace", "removed")}
      onManageAccounts={() => openAccounts(client)}
    />
  );
  // The way up from the page of a client and from the tasks of one, over the title.
  const wayUp = isClientPage
    ? ({ label: "Clientes", view: "clients" } as const)
    : isTopics && selectedClient
      ? ({ label: "Cobrança", view: "chase" } as const)
    : (hasFilters || isChase) && selectedClient
      ? ({ label: selectedClient.name, view: "client" } as const)
      : null;

  return (
    <WorkspaceFrame
      contentRef={contentRef}
      nav={{
        user,
        alertCount: hasFailed("alerts") ? null : openAlerts.length,
        navView: needsTopics || navView === "client" ? "clients" : navView,
        isAdmin: user.role === "admin",
        onNavigate: openTab,
      }}
      top={
        <>
          <CommandPalette
            clients={clients}
            hasClientsFailed={hasFailed("catalog")}
            onOpenTask={openTaskPanel}
            onOpenClient={openClient}
            onOpenView={goToView}
            onNewTask={() => setIsNewTaskOpen(true)}
          />
          <QuickCreateDialog
            isOpen={isNewTaskOpen}
            onOpenChange={setIsNewTaskOpen}
            hasFailed={hasFailed("catalog")}
            clients={clients}
            workstreams={activeWorkstreams}
            today={today}
            quickCreate={quickCreate}
          />
        </>
      }
      agent={{
        assistant,
        hasFailed: hasFailed("assistant"),
        lastRun: agentRun,
        lastRunReadAt: agentRunReadAt,
        today,
        onOpenTask: openTaskPanel,
        // An open task speaks for itself: the rule of the screen behind waits.
        notice: panel
          ? panel.notice
          : {
              today: todayNotice,
              clients: withChase(clientsNotice, clientsOverview?.mostWaiting[0]?.clientSlug),
              client: activePage && withChase(clientNotice, activePage.topic?.clientSlug),
              alerts: alertsNotice,
              tasks: null,
              topics: choice.notice,
              chase: chaseNotice(choice),
              director: directorNotice,
            }[navView],
        onNoticeAction: ({ action }) => {
          const about = panel?.sourceAlert ?? alerts.find((alert) => alert.id === action?.alertId);
          if (about) openAlert(about);
          else if (action?.view === "director") directorRef.current?.showMissingBudgets();
          else if (action?.view === "topics") choice.includeOldest();
          else if (action?.view === "formal") choice.message.model(choice.message.channel, "formal");
          else if (action?.view === "chase") {
            if (action.clientSlug) prepareChase(action.clientSlug);
          } else if (action) showView(action.view);
        },
      }}
      header={
        <HStack hAlign="between" vAlign={isClients || isClientPage || needsTopics ? "start" : "center"} gap={3} wrap="wrap" width="100%">
          {wayUp ? (
            <HStack width="100%">
              <Button
                className="inout-client-back"
                variant="ghost"
                size="lg"
                icon={<Icon icon={BackIcon} />}
                label={wayUp.label}
                aria-label={`Voltar para ${wayUp.label}`}
                onClick={() => backToView(wayUp.view)}
              />
            </HStack>
          ) : null}
          <VStack className={isClients || isClientPage || needsTopics ? "inout-clients-title" : undefined} gap={hasPhrase ? 2 : 0.5}>
            <HStack gap={2} vAlign="center">
              <Heading level={1} {...(hasLargeTitle ? { type: isPhone ? "display-3" : "display-1", weight: "bold" } : {})}>
                {headerTitle}
              </Heading>
              {isNavigating ? <Spinner size="sm" aria-label="Carregando" /> : null}
            </HStack>
            {headerSubtitle ? (
              <Text {...(hasPhrase ? { type: "large", weight: "normal" } : { type: "supporting" })} color="secondary">
                {headerSubtitle}
              </Text>
            ) : null}
            {(isToday || (isGrouped && hasFilters)) && !isAgencyWide ? (
              <Text type="supporting" color="secondary">
                Aqui aparecem só as suas tarefas.
              </Text>
            ) : (isClients && clientsOverview && !clientsOverview.isAgencyWide && clientsOverview.clients.length > 0) ||
              (activePage && !activePage.isAgencyWide) || (topicList && !isAgencyWide) ? (
              <Text type="supporting" color="secondary">
                Aqui contam só as suas tarefas.
              </Text>
            ) : null}
          </VStack>
          {isClients && clientsOverview && clientsOverview.clients.length > 0 ? (
            <Button size="lg" variant="secondary" label="Novo cliente" onClick={() => setClientDialog({ mode: "create" })} />
          ) : null}
          {topicList?.length ? isChase ? (
            <Button variant="ghost" size="lg" label={topicList.length === 1 ? "Ver o assunto" : `Ver os ${topicList.length}`} onClick={() => showView("topics")} />
          ) : choice.orderControl : null}
          {activePage?.topic && selectedClient ? (
            <HStack gap={2} wrap="wrap">
              <Button variant="ghost" size="lg" label="Ver assuntos" onClick={() => showView("topics")} />
              <Button variant="secondary" size="lg" label="Preparar cobrança" onClick={() => prepareChase(selectedClient.slug)} />
            </HStack>
          ) : null}
          {activePage && selectedClient ? clientActions(selectedClient, true) : null}
          {navView === "tasks" && !gonePage ? (
            <HStack gap={2} vAlign="center" wrap="wrap">
              {selectedClient ? clientActions(selectedClient, false) : null}
              {isPhone ? taskFilter : null}
            </HStack>
          ) : null}
        </HStack>
      }
      task={
        panel ? (
          <TaskPanel
            key={panel.code}
            panel={panel}
            backLabel={navView === "tasks" || navView === "client" || needsTopics ? headerTitle : DESTINATIONS.find(({ view }) => view === navView)!.label}
            today={today}
            activityTypes={activityTypes}
            workstreams={workstreams}
            clients={clients}
            people={people}
            hasPeopleFailed={hasFailed("people")}
            onClose={closeTaskPanel}
            onOpenAlert={openAlert}
            onOpenTask={openTaskPanel}
          />
        ) : null
      }
      overlays={
        <>
          {choice.message.confirmation}
          {clientDialog ? (
            <ClientFormDialog
              client={clientDialog.mode === "edit" ? clientDialog.client : undefined}
              onClose={() => setClientDialog(null)}
              onSaved={(client, isNew) => {
                setClientDialog(null);
                showToast({ body: isNew ? `${client.name} cadastrado.` : `${client.name} atualizado.` });
                if (isNew) openClient(client.slug);
                else if (client.slug !== filter.clientSlug && navView === "client") openClient(client.slug, "replace");
                else if (client.slug !== filter.clientSlug) {
                  setNavView("tasks");
                  setSearchText("");
                  navigate({ clientSlug: client.slug, status: null, workstreamId: null, search: "", taskCode: null });
                }
              }}
            />
          ) : null}

          {accountsClient ? (
            <AdAccountsDialog
              client={accountsClient}
              accounts={accounts}
              focusAccountId={focusedAccountId}
              focusReason={navView === "director" ? "budget" : "alert"}
              isLoading={accountsLoading}
              loadError={accountsError}
              onRetry={reloadAccounts}
              onChanged={handleAccountsChanged}
              onClose={closeAccounts}
            />
          ) : null}
        </>
      }
    >
      {gonePage ? (
        <ClientUnavailable page={gonePage} today={today} onOpenClients={() => showView("clients")} />
      ) : needsTopics ? (
        topicList ? (
          <>
            {hasFailed("topicChases") ? (
              <PartFailure title="Não foi possível conferir as cobranças de hoje" description="Escolha os assuntos manualmente ou tente de novo." />
            ) : null}
            {isChase ? <ChaseView choice={choice} /> : (
              <TopicsView
                onUse={() => showView("chase")}
                choice={choice}
                today={today}
                onOpen={(code) => openOverdue({ slice: "todas", clientSlug: filter.clientSlug!, holder: "client" }, code)}
              />
            )}
          </>
        ) : hasFailed("topics") || hasFailed("catalog") || hasFailed("client") ? (
          <PartFailure title="Não foi possível carregar os assuntos" />
        ) : (
          <Spinner size="sm" aria-label="Carregando assuntos" />
        )
      ) : navView === "client" ? (
        activePage ? (
          <ClientPageView
            page={activePage}
            director={director}
            onOpenLate={(holder) => openOverdue({ slice: "todas", clientSlug: filter.clientSlug!, holder })}
            onOpenAlert={openAlert}
            onOpenTask={openTaskPanel}
            onOpenTopic={(code) => openOverdue({ slice: "todas", clientSlug: filter.clientSlug!, holder: "client" }, code)}
            onOpenTasks={() => openList({ clientSlug: filter.clientSlug })}
          />
        ) : hasFailed("client") && isClientLanded ? (
          <PartFailure title="Não foi possível carregar este cliente" />
        ) : (
          <Spinner size="sm" aria-label="Carregando cliente" />
        )
      ) : navView === "today" ? (
        agenda ? (
          <TodayView
            agenda={agenda}
            clients={clientsOverview?.clients ?? null}
            onOpenTask={openTaskPanel}
            onOpenList={openBehind}
            // With no open task in the groups, what is left to see (the team's, the completed) is by stage.
            onOpenTasks={() => (agenda.total === 0 ? openList({ byStage: true }) : goToView("tasks"))}
            onOpenClients={() => showView("clients")}
            onCreateClient={() => setClientDialog({ mode: "create" })}
            onOpenDirector={() => showView("director")}
          />
        ) : hasFailed("today") ? (
          <PartFailure title="Não foi possível carregar o seu dia" />
        ) : null
      ) : navView === "clients" ? (
        clientsOverview ? (
          <ClientsView
            overview={clientsOverview}
            onOpenClient={openClient}
            onOpenTasks={(slug) => openList({ clientSlug: slug })}
            onOpenAlert={openAlert}
            onPrepare={prepareChase}
            onOpenWaiting={(slug) => openOverdue({ slice: "todas", clientSlug: slug, holder: "client" })}
            onCreateClient={() => setClientDialog({ mode: "create" })}
          />
        ) : hasFailed("clients") ? (
          <PartFailure title="Não foi possível carregar os clientes" />
        ) : null
      ) : navView === "director" ? (
        <DirectorSummary
          ref={directorRef}
          clients={clients}
          director={director}
          overdue={directorOverdue}
          hasOverdueFailed={hasFailed("overdue")}
          hasClientsFailed={hasFailed("catalog")}
          onOpenOverdue={openOverdue}
          alerts={hasFailed("alerts") ? null : openAlerts}
          onBack={() => backToView("tasks")}
          onOpenClient={openClient}
          onManageAccounts={openAccounts}
        />
      ) : navView === "alerts" ? (
        <AgentAlertsView
          alerts={alerts}
          hasFailed={hasFailed("alerts")}
          resolved={resolvedAlerts}
          lastRun={agentRun}
          lastRunReadAt={agentRunReadAt}
          runRequest={agentRunRequest}
          isAdmin={user.role === "admin"}
          syncedAt={agentSyncedAt}
          focusAlert={focusedAlert}
          onBack={() => backToView("tasks")}
          onOpenClient={openClient}
          onOpenAccount={openAlertAccount}
          onOpenTask={openTaskPanel}
          onRunFinished={() => router.refresh()}
        />
      ) : hasTasksFailed ? (
        <PartFailure title="Não foi possível carregar as tarefas" />
      ) : isOverdueList ? (
        <OverdueList
          key={plainListKey}
          page={overduePage}
          clients={clients}
          tasks={overdueList!}
          today={today}
          onOpenTask={openTaskPanel}
          backLabel={`Voltar para ${
            { today: "Hoje", topics: "Assuntos", clients: "Clientes", client: selectedClient?.name ?? "o cliente", director: "Diretoria" }[
              filter.origin ?? "today"
            ]
          }`}
          onBack={() => backToView(filter.origin ?? "today")}
        />
      ) : behindList ? (
        <OverdueList
          key={plainListKey}
          page={overduePage}
          clients={clients}
          tasks={behindList.lines}
          today={today}
          onOpenTask={openTaskPanel}
          backLabel="Voltar para Hoje"
          onBack={() => backToView("today")}
          emptyText="Nenhuma tarefa neste recorte."
        />
      ) : isOpeningPlainList ? (
        <Spinner size="sm" aria-label="Carregando tarefas" />
      ) : (
        taskArea
      )}
    </WorkspaceFrame>
  );
}
