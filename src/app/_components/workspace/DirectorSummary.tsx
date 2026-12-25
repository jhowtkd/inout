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
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Table, TableBody, TableCell, TableFooter, TableHeader, TableHeaderCell, TableRow } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import type { AgentAlertListItem, ClientSummary, DirectorOverdue as DirectorOverdueData, DirectorSummaryData } from "@/data/types";
import { formatDayKeyShort, toDayKey } from "./dates";
import { DirectorOverdue } from "./DirectorOverdue";
import { BUDGET_NOT_INFORMED, directorAccountSituation, directorTotals, type DirectorSituation } from "./directorTable";
import { CHANNEL_LABELS, formatCount } from "./labels";
import type { OverdueTarget } from "./OverdueAges";
import { ResponsiveDialog } from "./ResponsiveDialog";
import { useElementWidth, useIsPhone } from "./useViewport";

type PaceVariant = "error" | "warning" | "accent";
// The accounts table measures 615 px (audit #78); with the agent panel open the content
// gets 443 px at a 768 px viewport and 597 px at 1280 px, pushing Situação out of the
// first view. Below this width the phone cards, which already carry every column, take over.
const DIRECTOR_TABLE_MIN_WIDTH = 640;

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
  return cents === null ? BUDGET_NOT_INFORMED : formatCentsBRL(cents);
}

/** "Gasto R$ 1,00 · Verba R$ 2,00": the two amounts of a phone card. */
function amountsLabel(spendCents: number | null, budgetCents: number | null): string {
  return `Gasto ${moneyLabel(spendCents)} · ${budgetCents === null ? "" : "Verba "}${budgetLabel(budgetCents)}`;
}

/** The day behind a row's spend. Stored days only: a missing one may be a day without spend or without collection. */
function SpendDate({ asOf, through }: { asOf: string | null; through: string | null }) {
  const day = asOf ?? through;
  if (day === null) return null;
  return (
    <Text type="supporting" color="secondary">
      {`${asOf ? "Último registro:" : "Nenhum registro até"} ${formatDayKeyShort(day)}`}
    </Text>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Card padding={5}>
      <MetadataList label={{ position: "top" }}>
        <MetadataListItem label={label}>
          <Text type="large" size="xl">
            {value}
          </Text>
        </MetadataListItem>
      </MetadataList>
    </Card>
  );
}

function SituationCell({ situation }: { situation: DirectorSituation }) {
  return (
    <VStack gap={0}>
      <HStack gap={1.5} vAlign="center">
        <StatusDot variant={situation.variant} label={situation.label} />
        <Text type="supporting" weight="medium">
          {situation.label}
        </Text>
      </HStack>
      {situation.note ? (
        <Text type="supporting" color="secondary">
          {situation.note}
        </Text>
      ) : null}
    </VStack>
  );
}

/** "Resumo Diretoria" shows client health, tasks, ad account spend/pace against budget and the CTA to connect accounts. */
export function DirectorSummary({
  clients,
  director,
  overdue = null,
  alerts = [],
  onBack,
  onOpenOverdue,
  onManageAccounts,
}: {
  clients: ClientSummary[];
  /** Accounts, month spend through yesterday and budgets; omitted in tests focused on the CTA. */
  director?: DirectorSummaryData;
  /** Overdue tasks by age, holder and client; omitted in tests focused on the accounts. */
  overdue?: DirectorOverdueData | null;
  /** Open alerts, critical first: the situation column gives them priority over the pace reading. */
  alerts?: AgentAlertListItem[];
  onBack: () => void;
  /** Opens the list behind an overdue number, with the same scope as the number. */
  onOpenOverdue?: (target: OverdueTarget) => void;
  onManageAccounts?: (client: ClientSummary) => void;
}) {
  const isPhone = useIsPhone();
  const [containerRef, containerWidth] = useElementWidth<HTMLDivElement>();
  const useList = isPhone || (containerWidth !== null && containerWidth < DIRECTOR_TABLE_MIN_WIDTH);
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
    <div ref={containerRef}>
    <VStack gap={5} paddingBlockEnd={6}>
      <HStack>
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

      {overdue && onOpenOverdue ? (
        <DirectorOverdue data={overdue} useList={useList} isPhone={isPhone} onOpenOverdue={onOpenOverdue} />
      ) : null}

      <VStack gap={2}>
        <Heading level={2}>Contas de anúncio em {formatMonthKey(data.month)}</Heading>
        {rows.length === 0 ? (
          <Card padding={4}>
            <Text color="secondary">Nenhuma conta de anúncio ativa para acompanhar neste mês.</Text>
          </Card>
        ) : useList ? (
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
                          {amountsLabel(account.spendCents, account.budgetCents)}
                        </Text>
                        <SpendDate asOf={account.asOf} through={data.through} />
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
                  {amountsLabel(totals.spendCents, totals.budgetCents)}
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
                      <VStack gap={0}>
                        <Text hasTabularNumbers>{moneyLabel(account.spendCents)}</Text>
                        <SpendDate asOf={account.asOf} through={data.through} />
                      </VStack>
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
    </div>
  );
}
