"use client";

import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Table, TableBody, TableCell, TableFooter, TableHeader, TableHeaderCell, TableRow } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { formatDayKeyCompact, toAgentDayKey } from "@/agent/calendar";
import type { AgentRun, OverdueSlice, TodayCounts, TodayOverview } from "@/data/types";
import { AgentStatus } from "./AgentStatus";
import { formatCount, plural } from "./labels";
import { useElementWidth, useIsPhone } from "./useViewport";

// The by-client table measures 612 px (audit #78, N-01); with both side panels open at
// 1280x720 the content gets 597 px and the Alertas column falls out of the first view.
// Below this width the phone list, which carries the same numbers and destinations, takes over.
const TODAY_TABLE_MIN_WIDTH = 640;

const AGES = [
  { key: "upToWeek", slice: "ate7", label: "há até 7 dias", column: "até 7 d" },
  { key: "upToMonth", slice: "8a30", label: "de 8 a 30 dias", column: "8–30 d" },
  { key: "older", slice: "mais30", label: "há mais de 30 dias", column: "+30 d" },
] as const;

/** What a click on the view asks to see: an age slice, of one client, of the "Outros" line or of everyone. */
export interface OverdueTarget {
  slice: OverdueSlice;
  clientSlug?: string;
  otherClients?: boolean;
}

/** A table line or a phone list item: a client, the rest of them added up, or the alerts without a client. */
interface Row {
  key: string;
  name: string;
  counts: TodayCounts;
  /** Opens the overdue tasks behind the line; absent when there is no task list to open. */
  open?: () => void;
}

function AlertCount({ counts }: { counts: TodayCounts }) {
  if (counts.alerts === 0) return <Text color="secondary">—</Text>;
  return (
    <HStack gap={1.5} vAlign="center">
      {counts.criticalAlerts > 0 ? (
        <StatusDot variant="error" label={plural(counts.criticalAlerts, "alerta crítico", "alertas críticos")} />
      ) : null}
      <Text hasTabularNumbers>{formatCount(counts.alerts)}</Text>
    </HStack>
  );
}

function phoneDetail(counts: TodayCounts): string {
  return [
    `${formatCount(counts.upToWeek)} nos últimos 7 dias`,
    counts.dueByWeekEnd > 0 ? `${formatCount(counts.dueByWeekEnd)} até domingo` : null,
    counts.alerts > 0 ? plural(counts.alerts, "alerta", "alertas") : null,
    counts.criticalAlerts > 0 ? plural(counts.criticalAlerts, "crítico", "críticos") : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The "Hoje" view: how much is overdue and for how long, where it concentrates and what slipped last. Every
 * number is a database count (getTodayOverview), with no AI. It only counts and leads to the screens that
 * already exist; it is not another work queue ("Comece por aqui" is that one).
 */
export function TodayView({
  overview,
  lastRun = null,
  lastRunReadAt,
  onOpenOverdue,
  onOpenTask,
}: {
  overview: TodayOverview;
  lastRun?: AgentRun | null;
  lastRunReadAt?: Date;
  /** Opens the list behind a number, with the same scope and slice as the number. */
  onOpenOverdue: (target: OverdueTarget) => void;
  onOpenTask: (code: string) => void;
}) {
  const isPhone = useIsPhone();
  const [containerRef, containerWidth] = useElementWidth<HTMLDivElement>();
  const useList = isPhone || (containerWidth !== null && containerWidth < TODAY_TABLE_MIN_WIDTH);
  const { totals, others, withoutClient, recent } = overview;
  const dueDay = (date: Date) => formatDayKeyCompact(toAgentDayKey(new Date(date)), overview.today);

  const rows: Row[] = [
    ...overview.clients.map((client) => ({
      key: client.clientId,
      name: client.clientName,
      counts: client,
      open: () => onOpenOverdue({ slice: "todas", clientSlug: client.clientSlug }),
    })),
    ...(others
      ? [
          {
            key: "others",
            name:
              others.clientCount === 1 ? "1 outro cliente" : `Outros ${formatCount(others.clientCount)} clientes`,
            counts: others,
            open: () => onOpenOverdue({ slice: "todas", otherClients: true }),
          },
        ]
      : []),
    ...(withoutClient ? [{ key: "no-client", name: "Sem cliente", counts: withoutClient }] : []),
  ];

  return (
    <div ref={containerRef}>
    <VStack gap={isPhone ? 4 : 5} paddingBlockEnd={6}>
      {isPhone ? (
        <HStack gap={1.5} vAlign="center" wrap="wrap">
          <AgentStatus lastRun={lastRun} now={new Date()} readAt={lastRunReadAt} />
        </HStack>
      ) : null}

      <HStack gap={3} vAlign="center" wrap="wrap">
        <VStack gap={0}>
          <Heading level={2}>
            <Text type="display-1" hasTabularNumbers>
              {formatCount(totals.overdue)}
            </Text>
            {totals.overdue === 1 ? " tarefa atrasada" : " tarefas atrasadas"}
          </Heading>
          <Text type="supporting" color="secondary">
            {`${overview.isAgencyWide ? "na agência toda" : "atribuídas a você"}, contando subtarefas`}
          </Text>
        </VStack>
        {totals.overdue > 0 ? (
          <Button size={isPhone ? "lg" : "sm"} variant="secondary" label="Ver todas" onClick={() => onOpenOverdue({ slice: "todas" })} />
        ) : null}
      </HStack>

      <Grid columns={3} gap={2}>
        {AGES.map((age) => (
          <ClickableCard
            key={age.key}
            padding={3}
            label={`${formatCount(totals[age.key])} ${age.label}: abrir a lista de atrasadas`}
            isDisabled={totals[age.key] === 0}
            onClick={() => onOpenOverdue({ slice: age.slice })}
          >
            {/* The card's button already says the number with its metric; read alone, the number says nothing. */}
            <VStack gap={0.5} aria-hidden="true">
              <Text type="large" weight="semibold" hasTabularNumbers>
                {formatCount(totals[age.key])}
              </Text>
              <Text type="supporting" color="secondary">
                {age.label}
              </Text>
            </VStack>
          </ClickableCard>
        ))}
      </Grid>

      <VStack gap={2}>
        <Heading level={2}>{useList ? "Atrasadas por cliente" : "Por cliente"}</Heading>
        {rows.length === 0 ? (
          <Card padding={4}>
            <Text color="secondary">Nada atrasado, nada vencendo até domingo e nenhum alerta aberto.</Text>
          </Card>
        ) : useList ? (
          <Card padding={0}>
            <List hasDividers edge="bleed" density="balanced">
              {rows.map((row) => (
                <ListItem
                  key={row.key}
                  label={row.name}
                  description={
                    <Text type="supporting" color="secondary">
                      {/* The visible number is outside the row's button; the button has to say it too. */}
                      <VisuallyHidden>{`${plural(row.counts.overdue, "atrasada", "atrasadas")} · `}</VisuallyHidden>
                      {phoneDetail(row.counts)}
                    </Text>
                  }
                  endContent={
                    <HStack gap={2} vAlign="center">
                      <Text weight="semibold" hasTabularNumbers aria-hidden="true">
                        {formatCount(row.counts.overdue)}
                      </Text>
                      {row.open ? <Icon icon="chevronRight" color="secondary" /> : null}
                    </HStack>
                  }
                  {...(row.open ? { onClick: row.open } : {})}
                />
              ))}
            </List>
          </Card>
        ) : (
          <Card padding={0}>
            <Table className="inout-today-table" density="balanced" verticalAlign="middle">
              <TableHeader>
                <TableRow>
                  <TableHeaderCell scope="col">Cliente</TableHeaderCell>
                  {AGES.map((age) => (
                    <TableHeaderCell key={age.key} scope="col">
                      {age.column}
                    </TableHeaderCell>
                  ))}
                  <TableHeaderCell scope="col">Atrasadas</TableHeaderCell>
                  <TableHeaderCell scope="col">Até dom.</TableHeaderCell>
                  <TableHeaderCell scope="col">Alertas</TableHeaderCell>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell scope="row">
                      {row.open ? (
                        <Button size="sm" variant="ghost" label={row.name} onClick={row.open} />
                      ) : (
                        <Text>{row.name}</Text>
                      )}
                    </TableCell>
                    {AGES.map((age) => (
                      <TableCell key={age.key}>
                        <Text hasTabularNumbers color={age.key === "older" ? "secondary" : "primary"}>
                          {formatCount(row.counts[age.key])}
                        </Text>
                      </TableCell>
                    ))}
                    <TableCell>
                      <Text weight="semibold" hasTabularNumbers>
                        {formatCount(row.counts.overdue)}
                      </Text>
                    </TableCell>
                    <TableCell>
                      <Text hasTabularNumbers>{formatCount(row.counts.dueByWeekEnd)}</Text>
                    </TableCell>
                    <TableCell>
                      <AlertCount counts={row.counts} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>
                    <Text weight="semibold">Total</Text>
                  </TableCell>
                  {[...AGES.map((age) => age.key), "overdue" as const, "dueByWeekEnd" as const].map((key) => (
                    <TableCell key={key}>
                      <Text weight="semibold" hasTabularNumbers>
                        {formatCount(totals[key])}
                      </Text>
                    </TableCell>
                  ))}
                  <TableCell>
                    <AlertCount counts={totals} />
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </Card>
        )}
      </VStack>

      <Card padding={4}>
        <VStack gap={2}>
          <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
            <Heading level={2}>Atrasaram há pouco</Heading>
            {totals.upToWeek > 0 ? (
              <Button
                size={isPhone ? "lg" : "sm"}
                variant="ghost"
                label={totals.upToWeek === 1 ? "Ver 1" : `Ver as ${formatCount(totals.upToWeek)}`}
                onClick={() => onOpenOverdue({ slice: "ate7" })}
              />
            ) : null}
          </HStack>
          {recent.length === 0 ? (
            <Text type="supporting" color="secondary">
              Nada atrasou nos últimos 7 dias.
            </Text>
          ) : (
            <List density="balanced" edge="flush">
              {recent.map((task) => (
                <ListItem
                  key={task.id}
                  align="start"
                  startContent={<StatusDot variant="error" label="Atrasada" />}
                  label={task.title}
                  description={`${task.clientName} · venceu ${dueDay(task.dueAt)} · ${task.code}`}
                  onClick={() => onOpenTask(task.code)}
                />
              ))}
            </List>
          )}
        </VStack>
      </Card>
    </VStack>
    </div>
  );
}
