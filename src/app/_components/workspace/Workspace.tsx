"use client";

import { useEffect, useRef, useState, useTransition, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Badge } from "@astryxdesign/core/Badge";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, Layout, LayoutContent, LayoutHeader, LayoutPanel, VStack } from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useToast } from "@astryxdesign/core/Toast";
import { listAdAccountsAction } from "@/app/actions";
import { normalizeSearch, workspaceFilterQuery, type WorkspaceFilter } from "@/app/workspace-filter";
import type { AuthUser } from "@/auth/users";
import type {
  ActivityType,
  AdAccountWithBudgets,
  AgentAlertListItem,
  AgentAlertSeverity,
  AgentRun,
  Client,
  ClientSummary,
  CompanionSummary,
  PriorityItem,
  PriorityTaskItem,
  TaskStatus,
  WorkspaceTask,
  Workstream,
} from "@/data/types";
import { AdAccountsDialog } from "./AdAccountsDialog";
import { AgentAlertsView } from "./AgentAlertsView";
import { AppSideNav, type NavView } from "./AppSideNav";
import { ClientActions } from "./ClientActions";
import { ClientFormDialog } from "./ClientFormDialog";
import { CompanionPanel } from "./CompanionPanel";
import { DirectorSummary } from "./DirectorSummary";
import { NoClientsState, NoResultsState, NoTasksState } from "./EmptyStates";
import { PriorityBlock } from "./PriorityBlock";
import { STATUS_OPTIONS, formatCount, isTaskStatus, plural } from "./labels";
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
import { initialSearchSync, markSearchSubmitted, resolveSearchSync } from "./searchSync";
import { TaskGroups } from "./TaskGroups";
import type { Chat } from "@/assistant/history";
import { useAssistant } from "./useAssistant";
import { DESKTOP_COMPANION_WIDTH, useDesktopCompanionOpen } from "./useDesktopCompanion";
import { useOverview } from "./useOverview";
import { useToday } from "./useToday";
import { useIsCompact, useIsPhone } from "./useViewport";

const ALL_OPTION = "all";
const SEARCH_DEBOUNCE_MS = 300;

type ClientDialog = { mode: "create" } | { mode: "edit"; client: Client } | null;

/**
 * Central task area rendered on the home view: keeps QuickCreateBar always responsive and communicates
 * route transitions in the task region without flashing empty states.
 */
export function WorkspaceTaskArea({
  clients,
  selectedClient,
  pageClientSlug,
  workstreams,
  tasks,
  statusCounts,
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
}: {
  clients: ClientSummary[];
  selectedClient: ClientSummary | null;
  pageClientSlug: string | null;
  workstreams: Workstream[];
  tasks: WorkspaceTask[];
  statusCounts?: Partial<Record<TaskStatus, number>>;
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
}) {
  return (
    <VStack gap={5} paddingBlockEnd={6}>
      <QuickCreateBar
        clients={clients}
        selectedClient={selectedClient}
        pageClientSlug={pageClientSlug}
        workstreams={workstreams}
      />
      {clients.length > 0 && !hasNarrowingFilter && onOpenPriorityTask && onOpenAlerts ? (
        <PriorityBlock items={priorities} onOpenTask={onOpenPriorityTask} onOpenAlerts={onOpenAlerts} />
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
              <TaskGroups
                tasks={tasks}
                clients={clients}
                today={today}
                activityTypes={activityTypes}
                workstreams={workstreams}
                statusCounts={statusCounts}
                filter={filter}
                selectedClientId={selectedClient?.id ?? null}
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
 * The work area at "/" (approved prototype, three regions): dark SideNav, central task list and Companion panel.
 * Data comes from the server page as props; filters live in the URL; mutations are server actions that refresh
 * the page. This component only arranges the regions and keeps view state.
 */
export function Workspace({
  user,
  initialChat = null,
  clients,
  tasks,
  statusCounts,
  summary,
  activityTypes,
  workstreams,
  alerts = [],
  agentRun = null,
  clientAlertSeverity = {},
  priorities = [],
  filter,
  pageClientSlug,
  initialView = "tasks",
}: {
  user: AuthUser;
  initialChat?: Chat | null;
  clients: ClientSummary[];
  tasks: WorkspaceTask[];
  statusCounts?: Partial<Record<TaskStatus, number>>;
  summary: CompanionSummary;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
  /** Every agent alert; defaulted so tests focused elsewhere omit the agent. */
  alerts?: AgentAlertListItem[];
  /** Latest Meta Ads round; defaulted so tests focused elsewhere omit the agent. */
  agentRun?: AgentRun | null;
  /** Worst open alert severity per client; defaulted so tests focused elsewhere omit the agent. */
  clientAlertSeverity?: Partial<Record<string, AgentAlertSeverity>>;
  /** "Comece por aqui": the items ranked first; defaulted so tests focused elsewhere omit it. */
  priorities?: PriorityItem[];
  filter: WorkspaceFilter;
  /** The client slug from the address, even when that client is no longer listed. */
  pageClientSlug: string | null;
  /** Initial view requested in the URL (?visao=alertas|diretoria). */
  initialView?: NavView;
}) {
  const router = useRouter();
  const showToast = useToast();
  const isCompact = useIsCompact();
  const isPhone = useIsPhone();
  const [isNavigating, startNavigation] = useTransition();
  const today = useToday();
  const [navView, setNavView] = useState<NavView>(initialView);
  const [clientDialog, setClientDialog] = useState<ClientDialog>(null);
  const [accountsClient, setAccountsClient] = useState<ClientSummary | null>(null);
  const [accounts, setAccounts] = useState<AdAccountWithBudgets[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountsError, setAccountsError] = useState(false);
  const [isCompanionSheetOpen, setIsCompanionSheetOpen] = useState(false);
  const [isDesktopCompanionOpen, setDesktopCompanionOpen] = useDesktopCompanionOpen();
  const companionCollapseRef = useRef<HTMLButtonElement | null>(null);
  const companionTriggerRef = useRef<HTMLButtonElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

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

  const openAccounts = (client: ClientSummary) => {
    setAccounts([]);
    setAccountsError(false);
    setAccountsClient(client);
    void loadAccounts(client.id);
  };

  const reloadAccounts = () => {
    if (accountsClient) void loadAccounts(accountsClient.id);
  };

  const closeAccounts = () => {
    accountsRequest.current += 1;
    setAccountsClient(null);
    setAccounts([]);
    setAccountsError(false);
    setAccountsLoading(false);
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

  const navigate = (next: WorkspaceFilter) => {
    setFilterSync((state) => markFilterRequested(state, next));
    startNavigation(() => router.replace(`/${workspaceFilterQuery(next)}`, { scroll: false }));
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
      startNavigation(() => router.replace(`/${workspaceFilterQuery(next)}`, { scroll: false }));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchText, filter, filterSync, router]);

  const selectedClient = clients.find((client) => client.slug === filter.clientSlug) ?? null;
  const openTaskCount = summary.openRootTaskCount ?? summary.openTaskCount;
  const openAlerts = alerts.filter((alert) => alert.state === "open");
  const noticeCount = openAlerts.length + summary.warningCount;
  const noticeBreakdown = [
    openAlerts.length > 0 ? plural(openAlerts.length, "alerta de mídia", "alertas de mídia") : null,
    summary.warningCount > 0 ? plural(summary.warningCount, "prazo apertado", "prazos apertados") : null,
  ]
    .filter(Boolean)
    .join(" e ");
  const assistantTriggerLabel =
    noticeCount > 0
      ? `Abrir assistente (${plural(noticeCount, "aviso", "avisos")}: ${noticeBreakdown})`
      : "Abrir assistente";
  const hasNarrowingFilter = Boolean(filter.status || filter.workstreamId || filter.search);
  const activeWorkstreams = workstreams.filter((front) => !front.archivedAt);
  const hasAnyTasks = statusCounts
    ? Object.values(statusCounts).some((count) => (count ?? 0) > 0)
    : tasks.length > 0;

  const showAllTasks = () => {
    setNavView("tasks");
    // Clear the field at once: our own late landing must not resurrect the search being cleared
    setSearchText("");
    navigate({ clientSlug: null, status: null, workstreamId: null, search: "" });
  };

  // A front belongs to one client: switching clients drops a front of the previous one
  const openClient = (slug: string) => {
    setNavView("tasks");
    navigateFilter({ clientSlug: slug, workstreamId: null });
  };

  // A task of the priority block opens in the list, where its row and editor live: the client plus the code as
  // the search bring that row (the block itself steps aside while a search is on). The list and its search only
  // know top-level tasks, so a child is reached through the task it sits under.
  const openPriorityTask = (task: PriorityTaskItem["task"]) => {
    const code = task.rootCode ?? task.code;
    setNavView("tasks");
    setSearchText(code);
    setSyncState((state) => markSearchSubmitted(state, code));
    navigate({ clientSlug: task.clientSlug, status: null, workstreamId: null, search: code });
  };

  // The front filter lists the selected client's fronts, or every client's grouped, when none is selected
  const frontOptions: ComponentProps<typeof Selector>["options"] = selectedClient
    ? activeWorkstreams
        .filter((front) => front.clientId === selectedClient.id)
        .map((front) => ({ value: front.id, label: front.name }))
    : clients.flatMap((client) => {
        const fronts = activeWorkstreams
          .filter((front) => front.clientId === client.id)
          .map((front) => ({ value: front.id, label: front.name }));
        return fronts.length === 0 ? [] : [{ type: "section" as const, title: client.name, options: fronts }];
      });

  const headerTitle =
    navView === "director"
      ? "Resumo Executivo · Diretoria"
      : navView === "alerts"
        ? "Alertas Preventivos do Agente"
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
  }, [navView, filter.clientSlug]);

  const headerSubtitle = formatWorkspaceSubtitle({
    navView,
    selectedClient,
    filter,
    statusCounts,
    tasks,
    summary,
    openAlertCount: openAlerts.length,
  });

  const front = activeWorkstreams.find(f => f.id === filter.workstreamId);
  const assistant = useAssistant(initialChat, navView === "tasks" ? {
    client: selectedClient?.slug ?? clients.find(c => c.id === front?.clientId)?.slug ?? null,
    front: front?.id ?? null,
  } : { client: null, front: null });
  const overview = useOverview(today, isCompact, isCompanionSheetOpen, isCompact || isDesktopCompanionOpen);
  // Focus in the same event: a focus left for the next frame steals it back from whoever already pressed Tab.
  const openDesktopCompanion = () => {
    flushSync(() => setDesktopCompanionOpen(true));
    companionCollapseRef.current?.focus();
  };
  const collapseDesktopCompanion = () => {
    flushSync(() => setDesktopCompanionOpen(false));
    companionTriggerRef.current?.focus();
  };
  const companion = (
    <CompanionPanel
      overview={overview}
      assistant={assistant}
      summary={summary}
      alerts={openAlerts}
      lastRun={agentRun}
      today={today}
      onOpenClient={openClient}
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

  const taskArea = (
    <WorkspaceTaskArea
      clients={clients}
      selectedClient={selectedClient}
      pageClientSlug={pageClientSlug}
      workstreams={activeWorkstreams}
      tasks={tasks}
      statusCounts={statusCounts}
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
      onOpenAlerts={() => setNavView("alerts")}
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
          onNavigate={(view) => {
            if (view === "tasks") showAllTasks();
            else setNavView(view);
          }}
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
                {navView === "tasks" ? (
                  <>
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
                        label="Filtrar por frente"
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
                  </>
                ) : null}
                {isCompact || !isDesktopCompanionOpen ? (
                  <Button
                    ref={companionTriggerRef}
                    size={isPhone ? "md" : "sm"}
                    variant={isCompact ? "primary" : "secondary"}
                    icon={isCompact ? undefined : <Icon icon="chevronsLeft" color="inherit" />}
                    label="Assistente"
                    endContent={
                      noticeCount > 0 ? (
                        <Badge variant={openAlerts.length > 0 ? "error" : "neutral"} label={formatCount(noticeCount)} />
                      ) : undefined
                    }
                    tooltip={assistantTriggerLabel}
                    aria-label={assistantTriggerLabel}
                    aria-expanded={isCompact ? isCompanionSheetOpen : false}
                    onClick={() => (isCompact ? setIsCompanionSheetOpen(true) : openDesktopCompanion())}
                  />
                ) : null}
              </HStack>
            </HStack>
          </LayoutHeader>
        }
        content={
          <LayoutContent ref={contentRef} padding={6} isScrollable>
            {navView === "director" ? (
              <DirectorSummary
                clients={clients}
                onBack={() => setNavView("tasks")}
                onManageAccounts={openAccounts}
              />
            ) : navView === "alerts" ? (
              <AgentAlertsView
                alerts={alerts}
                lastRun={agentRun}
                onBack={() => setNavView("tasks")}
                onOpenClient={openClient}
              />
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
      />

      {isCompact ? (
        <BottomSheet
          isOpen={isCompanionSheetOpen}
          onOpenChange={setIsCompanionSheetOpen}
          finalFocusRef={companionTriggerRef}
          label="Seu Agente Pessoal"
          height="tall"
          padding={0}
        >
          {companion}
        </BottomSheet>
      ) : null}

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
              navigate({ clientSlug: client.slug, status: null, workstreamId: null, search: "" });
            }
          }}
        />
      ) : null}

      {accountsClient ? (
        <AdAccountsDialog
          client={accountsClient}
          accounts={accounts}
          isLoading={accountsLoading}
          loadError={accountsError}
          onRetry={reloadAccounts}
          onChanged={reloadAccounts}
          onClose={closeAccounts}
        />
      ) : null}
    </AppShell>
  );
}
