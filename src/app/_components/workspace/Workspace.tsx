"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { AppShell } from "@astryxdesign/core/AppShell";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { useAnimatedLayout, type AnimatedLayout } from "@astryxdesign/core/hooks";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, Layout, LayoutContent, LayoutFooter, LayoutHeader, LayoutPanel, VStack } from "@astryxdesign/core/Layout";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useToast } from "@astryxdesign/core/Toast";
import { listAdAccountsAction } from "@/app/actions";
import { normalizeSearch, VIEW_PARAM, workspaceFilterQuery, type WorkspaceFilter } from "@/app/workspace-filter";
import type { AuthUser } from "@/auth/users";
import type {
  ActivityType,
  AdAccount,
  AdAccountWithBudgets,
  AgentAlertListItem,
  AgentAlertSeverity,
  AgentRun,
  AgentRunRequestWithRun,
  Client,
  ClientSummary,
  CompanionSummary,
  DirectorSummaryData,
  OverdueTask,
  PriorityItem,
  PriorityTaskItem,
  TaskDueGroup,
  TaskStatus,
  TodayOverview,
  WorkspaceTask,
  Workstream,
} from "@/data/types";
import { AdAccountsDialog } from "./AdAccountsDialog";
import { AgentAlertsView } from "./AgentAlertsView";
import { AppSideNav, type NavView } from "./AppSideNav";
import { ClientActions } from "./ClientActions";
import { ClientFormDialog } from "./ClientFormDialog";
import { CommandPalette } from "./CommandPalette";
import { CompanionPanel } from "./CompanionPanel";
import { DirectorSummary } from "./DirectorSummary";
import { NoClientsState, NoResultsState, NoTasksState } from "./EmptyStates";
import { OverdueList, overdueSubtitle } from "./OverdueList";
import { PhoneTabBar, type PhoneTab } from "./PhoneNav";
import { PriorityBlock } from "./PriorityBlock";
import { formatTodayTitle } from "./dates";
import { STATUS_OPTIONS, isTaskStatus } from "./labels";
import { formatWorkspaceSubtitle } from "./workspaceSubtitle";
import {
  filterClickRequest,
  initialFilterSync,
  markFilterRequested,
  navigationBase,
  resolveFilterLanding,
  sameWorkspaceFilter,
} from "./filterSync";
import { QuickCreateBar } from "./QuickCreateBar";
import { useQuickCreate, type QuickCreate } from "./useQuickCreate";
import { initialSearchSync, markSearchSubmitted, resolveSearchSync } from "./searchSync";
import { TaskDueGroups } from "./TaskDueGroups";
import { TaskGroups } from "./TaskGroups";
import { useListExpansion } from "./useListExpansion";
import { TaskPanel, type TaskPanelData, type TaskPanelView } from "./TaskPanel";
import { TodayView, type OverdueTarget } from "./TodayView";
import type { AssistantQuota, Chat } from "@/assistant/history";
import { useAssistant } from "./useAssistant";
import { DESKTOP_COMPANION_WIDTH, useDesktopCompanionOpen } from "./useDesktopCompanion";
import { useToday } from "./useToday";
import { useIsCompact, useIsPhone } from "./useViewport";

const ALL_OPTION = "all";
const SEARCH_DEBOUNCE_MS = 300;

/** Address for a panel open/close: the filters plus the view behind the panel (omitted on the task view). */
function panelAddress(next: WorkspaceFilter, view: NavView): string {
  const query = workspaceFilterQuery(next);
  if (view === "tasks") return `/${query}`;
  const viewQuery = `${VIEW_PARAM}=${view === "today" ? "hoje" : view === "alerts" ? "alertas" : "diretoria"}`;
  return `/${query ? `${query}&${viewQuery}` : `?${viewQuery}`}`;
}

/** The same filter without the overdue slice "Hoje" opened. */
function withoutOverdue(filter: WorkspaceFilter): WorkspaceFilter {
  const next = { ...filter };
  delete next.overdue;
  delete next.otherClients;
  return next;
}

type ClientDialog = { mode: "create" } | { mode: "edit"; client: Client } | null;

/**
 * Central task area rendered on the home view: keeps QuickCreateBar always responsive and communicates
 * route transitions in the task region without flashing empty states.
 */
export function WorkspaceTaskArea({
  clients,
  selectedClient,
  workstreams,
  tasks,
  statusCounts,
  dueCounts,
  filter,
  activityTypes,
  today,
  hasAnyTasks,
  hasNarrowingFilter,
  isNavigating,
  isSearching,
  priorities = [],
  onCreateClient,
  onClearFilters,
  onOpenPriorityTask,
  onOpenAlerts,
  newTaskSignal = 0,
  onNewTaskHandled,
  animatedLayout,
  quickCreate,
}: {
  clients: ClientSummary[];
  selectedClient: ClientSummary | null;
  workstreams: Workstream[];
  tasks: WorkspaceTask[];
  statusCounts?: Partial<Record<TaskStatus, number>>;
  dueCounts?: Partial<Record<TaskDueGroup, number>>;
  /** Shared layout handle so task lists and collapsibles animate their size changes. */
  animatedLayout?: AnimatedLayout;
  filter: WorkspaceFilter;
  activityTypes: ActivityType[];
  today: string;
  hasAnyTasks: boolean;
  hasNarrowingFilter: boolean;
  isNavigating: boolean;
  isSearching: boolean;
  /** "Comece por aqui"; defaulted so tests focused on the list omit it. */
  priorities?: PriorityItem[];
  onCreateClient: () => void;
  onClearFilters: () => void;
  onOpenPriorityTask?: (task: PriorityTaskItem["task"]) => void;
  onOpenAlerts?: () => void;
  /** Increments when the command palette asks to focus the quick create title. */
  newTaskSignal?: number;
  onNewTaskHandled?: () => void;
  quickCreate: QuickCreate;
}) {
  const isPhone = useIsPhone();
  // Held here so a search with no result, which takes the list off the screen, forgets nothing.
  const expansion = useListExpansion(filter, selectedClient?.id ?? null);
  return (
    <VStack gap={isPhone ? 4 : 5} paddingBlockEnd={6}>
      <QuickCreateBar
        today={today}
        clients={clients}
        workstreams={workstreams}
        focusSignal={newTaskSignal}
        onFocusHandled={onNewTaskHandled}
        quickCreate={quickCreate}
      />
      {clients.length > 0 && !hasNarrowingFilter && onOpenPriorityTask && onOpenAlerts ? (
        <PriorityBlock items={priorities} today={today} onOpenTask={onOpenPriorityTask} onOpenAlerts={onOpenAlerts} />
      ) : null}
      {clients.length === 0 ? (
        <NoClientsState onCreateClient={onCreateClient} />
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
              {filter.groupBy === "due" ? (
                <TaskDueGroups
                  tasks={tasks}
                  clients={clients}
                  today={today}
                  activityTypes={activityTypes}
                  workstreams={workstreams}
                  dueCounts={dueCounts}
                  filter={filter}
                  selectedClientId={selectedClient?.id ?? null}
                  animatedLayout={animatedLayout}
                  expansion={expansion}
                />
              ) : (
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
              )}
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
 * The work area at "/" (approved prototype, three regions): dark SideNav, central task list and Companion panel.
 * Data comes from the server page as props; filters live in the URL; mutations are server actions that refresh
 * the page. This component only arranges the regions and keeps view state.
 */
export function Workspace({
  user,
  initialChat = null,
  initialQuota = null,
  clients,
  tasks,
  statusCounts,
  dueCounts,
  summary,
  activityTypes,
  workstreams,
  alerts = [],
  director,
  agentRun = null,
  agentRunReadAt,
  agentRunRequest = null,
  agentSyncedAt = null,
  clientAlertSeverity = {},
  priorities = [],
  filter,
  pageClientSlug,
  initialView = "tasks",
  taskPanel = null,
  todayOverview = null,
  overdueList = null,
}: {
  user: AuthUser;
  initialChat?: Chat | null;
  /** Questions left in the rolling hour when the assistant is configured; null when it is off. */
  initialQuota?: AssistantQuota | null;
  clients: ClientSummary[];
  tasks: WorkspaceTask[];
  statusCounts?: Partial<Record<TaskStatus, number>>;
  /** Due bucket counts when the address asks for the due grouping (?grupo=prazo). */
  dueCounts?: Partial<Record<TaskDueGroup, number>>;
  summary: CompanionSummary;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  /** Every agent alert; defaulted so tests focused elsewhere omit the agent. */
  alerts?: AgentAlertListItem[];
  /** Director summary snapshot (accounts, spend through yesterday, budgets); defaulted for tests. */
  director?: DirectorSummaryData;
  /** Latest Meta Ads round; defaulted so tests focused elsewhere omit the agent. */
  agentRun?: AgentRun | null;
  /** When `agentRun` was read; defaulted for tests. */
  agentRunReadAt?: Date;
  /** Latest "Rodar agora" request with its answering run; defaulted for tests. */
  agentRunRequest?: AgentRunRequestWithRun | null;
  /** Newest sync instant recorded in the agent alerts; defaulted so tests focused elsewhere omit the agent. */
  agentSyncedAt?: Date | null;
  /** Worst open alert severity per client; defaulted so tests focused elsewhere omit the agent. */
  clientAlertSeverity?: Partial<Record<string, AgentAlertSeverity>>;
  /** "Comece por aqui": the items ranked first; defaulted so tests focused elsewhere omit it. */
  priorities?: PriorityItem[];
  filter: WorkspaceFilter;
  /** The client slug from the address, even when that client is no longer listed. */
  pageClientSlug: string | null;
  /** Initial view requested in the URL (?visao=hoje|alertas|diretoria). */
  initialView?: NavView;
  /** Task requested by the direct link (?tarefa=IN-123); defaulted so tests focused elsewhere omit it. */
  taskPanel?: TaskPanelData | null;
  /** Numbers of the "Hoje" view; defaulted so tests focused elsewhere omit it. */
  todayOverview?: TodayOverview | null;
  /** The overdue list asked for in the address; defaulted so tests focused elsewhere omit it. */
  overdueList?: OverdueTask[] | null;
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
  // The overdue slice rides in the "tasks" view, so it needs its own key beside the views.
  type HistoryOrigin = NavView | "overdue";
  const historyOriginRef = useRef<HistoryOrigin | null>(null);
  const screenKey = (view: NavView, from: WorkspaceFilter): HistoryOrigin =>
    view === "tasks" && from.overdue ? "overdue" : view;
  if (initialView !== syncedView) {
    setSyncedView(initialView);
    setNavView(initialView);
  }
  const [newTaskSignal, setNewTaskSignal] = useState(0);
  const [handledTaskSignal, setHandledTaskSignal] = useState(0);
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
  const [isCompanionSheetOpen, setIsCompanionSheetOpen] = useState(false);
  const [isDesktopCompanionOpen, setDesktopCompanionOpen] = useDesktopCompanionOpen();
  const [quota, setQuota] = useState<AssistantQuota | null>(initialQuota);
  // Alert the task panel badge leads back to; the alerts view switches to its state and highlights it.
  const [focusedAlert, setFocusedAlert] = useState<AgentAlertListItem | null>(null);
  const companionCollapseRef = useRef<HTMLButtonElement | null>(null);
  const companionTriggerRef = useRef<HTMLButtonElement | null>(null);
  const companionSheetReturnRef = useRef<HTMLButtonElement | null>(null);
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
    startNavigation(() => go(`/${workspaceFilterQuery(next)}`, mode));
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
    go(panelAddress(next, view), mode);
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
      startNavigation(() => router.replace(panelAddress(next, navView), { scroll: false }));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchText, filter, filterSync, router, navView]);

  const selectedClient = clients.find((client) => client.slug === filter.clientSlug) ?? null;
  const quickCreate = useQuickCreate({ clients, selectedClient, pageClientSlug });
  const openTaskCount = summary.openRootTaskCount ?? summary.openTaskCount;
  const openAlerts = alerts.filter((alert) => alert.state === "open");
  const hasNarrowingFilter = Boolean(filter.status || filter.workstreamId || filter.search);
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
    const groupBy = navigationBase(filterSync, filter).groupBy;
    navigate({
      clientSlug: null,
      status: null,
      workstreamId: null,
      search: "",
      taskCode: null,
      ...(groupBy === "due" ? { groupBy: "due" as const } : {}),
    }, mode);
  };

  // A front belongs to one client: switching clients drops a front of the previous one
  const openClient = (slug: string) => {
    setFocusedAlert(null);
    setNavView("tasks");
    navigateFilter({ clientSlug: slug, workstreamId: null, overdue: undefined, otherClients: undefined });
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

  // A task of the priority block (or the Companion "Comece por") opens in the detail panel, including a child
  // or grandchild; the list and its filters stay where they were.
  const openPriorityTask = (task: PriorityTaskItem["task"]) => {
    openTaskPanel(task.code);
  };

  // The view lives in the address, so every switch writes it: a reload opens what was on screen. Leaving the
  // overdue list, which is only reached through a number of "Hoje", drops its slice. Forward switches push
  // a history entry; an in-app back affordance replaces it, so browser Back does not return to the screen
  // the person just left in-app.
  const showView = (view: NavView, mode: "push" | "replace" = "push") => {
    setFocusedAlert(null);
    const base = navigationBase(filterSync, filter);
    if (panelCode) setPanelOverride({ closed: true });
    if (base.overdue) {
      historyOriginRef.current = mode === "push" ? screenKey(navView, base) : null;
      // Its client was picked by the number clicked, so it does not survive the way back to "Hoje"; a client
      // that is gone does not survive the way out at all.
      const keepsClient = view !== "today" && clients.some((client) => client.slug === base.clientSlug);
      const next = { ...withoutOverdue(base), ...(keepsClient ? {} : { clientSlug: null }), taskCode: null };
      if (view === "tasks") navigate(next, mode);
      else navigatePanel(next, view, mode);
    } else if (view !== navView || panelCode) {
      historyOriginRef.current = mode === "push" ? screenKey(navView, base) : null;
      navigatePanel({ ...base, taskCode: null }, view, mode);
    }
    setNavView(view);
  };

  const openAlertsView = () => showView("alerts");

  // Command palette "Nova tarefa": go to the task list and focus the quick create title.
  const focusNewTask = () => {
    showView("tasks");
    setNewTaskSignal((signal) => signal + 1);
  };

  const goToView = (view: NavView) => {
    if (view === "tasks") {
      setFocusedAlert(null);
      const alreadyHere =
        navView === "tasks" && !panelCode && !navigationBase(filterSync, filter).overdue;
      showAllTasks(alreadyHere ? "replace" : "push");
      return;
    }
    showView(view);
  };

  // A number of the "Hoje" view: the list behind it, with no other filter.
  const openOverdue = ({ slice, clientSlug, otherClients }: OverdueTarget) => {
    setFocusedAlert(null);
    // A task still loading would otherwise keep the panel waiting for an answer that never comes.
    if (panelCode) setPanelOverride({ closed: true });
    historyOriginRef.current = navView;
    setNavView("tasks");
    setSearchText("");
    navigate({
      clientSlug: clientSlug ?? null,
      status: null,
      workstreamId: null,
      search: "",
      taskCode: null,
      overdue: slice,
      ...(otherClients ? { otherClients: true } : {}),
    }, "push");
  };

  // An in-app back button ("Voltar para Hoje", "Voltar às tarefas"): when the entry behind is exactly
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
  const isOverdueList = navView === "tasks" && Boolean(filter.overdue) && overdueList !== null;
  const isOpeningOverdue =
    navView === "tasks" && !filter.overdue && Boolean(navigationBase(filterSync, filter).overdue);
  const overdueScope = selectedClient?.name ?? (filter.otherClients ? "outros clientes" : null);

  // "Hoje" and the list behind it are counted on the server: once the day turns (or the tab comes back on
  // another day) they are yesterday's.
  const dataDay = todayOverview?.today;
  const showsDayCounts = navView === "today" || (navView === "tasks" && Boolean(filter.overdue));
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
      ? formatTodayTitle(todayOverview?.today ?? today)
      : navView === "director"
      ? "Resumo Executivo · Diretoria"
      : navView === "alerts"
        ? "Alertas Preventivos do Agente"
        : isOverdueList
          ? `Atrasadas${overdueScope ? ` · ${overdueScope}` : ""}`
          : isOpeningOverdue
            ? "Atrasadas"
            : (selectedClient?.name ?? "Minhas Tarefas");

  useEffect(() => {
    document.title = `${headerTitle} · Inout`;
  }, [headerTitle]);

  useEffect(() => {
    const resetElement = (element: Element | null | undefined) => {
      if (!(element instanceof HTMLElement)) return;
      element.scrollTop = 0;
      if (typeof element.scrollTo === "function") element.scrollTo({ top: 0 });
    };
    const container = contentRef.current;
    if (!container) return;
    resetElement(container);
    // AppShell also mounts an outer LayoutContent[role="main"]; reset it too if a viewport lets main scroll.
    resetElement(container.parentElement?.closest('[role="main"]'));
  }, [navView, filter.clientSlug, filter.overdue]);

  const isAgencyWide = todayOverview?.isAgencyWide ?? user.role === "admin";
  const listSubtitle = formatWorkspaceSubtitle({
    navView,
    selectedClient,
    filter,
    statusCounts,
    tasks,
    summary,
    openAlertCount: openAlerts.length,
    isAgencyWide,
  });
  // The address may name a client that is gone: the empty list is not "nothing late anywhere".
  const isMissingClient = isOverdueList && pageClientSlug !== null && !selectedClient;
  const headerSubtitle = isOpeningOverdue
    ? "Carregando tarefas…"
    : isMissingClient
      ? "Cliente não encontrado ou arquivado"
    : isOverdueList && filter.overdue
      ? overdueSubtitle(overdueList!.length, filter.overdue, isAgencyWide, overdueScope !== null)
      : listSubtitle;

  const front = activeWorkstreams.find(f => f.id === filter.workstreamId);
  const assistant = useAssistant(
    initialChat,
    navView === "tasks"
      ? {
          client: selectedClient?.slug ?? clients.find(c => c.id === front?.clientId)?.slug ?? null,
          front: front?.id ?? null,
        }
      : { client: null, front: null },
    { quota, onQuota: setQuota },
  );
  // Focus in the same event: a focus left for the next frame steals it back from whoever already pressed Tab.
  const openDesktopCompanion = () => {
    flushSync(() => setDesktopCompanionOpen(true));
    companionCollapseRef.current?.focus();
  };
  const collapseDesktopCompanion = () => {
    flushSync(() => setDesktopCompanionOpen(false));
    companionTriggerRef.current?.focus();
  };
  // The sheet returns focus to whichever button opened it (header trigger or Agent tab).
  const openCompanionSheet = (opener?: HTMLButtonElement | null) => {
    companionSheetReturnRef.current = opener ?? companionTriggerRef.current;
    setIsCompanionSheetOpen(true);
  };
  const companion = (
    <CompanionPanel
      assistant={assistant}
      lastRun={agentRun}
      lastRunReadAt={agentRunReadAt}
      today={today}
      onOpenTask={openTaskPanel}
      onClose={isCompact ? () => setIsCompanionSheetOpen(false) : collapseDesktopCompanion}
      closeButtonRef={companionCollapseRef}
      closeLabel={isCompact ? "Fechar agente" : "Recolher painel do agente"}
      closeIcon={isCompact ? "close" : "chevronsRight"}
    />
  );

  // The bar stays mounted even with no active client: unmounting it would drop the typed title when the
  // last client is archived elsewhere. With an empty list it has no destination, so it blocks the send
  // until a client exists and is picked for the draft.
  const pendingFilter = filterSync.requested[filterSync.requested.length - 1] ?? null;
  const isSearching =
    isNavigating &&
    pendingFilter !== null &&
    pendingFilter.search !== filter.search &&
    pendingFilter.search !== "";
  const selectPhoneTab = (tab: PhoneTab) => {
    if (tab === "agent") {
      openCompanionSheet(companionTriggerRef.current);
      return;
    }
    setIsCompanionSheetOpen(false);
    showView(tab);
  };

  const taskArea = (
    <WorkspaceTaskArea
      clients={clients}
      selectedClient={selectedClient}
      workstreams={activeWorkstreams}
      tasks={tasks}
      statusCounts={statusCounts}
      dueCounts={dueCounts}
      filter={filter}
      activityTypes={activityTypes}
      today={today}
      hasAnyTasks={hasAnyTasks}
      hasNarrowingFilter={hasNarrowingFilter}
      isNavigating={isNavigating}
      isSearching={isSearching}
      priorities={priorities}
      onCreateClient={() => setClientDialog({ mode: "create" })}
      onClearFilters={showAllTasks}
      onOpenPriorityTask={openPriorityTask}
      onOpenAlerts={openAlertsView}
      newTaskSignal={newTaskSignal > handledTaskSignal ? newTaskSignal : 0}
      onNewTaskHandled={() => setHandledTaskSignal(newTaskSignal)}
      animatedLayout={animatedLayout}
      quickCreate={quickCreate}
    />
  );

  return (
    <AppShell
      height="fill"
      variant="elevated"
      mobileNav={{ breakpoint: "md" }}
      sideNav={
        <AppSideNav
          user={user}
          clients={clients}
          openTaskCount={openTaskCount}
          alertCount={openAlerts.length}
          clientAlertSeverity={clientAlertSeverity}
          navView={navView}
          selectedSlug={selectedClient?.slug ?? null}
          isAdmin={user.role === "admin"}
          onNavigate={goToView}
          onSelectClient={openClient}
          onCreateClient={() => setClientDialog({ mode: "create" })}
        />
      }
    >
      <Layout
        height="fill"
        header={
          <LayoutHeader hasDivider padding={6} paddingBlockEnd={5}>
            <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap" width="100%">
              <VStack gap={0.5}>
                <HStack gap={2} vAlign="center">
                  <Heading level={1}>{headerTitle}</Heading>
                  {isNavigating ? <Spinner size="sm" aria-label="Carregando" /> : null}
                </HStack>
                <Text type="supporting" color="secondary">
                  {headerSubtitle}
                </Text>
              </VStack>
              <HStack gap={2} vAlign="center" wrap="wrap">
                {navView === "tasks" && selectedClient ? (
                  <ClientActions
                    client={selectedClient}
                    workstreams={workstreams}
                    isAdmin={user.role === "admin"}
                    onEdit={() => setClientDialog({ mode: "edit", client: selectedClient })}
                    onRemoved={showAllTasks}
                    onManageAccounts={() => openAccounts(selectedClient)}
                  />
                ) : null}
                {navView === "tasks" && !isOverdueList && !isOpeningOverdue ? (
                  // Short screens fold the filters away (globals.css) only while no filter is active, so an
                  // active narrowing (status, front or search) always stays visible enough to clear.
                  <HStack
                    gap={2}
                    vAlign="center"
                    wrap="wrap"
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
                    <HStack gap={2} vAlign="center">
                      <Text as="span" type="supporting" color="secondary">
                        Agrupar por
                      </Text>
                      <SegmentedControl
                        label="Agrupar por"
                        size="md"
                        value={filter.groupBy === "due" ? "due" : "status"}
                        onChange={(value) => navigateFilter({ groupBy: value === "due" ? "due" : "status" })}
                      >
                        <SegmentedControlItem value="status" label="Etapa" />
                        <SegmentedControlItem value="due" label="Prazo" />
                      </SegmentedControl>
                    </HStack>
                  </HStack>
                ) : null}
                <CommandPalette
                  clients={clients}
                  onOpenTask={openTaskPanel}
                  onOpenClient={openClient}
                  onOpenToday={() => goToView("today")}
                  onOpenAlerts={() => goToView("alerts")}
                  onOpenDirector={() => goToView("director")}
                  onNewTask={focusNewTask}
                />
                {!isPhone && (isCompact || !isDesktopCompanionOpen) ? (
                  <Button
                    ref={companionTriggerRef}
                    size={isCompact ? "md" : "sm"}
                    variant={isCompact ? "primary" : "secondary"}
                    icon={isCompact ? undefined : <Icon icon="chevronsLeft" color="inherit" />}
                    label="Assistente"
                    tooltip="Abrir assistente"
                    aria-label="Abrir assistente"
                    aria-expanded={isCompact ? isCompanionSheetOpen : false}
                    onClick={(event) => (isCompact ? openCompanionSheet(event.currentTarget) : openDesktopCompanion())}
                  />
                ) : null}
              </HStack>
            </HStack>
          </LayoutHeader>
        }
        content={
          <LayoutContent ref={contentRef} padding={6} isScrollable className="inout-phone-scroll">
            {navView === "today" ? (
              todayOverview ? (
                <TodayView
                  overview={todayOverview}
                  lastRun={agentRun}
                  lastRunReadAt={agentRunReadAt}
                  onOpenOverdue={openOverdue}
                  onOpenTask={openTaskPanel}
                />
              ) : null
            ) : navView === "director" ? (
              <DirectorSummary
                clients={clients}
                director={director}
                alerts={openAlerts}
                onBack={() => backToView("tasks")}
                onManageAccounts={(client) => openAccounts(client)}
              />
            ) : navView === "alerts" ? (
              <AgentAlertsView
                alerts={alerts}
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
              <OverdueList tasks={overdueList!} today={today} onOpenTask={openTaskPanel} onBack={() => backToView("today")} />
            ) : isOpeningOverdue ? (
              <Spinner size="sm" aria-label="Carregando atrasadas" />
            ) : (
              taskArea
            )}
          </LayoutContent>
        }
        end={
          isCompact || !isDesktopCompanionOpen ? undefined : (
            <LayoutPanel width={DESKTOP_COMPANION_WIDTH} hasDivider padding={0} isScrollable={false} label="Agente Pessoal">
              {companion}
            </LayoutPanel>
          )
        }
        footer={
          isPhone ? (
            <LayoutFooter hasDivider padding={0}>
              <PhoneTabBar
                view={navView}
                isAgentOpen={isCompanionSheetOpen}
                alertCount={openAlerts.length}
                onSelect={selectPhoneTab}
                agentTabRef={companionTriggerRef}
              />
            </LayoutFooter>
          ) : undefined
        }
      />

      {isCompact ? (
        <BottomSheet
          isOpen={isCompanionSheetOpen}
          onOpenChange={setIsCompanionSheetOpen}
          finalFocusRef={companionSheetReturnRef}
          label="Seu agente"
          height="tall"
          padding={0}
        >
          {companion}
        </BottomSheet>
      ) : null}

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
            if (isNew || client.slug !== filter.clientSlug) {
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
    </AppShell>
  );
}
