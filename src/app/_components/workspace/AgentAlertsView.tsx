"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Collapsible, CollapsibleGroup } from "@astryxdesign/core/Collapsible";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { addDaysKey } from "@/agent/calendar";
import { formatSyncStamp } from "@/agent/format";
import { listAgentAlertsAction } from "@/app/actions";
import type {
  AdAccount,
  AgentAlertListItem,
  AgentAlertState,
  AgentRunRequestWithRun,
  ResolvedAlerts,
} from "@/data/types";
import { AlertActions } from "./AlertActions";
import { AgentRunRequestButton } from "./AgentRunRequestButton";
import { presentAlert } from "./alertCopy";
import { AlertTechnicalDetails } from "./AlertDetails";
import { AlertMark } from "./AlertMark";
import { AlertPaceBar } from "./AlertPaceBar";
import { byUrgency, clientNames, resolvedTitle, rowTitle } from "./alertPhrases";
import { formatDayKeyPlain, formatTime, toDayKey } from "./dates";
import { AgentAlertsEmptyState } from "./EmptyStates";
import {
  ALERT_STATE_LABELS,
  ALERT_STATE_OPTIONS,
  COLLECTION_FAILED_DESCRIPTION,
  COLLECTION_FAILED_TITLE,
  SEVERITY_LABELS,
  formatCount,
  isAlertState,
  plural,
} from "./labels";
import { PartFailure } from "./PartFailure";
import { quietState, type AgentRunRead, type QuietState } from "./quietState";
import { useToday } from "./useToday";
import { useIsPhone } from "./useViewport";

const ALL_STATES = "all";
const FOCUSED_ALERT_LABEL = "Aviso vinculado à tarefa";

/** History page size for the non-open states (the open alerts ship with the page). */
export const ALERTS_PAGE_LIMIT = 50;

const NOTHING_RESOLVED: ResolvedAlerts = { total: 0, lines: [] };
const LIST_TITLES: Record<Exclude<AgentAlertState, "open"> | typeof ALL_STATES, string> = {
  acknowledged: "Alertas vistos",
  resolved: "Alertas resolvidos",
  all: "Todos os alertas",
};

/** The last check in words: when it was and up to which day the numbers go (yesterday, for a round that worked). */
function lastCheck(
  lastRun: Exclude<AgentRunRead, "failed">,
  quiet: QuietState,
  today: string,
): { title: string; through: string | null } {
  if (!lastRun) return { title: "Nenhuma verificação ainda", through: null };
  const at = lastRun.finishedAt ?? lastRun.startedAt;
  const day = toDayKey(at);
  const when = `${day === today ? "hoje" : `em ${formatDayKeyPlain(day, today)}`} às ${formatTime(at)}`;
  switch (quiet) {
    case "running":
      return { title: "Verificação em andamento", through: null };
    case "failed":
      return { title: `Falha na última verificação, ${when}`, through: null };
    default:
      return {
        title: `Verificado ${when}${quiet === "stale" ? ", com atraso" : ""}`,
        through: `Dados até ${formatDayKeyPlain(addDaysKey(toDayKey(lastRun.startedAt), -1), today)}`,
      };
  }
}

/**
 * "Alertas" (#176): the open alerts, one unfolded at a time, the last resolved ones and the last check. The title and
 * the sentence above them are the header of the screen (alertPhrases.ts). The open alerts ship with the page; the list
 * by state loads from the database one page at a time, so years of history never travel to the browser at once.
 */
export function AgentAlertsView({
  alerts,
  hasFailed = false,
  resolved = NOTHING_RESOLVED,
  lastRun,
  lastRunReadAt,
  runRequest = null,
  isAdmin = false,
  syncedAt = null,
  focusAlert = null,
  onBack,
  onOpenClient,
  onOpenAccount,
  onOpenTask,
  onRunFinished,
}: {
  alerts: AgentAlertListItem[];
  /** The open alerts could not be read, so an empty `alerts` is not "nothing open". */
  hasFailed?: boolean;
  /** The last resolved ones, summed up, or null when they could not be read; defaulted so tests focused elsewhere omit them. */
  resolved?: ResolvedAlerts | null;
  lastRun: AgentRunRead;
  /** When `lastRun` was read: lateness is judged against it, like the title of the screen, and not the browser clock. */
  lastRunReadAt?: Date;
  /** Latest "Verificar agora" request, shown with the button for admins. */
  runRequest?: AgentRunRequestWithRun | null;
  /** Only administrators see and use "Verificar agora" (D4). */
  isAdmin?: boolean;
  /** Newest sync instant recorded by the agent, shown in the always-visible source line. */
  syncedAt?: Date | null;
  /** The alert the person came for, from a task badge or from its client: the list goes to its state and opens it. */
  focusAlert?: AgentAlertListItem | null;
  onBack: () => void;
  onOpenClient: (slug: string) => void;
  /** Shows the ad account linked to an alert, over this view; onChanged receives each saved account. */
  onOpenAccount: (alert: AgentAlertListItem, onChanged: (account: AdAccount) => void) => void;
  /** Opens the corrective task already linked to an alert in the detail panel. */
  onOpenTask?: (taskCode: string) => void;
  /** Called when the requested round finishes, so the page reloads alerts and the latest run. */
  onRunFinished?: () => void;
}) {
  const isPhone = useIsPhone();
  const today = useToday();
  const listRef = useRef<HTMLElement | null>(null);
  // Where the keyboard goes once what it was on leaves the screen: a row by its place, or the list itself (-1).
  const refocusRef = useRef<{ index: number; gone?: string } | null>(null);
  // The row the person opened; "" when they closed it, null while it is up to the screen.
  const [openId, setOpenId] = useState<string | null>(null);

  const initialFilter: AgentAlertState | typeof ALL_STATES = focusAlert?.state ?? "open";
  const [stateFilter, setStateFilter] = useState<AgentAlertState | typeof ALL_STATES>(initialFilter);
  const [fetched, setFetched] = useState<AgentAlertListItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  // A page of this filter has arrived: from then on a reload keeps what is on screen.
  const [hasPage, setHasPage] = useState(false);
  // The pinned copy of the focused alert, once a deactivation made it out of date.
  const [staleFocus, setStaleFocus] = useState<AgentAlertListItem | null>(null);
  const [isLoading, setIsLoading] = useState(initialFilter !== "open");
  const [loadError, setLoadError] = useState(false);
  const requestId = useRef(0);
  // The focus already reflected in the filter below (render-time state sync, like TaskGroups).
  const [syncedFocus, setSyncedFocus] = useState<AgentAlertListItem | null>(focusAlert ?? null);
  // The filter on screen right now: an action finishing after a filter switch must reload this
  // one, not the filter captured when the action was clicked.
  const stateFilterRef = useRef<AgentAlertState | typeof ALL_STATES>(initialFilter);
  // How many rows are loaded and which alert is focused, for the same late callbacks.
  const fetchedCountRef = useRef(0);
  const focusAlertRef = useRef(focusAlert);

  // Back from the task badge: the alert may no longer be open, so switch to its state instead of
  // leaving it hidden behind the default open filter. Adjusting during render avoids a flash of the
  // old filter; the effect below only starts the page load for the non-open states.
  if (focusAlert !== syncedFocus) {
    setSyncedFocus(focusAlert);
    if (focusAlert) {
      setOpenId(null);
      const next = focusAlert.state;
      setStateFilter(next);
      setFetched([]);
      setHasMore(false);
      setHasPage(false);
      setLoadError(false);
      setIsLoading(next !== "open");
    }
  }

  const showingOpen = stateFilter === "open";

  // Keeps the refs used after actions in step with the screen (refs are updated outside render).
  useEffect(() => {
    stateFilterRef.current = stateFilter;
    fetchedCountRef.current = fetched.length;
    focusAlertRef.current = focusAlert;
  }, [stateFilter, fetched, focusAlert]);

  // Leaving the view discards the reply on its way, so a reload of several pages stops asking for them.
  useEffect(
    () => () => {
      requestId.current += 1;
    },
    [],
  );

  // The request part of a page load: sets state only after the server answers, so effects can start
  // it without synchronously setting state. loadRows below adds the loading flags for event handlers.
  const fetchRows = useCallback(
    async (
      filter: Exclude<AgentAlertState | typeof ALL_STATES, "open">,
      /** Rows to have at the end, read page by page: a reload asks for as many as were on screen. */
      count: number,
      /** Rows already on screen to continue from; none reads the list from its start. */
      known: AgentAlertListItem[] = [],
    ): Promise<void> => {
      const id = ++requestId.current;
      const fail = (): void => {
        setIsLoading(false);
        setLoadError(true);
      };
      let loaded = known;
      let hasRestarted = false;
      let isFullPage = true;
      while (isFullPage && loaded.length < count) {
        // Pages are cut by position, so an alert that enters or leaves between two queries would repeat
        // or hide another one. Each page starts at the last row already read: if that row is not there
        // anymore, or a row comes twice, the list moved and is read again from its start, once.
        const last = loaded.at(-1);
        const overlap = last ? 1 : 0;
        let result: Awaited<ReturnType<typeof listAgentAlertsAction>>;
        try {
          result = await listAgentAlertsAction({
            state: filter,
            limit: ALERTS_PAGE_LIMIT + overlap,
            offset: loaded.length - overlap,
          });
        } catch {
          if (requestId.current === id) fail();
          return;
        }
        if (requestId.current !== id) return;
        if (!result.ok) return fail();
        const page = result.data.slice(overlap);
        const loadedIds = new Set(loaded.map((alert) => alert.id));
        if (last && (result.data[0]?.id !== last.id || page.some((alert) => loadedIds.has(alert.id)))) {
          if (hasRestarted) return fail();
          hasRestarted = true;
          loaded = [];
          continue;
        }
        loaded = [...loaded, ...page];
        isFullPage = page.length === ALERTS_PAGE_LIMIT;
      }
      setIsLoading(false);
      setFetched(loaded);
      setHasMore(isFullPage);
      setHasPage(true);
    },
    [],
  );

  const loadRows = useCallback(
    (
      filter: Exclude<AgentAlertState | typeof ALL_STATES, "open">,
      count: number = ALERTS_PAGE_LIMIT,
      known?: AgentAlertListItem[],
    ): void => {
      setIsLoading(true);
      setLoadError(false);
      // An empty list still asks for its first page.
      void fetchRows(filter, Math.max(count, ALERTS_PAGE_LIMIT), known);
    },
    [fetchRows],
  );

  const changeFilter = useCallback(
    (value: string | null): void => {
      requestId.current += 1;
      const next = isAlertState(value) ? value : ALL_STATES;
      // The open alerts and the list by state are two arrangements: the control that switched them is gone.
      refocusRef.current = (next === "open") !== (stateFilterRef.current === "open") ? { index: -1 } : null;
      setOpenId(null);
      setStateFilter(next);
      setFetched([]);
      setHasMore(false);
      setHasPage(false);
      setLoadError(false);
      if (next === "open") {
        setIsLoading(false);
      } else {
        loadRows(next);
      }
    },
    [loadRows],
  );

  // Starts the page of the focused alert's state when the view lands with it (or switches to it).
  useEffect(() => {
    if (!focusAlert || focusAlert.state === "open") return;
    const state = focusAlert.state;
    const timer = setTimeout(() => {
      void fetchRows(state, ALERTS_PAGE_LIMIT);
    }, 0);
    return () => clearTimeout(timer);
  }, [focusAlert, fetchRows]);

  function retry(): void {
    if (showingOpen) return;
    loadRows(stateFilter, fetched.length);
  }

  // After the table's own actions, reload what is loaded of the current filter so the row shows
  // the result (seen, task filed). loadRows takes a fresh request id, discarding older replies.
  // The open list ships with the page and refreshes through the server action already.
  const reloadAfterAction = useCallback((): void => {
    const current = stateFilterRef.current;
    if (current === "open") return;
    loadRows(current, fetchedCountRef.current);
  }, [loadRows]);

  // Deactivating an account resolves its alerts, so the pinned copy of one of them no longer holds.
  const handleAccountChanged = useCallback(
    (account: AdAccount): void => {
      const focused = focusAlertRef.current;
      if (focused && !account.active && focused.adAccountId === account.id && focused.state !== "resolved") {
        setStaleFocus(focused);
      }
      reloadAfterAction();
    },
    [reloadAfterAction],
  );

  const openAccount = (alert: AgentAlertListItem): void => onOpenAccount(alert, handleAccountChanged);

  const handleRunFinished = useCallback((): void => {
    onRunFinished?.();
    reloadAfterAction();
  }, [onRunFinished, reloadAfterAction]);

  const visible = useMemo(() => (showingOpen ? byUrgency(alerts) : fetched), [showingOpen, alerts, fetched]);
  // Long histories page 50 at a time: if the focused alert fell outside the first page of its
  // state, it is still shown at the top so the way back from the task never lands on nothing.
  const focusedOutsidePage =
    focusAlert &&
    focusAlert !== staleFocus &&
    !showingOpen &&
    stateFilter === focusAlert.state &&
    (!isLoading || hasPage) &&
    !loadError &&
    !visible.some((alert) => alert.id === focusAlert.id)
      ? focusAlert
      : null;
  const rows = useMemo(
    () => (focusedOutsidePage ? [focusedOutsidePage, ...visible] : visible),
    [focusedOutsidePage, visible],
  );

  useEffect(() => {
    const target = refocusRef.current;
    if (!target || rows.some((alert) => alert.id === target.gone)) return;
    refocusRef.current = null;
    // An alert that left by itself only gives the keyboard back if nobody took it elsewhere meanwhile.
    if (target.gone && document.activeElement !== document.body) return;
    const row = listRef.current?.querySelectorAll("[data-alert-id]")[target.index];
    (row?.querySelector("button") ?? listRef.current)?.focus();
  }, [rows, stateFilter]);

  const focusedId = focusAlert?.id ?? null;
  const scrolledTo = useRef<AgentAlertListItem | null>(null);
  useEffect(() => {
    // Wait for the linked row, then leave scrolling to the person as the list changes.
    if (!focusAlert) {
      scrolledTo.current = null;
      return;
    }
    if (scrolledTo.current === focusAlert) return;
    const node = Array.from(listRef.current?.querySelectorAll("[data-alert-id]") ?? []).find(
      (element) => element.getAttribute("data-alert-id") === focusedId,
    );
    if (node && typeof node.scrollIntoView === "function") {
      scrolledTo.current = focusAlert;
      node.scrollIntoView({ block: "center" });
    }
  }, [focusAlert, focusedId, rows]);

  function loadMore(): void {
    if (showingOpen || isLoading) return;
    refocusRef.current = { index: rows.length };
    loadRows(stateFilter, fetched.length + ALERTS_PAGE_LIMIT, fetched);
  }

  const hasRow = (id: string | null) => rows.some((alert) => alert.id === id);
  // The most urgent one starts open; in the history, only the one the person came back for.
  const firstOpen = hasRow(focusedId) ? focusedId! : showingOpen ? (rows[0]?.id ?? "") : "";
  const unfolded = openId === "" || hasRow(openId) ? openId! : firstOpen;

  const quiet = quietState(lastRun, lastRunReadAt ?? new Date());
  const source = syncedAt ? `Fonte: Nekt, sincronizado em ${formatSyncStamp(syncedAt)}` : "Fonte: Nekt";
  const hasOpenFailed = showingOpen && hasFailed;
  const isEmptyOpen = showingOpen && !hasFailed && rows.length === 0;

  return (
    <VStack gap={isPhone ? 5 : 6} paddingBlockEnd={6}>
      {lastRun !== "failed" && lastRun?.status === "failed" && !isEmptyOpen ? (
        <Banner
          status="warning"
          title={COLLECTION_FAILED_TITLE}
          description={COLLECTION_FAILED_DESCRIPTION}
          collapsible={false}
        />
      ) : null}

      <VStack
        as="section"
        ref={listRef}
        tabIndex={-1}
        className="inout-alerts-section"
        gap={3}
        aria-label={showingOpen ? "Alertas abertos" : LIST_TITLES[stateFilter]}
      >
        {showingOpen ? null : (
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
            <VStack gap={0.5}>
              <Heading level={2} className="inout-today-heading">
                {LIST_TITLES[stateFilter]}
              </Heading>
              {rows.length > 0 ? (
                <Text color="secondary">
                  {`${plural(rows.length, "aviso", "avisos")}${hasMore ? " (mostrando os primeiros)" : ""}`}
                </Text>
              ) : null}
            </VStack>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Selector
                label="Filtrar por estado"
                isLabelHidden
                size="lg"
                options={ALERT_STATE_OPTIONS}
                value={stateFilter}
                onChange={changeFilter}
                width={180}
              />
              <Button size="lg" variant="secondary" label="Voltar aos abertos" onClick={() => changeFilter("open")} />
            </HStack>
          </HStack>
        )}

        {hasOpenFailed ? (
          <PartFailure
            title="Não foi possível carregar os alertas abertos"
            description="Pode haver alertas que não aparecem aqui. O resto da página continua funcionando."
          />
        ) : (
        <Card padding={rows.length > 0 && !loadError ? 0 : 6} elevation="high">
          {isEmptyOpen ? (
            <AgentAlertsEmptyState lastRun={lastRun} readAt={lastRunReadAt} onBack={onBack} />
          ) : loadError ? (
            <EmptyState
              headingLevel={3}
              title="Não foi possível carregar os avisos"
              description="Tente de novo em alguns segundos."
              actions={<Button size="lg" variant="secondary" label="Tentar de novo" onClick={retry} />}
            />
          ) : rows.length > 0 ? (
            <CollapsibleGroup
              type="single"
              className="inout-alerts"
              hasDividers
              value={unfolded}
              onChange={(value) => setOpenId(String(value))}
            >
              {rows.map((alert) => (
                <AlertItem
                  key={alert.id}
                  alert={alert}
                  today={today}
                  isFocused={focusedId === alert.id}
                  showsState={!showingOpen}
                  actions={
                    <AlertActions
                      alert={alert}
                      onOpenClient={onOpenClient}
                      onOpenAccount={openAccount}
                      onOpenTask={onOpenTask}
                      onActionDone={() => {
                        // A seen alert leaves the open ones, and the next most urgent opens in its place.
                        if (stateFilterRef.current === "open") refocusRef.current = { index: 0, gone: alert.id };
                        reloadAfterAction();
                      }}
                    />
                  }
                />
              ))}
            </CollapsibleGroup>
          ) : isLoading ? (
            <Text color="secondary">Carregando avisos…</Text>
          ) : (
            <EmptyState
              headingLevel={3}
              title="Nenhum aviso neste estado"
              description="Ajuste o filtro de estado para ver os outros avisos."
            />
          )}
        </Card>
        )}
        {isLoading && rows.length > 0 && !hasMore ? <Text color="secondary">Carregando avisos…</Text> : null}
        {hasMore && !showingOpen && !loadError ? (
          <HStack hAlign="center">
            <Button size="lg" variant="secondary" label="Carregar mais" isLoading={isLoading} onClick={loadMore} />
          </HStack>
        ) : null}
      </VStack>

      {showingOpen && resolved === null ? (
        <PartFailure title="Não foi possível carregar os alertas resolvidos" />
      ) : showingOpen && resolved && resolved.total > 0 ? (
        <VStack as="section" gap={3} aria-label="Resolvidos">
          <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
            <Heading level={2} className="inout-today-heading">
              Resolvidos
            </Heading>
            <Link
              className="inout-today-link"
              isStandalone
              hasUnderline
              aria-label={`${resolved.total === 1 ? "Ver o" : `Ver os ${formatCount(resolved.total)}`} ${resolved.total === 1 ? "resolvido" : "resolvidos"}`}
              onClick={() => changeFilter("resolved")}
            >
              {resolved.total === 1 ? "Ver o alerta" : `Ver os ${formatCount(resolved.total)}`}
            </Link>
          </HStack>
          <Card padding={0}>
            <List hasDividers edge="bleed">
              {resolved.lines.map(({ alert, count, accounts, clientNames: names }) => (
                <ListItem
                  key={alert.id}
                  className="inout-alert-resolved"
                  startContent={<AlertMark alert={alert} />}
                  label={
                    <span className="inout-alert-words">
                      <VStack as="span" gap={0.5}>
                        <Text as="span" size="lg" weight="bold">
                          {count === 1 ? rowTitle(alert) : resolvedTitle({ kind: alert.kind, count, accounts })}
                        </Text>
                        <Text as="span" color="secondary">
                          {count === 1 || names.length === 0 ? whose(alert) : clientNames(names)}
                        </Text>
                      </VStack>
                      <Text as="span" color="secondary">
                        {formatDayKeyPlain(toDayKey(alert.updatedAt), today)}
                      </Text>
                    </span>
                  }
                />
              ))}
            </List>
          </Card>
        </VStack>
      ) : null}

      {lastRun === "failed" ? (
        <PartFailure title="Não foi possível carregar a última verificação" />
      ) : (
        <LastCheck
          check={lastCheck(lastRun, quiet, today)}
          source={source}
          button={isAdmin ? <AgentRunRequestButton initialRequest={runRequest} onRunFinished={handleRunFinished} /> : null}
        />
      )}

      <HStack hAlign="between" gap={3} wrap="wrap">
        {showingOpen ? (
          <Link className="inout-today-link" isStandalone hasUnderline onClick={() => changeFilter(ALL_STATES)}>
            Ver todos, inclusive os vistos
          </Link>
        ) : null}
        {isEmptyOpen ? null : (
          <Link className="inout-today-link" isStandalone hasUnderline onClick={onBack}>
            Voltar às tarefas
          </Link>
        )}
      </HStack>
    </VStack>
  );
}

/** The foot of the screen: when the accounts were last checked and what the numbers cover. */
function LastCheck({
  check,
  source,
  button,
}: {
  check: ReturnType<typeof lastCheck>;
  source: string;
  button: ReactNode;
}) {
  const isPhone = useIsPhone();
  return (
    <Card padding={isPhone ? 4 : 5}>
      <HStack as="section" aria-label="Última verificação" hAlign="between" vAlign="center" gap={3} wrap="wrap">
        <VStack gap={0.5}>
          <Text size="lg" weight="bold">
            {check.title}
          </Text>
          <Text color="secondary">{[check.through, source].filter(Boolean).join(" · ")}</Text>
        </VStack>
        {button}
      </HStack>
    </Card>
  );
}

function whose(alert: AgentAlertListItem): string {
  return [alert.clientName ?? "Todas as contas", alert.accountName].filter(Boolean).join(" · ");
}

/** One alert: what it is, whose and since when. Unfolded, what to check and what can be done about it. */
function AlertItem({
  alert,
  today,
  isFocused,
  showsState,
  actions,
}: {
  alert: AgentAlertListItem;
  today: string;
  isFocused: boolean;
  /** Among other states, each row says its own. */
  showsState: boolean;
  actions: ReactNode;
}) {
  const presented = presentAlert(alert);
  const isResolved = alert.state === "resolved";
  const day = formatDayKeyPlain(toDayKey(isResolved ? alert.updatedAt : alert.createdAt), today);
  return (
    <Collapsible
      value={alert.id}
      data-alert-id={alert.id}
      trigger={
        <span className="inout-alert-row">
          <AlertMark alert={alert} />
          <span className="inout-alert-words">
            <VStack as="span" gap={0.5}>
              <Text as="span" size="lg" weight="bold">
                {rowTitle(alert)}
              </Text>
              <Text as="span" color="secondary">
                {[showsState ? ALERT_STATE_LABELS[alert.state] : null, SEVERITY_LABELS[alert.severity], whose(alert)]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </VStack>
            <Text as="span" color="secondary">
              {isResolved ? day : `desde ${day}`}
            </Text>
          </span>
        </span>
      }
    >
      <VStack className="inout-alert-body" gap={4}>
        {/* From Clientes the alert only comes open: there is no task to speak of */}
        {isFocused && alert.createdTaskId ? <Badge variant="purple" label={FOCUSED_ALERT_LABEL} /> : null}
        <VStack gap={2}>
          <Text>{[presented.summary, presented.action].filter(Boolean).join(" ")}</Text>
          <Text color="secondary">{presented.dates}</Text>
        </VStack>
        <AlertPaceBar alert={alert} />
        {actions}
        <AlertTechnicalDetails lines={presented.technical} />
      </VStack>
    </Collapsible>
  );
}
