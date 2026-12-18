"use client";

import { useMemo, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Table, pixel, proportional, useTableStickyColumns, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import type { ClientSummary } from "@/data/types";
import { CHANNEL_LABELS, HEALTH_DOT_VARIANT, HEALTH_LABELS, formatCount, formatSla } from "./labels";
import { ResponsiveDialog } from "./ResponsiveDialog";
import { useIsPhone } from "./useViewport";

interface DirectorRow extends Record<string, unknown> {
  id: string;
  client: ClientSummary;
}

const DIRECTOR_STICKY_START = ["name"];

function adAccountsLabel({
  channel,
  connectedAdAccountCount: count,
}: Pick<ClientSummary, "channel" | "connectedAdAccountCount">): string {
  return count > 0
    ? `Meta Ads · ${count} ${count === 1 ? "conta" : "contas"}`
    : `${CHANNEL_LABELS[channel]} · sem conta conectada`;
}

function slaLabel(slaTargetMinutes: number | null): string {
  return slaTargetMinutes ? `Meta de ${formatSla(slaTargetMinutes)}` : "Sem meta";
}

const columns: TableColumn<DirectorRow>[] = [
  {
    key: "name",
    header: "Cliente",
    width: proportional(1.4, { minWidth: 120 }),
    renderCell: ({ client }) => (
      <HStack gap={2} vAlign="center">
        <StatusDot variant={HEALTH_DOT_VARIANT[client.healthStatus]} label={HEALTH_LABELS[client.healthStatus]} />
        <Text weight="semibold">{client.name}</Text>
      </HStack>
    ),
  },
  {
    key: "adAccounts",
    header: "Contas de anúncio",
    width: proportional(1.4, { minWidth: 130 }),
    renderCell: ({ client }) => (
      <Text type="supporting" color="secondary">
        {adAccountsLabel(client)}
      </Text>
    ),
  },
  {
    key: "openCount",
    header: "Abertas",
    width: pixel(84),
    align: "center",
    renderCell: ({ client }) => <Text hasTabularNumbers>{formatCount(client.openTaskCount)}</Text>,
  },
  {
    key: "sla",
    header: "SLA",
    width: proportional(1, { minWidth: 96 }),
    renderCell: ({ client }) => (
      <Text type="supporting" color="secondary">
        {slaLabel(client.slaTargetMinutes)}
      </Text>
    ),
  },
];

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Card padding={5}>
      <VStack gap={1}>
        <Text type="supporting" color="secondary">
          {label}
        </Text>
        <Heading level={2}>{value}</Heading>
      </VStack>
    </Card>
  );
}

/** "Resumo Diretoria" shows client health, tasks, connected ad accounts and SLA targets. */
export function DirectorSummary({
  clients,
  onBack,
  onManageAccounts,
}: {
  clients: ClientSummary[];
  onBack: () => void;
  onManageAccounts?: (client: ClientSummary) => void;
}) {
  const isPhone = useIsPhone();
  const [isPickingClient, setIsPickingClient] = useState(false);
  const stickyColumns = useTableStickyColumns<DirectorRow>({ startKeys: DIRECTOR_STICKY_START });
  const tablePlugins = useMemo(() => ({ stickyColumns }), [stickyColumns]);
  const total = clients.reduce((sum, client) => sum + client.totalTaskCount, 0);
  const open = clients.reduce((sum, client) => sum + client.openTaskCount, 0);
  const critical = clients.filter((client) => client.healthStatus === "critical").length;
  const warning = clients.filter((client) => client.healthStatus === "warning").length;

  return (
    <VStack gap={5} paddingBlockEnd={6}>
      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
        <Text type="body" color="secondary">
          Consolidado por cliente · inclui tarefas principais, entregas e etapas.
        </Text>
        <Button size="sm" variant="secondary" label="Voltar às tarefas" onClick={onBack} />
      </HStack>

      <Grid columns={{ minWidth: 160, max: 4 }} gap={4}>
        <Metric label="Clientes em estado crítico" value={String(critical)} />
        <Metric label="Clientes em atenção" value={String(warning)} />
        <Metric label="Tarefas em aberto (com filhas)" value={formatCount(open)} />
        <Metric label="Concluídas (com filhas)" value={`${formatCount(total - open)}/${formatCount(total)}`} />
      </Grid>

      {clients.length > 0 && clients.every((client) => client.connectedAdAccountCount === 0) && (
        <Banner
          status="info"
          title="Nenhuma conta de anúncio conectada"
          description="Cadastre as contas em cada cliente para o agente conferir o gasto."
          collapsible={false}
          endContent={
            onManageAccounts ? (
              <Button
                size="sm"
                variant="primary"
                label="Conectar Meta Ads"
                onClick={() => {
                  if (clients.length === 1) onManageAccounts(clients[0]!);
                  else setIsPickingClient(true);
                }}
              />
            ) : undefined
          }
        />
      )}

      {isPickingClient && onManageAccounts ? (
        <ResponsiveDialog
          isOpen
          onOpenChange={(isOpen) => {
            if (!isOpen) setIsPickingClient(false);
          }}
          title="Conectar Meta Ads"
          subtitle="Escolha o cliente para gerenciar as contas de anúncio."
          footer={
            <HStack gap={2} hAlign="end" wrap="wrap">
              <Button label="Cancelar" variant="secondary" onClick={() => setIsPickingClient(false)} />
            </HStack>
          }
        >
          <List hasDividers>
            {clients.map((client) => (
              <ListItem
                key={client.id}
                label={client.name}
                description={CHANNEL_LABELS[client.channel]}
                endContent={
                  <Button
                    size="sm"
                    variant="secondary"
                    label="Escolher"
                    aria-label={`Escolher ${client.name}`}
                    onClick={() => {
                      setIsPickingClient(false);
                      onManageAccounts(client);
                    }}
                  />
                }
              />
            ))}
          </List>
        </ResponsiveDialog>
      ) : null}

      <Card padding={0}>
        {isPhone ? (
          <List hasDividers edge="bleed" density="balanced">
            {clients.map((client) => (
              <ListItem
                key={client.id}
                align="start"
                startContent={
                  <StatusDot variant={HEALTH_DOT_VARIANT[client.healthStatus]} label={HEALTH_LABELS[client.healthStatus]} />
                }
                label={<Text weight="semibold">{client.name}</Text>}
                description={
                  <Text type="supporting" color="secondary">
                    {`${adAccountsLabel(client)} · ${slaLabel(client.slaTargetMinutes)}`}
                  </Text>
                }
                endContent={
                  <VStack gap={0} hAlign="end">
                    <Text weight="semibold" hasTabularNumbers>
                      {formatCount(client.openTaskCount)}
                    </Text>
                    <Text type="supporting" color="secondary">
                      abertas
                    </Text>
                  </VStack>
                }
              />
            ))}
          </List>
        ) : (
          <Table
            data={clients.map((client) => ({ id: client.id, client }))}
            columns={columns}
            idKey="id"
            hasHover
            density="balanced"
            plugins={tablePlugins}
          />
        )}
      </Card>
    </VStack>
  );
}
