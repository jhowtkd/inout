"use client";

import { useState } from "react";
import { formatCentsBRL, formatMonthKey } from "@/agent/format";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Table, TableBody, TableCell, TableFooter, TableHeader, TableHeaderCell, TableRow } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import type { AgentAlertListItem, ClientSummary, DirectorSummaryData } from "@/data/types";
import { formatDayKeyShort, toDayKey } from "./dates";
import { directorAccountSituation, directorTotals, type DirectorSituation } from "./directorTable";
import { CHANNEL_LABELS, formatCount } from "./labels";
import { ResponsiveDialog } from "./ResponsiveDialog";
import { useIsPhone } from "./useViewport";

type PaceVariant = "error" | "warning" | "accent";

function paceVariant(situation: DirectorSituation): PaceVariant {
  if (situation.variant === "error") return "error";
  if (situation.variant === "warning") return "warning";
  return "accent";
}

function PaceBar({
  spendCents,
  budgetCents,
  expectedCents,
  through,
  variant,
  total = false,
}: {
  spendCents: number | null;
  budgetCents: number | null;
  expectedCents: number | null;
  through: string | null;
  variant: PaceVariant;
  total?: boolean;
}) {
  if (spendCents === null || budgetCents === null || budgetCents <= 0) {
    return (
      <Text type="supporting" color="secondary">
        —
      </Text>
    );
  }
  const spent = `${formatCentsBRL(spendCents)}`;
  const budget = formatCentsBRL(budgetCents);
  const day = through ? formatDayKeyShort(through) : null;
  const expectedLabel =
    expectedCents !== null
      ? day
        ? `esperado até ${day}: ${formatCentsBRL(expectedCents)}`
        : `esperado: ${formatCentsBRL(expectedCents)}`
      : null;
  const label = `${total ? "Gasto total" : "Gasto"} ${spent} de ${budget}${expectedLabel ? `, ${expectedLabel}` : ""}`;
  const marks =
    expectedCents !== null && expectedLabel !== null
      ? [{ value: expectedCents, label: expectedLabel.charAt(0).toUpperCase() + expectedLabel.slice(1) }]
      : undefined;
  return (
    <ProgressBar
      className="inout-pace-bar"
      label={label}
      value={spendCents}
      max={budgetCents}
      variant={variant}
      isLabelHidden
      marks={marks}
    />
  );
}

function moneyLabel(cents: number | null): string {
  return cents === null ? "Sem dados" : formatCentsBRL(cents);
}

function budgetLabel(cents: number | null): string {
  return cents === null ? "Verba a definir" : formatCentsBRL(cents);
}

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

function SituationCell({ situation }: { situation: DirectorSituation }) {
  return (
    <HStack gap={1.5} vAlign="center">
      <StatusDot variant={situation.variant} label={situation.label} />
      <Text type="supporting" weight="medium">
        {situation.label}
      </Text>
    </HStack>
  );
}

/** "Resumo Diretoria" shows client health, tasks, ad account spend/pace against budget and the CTA to connect accounts. */
export function DirectorSummary({
  clients,
  director,
  alerts = [],
  onBack,
  onManageAccounts,
}: {
  clients: ClientSummary[];
  /** Accounts, month spend through yesterday and budgets; omitted in tests focused on the CTA. */
  director?: DirectorSummaryData;
  /** Open alerts, critical first: the situation column gives them priority over the pace reading. */
  alerts?: AgentAlertListItem[];
  onBack: () => void;
  onManageAccounts?: (client: ClientSummary) => void;
}) {
  const isPhone = useIsPhone();
  const [isPickingClient, setIsPickingClient] = useState(false);
  const total = clients.reduce((sum, client) => sum + client.totalTaskCount, 0);
  const open = clients.reduce((sum, client) => sum + client.openTaskCount, 0);
  const critical = clients.filter((client) => client.healthStatus === "critical").length;
  const warning = clients.filter((client) => client.healthStatus === "warning").length;

  const data: DirectorSummaryData =
    director ?? { month: toDayKey(new Date()).slice(0, 7), through: null, elapsedDays: 0, monthDays: 0, accounts: [] };
  const totals = directorTotals(data);
  const spendHeader = data.through ? `Gasto até ${formatDayKeyShort(data.through)}` : "Gasto até ontem";
  const rows = data.accounts.map((account) => ({
    account,
    situation: directorAccountSituation(account, alerts, data),
  }));
  const totalVariant: PaceVariant =
    totals.spendCents !== null && totals.budgetCents !== null && totals.budgetCents > 0 && totals.spendCents > totals.budgetCents
      ? "error"
      : "accent";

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

      <VStack gap={2}>
        <Heading level={2}>Contas de anúncio em {formatMonthKey(data.month)}</Heading>
        {rows.length === 0 ? (
          <Card padding={4}>
            <Text color="secondary">Nenhuma conta de anúncio ativa para acompanhar neste mês.</Text>
          </Card>
        ) : isPhone ? (
          <>
            <Card padding={0}>
              <List hasDividers edge="bleed" density="balanced">
                {rows.map(({ account, situation }) => (
                  <ListItem
                    key={account.accountId}
                    align="start"
                    label={
                      <VStack gap={0}>
                        <Text weight="semibold">{account.clientName}</Text>
                        <Text type="supporting" color="secondary">
                          {account.accountName}
                        </Text>
                      </VStack>
                    }
                    description={
                      <VStack gap={1.5} width="100%">
                        <Text type="supporting" color="secondary">
                          {`Gasto ${moneyLabel(account.spendCents)} · Verba ${budgetLabel(account.budgetCents)}`}
                        </Text>
                        <PaceBar
                          spendCents={account.spendCents}
                          budgetCents={account.budgetCents}
                          expectedCents={account.expectedCents}
                          through={data.through}
                          variant={paceVariant(situation)}
                        />
                        <SituationCell situation={situation} />
                      </VStack>
                    }
                  />
                ))}
              </List>
            </Card>
            <Card padding={4}>
              <VStack gap={1.5}>
                <Text weight="semibold">Total</Text>
                <Text type="supporting" color="secondary">
                  {`Gasto ${moneyLabel(totals.spendCents)} · Verba ${budgetLabel(totals.budgetCents)}`}
                </Text>
                <PaceBar
                  spendCents={totals.spendCents}
                  budgetCents={totals.budgetCents}
                  expectedCents={totals.expectedCents}
                  through={data.through}
                  variant={totalVariant}
                  total
                />
                <Text type="supporting" color="secondary">
                  {totals.label}
                </Text>
              </VStack>
            </Card>
          </>
        ) : (
          <Card padding={0}>
            <Table density="balanced" verticalAlign="middle">
              <TableHeader>
                <TableRow>
                  <TableHeaderCell scope="col">Cliente</TableHeaderCell>
                  <TableHeaderCell scope="col">{spendHeader}</TableHeaderCell>
                  <TableHeaderCell scope="col">Verba mensal</TableHeaderCell>
                  <TableHeaderCell scope="col">Ritmo (marca: esperado)</TableHeaderCell>
                  <TableHeaderCell scope="col">Situação</TableHeaderCell>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ account, situation }) => (
                  <TableRow key={account.accountId}>
                    <TableCell scope="row">
                      <VStack gap={0}>
                        <Text weight="semibold">{account.clientName}</Text>
                        <Text type="supporting" color="secondary">
                          {account.accountName}
                        </Text>
                      </VStack>
                    </TableCell>
                    <TableCell>
                      <Text hasTabularNumbers>{moneyLabel(account.spendCents)}</Text>
                    </TableCell>
                    <TableCell>
                      <Text hasTabularNumbers>{budgetLabel(account.budgetCents)}</Text>
                    </TableCell>
                    <TableCell>
                      <PaceBar
                        spendCents={account.spendCents}
                        budgetCents={account.budgetCents}
                        expectedCents={account.expectedCents}
                        through={data.through}
                        variant={paceVariant(situation)}
                      />
                    </TableCell>
                    <TableCell>
                      <SituationCell situation={situation} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>
                    <Text weight="semibold">Total</Text>
                  </TableCell>
                  <TableCell>
                    <Text hasTabularNumbers>{moneyLabel(totals.spendCents)}</Text>
                  </TableCell>
                  <TableCell>
                    <Text hasTabularNumbers>{budgetLabel(totals.budgetCents)}</Text>
                  </TableCell>
                  <TableCell>
                    <PaceBar
                      spendCents={totals.spendCents}
                      budgetCents={totals.budgetCents}
                      expectedCents={totals.expectedCents}
                      through={data.through}
                      variant={totalVariant}
                      total
                    />
                  </TableCell>
                  <TableCell>
                    <Text type="supporting" weight="medium">
                      {totals.label}
                    </Text>
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </Card>
        )}
        <Text type="supporting" color="secondary">
          Dados até ontem. O dia de hoje chega parcial e nunca entra na avaliação.
        </Text>
      </VStack>
    </VStack>
  );
}
