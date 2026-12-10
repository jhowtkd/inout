"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Table, proportional, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { formatDayKey } from "@/agent/format";
import type { AgentAlertListItem, AgentAlertState, AgentRun } from "@/data/types";
import { AlertActions } from "./AlertActions";
import { AgentAlertsEmptyState } from "./EmptyStates";
import {
  ALERT_STATE_LABELS,
  ALERT_STATE_OPTIONS,
  SEVERITY_DOT_VARIANT,
  SEVERITY_LABELS,
  isAlertState,
  plural,
} from "./labels";

interface AlertRow extends Record<string, unknown> {
  id: string;
  alert: AgentAlertListItem;
}

const ALL_STATES = "all";

/** "Alertas do Agente" view: every alert by severity and client, filterable by state. */
export function AgentAlertsView({
  alerts,
  lastRun,
  onBack,
  onOpenClient,
}: {
  alerts: AgentAlertListItem[];
  lastRun: AgentRun | null;
  onBack: () => void;
  onOpenClient: (slug: string) => void;
}) {
  const [stateFilter, setStateFilter] = useState<AgentAlertState | typeof ALL_STATES>("open");
  const filtered = stateFilter === ALL_STATES ? alerts : alerts.filter((alert) => alert.state === stateFilter);

  if (alerts.length === 0) return <AgentAlertsEmptyState lastRun={lastRun} onBack={onBack} />;

  return (
    <VStack gap={5} paddingBlockEnd={6}>
      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
        <Text type="body" color="secondary">
          {plural(filtered.length, "aviso do agente", "avisos do agente")}
        </Text>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <Selector
            label="Filtrar por estado"
            isLabelHidden
            size="md"
            options={ALERT_STATE_OPTIONS}
            value={stateFilter}
            onChange={(value) => setStateFilter(isAlertState(value) ? value : ALL_STATES)}
            width={170}
          />
          <Button size="sm" variant="secondary" label="Voltar às tarefas" onClick={onBack} />
        </HStack>
      </HStack>

      {filtered.length === 0 ? (
        <EmptyState
          title="Nenhum aviso neste estado"
          description="Ajuste o filtro de estado para ver os outros avisos."
          actions={<Button size="sm" variant="secondary" label="Mostrar todos" onClick={() => setStateFilter(ALL_STATES)} />}
        />
      ) : (
        <Card padding={0}>
          <Table
            data={filtered.map((alert) => ({ id: alert.id, alert }))}
            columns={alertColumns(onOpenClient)}
            idKey="id"
            hasHover
            density="balanced"
          />
        </Card>
      )}
    </VStack>
  );
}

function alertColumns(onOpenClient: (slug: string) => void): TableColumn<AlertRow>[] {
  return [
    {
      key: "alert",
      header: "Aviso",
      width: proportional(2.4, { minWidth: 260 }),
      renderCell: ({ alert }) => (
        <HStack gap={2} vAlign="start">
          <StatusDot variant={SEVERITY_DOT_VARIANT[alert.severity]} label={SEVERITY_LABELS[alert.severity]} />
          <VStack gap={1}>
            <Text weight="semibold">{alert.title}</Text>
            <Text type="supporting" color="secondary">
              {alert.detail}
            </Text>
          </VStack>
        </HStack>
      ),
    },
    {
      key: "client",
      header: "Cliente",
      width: proportional(1, { minWidth: 140 }),
      renderCell: ({ alert }) => (
        <VStack gap={0.5}>
          <Text>{alert.clientName ?? "Todas as contas"}</Text>
          {alert.accountName ? (
            <Text type="supporting" color="secondary">
              {alert.accountName}
            </Text>
          ) : null}
        </VStack>
      ),
    },
    {
      key: "data",
      header: "Fonte e dados",
      width: proportional(1, { minWidth: 140 }),
      renderCell: ({ alert }) => (
        <Text type="supporting" color="secondary">
          {alert.dataAsOf ? `${agentSource(alert.agent)} · ${formatDayKey(alert.dataAsOf)}` : "Sem dados"}
        </Text>
      ),
    },
    {
      key: "state",
      header: "Estado",
      width: proportional(0.7, { minWidth: 90 }),
      renderCell: ({ alert }) => <Text type="supporting">{ALERT_STATE_LABELS[alert.state]}</Text>,
    },
    {
      key: "actions",
      header: "Ações",
      width: proportional(1.4, { minWidth: 220 }),
      renderCell: ({ alert }) => <AlertActions alert={alert} onOpenClient={onOpenClient} />,
    },
  ];
}

function agentSource(agent: string): string {
  return agent === "meta_ads" ? "Meta Ads" : agent;
}
