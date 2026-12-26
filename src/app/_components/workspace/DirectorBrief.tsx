"use client";

import { useRef, type CSSProperties } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { splitMonthSpend } from "@/data/director-spend";
import type { DirectorOverdue, DirectorSummaryData } from "@/data/types";
import { dayInWords, directorDecisions, lateTasks, othersLabel, shareLabel, type DirectorDecision } from "./directorCopy";
import { plural } from "./labels";
import { RowOpenHint } from "./RowOpenHint";
import { useIsPhone } from "./useViewport";

/** How the month's spend splits: one bar where there is room for the names under it, one line per client elsewhere. */
export function DirectorSpend({ director, onSeeAccounts }: { director: DirectorSummaryData; onSeeAccounts: () => void }) {
  const isPhone = useIsPhone();
  const { accounts, through } = director;
  const { totalCents, shares, others, accountsWithoutData } = splitMonthSpend(accounts);
  const until = through ? `até ${dayInWords(through)}` : null;
  const parts = [
    ...shares.map((share) => ({ key: share.clientId, name: share.clientName, part: share })),
    ...(others ? [{ key: "others", name: othersLabel(others.clientCount), part: others }] : []),
  ];
  const largest = Math.max(1, ...parts.map(({ part }) => part.percent));
  const nothing =
    accounts.length === 0
      ? "Nenhuma conta de anúncio ativa para acompanhar neste mês."
      : until === null
        ? "O dia de hoje chega parcial e só entra na conta amanhã."
        : totalCents === null
          ? "Sem dados. Nenhuma conta tem gasto registrado neste mês."
          : totalCents === 0
            ? "Nenhuma conta gastou neste período."
            : null;
  return (
    <Card padding={isPhone ? 4 : 5}>
      <VStack as="section" className="inout-spend" gap={4} aria-label="Divisão do gasto">
        <HStack hAlign="between" vAlign="center" gap={isPhone ? 1 : 3} wrap="wrap">
          <Heading level={2} className="inout-spend-title">
            {["Como o gasto se divide", until].filter(Boolean).join(", ")}
          </Heading>
          {accounts.length > 0 ? (
            <Link className="inout-today-link" isStandalone hasUnderline onClick={onSeeAccounts}>
              Ver todas as contas
            </Link>
          ) : null}
        </HStack>
        {nothing ? (
          <Text>{nothing}</Text>
        ) : (
          <VStack as="ol" className="inout-spend-bar" gap={0} role="list">
            {parts.map(({ key, name, part }, index) => (
              <VStack
                as="li"
                key={key}
                gap={0}
                data-largest={index === 0 || undefined}
                data-spend={key === "others" ? "others" : String(Math.min(index, 3))}
                style={{ "--inout-share": part.percent, "--inout-length": `${(part.percent * 100) / largest}%` } as CSSProperties}
              >
                <Text as="span" className="inout-spend-name" color={index === 0 ? "primary" : "secondary"}>
                  {name}
                </Text>{" "}
                <span className="inout-spend-fill" aria-hidden="true" />
                <Text as="span" className="inout-spend-percent" weight="bold" hasTabularNumbers>
                  {part.percent === 0 ? (
                    <>
                      <span aria-hidden="true">{"<1%"}</span>
                      <VisuallyHidden>{shareLabel(part)}</VisuallyHidden>
                    </>
                  ) : (
                    shareLabel(part)
                  )}
                </Text>
              </VStack>
            ))}
          </VStack>
        )}
        {totalCents !== null && accountsWithoutData > 0 ? (
          <Text color="secondary">
            {`${plural(accountsWithoutData, "conta sem dados ficou", "contas sem dados ficaram")} fora desta divisão.`}
          </Text>
        ) : null}
      </VStack>
    </Card>
  );
}

function DecisionRow({
  decision,
  onDefineBudgets,
  onOpenClient,
  onOpenLate,
}: {
  decision: DirectorDecision;
  onDefineBudgets: () => void;
  onOpenClient: (slug: string) => void;
  onOpenLate: (slug: string) => void;
}) {
  const actionRef = useRef<HTMLButtonElement | null>(null);
  const title = decision.kind === "budgets" ? decision.title : decision.client.clientName;
  const row = {
    className: "inout-today-row inout-client-row",
    label: (
      <Text size="lg" weight="bold">
        {title}
      </Text>
    ),
    description: <Text color="secondary">{decision.description}</Text>,
  };
  if (decision.kind === "budgets") {
    return (
      <ListItem
        {...row}
        endContent={
          <HStack className="inout-today-end">
            <Button ref={actionRef} variant="primary" size="lg" label="Definir verbas" onClick={onDefineBudgets} />
          </HStack>
        }
        interactiveRef={actionRef}
      />
    );
  }
  const { clientName, clientSlug } = decision.client;
  const count = plural(lateTasks(decision.client), "atraso", "atrasos");
  return (
    <ListItem
      {...row}
      endContent={
        <HStack className="inout-row-end" gap={2} vAlign="center">
          <Button
            className="inout-client-count"
            variant="ghost"
            size="lg"
            label={count}
            aria-label={`${count}, ${clientName}: abrir a lista`}
            onClick={() => onOpenLate(clientSlug)}
          />
          <RowOpenHint />
        </HStack>
      }
      onClick={() => onOpenClient(clientSlug)}
    />
  );
}

/** "Para decidir": up to three points, each with the way to act on it. */
export function DirectorDecisions({
  director,
  overdue,
  isPartial = false,
  ...actions
}: {
  /** Null when the accounts could not be read; the late work still has what to decide. */
  director: DirectorSummaryData | null;
  overdue: DirectorOverdue | null;
  /** Part of what there may be to decide could not be read, so nothing found is not nothing to decide. */
  isPartial?: boolean;
  onDefineBudgets: () => void;
  onOpenClient: (slug: string) => void;
  /** Every late task of one client. */
  onOpenLate: (slug: string) => void;
}) {
  const decisions = directorDecisions(director ?? { accounts: [] }, overdue);
  if (isPartial && decisions.length === 0) return null;
  // The spend is of every client whoever is looking; the late work is not.
  const isOwnWork = overdue !== null && !overdue.isAgencyWide && decisions.some(({ kind }) => kind === "client");
  return (
    <VStack as="section" gap={3} aria-label="Para decidir">
      <VStack gap={0.5}>
        <Heading level={2} className="inout-today-heading">
          Para decidir
        </Heading>
        {isOwnWork ? <Text color="secondary">Os atrasos contam só as suas tarefas.</Text> : null}
      </VStack>
      <Card padding={0} elevation="high">
        {decisions.length > 0 ? (
          <List hasDividers edge="bleed" density="spacious">
            {decisions.map((decision) => (
              <DecisionRow key={decision.kind === "budgets" ? "budgets" : decision.client.clientId} decision={decision} {...actions} />
            ))}
          </List>
        ) : (
          <VStack gap={0} padding={5}>
            <Text color="secondary">Nada pede decisão agora.</Text>
          </VStack>
        )}
      </Card>
    </VStack>
  );
}
