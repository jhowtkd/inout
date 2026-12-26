"use client";

import { useRef, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import type { ActiveClientPage, AgentAlertListItem, ClientPage, DirectorSummaryData, OverdueHolder } from "@/data/types";
import { alertsTitle } from "./alertPhrases";
import { accountTotals, alertsSince, lateHeading, lateTotal, taskWhere } from "./clientPageCopy";
import { openTasksLabel } from "./clientsCopy";
import { formatDayKeyPlain, toDayKey } from "./dates";
import { HolderBar } from "./DirectorOverdue";
import { AlertsIcon, WaitingIcon } from "./FrameMarks";
import { formatCount, plural } from "./labels";
import { StageMark } from "./StageMark";
import { dueWords, startAction } from "./todayCopy";
import { useIsPhone } from "./useViewport";

/** A date breaks as a whole, from its first digit on: neither "14 nov" nor "14 nov 2025" is split between two lines. */
const unbroken = (text: string) => text.replace(/\d.*/, (date) => date.replaceAll(" ", "\u00a0"));

interface Step {
  key: string;
  mark: ReactNode;
  title: string;
  description: string;
  /** The date at the end of the row, which goes under the words on the phone. */
  when?: string;
  action: string;
  onOpen: () => void;
}

/** One next step. The first has the action of the screen, and its whole row does the same thing. */
function StepRow({ step: { mark, title, description, when, action, onOpen }, isFirst }: { step: Step; isFirst: boolean }) {
  const isPhone = useIsPhone();
  const actionRef = useRef<HTMLButtonElement | null>(null);
  const showsWhen = when !== undefined && !isPhone;
  return (
    <ListItem
      className="inout-today-row"
      startContent={mark}
      label={
        <Text size="lg" weight="bold">
          {title}
        </Text>
      }
      description={
        <Text color="secondary">{[description, when && isPhone ? unbroken(when) : null].filter(Boolean).join(" · ")}</Text>
      }
      endContent={
        isFirst || showsWhen ? (
          <HStack className="inout-today-end" gap={4} vAlign="center">
            {showsWhen ? <Text color="secondary">{when}</Text> : null}
            {isFirst ? (
              <Button
                ref={actionRef}
                variant="primary"
                size="lg"
                label={action}
                aria-label={`${action}: ${title}`}
                onClick={onOpen}
              />
            ) : null}
          </HStack>
        ) : undefined
      }
      {...(isFirst ? { interactiveRef: actionRef } : { onClick: onOpen })}
    />
  );
}

/**
 * The page of a client (#178): who holds what is late, up to three next steps and the totals. The name and the sentence
 * under it are the header of the screen (clientPageCopy.ts). Late work is neutral text: nothing here is an error.
 */
export function ClientPageView({
  page,
  director,
  onOpenLate,
  onOpenAlert,
  onOpenTask,
  onOpenTopic,
  onOpenTasks,
}: {
  page: ActiveClientPage;
  /** Null when the accounts and their spend could not be read. */
  director?: DirectorSummaryData | null;
  /** The late tasks with the agency, with the client or, without a holder, all of them. */
  onOpenLate: (holder?: OverdueHolder) => void;
  /** The alerts view, with this alert open: the first one of the client. */
  onOpenAlert: (alert: AgentAlertListItem) => void;
  onOpenTask: (code: string) => void;
  /** The late tasks of a topic that wait on the client. */
  onOpenTopic: (code: string) => void;
  onOpenTasks: () => void;
}) {
  const isPhone = useIsPhone();
  const { clientId, today, isAgencyWide, openTasks, overdue, alerts, nextTask, topic } = page;
  const late = lateTotal(overdue);

  const steps: Step[] = [];
  if (alerts.length > 0) {
    steps.push({
      key: "alerts",
      mark: <Icon icon={AlertsIcon} color="secondary" />,
      title: alertsTitle(alerts),
      description: alertsSince(alerts, today),
      action: "Ver alertas",
      onOpen: () => onOpenAlert(alerts[0]),
    });
  }
  if (nextTask) {
    steps.push({
      key: "task",
      mark: <StageMark status={nextTask.task.status} isHighlighted={steps.length === 0} />,
      title: nextTask.task.title,
      description: taskWhere(nextTask),
      when: dueWords(nextTask.task.dueAt, today),
      action: startAction(nextTask),
      onOpen: () => onOpenTask(nextTask.task.code),
    });
  }
  if (topic) {
    steps.push({
      key: "topic",
      mark: <Icon icon={WaitingIcon} color="secondary" />,
      title: topic.title,
      description: plural(topic.taskCount, "tarefa espera resposta", "tarefas esperam resposta"),
      when: `desde ${formatDayKeyPlain(toDayKey(new Date(topic.oldestDue)), today)}`,
      action: "Ver tarefas",
      onOpen: () => onOpenTopic(topic.code),
    });
  }

  return (
    <VStack gap={isPhone ? 5 : 6} paddingBlockEnd={6}>
      {late > 0 ? (
        <Card className="inout-client-late" role="region" aria-label={lateHeading(overdue)}>
          <VStack gap={3}>
            <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
              <Heading level={2} className="inout-client-late-heading">
                {lateHeading(overdue)}
              </Heading>
              {overdue.withAgency > 0 && overdue.withClient > 0 ? (
                <Link
                  className="inout-today-link"
                  isStandalone
                  hasUnderline
                  aria-label={`Ver as ${formatCount(late)} atrasadas`}
                  onClick={() => onOpenLate()}
                >
                  {`Ver as ${formatCount(late)}`}
                </Link>
              ) : null}
            </HStack>
            <HolderBar totals={overdue} onOpenOverdue={({ holder }) => onOpenLate(holder)} />
          </VStack>
        </Card>
      ) : null}

      <VStack as="section" gap={3} aria-label="Próximos passos">
        <Heading level={2} className="inout-today-heading">
          Próximos passos
        </Heading>
        <Card className="inout-client-steps" padding={steps.length > 0 ? 0 : 5} elevation="high">
          {steps.length > 0 ? (
            <List hasDividers edge="bleed" density="spacious">
              {steps.map((step, index) => (
                <StepRow key={step.key} step={step} isFirst={index === 0} />
              ))}
            </List>
          ) : (
            <Text color="secondary">Nada pede ação agora.</Text>
          )}
        </Card>
      </VStack>

      <Card className="inout-client-totals" role="region" aria-label="Resumo">
        <HStack hAlign="between" vAlign="center" gap={4} wrap="wrap">
          <HStack as="ul" role="list" className="inout-client-facts" wrap="wrap">
            {[openTasksLabel(openTasks, isAgencyWide), ...(director ? accountTotals(clientId, director) : director === null ? ["Contas e gasto não carregados"] : [])].map((total) => (
              <VStack as="li" key={total} gap={0}>
                <Text color="secondary">{total}</Text>
              </VStack>
            ))}
          </HStack>
          <Button variant="secondary" size="lg" width={isPhone ? "100%" : undefined} label="Ver tarefas" onClick={onOpenTasks} />
        </HStack>
      </Card>
    </VStack>
  );
}

/** The address names a client without a page: why, and the way to the ones that have it. Never the list of everyone. */
export function ClientUnavailable({
  page,
  today,
  onOpenClients,
}: {
  page: Exclude<ClientPage, ActiveClientPage>;
  today: string;
  onOpenClients: () => void;
}) {
  const isArchived = page.state === "archived";
  return (
    <Card className="inout-client-gone" padding={6} elevation="high">
      <EmptyState
        headingLevel={2}
        title={
          isArchived
            ? `Arquivado em ${unbroken(formatDayKeyPlain(toDayKey(new Date(page.archivedAt)), today))}`
            : "Este endereço não leva a nenhum cliente"
        }
        description={
          isArchived
            ? 'As tarefas dele não foram apagadas, mas não aparecem nem são contadas. Para voltar a vê-las, use "Reativar" na lista de Clientes.'
            : "O cliente pode ter sido excluído ou o endereço pode estar incompleto. Procure pelo nome em Clientes."
        }
        actions={<Button variant="primary" size="lg" label="Ver clientes" onClick={onOpenClients} />}
      />
    </Card>
  );
}
