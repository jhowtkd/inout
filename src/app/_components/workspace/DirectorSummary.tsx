"use client";

import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { flushSync } from "react-dom";
import { formatCentsBRL, formatMonthKey } from "@/agent/format";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Table, TableBody, TableCell, TableFooter, TableHeader, TableHeaderCell, TableRow } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import type {
  AgentAlertListItem,
  ClientSummary,
  DirectorAccountRow,
  DirectorOverdue as DirectorOverdueData,
  DirectorSummaryData,
} from "@/data/types";
import { formatDayKeyShort, toDayKey } from "./dates";
import { DirectorDecisions, DirectorSpend } from "./DirectorBrief";
import { monthName } from "./directorCopy";
import { DirectorOverdue } from "./DirectorOverdue";
import { BUDGET_NOT_INFORMED, directorAccountSituation, directorTotals, type DirectorSituation } from "./directorTable";
import { CHANNEL_LABELS, formatCount } from "./labels";
import type { OverdueTarget } from "./OverdueAges";
import { PartFailure } from "./PartFailure";
import { ResponsiveDialog } from "./ResponsiveDialog";
import { showSection } from "./showSection";
import { useElementWidth, useIsPhone } from "./useViewport";

type PaceVariant = "error" | "warning" | "accent";
// What the tables need, in rem: their words grow with the browser font and the column of the screen does not. Below it
// the phone cards, which already carry every column, take over.
const TABLE_MIN_REM = 40;

/** How many rem fit in a width; the tables stay until it is measured. */
function inRem(width: number): number {
  return width / (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
}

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

/** What another part of the page can ask of the screen. */
export interface DirectorHandle {
  /** "Definir verbas": the accounts that have none, with the keyboard on them. */
  showMissingBudgets: () => void;
  /** Gives the keyboard back to the accounts when the control that had it is gone. */
  focusAccounts: () => void;
}

/**
 * "Diretoria" (#179): the month's spend split, up to three points to decide and the late work, with what is behind them
 * further down: the late work by age and client, every account with its pace, and the counts of clients and tasks. The
 * title and the sentence under it are the header of the screen (directorCopy.ts).
 */
export function DirectorSummary({
  ref,
  clients,
  director,
  overdue = null,
  hasOverdueFailed = false,
  hasClientsFailed = false,
  alerts = [],
  onBack,
  onOpenOverdue,
  onOpenClient,
  onManageAccounts,
}: {
  ref?: Ref<DirectorHandle>;
  clients: ClientSummary[];
  /** Accounts, month spend through yesterday and budgets; null when they could not be read, omitted in tests focused on the CTA. */
  director?: DirectorSummaryData | null;
  /** Overdue tasks by age, holder and client; omitted in tests focused on the accounts. */
  overdue?: DirectorOverdueData | null;
  hasOverdueFailed?: boolean;
  /** The clients, and the counts that come with them, could not be read. */
  hasClientsFailed?: boolean;
  /** Open alerts, critical first: the situation column gives them priority over the pace reading. Null when they could not be read. */
  alerts?: AgentAlertListItem[] | null;
  onBack: () => void;
  /** Opens the list behind an overdue number, with the same scope as the number. */
  onOpenOverdue?: (target: OverdueTarget) => void;
  /** Opens the tasks of a client; without it there is nothing to decide about, only numbers. */
  onOpenClient?: (slug: string) => void;
  /** Opens the ad accounts of a client, on one of them when it is named. */
  onManageAccounts?: (client: ClientSummary, accountId?: string) => void;
}) {
  const isPhone = useIsPhone();
  const [containerRef, containerWidth] = useElementWidth<HTMLDivElement>();
  const useList = isPhone || (containerWidth !== null && inRem(containerWidth) < TABLE_MIN_REM);
  const [isPickingClient, setIsPickingClient] = useState(false);
  const total = clients.reduce((sum, client) => sum + client.totalTaskCount, 0);
  const open = clients.reduce((sum, client) => sum + client.openTaskCount, 0);
  const critical = clients.filter((client) => client.healthStatus === "critical").length;
  const warning = clients.filter((client) => client.healthStatus === "warning").length;

  const data: DirectorSummaryData =
    director ?? { month: toDayKey(new Date()).slice(0, 7), through: null, elapsedDays: 0, monthDays: 0, accounts: [] };
  const totals = directorTotals(data);
  const spendHeader = data.through ? `Gasto até ${formatDayKeyShort(data.through)}` : "Gasto até ontem";
  const isMissingBudget = (account: DirectorAccountRow) => account.budgetCents === null;
  const missingBudgets = data.accounts.filter(isMissingBudget).length;
  const [isOnlyMissing, setIsOnlyMissing] = useState(false);
  const rows = data.accounts
    .filter((account) => !isOnlyMissing || isMissingBudget(account))
    .map((account) => ({ account, situation: directorAccountSituation(account, alerts, data) }));
  const accountsRef = useRef<HTMLElement | null>(null);
  const showAccounts = (onlyMissing: boolean) => {
    // The list changes size, so it has to be on the page before the screen goes to it.
    showSection(accountsRef.current, () => flushSync(() => setIsOnlyMissing(onlyMissing)));
  };
  useImperativeHandle(ref, () => ({
    showMissingBudgets: () => showAccounts(true),
    focusAccounts: () => accountsRef.current?.focus(),
  }));
  const defineBudget = (account: DirectorAccountRow) => {
    const client = clients.find(({ id }) => id === account.clientId);
    return isMissingBudget(account) && client && onManageAccounts ? (
      <Button
        size={isPhone ? "lg" : "sm"}
        variant="secondary"
        label="Definir verba"
        aria-label={`Definir verba: ${account.clientName}, ${account.accountName}`}
        onClick={() => onManageAccounts(client, account.accountId)}
      />
    ) : null;
  };
  const totalVariant: PaceVariant =
    totals.spendCents !== null && totals.budgetCents !== null && totals.budgetCents > 0 && totals.spendCents > totals.budgetCents
      ? "error"
      : "accent";

  return (
    <div ref={containerRef}>
    <VStack className="inout-clients inout-director" gap={isPhone ? 5 : 6} paddingBlockEnd={6}>
      {!hasClientsFailed && clients.length > 0 && clients.every((client) => client.connectedAdAccountCount === 0) && (
        <Banner
          status="info"
          title="Nenhuma conta de anúncio conectada"
          description="Cadastre as contas em cada cliente para o agente conferir o gasto."
          collapsible={false}
          endContent={
            onManageAccounts ? (
              <Button
                size="sm"
                // One highlighted action per screen: with an account to define the budget of, it is "Definir verbas"
                variant={missingBudgets > 0 ? "secondary" : "primary"}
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

      {director === null ? (
        <PartFailure
          title="Não foi possível carregar o gasto"
          description="Faltam o gasto do mês e as contas de anúncio. O resto da página continua funcionando."
        />
      ) : (
        <DirectorSpend director={data} onSeeAccounts={() => showAccounts(false)} />
      )}

      {onOpenClient && onOpenOverdue ? (
        <DirectorDecisions
          director={director === null ? null : data}
          overdue={overdue}
          isPartial={director === null || hasOverdueFailed}
          onDefineBudgets={() => showAccounts(true)}
          onOpenClient={onOpenClient}
          onOpenLate={(clientSlug) => onOpenOverdue({ slice: "todas", clientSlug })}
        />
      ) : null}

      {hasOverdueFailed ? (
        <PartFailure title="Não foi possível carregar as tarefas atrasadas" />
      ) : overdue && onOpenOverdue ? (
        <DirectorOverdue data={overdue} useList={useList} isPhone={isPhone} onOpenOverdue={onOpenOverdue} />
      ) : null}

      {director === null ? null : (
      <VStack
        as="section"
        ref={accountsRef}
        tabIndex={-1}
        className="inout-director-section"
        gap={3}
        aria-label={isOnlyMissing ? "Contas de anúncio sem verba" : "Contas de anúncio"}
      >
        <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
          <Heading level={2} className="inout-today-heading">
            Contas de anúncio em {formatMonthKey(data.month)}
          </Heading>
          {missingBudgets > 0 || isOnlyMissing ? (
            <SegmentedControl
              label="Mostrar contas"
              size={isPhone ? "lg" : "md"}
              value={isOnlyMissing ? "missing" : "all"}
              onChange={(value) => setIsOnlyMissing(value === "missing")}
            >
              <SegmentedControlItem value="all" label="Todas" />
              <SegmentedControlItem value="missing" label="Sem verba" />
            </SegmentedControl>
          ) : null}
        </HStack>
        {alerts === null && rows.length > 0 ? (
          <PartFailure
            title="Não foi possível carregar os alertas"
            description="Sem eles, a situação das contas não aparece. Gasto, verba e ritmo estão certos."
          />
        ) : null}
        {rows.length === 0 ? (
          <Card padding={4}>
            <Text color="secondary" role={isOnlyMissing ? "status" : undefined}>
              {isOnlyMissing && data.accounts.length > 0
                ? `Todas as contas têm verba em ${monthName(data.month)}.`
                : "Nenhuma conta de anúncio ativa para acompanhar neste mês."}
            </Text>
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
                        {defineBudget(account)}
                      </VStack>
                    }
                  />
                ))}
              </List>
            </Card>
            {/* The total is of every account, so it stays out of a part of them. */}
            {isOnlyMissing ? null : (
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
            )}
          </>
        ) : (
          <Card padding={0}>
            <Table className="inout-director-accounts" density="balanced" verticalAlign="middle">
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
                      <VStack gap={1} hAlign="start">
                        <Text hasTabularNumbers>{budgetLabel(account.budgetCents)}</Text>
                        {defineBudget(account)}
                      </VStack>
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
              {isOnlyMissing ? null : (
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
              )}
            </Table>
          </Card>
        )}
        <Text type="supporting" color="secondary">
          Dados até ontem. O dia de hoje chega parcial e nunca entra na avaliação.
        </Text>
      </VStack>
      )}

      <VStack as="section" gap={3} aria-label="Clientes e tarefas">
        <Heading level={2} className="inout-today-heading">
          Clientes e tarefas
        </Heading>
        <Text color="secondary">Consolidado por cliente, com tarefas principais, entregas e etapas.</Text>
        {hasClientsFailed ? (
          <PartFailure title="Não foi possível contar os clientes e as tarefas" />
        ) : (
        <Grid className="inout-director-metrics" columns={4} gap={4}>
          <Metric label="Clientes em estado crítico" value={String(critical)} />
          <Metric label="Clientes em atenção" value={String(warning)} />
          <Metric label="Tarefas em aberto (com filhas)" value={formatCount(open)} />
          <Metric label="Concluídas (com filhas)" value={`${formatCount(total - open)}/${formatCount(total)}`} />
        </Grid>
        )}
        <HStack>
          <Link className="inout-today-link" isStandalone hasUnderline onClick={onBack}>
            Voltar às tarefas
          </Link>
        </HStack>
      </VStack>
    </VStack>
    </div>
  );
}
