"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Selector } from "@astryxdesign/core/Selector";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Table, proportional, useTableStickyColumns, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { formatSyncStamp } from "@/agent/format";
import { listAgentAlertsAction } from "@/app/actions";
import type {
  AdAccount,
  AgentAlertListItem,
  AgentAlertState,
  AgentRun,
  AgentRunRequestWithRun,
} from "@/data/types";
import { AlertActions } from "./AlertActions";
import { AgentRunRequestButton } from "./AgentRunRequestButton";
import { presentAlert } from "./alertCopy";
import { AlertTechnicalDetails } from "./AlertDetails";
import { AlertPaceBar } from "./AlertPaceBar";
import { AgentAlertsEmptyState } from "./EmptyStates";
import {
  ALERT_STATE_LABELS,
  ALERT_STATE_OPTIONS,
  COLLECTION_FAILED_DESCRIPTION,
  COLLECTION_FAILED_TITLE,
  SEVERITY_DOT_VARIANT,
  SEVERITY_LABELS,
  isAlertState,
  plural,
  timeAgo,
} from "./labels";
import { quietState } from "./quietState";
import { useElementWidth, useIsPhone } from "./useViewport";

interface AlertRow extends Record<string, unknown> {
  id: string;
  alert: AgentAlertListItem;
}

const ALL_STATES = "all";
const ALERT_STICKY_END = ["actions"];
// Below this the table's column minimums (200 + 140 + 190, measured at 530 px in audit #78)
// no longer fit, and the sticky actions column covers the client/account name at the end of
// the horizontal scroll — so the view falls back to the phone list, which wraps the names.
const ALERT_TABLE_MIN_WIDTH = 560;
const FOCUSED_ALERT_LABEL = "Aviso vinculado à tarefa";

/** History page size for the non-open states (the open alerts ship with the page). */
export const ALERTS_PAGE_LIMIT = 50;

interface AgentRunSummary {
  dot: "neutral" | "accent" | "success" | "warning" | "error";
  pulsing: boolean;
  dotLabel: string;
  text: string;
}

/** Status line above the alerts list: what the latest round did, mirroring the Companion status. */
function agentRunSummary(lastRun: AgentRun | null, now: Date): AgentRunSummary {
  if (!lastRun) {
    return {
      dot: "neutral",
      pulsing: false,
      dotLabel: "Agente nunca rodou",
      text: "Agente de Meta Ads · nunca rodou",
    };
  }
  if (lastRun.status === "running") {
    return {
      dot: "accent",
      pulsing: true,
      dotLabel: "Rodada em andamento",
      text: "Agente de Meta Ads · rodada em andamento",
    };
  }
  if (lastRun.status === "failed") {
    return {
      dot: "error",
      pulsing: false,
      dotLabel: COLLECTION_FAILED_TITLE,
      text: "Agente de Meta Ads · falha na última rodada",
    };
  }
  const when = lastRun.finishedAt ?? lastRun.startedAt;
  const state = quietState(lastRun, now);
  return {
    dot: state === "stale" ? "warning" : "success",
    pulsing: false,
    dotLabel: state === "stale" ? "Rodada atrasada" : "Agente online",
    text: `Agente de Meta Ads · última rodada ${timeAgo(when, now)}`,
  };
}

/**
 * "Alertas do Agente" view: the open alerts ship with the page; every other state loads from the
 * database one page at a time, so years of history never travel to the browser at once.
 */
export function AgentAlertsView({
  alerts,
  lastRun,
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
  lastRun: AgentRun | null;
  /** Latest "Rodar agora" request, shown with the button for admins. */
  runRequest?: AgentRunRequestWithRun | null;
  /** Only administrators see and use "Rodar agora" (D4). */
  isAdmin?: boolean;
  /** Newest sync instant recorded by the agent, shown in the always-visible source line. */
  syncedAt?: Date | null;
  /** Alert led back from a task badge: switches the filter to its state and highlights it. */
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
  const [containerRef, containerWidth] = useElementWidth<HTMLDivElement>();
  const useList = isPhone || (containerWidth !== null && containerWidth < ALERT_TABLE_MIN_WIDTH);
  const stickyColumns = useTableStickyColumns<AlertRow>({ endKeys: ALERT_STICKY_END });
  const tablePlugins = useMemo(() => ({ stickyColumns }), [stickyColumns]);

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

  function loadMore(): void {
    if (showingOpen || isLoading) return;
    loadRows(stateFilter, fetched.length + ALERTS_PAGE_LIMIT, fetched);
  }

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

  const visible = showingOpen ? alerts : fetched;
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

  const focusedId = focusAlert?.id ?? null;
  useEffect(() => {
    if (!focusedId || !rows.some((alert) => alert.id === focusedId)) return;
    const node = Array.from(document.querySelectorAll("[data-alert-id]")).find(
      (element) => element.getAttribute("data-alert-id") === focusedId,
    );
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "center" });
    }
  }, [focusedId, rows]);

  const columns: TableColumn<AlertRow>[] = [
    {
      key: "alert",
      header: "Aviso",
      width: proportional(2, { minWidth: 200 }),
      renderCell: ({ alert }) => {
        const presented = presentAlert(alert);
        const isFocused = focusAlert?.id === alert.id;
        return (
          <HStack gap={2} vAlign="start">
            <StatusDot variant={SEVERITY_DOT_VARIANT[alert.severity]} label={SEVERITY_LABELS[alert.severity]} />
            <VStack gap={1} style={{ minWidth: 0 }} data-alert-id={alert.id}>
              <HStack gap={1.5} vAlign="center" wrap="wrap">
                <Text weight="semibold">{presented.title}</Text>
                {isFocused ? <Badge variant="purple" label={FOCUSED_ALERT_LABEL} /> : null}
              </HStack>
              <Text type="supporting" color="secondary">
                {presented.summary}
              </Text>
              <Text type="supporting" color="secondary">
                {presented.dates}
              </Text>
              <AlertPaceBar alert={alert} />
              {presented.action ? <Text type="supporting">{presented.action}</Text> : null}
              <AlertTechnicalDetails lines={presented.technical} />
            </VStack>
          </HStack>
        );
      },
    },
    {
      key: "client",
      header: "Cliente e estado",
      width: proportional(1.4, { minWidth: 140 }),
      renderCell: ({ alert }) => (
        <VStack gap={0.5} style={{ minWidth: 0 }}>
          <Text>{alert.clientName ?? "Todas as contas"}</Text>
          {alert.accountName ? (
            <Text type="supporting" color="secondary">
              {alert.accountName}
            </Text>
          ) : null}
          <Text type="supporting" color="secondary">
            {ALERT_STATE_LABELS[alert.state]}
          </Text>
        </VStack>
      ),
    },
    {
      key: "actions",
      header: "Ações",
      width: proportional(1.9, { minWidth: 190 }),
      renderCell: ({ alert }) => (
        <AlertActions
          alert={alert}
          onOpenClient={onOpenClient}
          onOpenAccount={openAccount}
          onOpenTask={onOpenTask}
          onActionDone={reloadAfterAction}
        />
      ),
    },
  ];

  const now = new Date();
  const run = agentRunSummary(lastRun, now);
  const sourceLine = syncedAt
    ? `Fonte: Nekt, sincronizado em ${formatSyncStamp(syncedAt)}`
    : "Fonte: Nekt";
  const isEmptyOpen = showingOpen && rows.length === 0;

  return (
    <div ref={containerRef}>
    <VStack gap={5} paddingBlockEnd={6}>
      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <StatusDot variant={run.dot} label={run.dotLabel} isPulsing={run.pulsing} />
          <Text type="supporting" weight="medium">
            {run.text}
          </Text>
          <Text type="supporting" color="secondary">
            {sourceLine}
          </Text>
        </HStack>
        {isAdmin ? <AgentRunRequestButton initialRequest={runRequest} onRunFinished={handleRunFinished} /> : null}
      </HStack>

      {lastRun?.status === "failed" && !isEmptyOpen ? (
        <Banner
          status="warning"
          title={COLLECTION_FAILED_TITLE}
          description={COLLECTION_FAILED_DESCRIPTION}
          collapsible={false}
        />
      ) : null}

      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
        <Text type="body" color="secondary">
          {plural(rows.length, "aviso do agente", "avisos do agente")}
          {hasMore && !showingOpen ? " (mostrando os primeiros)" : ""}
        </Text>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <Selector
            label="Filtrar por estado"
            isLabelHidden
            size="md"
            options={ALERT_STATE_OPTIONS}
            value={stateFilter}
            onChange={changeFilter}
            width={170}
          />
          <Button size="sm" variant="secondary" label="Mostrar todos" onClick={() => changeFilter(ALL_STATES)} />
          <Button size="sm" variant="secondary" label="Voltar às tarefas" onClick={onBack} />
        </HStack>
      </HStack>

      {isEmptyOpen ? (
        <AgentAlertsEmptyState lastRun={lastRun} onBack={onBack} />
      ) : loadError && !showingOpen ? (
        <EmptyState
          title="Não foi possível carregar os avisos"
          description="Tente de novo em alguns segundos."
          actions={<Button size="sm" variant="secondary" label="Tentar de novo" onClick={retry} />}
        />
      ) : rows.length === 0 ? (
        isLoading ? (
          <Text type="supporting" color="secondary">
            Carregando avisos…
          </Text>
        ) : (
          <EmptyState
            title="Nenhum aviso neste estado"
            description="Ajuste o filtro de estado para ver os outros avisos."
          />
        )
      ) : (
        <Card padding={0}>
          {useList ? (
            <List hasDividers edge="bleed" density="balanced">
              {rows.map((alert) => {
                const presented = presentAlert(alert);
                const isFocused = focusAlert?.id === alert.id;
                return (
                  <ListItem
                    key={alert.id}
                    align="start"
                    startContent={
                      <StatusDot variant={SEVERITY_DOT_VARIANT[alert.severity]} label={SEVERITY_LABELS[alert.severity]} />
                    }
                    label={
                      <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap">
                        <Text weight="semibold">{presented.title}</Text>
                        <Text type="supporting" color="secondary">
                          {ALERT_STATE_LABELS[alert.state]}
                        </Text>
                      </HStack>
                    }
                    description={
                      <VStack gap={2} data-alert-id={alert.id}>
                        <Text type="supporting" color="secondary">
                          {[alert.clientName ?? "Todas as contas", alert.accountName].filter(Boolean).join(" · ")}
                        </Text>
                        {isFocused ? <Badge variant="purple" label={FOCUSED_ALERT_LABEL} /> : null}
                        <Text type="supporting" color="secondary">
                          {presented.summary}
                        </Text>
                        <Text type="supporting" color="secondary">
                          {presented.dates}
                        </Text>
                        <AlertPaceBar alert={alert} />
                        {presented.action ? <Text type="supporting">{presented.action}</Text> : null}
                        <AlertActions
                          alert={alert}
                          onOpenClient={onOpenClient}
                          onOpenAccount={openAccount}
                          onOpenTask={onOpenTask}
                          onActionDone={reloadAfterAction}
                        />
                        <AlertTechnicalDetails lines={presented.technical} />
                      </VStack>
                    }
                  />
                );
              })}
            </List>
          ) : (
            <Table
              data={rows.map((alert) => ({ id: alert.id, alert }))}
              columns={columns}
              idKey="id"
              hasHover
              density="balanced"
              verticalAlign="top"
              plugins={tablePlugins}
            />
          )}
        </Card>
      )}
      {isLoading && rows.length > 0 ? (
        <Text type="supporting" color="secondary">
          Carregando avisos…
        </Text>
      ) : null}
      {hasMore && !showingOpen && !isLoading && !loadError ? (
        <HStack hAlign="center">
          <Button size="sm" variant="secondary" label="Carregar mais" onClick={loadMore} />
        </HStack>
      ) : null}
    </VStack>
    </div>
  );
}
