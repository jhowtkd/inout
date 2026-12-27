"use client";

import { useRef } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import type { ClientListRow, PriorityTaskItem, TaskListSlice, TodayAgenda } from "@/data/types";
import { weekdayOf } from "./dates";
import { NoActiveClientState, NoClientsState } from "./EmptyStates";
import { plural } from "./labels";
import { StageMark } from "./StageMark";
import { dayKind, deadlinesToday, dueWords, leftovers, nextFreeDay, startAction, startContext, startTitle } from "./todayCopy";
import { RowOpenHint } from "./RowOpenHint";
import { useIsPhone } from "./useViewport";

/** Monday to Sunday with the deadlines of each day. A day with any is a button that opens them. */
function Week({ agenda, onOpenList }: { agenda: TodayAgenda; onOpenList: (slice: TaskListSlice) => void }) {
  const { week, today, next } = agenda;
  const free = nextFreeDay(agenda);
  return (
    <Card className="inout-today-week" padding={0}>
      <HStack as="ol" gap={0} role="list" aria-label="Prazos da semana">
        {week.map(({ day, count }) => {
          const isToday = day === today;
          const weekday = weekdayOf(day).slice(0, 3);
          const date = Number(day.slice(8));
          const deadlines = plural(count, "prazo", "prazos");
          const [, unit] = isToday || day === next?.day ? deadlines.split(" ") : [];
          const cell = (
            <VStack as="span" gap={1.5} hAlign="center">
              <Text as="span" color="secondary">
                {weekday}
              </Text>{" "}
              <Text as="span" className="inout-today-number" hasTabularNumbers>
                {date}
              </Text>{" "}
              <Text as="span" className="inout-today-count" color="secondary">
                {count > 0 ? (
                  <>
                    {count}
                    {unit ? (
                      <Text as="span" color="inherit" className="inout-today-unit">
                        {` ${unit}`}
                      </Text>
                    ) : null}
                  </>
                ) : day === free ? (
                  "livre"
                ) : (
                  <VisuallyHidden>sem prazo</VisuallyHidden>
                )}
              </Text>
            </VStack>
          );
          return (
            <VStack
              as="li"
              gap={0}
              key={day}
              aria-current={isToday ? "date" : undefined}
              data-past={day < today || undefined}
              data-next={day === next?.day || undefined}
              data-busy={count > 0 || undefined}
            >
              {count > 0 ? (
                <Button
                  variant="ghost"
                  width="100%"
                  // Starts with the words on the screen, so asking for them by voice finds the button
                  label={`${weekday} ${date}, ${deadlines}: abrir a lista`}
                  onClick={() => onOpenList({ day })}
                >
                  {cell}
                </Button>
              ) : (
                cell
              )}
            </VStack>
          );
        })}
      </HStack>
    </Card>
  );
}

/** One suggestion. The first has the action of the screen, and its whole row does the same thing. */
function StartRow({
  item,
  today,
  isFirst,
  onOpenTask,
}: {
  item: PriorityTaskItem;
  today: string;
  isFirst: boolean;
  onOpenTask: (code: string) => void;
}) {
  const isPhone = useIsPhone();
  const actionRef = useRef<HTMLButtonElement | null>(null);
  const due = dueWords(item.task.dueAt, today);
  const open = () => onOpenTask(item.task.code);
  const action = startAction(item);
  return (
    <ListItem
      className="inout-today-row"
      startContent={<StageMark status={item.task.status} isHighlighted={isFirst} />}
      label={
        <Text size="lg" weight="bold">
          {item.task.title}
        </Text>
      }
      description={
        <Text color="secondary">{[startContext(item, today, isPhone), isPhone ? due : null].filter(Boolean).join(" · ")}</Text>
      }
      endContent={
        <HStack className={isFirst ? "inout-today-end" : "inout-row-end"} gap={4} vAlign="center">
          {isPhone ? null : <Text color="secondary">{due}</Text>}
          {isFirst ? (
            <Button
              ref={actionRef}
              variant="primary"
              size="lg"
              label={action}
              aria-label={`${action}: ${item.task.title}`}
              onClick={open}
            />
          ) : (
            <RowOpenHint />
          )}
        </HStack>
      }
      {...(isFirst ? { interactiveRef: actionRef } : { onClick: open })}
    />
  );
}

/**
 * "Hoje" (#170): how the day stands, the week, what to start by and one quiet line with what is left. The title and
 * the sentence under it are the header of the screen (todayCopy.ts). Late work is a date in neutral text.
 */
export function TodayView({
  agenda,
  clients,
  onOpenTask,
  onOpenList,
  onOpenTasks,
  onOpenClients,
  onCreateClient,
  onOpenDirector,
}: {
  agenda: TodayAgenda;
  /** Every client, archived ones too: without an active one there is no task to create. Null while unknown. */
  clients: readonly Pick<ClientListRow, "archivedAt">[] | null;
  onOpenTask: (code: string) => void;
  onOpenList: (slice: TaskListSlice) => void;
  onOpenTasks: () => void;
  onOpenClients: () => void;
  onCreateClient: () => void;
  onOpenDirector: () => void;
}) {
  const isPhone = useIsPhone();
  const { today, tasks, total, isAgencyWide } = agenda;
  if (isAgencyWide && clients?.every(({ archivedAt }) => archivedAt)) {
    return (
      <Card padding={6} elevation="high">
        {clients.length === 0 ? (
          <NoClientsState onCreateClient={onCreateClient} />
        ) : (
          <NoActiveClientState onOpenClients={onOpenClients} />
        )}
      </Card>
    );
  }
  if (total === 0) {
    return (
      <Card padding={6} elevation="high">
        <EmptyState
          headingLevel={2}
          title={isAgencyWide ? "Nenhuma tarefa aberta" : "Nenhuma tarefa está com você"}
          description={
            isAgencyWide
              ? 'Crie uma em "Nova tarefa" ou veja o que já foi concluído em Tarefas.'
              : "Quando alguém escolher você como responsável, a tarefa aparece aqui. Enquanto isso, veja as da equipe na lista por etapa."
          }
          actions={<Button variant="primary" size="lg" label="Ver tarefas" onClick={onOpenTasks} />}
        />
      </Card>
    );
  }

  const isFull = dayKind(agenda) === "full";
  const left = leftovers(agenda);
  return (
    <VStack gap={isPhone ? 5 : 6} paddingBlockEnd={6}>
      <Week agenda={agenda} onOpenList={onOpenList} />

      <VStack as="section" gap={3} aria-label={startTitle(agenda)}>
        <Heading level={2} className="inout-today-heading" textWrap="balance">
          {startTitle(agenda)}
        </Heading>
        <Card padding={0} elevation="high">
          {tasks.length > 0 ? (
            <List hasDividers edge="bleed" density="spacious">
              {tasks.map((item, index) => (
                <StartRow key={item.task.id} item={item} today={today} isFirst={index === 0} onOpenTask={onOpenTask} />
              ))}
            </List>
          ) : (
            <VStack gap={0} padding={5}>
              <Text color="secondary">Nenhuma tarefa pede prioridade agora.</Text>
            </VStack>
          )}
        </Card>
      </VStack>

      <Card padding={isPhone ? 4 : 5}>
        <HStack as="section" aria-label="O que sobra" hAlign="between" vAlign="center" gap={3} wrap="wrap">
          <HStack gap={1} wrap="wrap" className="inout-today-left">
            {left.map(({ label, slice }) => (
              <Button key={label} variant="ghost" size={isPhone ? "lg" : "md"} label={label} onClick={() => onOpenList(slice)} />
            ))}
            {left.length === 0 ? (
              <Text color="secondary">
                {`Nada ${tasks.length > 0 ? "mais " : ""}atrasado, sem prazo ou com o cliente.`}
              </Text>
            ) : null}
          </HStack>
          <Button
            variant="secondary"
            size="lg"
            width={isPhone ? "100%" : undefined}
            label={isFull ? `Ver as ${deadlinesToday(agenda)} de hoje` : "Ver todas"}
            onClick={isFull ? () => onOpenList({ day: today }) : onOpenTasks}
          />
        </HStack>
      </Card>

      {isFull ? null : (
        <HStack hAlign="end">
          <Link className="inout-today-link" isStandalone hasUnderline onClick={onOpenDirector}>
            Ver o atraso por cliente na Diretoria
          </Link>
        </HStack>
      )}
    </VStack>
  );
}
