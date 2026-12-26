"use client";

import { useRef, type CSSProperties } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Table, TableBody, TableCell, TableFooter, TableHeader, TableHeaderCell, TableRow } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import type { DirectorOverdue as DirectorOverdueData, OverdueHolder, OverdueSplit } from "@/data/types";
import { formatCount, plural } from "./labels";
import { OverdueAges, type OverdueTarget } from "./OverdueAges";
import { showSection } from "./showSection";

const HOLDERS = [
  { key: "withAgency", holder: "agency", label: "com a agência", column: "Com a agência" },
  { key: "withClient", holder: "client", label: "com o cliente", column: "Com o cliente" },
] as const satisfies readonly { key: keyof OverdueSplit; holder: OverdueHolder; label: string; column: string }[];

const TENTHS = ["", "Uma", "Duas", "Três", "Quatro", "Cinco", "Seis", "Sete", "Oito", "Nove"];

/** The share of open work that is late, in words. Under ten tasks "em cada dez" would invent some, so it counts them. */
export function overdueShare(overdue: number, open: number): string {
  if (overdue === 0) return "Nenhuma tarefa aberta está atrasada";
  if (overdue === open) return open === 1 ? "A única tarefa aberta está atrasada" : "Todas as tarefas abertas estão atrasadas";
  if (open < 10) return `${overdue} das ${open} tarefas abertas ${overdue === 1 ? "está atrasada" : "estão atrasadas"}`;
  const tenths = Math.round((overdue * 10) / open);
  if (tenths === 0) return "Menos de uma em cada dez tarefas abertas está atrasada";
  if (tenths === 10) return "Quase todas as tarefas abertas estão atrasadas";
  return `${TENTHS[tenths]} em cada dez tarefas abertas ${tenths === 1 ? "está atrasada" : "estão atrasadas"}`;
}

const total = (split: OverdueSplit) => split.withAgency + split.withClient;

/** "Com quem está": the two parts of the total as one bar. Each part is a button that opens what it counts. */
export function HolderBar({ totals, onOpenOverdue }: { totals: OverdueSplit; onOpenOverdue: (target: OverdueTarget) => void }) {
  return (
    <HStack gap={0.5} className="inout-overdue-bar">
      {HOLDERS.map(({ key, holder, label, column }) => {
        const said = `${plural(totals[key], "atrasada", "atrasadas")} ${label}`;
        const part = (
          <VStack gap={2} aria-hidden="true">
            <Text className="inout-overdue-bar-fill" weight="bold" color="inherit" hasTabularNumbers>
              {formatCount(totals[key])}
            </Text>
            <Text className="inout-overdue-bar-label" color={holder === "agency" ? "primary" : "secondary"}>
              {column}
            </Text>
          </VStack>
        );
        // Nothing to open behind a zero: it is said, not offered.
        return totals[key] === 0 ? (
          <VStack key={key} className="inout-overdue-bar-part" data-holder={holder} data-empty="">
            <VisuallyHidden>{said}</VisuallyHidden>
            {part}
          </VStack>
        ) : (
          <ClickableCard
            key={key}
            className="inout-overdue-bar-part"
            data-holder={holder}
            style={{ flexGrow: totals[key], "--inout-share": `${(totals[key] * 100) / total(totals)}%` } as CSSProperties}
            padding={0}
            variant="transparent"
            label={said}
            onClick={() => onOpenOverdue({ slice: "todas", holder })}
          >
            {part}
          </ClickableCard>
        );
      })}
    </HStack>
  );
}

/**
 * The overdue block of Diretoria (#169): how much of the open work is late, for how long, with whom and of which
 * client. Every number is a count of getOverdueOverview and opens the list it counts, so the two parts always add
 * up to the total of "Hoje". Late work is neutral text: nothing here is an error.
 */
export function DirectorOverdue({
  data,
  useList,
  isPhone,
  onOpenOverdue,
}: {
  data: DirectorOverdueData;
  /** The list that replaces the table where it does not fit. */
  useList: boolean;
  isPhone: boolean;
  onOpenOverdue: (target: OverdueTarget) => void;
}) {
  const overdue = total(data.totals);
  const byClientRef = useRef<HTMLElement | null>(null);
  const holders = `${formatCount(data.totals.withAgency)} com a agência e ${formatCount(data.totals.withClient)} com o cliente`;
  const rows: { key: string; name: string; split: OverdueSplit; target: Omit<OverdueTarget, "slice"> }[] = [
    ...data.clients.map((client) => ({
      key: client.clientId,
      name: client.clientName,
      split: client,
      target: { clientSlug: client.clientSlug },
    })),
    ...(data.others
      ? [
          {
            key: "others",
            name:
              data.others.clientCount === 1
                ? "1 outro cliente"
                : `Outros ${formatCount(data.others.clientCount)} clientes`,
            split: data.others,
            target: { otherClients: true },
          },
        ]
      : []),
  ];

  return (
    <VStack as="section" gap={3} aria-label="Tarefas atrasadas">
      <Card padding={5}>
        <VStack gap={4}>
          <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
            <VStack gap={0.5}>
              <Heading level={2} className="inout-today-heading">
                {overdueShare(overdue, data.openTasks)}
              </Heading>
              <Text color="secondary">
                {data.openTasks === 0
                  ? `Nenhuma tarefa aberta ${data.isAgencyWide ? "na agência" : "atribuída a você"}`
                  : `${formatCount(overdue)} de ${formatCount(data.openTasks)}${overdue > 0 ? `: ${holders}` : ""}`}
              </Text>
            </VStack>
            {overdue > 0 ? (
              <Button
                size="lg"
                variant="secondary"
                width={isPhone ? "100%" : undefined}
                label="Ver por cliente"
                onClick={() => showSection(byClientRef.current)}
              />
            ) : null}
          </HStack>
          {overdue > 0 ? <HolderBar totals={data.totals} onOpenOverdue={onOpenOverdue} /> : null}
          {data.openTasks > 0 ? (
            <HStack hAlign="between" vAlign="center" gap={isPhone ? 1 : 3} wrap="wrap">
              <Text color="secondary">{`${data.isAgencyWide ? "Na agência toda" : "Só as atribuídas a você"}, contando subtarefas`}</Text>
              {overdue > 0 ? (
                <Link className="inout-today-link" isStandalone hasUnderline onClick={() => onOpenOverdue({ slice: "todas" })}>
                  {overdue === 1 ? "Ver a atrasada" : `Ver as ${formatCount(overdue)} atrasadas`}
                </Link>
              ) : null}
            </HStack>
          ) : null}
        </VStack>
      </Card>

      {overdue > 0 ? (
        <>
          <OverdueAges counts={data.ages} onOpenOverdue={onOpenOverdue} />
          <VStack as="section" ref={byClientRef} tabIndex={-1} className="inout-director-section" gap={3} aria-label="Atrasadas por cliente">
            <Heading level={2} className="inout-today-heading">
              Atrasadas por cliente
            </Heading>
            <Card padding={0}>
              {useList ? (
                <List hasDividers edge="bleed" density="balanced">
                  {rows.map((row) => (
                    <ListItem
                      key={row.key}
                      align="start"
                      label={
                        <HStack hAlign="between" gap={2} wrap="wrap">
                          <Text weight="semibold">{row.name}</Text>
                          <Text color="secondary" hasTabularNumbers>
                            {plural(total(row.split), "atrasada", "atrasadas")}
                          </Text>
                        </HStack>
                      }
                      description={
                        <HStack gap={2} wrap="wrap" paddingBlockStart={2}>
                          {HOLDERS.filter(({ key }) => row.split[key] > 0).map(({ key, holder, label }) => (
                            <Button
                              key={key}
                              size={isPhone ? "lg" : "md"}
                              variant="secondary"
                              label={`${formatCount(row.split[key])} ${label}`}
                              aria-label={`${plural(row.split[key], "atrasada", "atrasadas")} ${label}, ${row.name}`}
                              onClick={() => onOpenOverdue({ slice: "todas", holder, ...row.target })}
                            />
                          ))}
                        </HStack>
                      }
                    />
                  ))}
                </List>
              ) : (
                <Table className="inout-overdue-table" density="balanced" verticalAlign="middle">
                  <TableHeader>
                    <TableRow>
                      <TableHeaderCell scope="col">Cliente</TableHeaderCell>
                      {HOLDERS.map(({ key, column }) => (
                        <TableHeaderCell key={key} scope="col">
                          {column}
                        </TableHeaderCell>
                      ))}
                      <TableHeaderCell scope="col">Atrasadas</TableHeaderCell>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => (
                      <TableRow key={row.key}>
                        <TableCell scope="row">
                          <Text weight="semibold">{row.name}</Text>
                        </TableCell>
                        {HOLDERS.map(({ key, holder, label }) => (
                          <TableCell key={key}>
                            {row.split[key] === 0 ? (
                              <Text color="secondary" hasTabularNumbers>
                                0
                              </Text>
                            ) : (
                              <Link
                                className="inout-overdue-number"
                                label={`${plural(row.split[key], "atrasada", "atrasadas")} ${label}, ${row.name}`}
                                onClick={() => onOpenOverdue({ slice: "todas", holder, ...row.target })}
                              >
                                {formatCount(row.split[key])}
                              </Link>
                            )}
                          </TableCell>
                        ))}
                        <TableCell>
                          <Text hasTabularNumbers>{formatCount(total(row.split))}</Text>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell>
                        <Text weight="semibold">Total</Text>
                      </TableCell>
                      {[data.totals.withAgency, data.totals.withClient, overdue].map((value, index) => (
                        <TableCell key={index}>
                          <Text weight="semibold" hasTabularNumbers>
                            {formatCount(value)}
                          </Text>
                        </TableCell>
                      ))}
                    </TableRow>
                  </TableFooter>
                </Table>
              )}
            </Card>
          </VStack>
        </>
      ) : null}
    </VStack>
  );
}
