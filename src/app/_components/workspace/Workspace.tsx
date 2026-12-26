"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type ComponentProps, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { useAnimatedLayout, type AnimatedLayout } from "@astryxdesign/core/hooks";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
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
import type { AuthUser } from "@/auth/users";
import type {
  ActivityType,
  AdAccount,
  AdAccountWithBudgets,
  AgentAlertListItem,
  AgentRun,
  AgentRunRequestWithRun,
  Client,
  ClientPage,
  ClientSummary,
  ClientsOverview,
  CompanionSummary,
  DirectorOverdue,
  DirectorSummaryData,
  OverdueTask,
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
import type { AgentNotice } from "./agentNotice";
import { alertsSentence, alertsTitle } from "./alertPhrases";
import { quietState } from "./quietState";
import type { NavView } from "./frameNav";
import { ClientFormDialog } from "./ClientFormDialog";
import { ClientPageView, ClientUnavailable } from "./ClientPageView";
import { clientSentence } from "./clientPageCopy";
import { clientsSentence } from "./clientsCopy";
import { ClientsView } from "./ClientsView";
import { CommandPalette } from "./CommandPalette";
import { DirectorSummary } from "./DirectorSummary";
import { NoClientsState, NoResultsState, NoTasksState } from "./EmptyStates";
import type { OverdueTarget } from "./OverdueAges";
import { OverdueList, overdueSubtitle } from "./OverdueList";
import { formatTodayTitle } from "./dates";
import { BackIcon } from "./FrameMarks";
import { STATUS_OPTIONS, isTaskStatus } from "./labels";
import { clientFacts, formatWorkspaceSubtitle } from "./workspaceSubtitle";
import {
  filterClickRequest,
  initialFilterSync,
  markFilterRequested,
  navigationBase,
  resolveFilterLanding,
  sameWorkspaceFilter,
} from "./filterSync";
import { QuickCreateDialog } from "./QuickCreateDialog";
import { useQuickCreate } from "./useQuickCreate";
import { initialSearchSync, markSearchSubmitted, resolveSearchSync } from "./searchSync";
import { TaskGroups } from "./TaskGroups";
import { TaskGroupTabs } from "./TaskGroupTabs";
import { useListExpansion } from "./useListExpansion";
import { TaskPanel, type TaskPanelData, type TaskPanelView } from "./TaskPanel";
import { dayTitle, daySubtitle, sliceSubtitle, sliceTitle } from "./todayCopy";
import { TodayView } from "./TodayView";
import type { AssistantQuota, Chat } from "@/assistant/history";
import { useAssistant } from "./useAssistant";
import { useToday } from "./useToday";
import { useIsCompact, useIsPhone } from "./useViewport";
import { WorkspaceFrame } from "./WorkspaceFrame";

const ALL_OPTION = "all";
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
  groups = null,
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
  /** Tarefas by group (TaskGroupTabs), in place of the list by stage. */
  groups?: ReactNode;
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
      ) : groups ? (
        groups
      ) : (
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
        </VStack>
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
  user,
  initialChat = null,
  initialQuota = null,
  clients,
  tasks,
  statusCounts,
  taskGroupList = null,
  summary,
  activityTypes,
  workstreams,
  alerts = [],
  resolvedAlerts,
  alertsNotice = null,
  clientsOverview = null,
  clientsNotice = null,
  clientPage = null,
  clientNotice = null,
  director,
  directorOverdue = null,
  agentRun = null,
  agentRunReadAt,
  agentRunRequest = null,
  agentSyncedAt = null,
  filter,
  pageClientSlug,
  initialView = "tasks",
  taskPanel = null,
  todayOverview = null,
  overdueList = null,
  overdueTopicTitle = null,
  agenda = null,
  todayNotice = null,
  linesBehind = null,
}: {
  user: AuthUser;
  initialChat?: Chat | null;
  /** Questions left in the rolling hour when the assistant is configured; null when it is off. */
  initialQuota?: AssistantQuota | null;
  clients: ClientSummary[];
  tasks: WorkspaceTask[];
  statusCounts?: Partial<Record<TaskStatus, number>>;
  /** The open group of Tarefas and the count of all four; without it, Tarefas is the list by stage. */
  taskGroupList?: TaskGroupList | null;
  summary: CompanionSummary;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  /** Every agent alert; defaulted so tests focused elsewhere omit the agent. */
  alerts?: AgentAlertListItem[];
  /** The last resolved ones, summed up for "Alertas"; defaulted there. */
  resolvedAlerts?: ResolvedAlerts;
  /** What the agent says in "Alertas"; null when no rule applies. */
  alertsNotice?: AgentNotice | null;
  /** The screen "Clientes" for the viewer; defaulted so tests focused elsewhere omit it. */
  clientsOverview?: ClientsOverview | null;
  /** What the agent says in "Clientes"; null when no rule applies. */
  clientsNotice?: AgentNotice | null;
  /** The page of the client in the address, or why there is none; defaulted so tests focused elsewhere omit it. */
  clientPage?: ClientPage | null;
  /** What the agent says in the page of a client; null when no rule applies. */
  clientNotice?: AgentNotice | null;
  /** Director summary snapshot (accounts, spend through yesterday, budgets); defaulted for tests. */
  director?: DirectorSummaryData;
  /** Overdue block of Diretoria; defaulted so tests focused elsewhere omit it. */
  directorOverdue?: DirectorOverdue | null;
  /** Latest Meta Ads round; defaulted so tests focused elsewhere omit the agent. */
  agentRun?: AgentRun | null;
  /** When `agentRun` was read; defaulted for tests. */
  agentRunReadAt?: Date;
  /** Latest "Verificar agora" request with its answering run; defaulted for tests. */
  agentRunRequest?: AgentRunRequestWithRun | null;
  /** Newest sync instant recorded in the agent alerts; defaulted so tests focused elsewhere omit the agent. */
  agentSyncedAt?: Date | null;
  filter: WorkspaceFilter;
  /** The client slug from the address, even when that client is no longer listed. */
  pageClientSlug: string | null;
  /** Initial view requested in the URL (?visao=hoje|tarefas|clientes|alertas|diretoria, or ?cliente= alone). */
  initialView?: NavView;
  /** Task requested by the direct link (?tarefa=IN-123); defaulted so tests focused elsewhere omit it. */
  taskPanel?: TaskPanelData | null;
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
  /** Title of the topic that cuts that list, when one does. */
  overdueTopicTitle?: string | null;
}) {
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
  // Client of the dialog on screen: a change confirmed late, after another client was opened, must not
  // load its accounts into that other dialog.
  const accountsClientIdRef = useRef<string | null>(null);
  // What else reloads when an account changes: the alerts list that asked for the dialog.
  const [accountsOnChanged, setAccountsOnChanged] = useState<{ run: (account: AdAccount) => void } | null>(null);
  const [quota, setQuota] = useState<AssistantQuota | null>(initialQuota);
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
    accountsOpenerRef.current?.focus();
  };

  // "Abrir conta" of an alert: the accounts of its client, over the alerts view, so the filter stays. The
  // account is found by id; the name in the alert is only text.
  const openAlertAccount = (alert: AgentAlertListItem, onChanged: (account: AdAccount) => void) => {
    const client = clients.find((candidate) => candidate.id === alert.clientId);
    if (!client) {
      showToast({ body: "O cliente deste aviso está arquivado ou não existe mais." });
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
  const go = (url: string, mode: "push" | "replace") => {
    if (mode === "push" && typeof router.push === "function") router.push(url, { scroll: false });
    else router.replace(url, { scroll: false });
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
  const panelOpenerRef = useRef<HTMLElement | null>(null);
  if (filter.taskCode !== syncedUrlTaskCode) {
    setSyncedUrlTaskCode(filter.taskCode);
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
  const panel: TaskPanelView | null = panelCode
    ? taskPanel && taskPanel.code === panelCode
      ? {
          code: panelCode,
          task: taskPanel.task,
          ...(taskPanel.sourceAlert ? { sourceAlert: taskPanel.sourceAlert } : {}),
          isLoading: false,
        }
      : { code: panelCode, task: null, isLoading: true }
    : null;

  // Panel navigations do not fade the list: it stays usable while the drawer is open. The view behind
  // the panel travels in the address so a reload keeps it and closing returns focus to the opener.
  const navigatePanel = (next: WorkspaceFilter, view: NavView = navView, mode: "push" | "replace" = "replace") => {
    setFilterSync((state) => markFilterRequested(state, next));
    go(workspaceAddress(next, view), mode);
  };

  // A filter click carries the current search text, so the click never drops what was typed, and submits it
  // like the debounced send, so the click response never rewrites text typed after it; the navigation it sends
  // restarts this effect, which cancels the debounced send the click supersedes
  const navigateFilter = (patch: Partial<WorkspaceFilter>) => {
    const { next, submittedSearch } = filterClickRequest(navigationBase(filterSync, filter), patch, searchText);
    setSyncState((state) => markSearchSubmitted(state, submittedSearch));
    navigate(next);
  };

  useEffect(() => {
    const base = navigationBase(filterSync, filter);
    const search = normalizeSearch(searchText);
    if (search === base.search) return;
    const timer = setTimeout(() => {
      setSyncState((state) => markSearchSubmitted(state, search));
      const next = { ...navigationBase(filterSync, filter), search };
      setFilterSync((state) => markFilterRequested(state, next));
      startNavigation(() => router.replace(workspaceAddress(next, navView), { scroll: false }));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchText, filter, filterSync, router, navView]);

  const selectedClient = clients.find((client) => client.slug === filter.clientSlug) ?? null;
  const quickCreate = useQuickCreate({ clients, selectedClient, pageClientSlug });
  const openAlerts = alerts.filter((alert) => alert.state === "open");
  const hasNarrowingFilter = Boolean(filter.status || filter.workstreamId || filter.search || filter.late);
  // Same list while the fronts do not change, so typing in the quick create does not redraw the task rows.
  const activeWorkstreams = useMemo(() => workstreams.filter((front) => !front.archivedAt), [workstreams]);
  const hasAnyTasks = statusCounts
    ? Object.values(statusCounts).some((count) => (count ?? 0) > 0)
    : tasks.length > 0;

  const showAllTasks = (mode: "push" | "replace" = "replace") => {
    if (mode === "push") historyOriginRef.current = screenKey(navView, navigationBase(filterSync, filter));
    setFocusedAlert(null);
    setNavView("tasks");
    if (panelCode) setPanelOverride({ closed: true });
    // Clear the field at once: our own late landing must not resurrect the search being cleared
    setSearchText("");
    // The way of seeing the list is not a filter: it stays.
    const { byStage, group } = navigationBase(filterSync, filter);
    navigate({
      clientSlug: null,
      status: null,
      workstreamId: null,
      search: "",
      taskCode: null,
      ...(byStage ? { byStage } : {}),
      ...(group ? { group } : {}),
    }, mode);
  };

  // The page of a client takes no filter: whatever the list was narrowed by stays behind.
  const openClient = (slug: string, mode: "push" | "replace" = "push") => {
    setFocusedAlert(null);
    if (panelCode) setPanelOverride({ closed: true });
    if (mode === "push") historyOriginRef.current = screenKey(navView, navigationBase(filterSync, filter));
    setNavView("client");
    setSearchText("");
    const next = { ...EMPTY_WORKSPACE_FILTER, clientSlug: slug };
    setFilterSync((state) => markFilterRequested(state, next));
    startNavigation(() => go(workspaceAddress(next, "client"), mode));
  };

  const openTaskPanel = (code: string) => {
    if (panelCode === code) return;
    // Navigating from inside the panel (e.g. a subtask's link back to its principal) keeps the opener that
    // opened it: the button clicked is inside the panel and unmounts with the swap, so returning focus to
    // it on close would lose focus instead of giving it back to whoever opened the panel.
    if (panelCode === null) {
      panelOpenerRef.current =
        typeof document !== "undefined" && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    }
    setPanelOverride({ code });
    navigatePanel({ ...navigationBase(filterSync, filter), taskCode: code });
  };

  const closeTaskPanel = () => {
    if (panelCode === null) return;
    setPanelOverride({ closed: true });
    navigatePanel({ ...navigationBase(filterSync, filter), taskCode: null });
  };

  // The badge of a task created by an agent alert leads back to the alert: closes the panel, goes to
  // the alerts view and focuses that alert in its state.
  const openAlertFromTask = (alert: AgentAlertListItem) => {
    showView("alerts");
    setFocusedAlert(alert);
  };

  // The view lives in the address, so every switch writes it: a reload opens what was on screen. Leaving the
  // overdue list, only reached through a number of another screen, drops its slice. Forward switches push
  // a history entry; an in-app back affordance replaces it, so browser Back does not return to the screen
  // the person just left in-app.
  const isListed = (slug: string | null) => clients.some((client) => client.slug === slug);
  const showView = (view: NavView, mode: "push" | "replace" = "push") => {
    setFocusedAlert(null);
    const base = navigationBase(filterSync, filter);
    if (panelCode) setPanelOverride({ closed: true });
    if (opensPlainList(base)) {
      historyOriginRef.current = mode === "push" ? screenKey(navView, base) : null;
      // Its client was picked by the number clicked, so it does not survive the way back to the screen of that
      // number; a client that is gone does not survive the way out at all.
      const isWayBack = view === "today" || view === base.origin;
      const keepsClient = view === "client" || (!isWayBack && isListed(base.clientSlug));
      const next = { ...withoutPlainList(base), ...(keepsClient ? {} : { clientSlug: null }), taskCode: null };
      if (view === "tasks") navigate(next, mode);
      else navigatePanel(next, view, mode);
    } else if (view !== navView || panelCode) {
      historyOriginRef.current = mode === "push" ? screenKey(navView, base) : null;
      // The client of a page is that page's, not a filter the person chose for the next screen.
      const keepsClient = navView !== "client" && isListed(base.clientSlug);
      navigatePanel({ ...base, ...(keepsClient ? {} : { clientSlug: null }), taskCode: null }, view, mode);
    }
    setNavView(view);
  };

  const openAlertsView = () => showView("alerts");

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
    if (isCompact && view === "tasks" && navView !== "tasks") showView(view);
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
      ...(navView === "director" || navView === "clients" || navView === "client" ? { origin: navView } : {}),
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
      startNavigation(() => router.back());
      return;
    }
    showView(target, "replace");
  };
  const behindList = navView === "tasks" && filter.behind && linesBehind ? { slice: filter.behind, lines: linesBehind } : null;
  const isOverdueList = navView === "tasks" && Boolean(filter.overdue) && overdueList !== null;
  // Another list, such as one a jump in the history lands on, starts again from its first lines.
  const plainListKey = workspaceFilterQuery({ ...filter, taskCode: null });
  const requested = navigationBase(filterSync, filter);
  const isOpeningPlainList = navView === "tasks" && !opensPlainList(filter) && opensPlainList(requested);
  // The page that landed is of the client asked for last; until then its name is all there is to show.
  const isClientLanded = filter.clientSlug === requested.clientSlug;
  const page = navView === "client" && isClientLanded ? clientPage : null;
  const activePage = page?.state === "active" ? page : null;
  // Archived or unknown, on its page or in Tarefas: the screen says so, and no list stands in for it.
  const gonePage =
    clientPage && clientPage.state !== "active" && isClientLanded && (navView === "client" || (navView === "tasks" && !isNavigating && !filter.overdue))
      ? clientPage
      : null;
  const pageClient = navView === "client" ? (clients.find(({ slug }) => slug === requested.clientSlug) ?? null) : null;
  const overdueScope = selectedClient?.name ?? (filter.otherClients ? "outros clientes" : null);

  // "Hoje", Clientes, Diretoria and the list behind their numbers are counted on the server: once the day turns (or the tab comes back on
  // another day) they are yesterday's.
  const dataDay = agenda?.today ?? clientsOverview?.today ?? todayOverview?.today;
  const showsDayCounts =
    navView === "today" || navView === "clients" || navView === "client" || navView === "director" || (navView === "tasks" && opensPlainList(filter));
  const refreshedDay = useRef<string | null>(null);
  useEffect(() => {
    if (!showsDayCounts || !dataDay || dataDay === today || refreshedDay.current === today) return;
    refreshedDay.current = today;
    router.refresh();
  }, [showsDayCounts, dataDay, today, router]);

  // The front filter lists the selected client's fronts, or every client's grouped, when none is selected.
  // The label carries the client too: fronts can share a name across clients, and the closed selector
  // must still say which client's front is filtering.
  const frontLabel = (candidate: Workstream) => {
    const owner = clients.find((client) => client.id === candidate.clientId);
    return owner ? `${candidate.name} · ${owner.name}` : candidate.name;
  };
  const frontOptions: ComponentProps<typeof Selector>["options"] = selectedClient
    ? activeWorkstreams
        .filter((front) => front.clientId === selectedClient.id)
        .map((front) => ({ value: front.id, label: frontLabel(front) }))
    : clients.flatMap((client) => {
        const fronts = activeWorkstreams
          .filter((front) => front.clientId === client.id)
          .map((front) => ({ value: front.id, label: frontLabel(front) }));
        return fronts.length === 0 ? [] : [{ type: "section" as const, title: client.name, options: fronts }];
      });

  const headerTitle =
    navView === "today"
      ? agenda
        ? dayTitle(agenda)
        : "Hoje"
      : gonePage
      ? gonePage.state === "archived"
        ? gonePage.name
        : "Cliente não encontrado"
      : navView === "client"
      ? (activePage?.name ?? pageClient?.name ?? "Cliente")
      : navView === "clients"
      ? "Clientes"
      : navView === "director"
      ? "Resumo Executivo · Diretoria"
      : navView === "alerts"
        ? alertsTitle(openAlerts)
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
        : headerTitle;
  useEffect(() => {
    document.title = `${tabTitle} · Inout`;
  }, [tabTitle]);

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
  const hasPhrase = isToday || isClients || isClientPage || navView === "alerts";
  const isAgencyWide = agenda?.isAgencyWide ?? todayOverview?.isAgencyWide ?? user.role === "admin";
  const listSubtitle = formatWorkspaceSubtitle({
    navView,
    selectedClient,
    filter,
    statusCounts,
    tasks,
    summary,
    openAlertCount: openAlerts.length,
  });
  // The address may name a client that is gone: the empty list is not "nothing late anywhere".
  const isMissingClient = isOverdueList && pageClientSlug !== null && !selectedClient;
  const isGrouped = navView === "tasks" && taskGroupList !== null;
  /** The filters and the way of seeing the list; a list behind a number has neither. */
  const hasFilters = navView === "tasks" && !isOverdueList && !behindList && !isOpeningPlainList && !gonePage;
  /** The redesigned screens (#160); the list of one client is named after its page, smaller. */
  const hasLargeTitle = hasPhrase || (hasFilters && !selectedClient);
  const headerSubtitle = isOpeningPlainList
    ? "Carregando tarefas…"
    : isToday
      ? agenda && daySubtitle(agenda)
    : isClients
      ? clientsOverview && clientsSentence(clientsOverview)
    : isClientPage
      ? activePage
        ? clientSentence(activePage)
        : gonePage && (gonePage.state === "archived" ? "Este cliente está arquivado." : "Nenhum cliente tem este endereço.")
    : navView === "alerts"
      ? alertsSentence(openAlerts, quietState(agentRun, agentRunReadAt ?? new Date()))
    : behindList
      ? sliceSubtitle(behindList.lines.length, behindList.slice, isAgencyWide)
    : isGrouped && !isOverdueList
      ? selectedClient && clientFacts(selectedClient).join(" · ")
    : isMissingClient
      ? "Cliente não encontrado ou arquivado"
    : isOverdueList && filter.overdue
      ? overdueSubtitle(
          overdueList!.length,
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
  const taskArea = (
    <WorkspaceTaskArea
      clients={clients}
      selectedClient={selectedClient}
      workstreams={activeWorkstreams}
      tasks={tasks}
      statusCounts={statusCounts}
      groups={
        taskGroupList && (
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
            onShowByStage={() => navigateFilter({ byStage: true })}
            onClearFilters={showAllTasks}
          />
        )
      }
      filter={filter}
      activityTypes={activityTypes}
      today={today}
      hasAnyTasks={hasAnyTasks}
      hasNarrowingFilter={hasNarrowingFilter}
      isNavigating={isNavigating}
      isSearching={isSearching}
      onCreateClient={() => setClientDialog({ mode: "create" })}
      onClearFilters={showAllTasks}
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
      onRemoved={isMenuOnly ? () => showView("clients", "replace") : showAllTasks}
      onManageAccounts={() => openAccounts(client)}
    />
  );
  // The way up from the page of a client and from the tasks of one, over the title.
  const wayUp = isClientPage
    ? ({ label: "Clientes", view: "clients" } as const)
    : hasFilters && selectedClient
      ? ({ label: selectedClient.name, view: "client" } as const)
      : null;

  return (
    <WorkspaceFrame
      contentRef={contentRef}
      nav={{
        user,
        alertCount: openAlerts.length,
        navView: navView === "client" ? "clients" : navView,
        isAdmin: user.role === "admin",
        onNavigate: openTab,
      }}
      top={
        <>
          <CommandPalette
            clients={clients}
            onOpenTask={openTaskPanel}
            onOpenClient={openClient}
            onOpenView={goToView}
            onNewTask={() => setIsNewTaskOpen(true)}
          />
          <QuickCreateDialog
            isOpen={isNewTaskOpen}
            onOpenChange={setIsNewTaskOpen}
            clients={clients}
            workstreams={activeWorkstreams}
            today={today}
            quickCreate={quickCreate}
          />
        </>
      }
      agent={{
        assistant,
        lastRun: agentRun,
        lastRunReadAt: agentRunReadAt,
        today,
        onOpenTask: openTaskPanel,
        notice: {
          today: todayNotice,
          clients: clientsNotice,
          client: activePage && clientNotice,
          alerts: alertsNotice,
          tasks: null,
          director: null,
        }[navView],
        onNoticeAction: ({ action }) => action && showView(action.view),
      }}
      header={
        <HStack hAlign="between" vAlign={isClients || isClientPage ? "start" : "center"} gap={3} wrap="wrap" width="100%">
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
          <VStack className={isClients || isClientPage ? "inout-clients-title" : undefined} gap={hasPhrase ? 2 : 0.5}>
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
              (activePage && !activePage.isAgencyWide) ? (
              <Text type="supporting" color="secondary">
                Aqui contam só as suas tarefas.
              </Text>
            ) : null}
          </VStack>
          {isClients && clientsOverview && clientsOverview.clients.length > 0 ? (
            <Button size="lg" variant="secondary" label="Novo cliente" onClick={() => setClientDialog({ mode: "create" })} />
          ) : null}
          {activePage && selectedClient ? clientActions(selectedClient, true) : null}
          {navView === "tasks" && !gonePage ? (
            <HStack gap={2} vAlign="center" wrap="wrap">
              {selectedClient ? clientActions(selectedClient, false) : null}
              {hasFilters ? (
                <Button
                  variant="ghost"
                  label={isGrouped ? "Ver por etapa" : "Ver por grupo"}
                  onClick={() =>
                    navigateFilter(
                      isGrouped
                        ? { byStage: true }
                        : // The groups have no completed task to show.
                          { byStage: undefined, ...(filter.status === "done" ? { status: null } : {}) },
                    )
                  }
                />
              ) : null}
            </HStack>
          ) : null}
          {hasFilters ? (
            // Short screens fold the filters away (globals.css) only while no filter is active, so an
            // active narrowing (status, front or search) always stays visible enough to clear.
            <HStack
              gap={2}
              vAlign="center"
              wrap="wrap"
              width="100%"
              className={hasNarrowingFilter ? undefined : "inout-phone-filters"}
            >
              <Selector
                label="Filtrar por status"
                isLabelHidden
                size="md"
                options={[{ value: ALL_OPTION, label: "Todos os status" }, ...STATUS_OPTIONS]}
                value={filter.status ?? ALL_OPTION}
                onChange={(value) => navigateFilter({ status: isTaskStatus(value) ? value : null })}
                width={170}
              />
              {frontOptions.length > 0 ? (
                <Selector
                  label={front ? `Filtrar por frente: ${frontLabel(front)}` : "Filtrar por frente"}
                  isLabelHidden
                  size="md"
                  options={[{ value: ALL_OPTION, label: "Todas as frentes" }, ...frontOptions]}
                  value={filter.workstreamId ?? ALL_OPTION}
                  onChange={(value) => navigateFilter({ workstreamId: value === ALL_OPTION ? null : value })}
                  width={170}
                />
              ) : null}
              <TextInput
                label="Buscar tarefa"
                isLabelHidden
                type="search"
                size="md"
                startIcon="search"
                placeholder="Buscar tarefa..."
                hasClear
                width={240}
                value={searchText}
                onChange={setSearchText}
              />
            </HStack>
          ) : null}
        </HStack>
      }
      overlays={
        <>
          <TaskPanel
            isOpen={panel !== null}
            panel={panel}
            today={today}
            activityTypes={activityTypes}
            workstreams={workstreams}
            clients={clients}
            returnFocusRef={panelOpenerRef}
            onClose={closeTaskPanel}
            onOpenAlert={openAlertFromTask}
            onOpenTask={openTaskPanel}
          />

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
      ) : navView === "client" ? (
        activePage ? (
          <ClientPageView
            page={activePage}
            director={director}
            onOpenLate={(holder) => openOverdue({ slice: "todas", clientSlug: filter.clientSlug!, holder })}
            onOpenAlerts={openAlertsView}
            onOpenTask={openTaskPanel}
            onOpenTopic={(code) => openOverdue({ slice: "todas", clientSlug: filter.clientSlug!, holder: "client" }, code)}
            onOpenTasks={() => openList({ clientSlug: filter.clientSlug })}
          />
        ) : (
          <Spinner size="sm" aria-label="Carregando cliente" />
        )
      ) : navView === "today" ? (
        agenda ? (
          <TodayView
            agenda={agenda}
            onOpenTask={openTaskPanel}
            onOpenList={openBehind}
            // With no open task in the groups, what is left to see (the team's, the completed) is by stage.
            onOpenTasks={() => (agenda.total === 0 ? openList({ byStage: true }) : goToView("tasks"))}
            onOpenDirector={() => showView("director")}
          />
        ) : null
      ) : navView === "clients" ? (
        clientsOverview ? (
          <ClientsView
            overview={clientsOverview}
            onOpenClient={openClient}
            onOpenTasks={(slug) => openList({ clientSlug: slug })}
            onOpenAlerts={openAlertsView}
            onOpenWaiting={(slug) => openOverdue({ slice: "todas", clientSlug: slug, holder: "client" })}
            onCreateClient={() => setClientDialog({ mode: "create" })}
          />
        ) : null
      ) : navView === "director" ? (
        <DirectorSummary
          clients={clients}
          director={director}
          overdue={directorOverdue}
          onOpenOverdue={openOverdue}
          alerts={openAlerts}
          onBack={() => backToView("tasks")}
          onManageAccounts={(client) => openAccounts(client)}
        />
      ) : navView === "alerts" ? (
        <AgentAlertsView
          alerts={alerts}
          resolved={resolvedAlerts}
          lastRun={agentRun}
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
      ) : isOverdueList ? (
        <OverdueList
          key={plainListKey}
          tasks={overdueList!}
          today={today}
          onOpenTask={openTaskPanel}
          backLabel={`Voltar para ${
            { today: "Hoje", clients: "Clientes", client: selectedClient?.name ?? "o cliente", director: "Diretoria" }[
              filter.origin ?? "today"
            ]
          }`}
          onBack={() => backToView(filter.origin ?? "today")}
        />
      ) : behindList ? (
        <OverdueList
          key={plainListKey}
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
