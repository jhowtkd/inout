"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Selector } from "@astryxdesign/core/Selector";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Table, proportional, useTableStickyColumns, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { listAgentAlertsAction } from "@/app/actions";
import type { AgentAlertListItem, AgentAlertState, AgentRun } from "@/data/types";
import { AlertActions } from "./AlertActions";
import { presentAlert } from "./alertCopy";
import { AlertTechnicalDetails } from "./AlertDetails";
import { AgentAlertsEmptyState } from "./EmptyStates";
import {
  ALERT_STATE_LABELS,
  ALERT_STATE_OPTIONS,
  SEVERITY_DOT_VARIANT,
  SEVERITY_LABELS,
  isAlertState,
  plural,
} from "./labels";
import { useIsPhone } from "./useViewport";

interface AlertRow extends Record<string, unknown> {
  id: string;
  alert: AgentAlertListItem;
}

const ALL_STATES = "all";
const ALERT_STICKY_END = ["actions"];

/** History page size for the non-open states (the open alerts ship with the page). */
export const ALERTS_PAGE_LIMIT = 50;

/**
 * "Alertas do Agente" view: the open alerts ship with the page; every other state loads from the
 * database one page at a time, so years of history never travel to the browser at once.
 */
export function AgentAlertsView({
  alerts,
  lastRun,
  onBack,
  onOpenClient,
  onOpenTask,
}: {
  alerts: AgentAlertListItem[];
  lastRun: AgentRun | null;
  onBack: () => void;
  onOpenClient: (slug: string) => void;
  /** Opens the corrective task already linked to an alert in the detail panel. */
  onOpenTask?: (taskCode: string) => void;
}) {
  const isPhone = useIsPhone();
  const stickyColumns = useTableStickyColumns<AlertRow>({ endKeys: ALERT_STICKY_END });
  const tablePlugins = useMemo(() => ({ stickyColumns }), [stickyColumns]);

  const [stateFilter, setStateFilter] = useState<AgentAlertState | typeof ALL_STATES>("open");
  const [fetched, setFetched] = useState<AgentAlertListItem[]>([]);
  const [fetchedOffset, setFetchedOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const requestId = useRef(0);
  // The filter on screen right now: an action finishing after a filter switch must reload this
  // one, not the filter captured when the action was clicked.
  const stateFilterRef = useRef<AgentAlertState | typeof ALL_STATES>("open");

  const showingOpen = stateFilter === "open";
  const visible = showingOpen ? alerts : fetched;

  const loadPage = useCallback(
    async (
      filter: Exclude<AgentAlertState | typeof ALL_STATES, "open">,
      offset: number,
      append: boolean,
    ): Promise<void> => {
      const id = ++requestId.current;
      setIsLoading(true);
      setLoadError(false);
      let result: Awaited<ReturnType<typeof listAgentAlertsAction>>;
      try {
        result = await listAgentAlertsAction({ state: filter, limit: ALERTS_PAGE_LIMIT, offset });
      } catch {
        if (requestId.current !== id) return;
        setIsLoading(false);
        setLoadError(true);
        return;
      }
      if (requestId.current !== id) return;
      setIsLoading(false);
      if (!result.ok) {
        setLoadError(true);
        return;
      }
      setFetched((previous) => (append ? [...previous, ...result.data] : result.data));
      setFetchedOffset(offset + result.data.length);
      setHasMore(result.data.length === ALERTS_PAGE_LIMIT);
    },
    [],
  );

  function changeFilter(value: string | null): void {
    requestId.current += 1;
    const next = isAlertState(value) ? value : ALL_STATES;
    stateFilterRef.current = next;
    setStateFilter(next);
    if (next === "open") {
      setFetched([]);
      setFetchedOffset(0);
      setHasMore(false);
      setLoadError(false);
    } else {
      setFetched([]);
      setFetchedOffset(0);
      setHasMore(false);
      void loadPage(next, 0, false);
    }
  }

  function loadMore(): void {
    if (showingOpen || isLoading) return;
    void loadPage(stateFilter, fetchedOffset, true);
  }

  function retry(): void {
    if (showingOpen) return;
    void loadPage(stateFilter, 0, false);
  }

  // After the table's own actions, reload the first page of the current filter so the row shows
  // the result (seen, task filed). loadPage takes a fresh request id, discarding older replies.
  // The open list ships with the page and refreshes through the server action already.
  const reloadAfterAction = useCallback((): void => {
    const current = stateFilterRef.current;
    if (current === "open") return;
    void loadPage(current, 0, false);
  }, [loadPage]);

  const columns: TableColumn<AlertRow>[] = [
    {
      key: "alert",
      header: "Aviso",
      width: proportional(2, { minWidth: 200 }),
      renderCell: ({ alert }) => {
        const presented = presentAlert(alert);
        return (
          <HStack gap={2} vAlign="start">
            <StatusDot variant={SEVERITY_DOT_VARIANT[alert.severity]} label={SEVERITY_LABELS[alert.severity]} />
            <VStack gap={1} style={{ minWidth: 0 }}>
              <Text weight="semibold">{presented.title}</Text>
              <Text type="supporting" color="secondary">
                {presented.summary}
              </Text>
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
          onOpenTask={onOpenTask}
          onActionDone={reloadAfterAction}
        />
      ),
    },
  ];

  return (
    <VStack gap={5} paddingBlockEnd={6}>
      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
        <Text type="body" color="secondary">
          {plural(visible.length, "aviso do agente", "avisos do agente")}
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

      {showingOpen && visible.length === 0 ? (
        <AgentAlertsEmptyState lastRun={lastRun} onBack={onBack} />
      ) : loadError && !showingOpen ? (
        <EmptyState
          title="Não foi possível carregar os avisos"
          description="Tente de novo em alguns segundos."
          actions={<Button size="sm" variant="secondary" label="Tentar de novo" onClick={retry} />}
        />
      ) : visible.length === 0 && !isLoading ? (
        <EmptyState
          title="Nenhum aviso neste estado"
          description="Ajuste o filtro de estado para ver os outros avisos."
        />
      ) : (
        <Card padding={0}>
          {isPhone ? (
            <List hasDividers edge="bleed" density="balanced">
              {visible.map((alert) => {
                const presented = presentAlert(alert);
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
                      <VStack gap={2}>
                        <Text type="supporting" color="secondary">
                          {[alert.clientName ?? "Todas as contas", alert.accountName].filter(Boolean).join(" · ")}
                        </Text>
                        <Text type="supporting" color="secondary">
                          {presented.summary}
                        </Text>
                        {presented.action ? <Text type="supporting">{presented.action}</Text> : null}
                        <AlertActions
                          alert={alert}
                          onOpenClient={onOpenClient}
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
              data={visible.map((alert) => ({ id: alert.id, alert }))}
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
      {isLoading ? (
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
  );
}
