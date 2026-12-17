"use client";

import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Table, pixel, proportional, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import type { ClientSummary } from "@/data/types";
import { CHANNEL_LABELS, HEALTH_DOT_VARIANT, HEALTH_LABELS, formatCount, formatSla } from "./labels";

interface DirectorRow extends Record<string, unknown> {
  id: string;
  client: ClientSummary;
}

const columns: TableColumn<DirectorRow>[] = [
  {
    key: "name",
    header: "Cliente",
    width: proportional(1.4, { minWidth: 140 }),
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
    width: proportional(1.4, { minWidth: 160 }),
    renderCell: ({ client: { channel, connectedAdAccountCount: count } }) => (
      <Text type="supporting" color="secondary">
        {count > 0
          ? `Meta Ads · ${count} ${count === 1 ? "conta" : "contas"}`
          : `${CHANNEL_LABELS[channel]} · sem conta conectada`}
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
    width: proportional(1, { minWidth: 120 }),
    renderCell: ({ client }) => (
      <Text type="supporting" color="secondary">
        {client.slaTargetMinutes ? `Meta de ${formatSla(client.slaTargetMinutes)}` : "Sem meta"}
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
export function DirectorSummary({ clients, onBack }: { clients: ClientSummary[]; onBack: () => void }) {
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
        />
      )}

      <Card padding={0}>
        <Table
          data={clients.map((client) => ({ id: client.id, client }))}
          columns={columns}
          idKey="id"
          hasHover
          density="balanced"
        />
      </Card>
    </VStack>
  );
}
