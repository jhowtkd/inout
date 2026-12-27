"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { setClientArchivedAction } from "@/app/actions";
import type { AgentAlertListItem, ClientListRow, ClientToStart, ClientWaiting, ClientsOverview } from "@/data/types";
import { clientInitials, countSentence, findClients, openTasksLabel, startDate, startReason } from "./clientsCopy";
import { formatDayKeyPlain, toDayKey } from "./dates";
import { NoClientsState } from "./EmptyStates";
import { formatCount, plural } from "./labels";
import { useActionFeedback } from "./useActionFeedback";
import { RowOpenHint } from "./RowOpenHint";
import { useIsPhone } from "./useViewport";

/** A date breaks as a whole: "14 nov" never ends one line and begins the next. */
const unbroken = (date: string) => date.replaceAll(" ", "\u00a0");

/** The initials beside the name, which says it all: decoration. */
function ClientMark({ name }: { name: string }) {
  return (
    <span className="inout-client-mark" aria-hidden="true">
      {clientInitials(name)}
    </span>
  );
}

/** One client. The row opens its page; what comes at the end may be a control of its own. */
function ClientRow({
  name,
  description,
  end,
  onOpen,
}: {
  name: string;
  description?: string;
  end?: ReactNode;
  onOpen?: () => void;
}) {
  return (
    <ListItem
      className="inout-client-row"
      startContent={<ClientMark name={name} />}
      label={
        <Text size="lg" weight="bold">
          {name}
        </Text>
      }
      description={description ? <Text color="secondary">{description}</Text> : undefined}
      endContent={end}
      onClick={onOpen}
    />
  );
}

function StartRow({
  client,
  today,
  isFirst,
  onOpenClient,
  onOpenTasks,
  onOpenAlert,
}: {
  client: ClientToStart;
  today: string;
  isFirst: boolean;
  onOpenClient: (slug: string) => void;
  onOpenTasks: (slug: string) => void;
  onOpenAlert: (alert: AgentAlertListItem) => void;
}) {
  const isPhone = useIsPhone();
  const { clientName, clientSlug, reason } = client;
  const date = startDate(reason, today);
  const action = reason.kind === "alert" ? "Ver alertas" : "Ver tarefas";
  const showsDate = date !== null && !isPhone;
  return (
    <ClientRow
      name={clientName}
      description={[startReason(reason, today), date && isPhone ? unbroken(date) : null].filter(Boolean).join(" · ")}
      onOpen={() => onOpenClient(clientSlug)}
      end={
        <HStack className={isFirst ? "inout-client-action" : "inout-row-end"} gap={4} vAlign="center">
          {showsDate ? <Text color="secondary">{date}</Text> : null}
          {isFirst ? (
            <Button
              variant="primary"
              size="lg"
              label={action}
              aria-label={`${action}: ${clientName}`}
              onClick={reason.kind === "alert" ? () => onOpenAlert(reason.alerts[0]) : () => onOpenTasks(clientSlug)}
            />
          ) : (
            <RowOpenHint />
          )}
        </HStack>
      }
    />
  );
}

/** The whole list, for the clients the blocks above do not name: the active ones and the archived ones apart. */
function AllClients({
  clients,
  query,
  isAgencyWide,
  today,
  onOpenClient,
  onRestored,
}: {
  clients: readonly ClientListRow[];
  query: string;
  isAgencyWide: boolean;
  today: string;
  onOpenClient: (slug: string) => void;
  onRestored: () => void;
}) {
  const isPhone = useIsPhone();
  const runAction = useActionFeedback();
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const found = findClients(clients, query);
  const active = found.filter(({ archivedAt }) => !archivedAt);
  const archived = found.filter(({ archivedAt }) => archivedAt);

  const restore = async ({ id, name }: ClientListRow) => {
    setRestoringId(id);
    const result = await runAction(setClientArchivedAction(id, false), {
      errorToastId: `client:restore:${id}`,
      success: `${name} voltou para a lista.`,
    });
    setRestoringId(null);
    if (result.ok) onRestored();
  };

  return (
    <VStack gap={5}>
      <Text role="status" color="secondary">
        {query.trim() && found.length === 0
          ? `Nenhum cliente com “${query.trim()}” no nome.`
          : `${countSentence(active.length, archived.length, query.trim() !== "")}${
              isAgencyWide || active.length === 0 ? "" : ". A lista tem todos; a contagem é das suas tarefas abertas."
            }`}
      </Text>
      {active.length > 0 ? (
        <Card padding={0}>
          <List hasDividers edge="bleed" aria-label="Clientes ativos">
            {active.map(({ id, name, slug, openTasks }) => {
              const tasks = openTasksLabel(openTasks ?? 0, isAgencyWide);
              return (
                <ClientRow
                  key={id}
                  name={name}
                  // Beside the name, the number would leave it a word per line on the phone
                  description={isPhone ? tasks : undefined}
                  onOpen={() => onOpenClient(slug)}
                  end={isPhone ? undefined : <Text color="secondary">{tasks}</Text>}
                />
              );
            })}
          </List>
        </Card>
      ) : null}
      {archived.length > 0 ? (
        <VStack as="section" gap={3} aria-label="Arquivados">
          <Heading level={3} className="inout-today-heading">
            Arquivados
          </Heading>
          <Card padding={0}>
            <List hasDividers edge="bleed" aria-label="Clientes arquivados">
              {archived.map((client) => (
                <ClientRow
                  key={client.id}
                  name={client.name}
                  description={`Arquivado em ${unbroken(formatDayKeyPlain(toDayKey(client.archivedAt!), today))}`}
                  end={
                    <Button
                      variant="secondary"
                      size="lg"
                      label="Reativar"
                      aria-label={`Reativar ${client.name}`}
                      isLoading={restoringId === client.id}
                      onClick={() => restore(client)}
                    />
                  }
                />
              ))}
            </List>
          </Card>
        </VStack>
      ) : null}
    </VStack>
  );
}

/**
 * "Clientes" (#177): which clients to begin with, which ones hold late work waiting on an answer, and every client a
 * search away, archived ones too. The title and the sentence under it are the header of the screen (clientsCopy.ts).
 */
export function ClientsView({
  overview,
  onOpenClient,
  onOpenTasks,
  onOpenAlert,
  onOpenWaiting,
  onPrepare,
  onCreateClient,
}: {
  overview: ClientsOverview;
  onOpenClient: (slug: string) => void;
  onOpenTasks: (slug: string) => void;
  onOpenAlert: (alert: AgentAlertListItem) => void;
  /** The late tasks that wait on one client or, without a slug, on all of them. */
  onPrepare?: (slug: string) => void;
  onOpenWaiting: (slug?: string) => void;
  onCreateClient: () => void;
}) {
  const isPhone = useIsPhone();
  const listId = useId();
  const finderRef = useRef<HTMLElement | null>(null);
  const { today, isAgencyWide, start, waiting, waitingTasks, clients } = overview;
  const [query, setQuery] = useState("");
  // Null while it is up to the screen: with nothing above it, the list is what there is to see.
  const [isExpanded, setIsExpanded] = useState<boolean | null>(null);
  const isListOpen = query.trim() !== "" || (isExpanded ?? (start.length === 0 && waiting.length === 0));

  // Opened by the person at the foot of the screen, the list would grow out of sight.
  const wasOpen = useRef(isListOpen);
  useEffect(() => {
    if (isListOpen && !wasOpen.current) finderRef.current?.scrollIntoView?.({ block: "start" });
    wasOpen.current = isListOpen;
  }, [isListOpen]);

  if (clients.length === 0) {
    return (
      <Card padding={6} elevation="high">
        <NoClientsState onCreateClient={onCreateClient} />
      </Card>
    );
  }

  const seeWaiting = waitingTasks === 1 ? "Ver a tarefa" : `Ver as ${formatCount(waitingTasks)} tarefas`;
  return (
    <VStack className="inout-clients" gap={isPhone ? 5 : 6} paddingBlockEnd={6}>
      {start.length > 0 ? (
        <Card padding={0} elevation="high" role="region" aria-label="Por onde começar">
          <List hasDividers edge="bleed">
            {start.map((client, index) => (
              <StartRow
                key={client.clientId}
                client={client}
                today={today}
                isFirst={index === 0}
                onOpenClient={onOpenClient}
                onOpenTasks={onOpenTasks}
                onOpenAlert={onOpenAlert}
              />
            ))}
          </List>
        </Card>
      ) : null}

      {waiting.length > 0 ? (
        <VStack as="section" gap={3} aria-label="Esperando resposta do cliente">
          <HStack hAlign="between" vAlign="center" gap={isPhone ? 1 : 3} wrap="wrap">
            <Heading level={2} className="inout-today-heading">
              Esperando resposta do cliente
            </Heading>
            <Link
              className="inout-today-link"
              isStandalone
              hasUnderline
              aria-label={`${seeWaiting} atrasada${waitingTasks === 1 ? "" : "s"} com o cliente`}
              onClick={() => onOpenWaiting()}
            >
              {/* On the phone, short enough to stay beside the heading */}
              {isPhone && waitingTasks > 1 ? `Ver as ${formatCount(waitingTasks)}` : seeWaiting}
            </Link>
          </HStack>
          <Card padding={0}>
            <List hasDividers edge="bleed">
              {waiting.map((client) => (
                <WaitingRow
                  key={client.clientId}
                  client={client}
                  today={today}
                  onOpenClient={onOpenClient}
                  onOpenWaiting={onOpenWaiting}
                  onPrepare={onPrepare}
                />
              ))}
            </List>
          </Card>
        </VStack>
      ) : null}

      <VStack
        as="section"
        ref={finderRef}
        tabIndex={-1}
        className="inout-clients-finder"
        gap={5}
        aria-label="Todos os clientes"
      >
        <Card padding={isPhone ? 4 : 5}>
          <HStack gap={3} vAlign="center" wrap="wrap">
            <TextInput
              containerClassName="inout-clients-search"
              type="search"
              size="lg"
              label="Buscar cliente pelo nome"
              isLabelHidden
              placeholder="Buscar cliente pelo nome"
              startIcon="search"
              hasClear
              autoComplete="off"
              value={query}
              onChange={setQuery}
            />
            <Button
              variant="secondary"
              size="lg"
              width={isPhone ? "100%" : undefined}
              label={isListOpen ? "Fechar lista" : "Ver todos"}
              aria-expanded={isListOpen}
              aria-controls={isListOpen ? listId : undefined}
              onClick={() => {
                setQuery("");
                setIsExpanded(!isListOpen);
              }}
            />
          </HStack>
        </Card>
        {isListOpen ? (
          <VStack id={listId} gap={0}>
            <AllClients
              clients={clients}
              query={query}
              isAgencyWide={isAgencyWide}
              today={today}
              onOpenClient={onOpenClient}
              // The button leaves with its row: the keyboard stays in the list
              onRestored={() => finderRef.current?.focus()}
            />
          </VStack>
        ) : null}
      </VStack>
    </VStack>
  );
}

function WaitingRow({
  client: { clientName, clientSlug, taskCount, oldestDue },
  today,
  onOpenClient,
  onOpenWaiting,
  onPrepare,
}: {
  client: ClientWaiting;
  today: string;
  onOpenClient: (slug: string) => void;
  onPrepare?: (slug: string) => void;
  onOpenWaiting: (slug: string) => void;
}) {
  const count = plural(taskCount, "tarefa", "tarefas");
  return (
    <ClientRow
      name={clientName}
      description={`Prazo mais antigo: ${unbroken(formatDayKeyPlain(toDayKey(oldestDue), today))}`}
      onOpen={() => onOpenClient(clientSlug)}
      end={
        <HStack className="inout-client-chase" gap={2} vAlign="center" wrap="wrap">
          <Button
            className="inout-client-count"
            variant="ghost"
            size="lg"
            label={count}
            aria-label={`${count} ${taskCount === 1 ? "atrasada" : "atrasadas"} com o cliente, ${clientName}`}
            onClick={() => onOpenWaiting(clientSlug)}
          />
          {onPrepare ? (
            <Button variant="secondary" size="lg" label="Preparar cobrança" aria-label={`Preparar cobrança para ${clientName}`}
              onClick={() => onPrepare(clientSlug)} />
          ) : null}
        </HStack>
      }
    />
  );
}
