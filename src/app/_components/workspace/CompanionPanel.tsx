"use client";

import { ChatComposer, ChatLayout, ChatMessageList, ChatMessage, ChatMessageBubble } from "@astryxdesign/core/Chat";
import { Fragment, useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Section } from "@astryxdesign/core/Section";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import type { AgentNotice } from "./agentNotice";
import { AgentStatus } from "./AgentStatus";
import { AgentMark } from "./FrameMarks";
import { formatDayKeyBR, formatDayKeyShort, toDayKey } from "./dates";
import { PartFailure } from "./PartFailure";
import type { AgentRunRead } from "./quietState";
import { RevealingMarkdown } from "./RevealingMarkdown";
import type { useAssistant } from "./useAssistant";
import { useIsCompact } from "./useViewport";

/** The quota only takes room in the panel when it is close to running out. */
const QUOTA_WARNING_AT = 5;
const QUOTA_RETURN = "Cada uma volta 1 h depois de usada.";
const STARTER_QUESTIONS = [
  "O que vence esta semana?",
  "Quais tarefas minhas estão atrasadas?",
  "Tem algum alerta aberto?",
] as const;

function remainingLabel({ remaining, limit }: { remaining: number; limit: number }): string {
  return `${remaining === 1 ? "Resta" : "Restam"} ${remaining} de ${limit} perguntas nesta hora. ${QUOTA_RETURN}`;
}

/** "Próxima pergunta liberada em 12 min", never promising an instant the server did not give. */
function releaseLabel(resetAt: string | null, now: Date): string {
  if (!resetAt) return "Próxima pergunta liberada em até 1 hora";
  const remaining = new Date(resetAt).getTime() - now.getTime();
  if (!Number.isFinite(remaining)) return "Próxima pergunta liberada em até 1 hora";
  const minutes = Math.max(1, Math.ceil(remaining / 60000));
  return `Próxima pergunta liberada em ${minutes} min`;
}

function dayKeyOf(value?: Date | string): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : toDayKey(date);
}

/**
 * Right panel: the conversation with the agent, with the state of the latest recorded round on top. The day's
 * numbers live in the "Hoje" view, not here. The status is independent of the chat and says nothing about the
 * worker being up.
 */
export function CompanionPanel({
  assistant,
  hasFailed = false,
  lastRun,
  lastRunReadAt,
  today,
  onClose,
  onOpenTask,
  isDocked = false,
  notice = null,
  onNoticeAction,
}: {
  assistant?: ReturnType<typeof useAssistant>;
  /** The conversation is on and could not be read, which is not the same as being off. */
  hasFailed?: boolean;
  /** "loading" while the page is on its way: nothing about the conversation is known yet. */
  lastRun: AgentRunRead | "loading";
  /** Opens a task code cited by the agent in the detail panel, without closing this conversation. */
  onOpenTask?: (code: string) => void;
  /** When `lastRun` was read from the database; lateness is judged against it, not the browser clock. */
  lastRunReadAt?: Date;
  today: string;
  onClose?: () => void;
  /** The agent's box of the three box layout: 256 px, always there, so it shows its symbol and never closes. */
  isDocked?: boolean;
  /** What the agent says about the screen beside it. It does not depend on the chat: it stays when the chat is off. */
  notice?: AgentNotice | null;
  onNoticeAction?: (notice: AgentNotice) => void;
}) {
  const isCompact = useIsCompact();
  // Like useToday: each side renders with its own clock (they agree except at a minute boundary).
  const now = new Date();
  const quota = assistant?.quota ?? null;
  const quotaExhausted = quota !== null && quota.remaining <= 0;
  const hasConversation = Boolean(assistant && (assistant.turns.length || assistant.pending));

  const newChat =
    assistant && hasConversation ? (
      <Button size={isCompact ? "lg" : "sm"} label="Nova conversa" onClick={assistant.reset} isDisabled={assistant.busy} />
    ) : null;

  return (
    <VStack height="100%" gap={0}>
      <Section paddingInline={5} paddingBlock={isDocked ? 5 : 4} dividers={isDocked ? [] : ["bottom"]}>
        <VStack gap={isDocked ? 3 : 1.5}>
          <HStack hAlign={isDocked ? "start" : "between"} vAlign="center" gap={isDocked ? 3 : 2}>
            {isDocked ? <AgentMark /> : null}
            <Heading level={2}>{isDocked ? "Agente" : "Seu agente"}</Heading>
            {isDocked ? null : (
              <HStack gap={2} vAlign="center">
                {newChat}
                {onClose ? (
                  <Button
                    size={isCompact ? "lg" : "sm"}
                    variant="ghost"
                    label="Fechar agente"
                    tooltip="Fechar agente"
                    icon={<Icon icon="close" color="inherit" />}
                    isIconOnly
                    onClick={onClose}
                  />
                ) : null}
              </HStack>
            )}
          </HStack>
          <HStack className="inout-agent-state" gap={1.5} vAlign="center" wrap="wrap">
            <AgentStatus lastRun={lastRun} now={now} readAt={lastRunReadAt ?? now} isActive={Boolean(assistant?.pending)} />
          </HStack>
          {isDocked ? newChat : null}
        </VStack>
      </Section>

      {notice ? (
        <Section className="inout-agent-notice" paddingInline={5} paddingBlock={3} dividers={["bottom"]}>
          <VStack as="section" gap={3} hAlign="start" aria-label="Recado do agente">
            <Text type="supporting" color="secondary" weight="semibold">
              Nesta tela
            </Text>
            <Text>{notice.text}</Text>
            {notice.action ? (
              <Button
                className="inout-wrapping-button"
                size={isCompact ? "lg" : "md"}
                variant="secondary"
                label={notice.action.label}
                onClick={() => {
                  onClose?.();
                  onNoticeAction?.(notice);
                }}
              />
            ) : null}
          </VStack>
        </Section>
      ) : null}

      {lastRun === "loading" ? (
        <Section paddingInline={5} paddingBlock={3}>
          <Skeleton height={96} radius={2} />
        </Section>
      ) : hasFailed ? (
        <Section paddingInline={isDocked ? 3 : 5} paddingBlock={3}>
          <PartFailure title="Não foi possível carregar a conversa" />
        </Section>
      ) : !assistant ? (
        <Section paddingInline={5} paddingBlock={3}>
          <VStack gap={1}>
            <HStack gap={1.5} vAlign="center">
              <StatusDot variant="warning" label="Assistente não configurado" />
              <Text weight="semibold">Assistente não configurado</Text>
            </HStack>
            <Text type="supporting" color="secondary">
              A conversa fica desligada. Os números do dia estão na tela Hoje.
            </Text>
          </VStack>
        </Section>
      ) : (
        <StackItem className="inout-agent-chat" size="fill" style={{ minHeight: 0, display: "flex", flexDirection: "column" }}>
          <ChatLayout
            className="inout-agent-chat-layout"
            density="compact"
            composer={quotaExhausted ? (
              <Section paddingInline={5} paddingBlock={3}>
                <VStack gap={2}>
                  <HStack gap={1.5} vAlign="center">
                    <StatusDot variant="warning" label="Cota da hora esgotada" />
                    <Text weight="semibold">Cota da hora esgotada</Text>
                  </HStack>
                  <Text type="supporting" color="secondary">
                    {`${remainingLabel(quota)} A tela Hoje e os alertas seguem funcionando.`}
                  </Text>
                  <QuotaRelease resetAt={quota.resetAt} />
                </VStack>
              </Section>
            ) : (
              <VStack className="inout-agent-composer" gap={1.5}>
                {!hasConversation ? (
                  <VStack gap={2} paddingInline={isDocked ? 3 : 0}>
                    <Text type="supporting" color="secondary">
                      Pergunte sobre tarefas, clientes, alertas e verbas. O agente só lê: não altera nada.
                    </Text>
                    <HStack className="inout-agent-questions" gap={1} wrap="wrap">
                      {STARTER_QUESTIONS.map(q => (
                        // F-18: a real Button (sm 32px, lg 44px on phone), not a Token whose inner button is 20px.
                        <Button key={q} size={isCompact ? "lg" : "sm"} variant="secondary" label={q} isDisabled={assistant.busy} onClick={() => assistant.submit(q)} />
                      ))}
                    </HStack>
                  </VStack>
                ) : null}
                <ChatComposer
                  density="compact"
                  elevation="none"
                  placeholder={isDocked ? "Pergunte ao agente" : "Perguntar ao seu agente..."}
                  value={assistant.draft}
                  onChange={value => assistant.edit(value)}
                  onSubmit={value => assistant.submit(value)}
                  isDisabled={assistant.busy}
                  status={assistant.error ? { type: "error", message: assistant.error } : undefined}
                />
                {quota && quota.remaining <= QUOTA_WARNING_AT ? (
                  <VStack paddingInline={isDocked ? 3 : 0}>
                    <Text type="supporting" color="secondary">
                      {remainingLabel(quota)}
                    </Text>
                  </VStack>
                ) : null}
              </VStack>
            )}
          >
            {hasConversation ? (
              <VStack className="inout-agent-history" gap={1} paddingInline={isDocked ? 3 : 2} paddingBlockStart={3} paddingBlockEnd={2}>
                <Text type="supporting" color="secondary" weight="semibold">
                  Conversa
                </Text>
              </VStack>
            ) : null}
            <ChatMessageList density="compact" align="top" gap={5}>
              {assistant.turns.map((turn, i) => {
                const turnDay = dayKeyOf(turn.createdAt);
                const previousDay = i > 0 ? dayKeyOf(assistant.turns[i - 1]?.createdAt) : null;
                return (
                  <Fragment key={i}>
                    {turnDay !== null && turnDay !== previousDay ? (
                      <Divider
                        className="inout-agent-day"
                        label={turnDay === today ? `Hoje, ${formatDayKeyShort(turnDay)}` : formatDayKeyBR(turnDay)}
                      />
                    ) : null}
                    <Exchange
                      question={turn.question}
                      reply={turn.answer ?? turn.error ?? "Resposta indisponível."}
                      reveal={Boolean(turn.reveal)}
                      onOpenTask={onOpenTask}
                    />
                  </Fragment>
                );
              })}
              {assistant.pending ? <Exchange question={assistant.pending} pending /> : null}
            </ChatMessageList>
          </ChatLayout>
        </StackItem>
      )}
    </VStack>
  );
}

function Exchange({
  question,
  reply,
  pending = false,
  reveal = false,
  onOpenTask,
}: {
  question: string;
  reply?: string;
  pending?: boolean;
  reveal?: boolean;
  onOpenTask?: (code: string) => void;
}) {
  return (
    <VStack gap={3} style={{ overflowWrap: "anywhere", minWidth: 0 }}>
      <ChatMessage sender="user" style={{ whiteSpace: "pre-wrap" }}><ChatMessageBubble>{question}</ChatMessageBubble></ChatMessage>
      <ChatMessage sender="assistant">
        {pending ? <WaitingReply /> : <RevealingMarkdown text={reply ?? ""} reveal={reveal} onOpenTask={onOpenTask} />}
      </ChatMessage>
    </VStack>
  );
}

/**
 * While the reply is on its way (N-06): the pulsing dots plus one discrete text, announced once as a
 * whole. `pending` already spans submit → settle, so failure and cancellation clear it the same way.
 */
function WaitingReply() {
  return (
    <HStack gap={2} vAlign="center" role="status" aria-live="polite" aria-atomic="true">
      <HStack gap={1} vAlign="center" aria-hidden="true">
        <VStack as="span" gap={0} className="inout-thinking-dots-dot" aria-hidden="true" />
        <VStack as="span" gap={0} className="inout-thinking-dots-dot" aria-hidden="true" />
        <VStack as="span" gap={0} className="inout-thinking-dots-dot" aria-hidden="true" />
      </HStack>
      <Text type="supporting" color="secondary">Preparando resposta…</Text>
    </HStack>
  );
}

function QuotaRelease({ resetAt }: { resetAt: string | null }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Card padding={3}>
      <Text type="supporting" color="secondary">
        {releaseLabel(resetAt, now)}
      </Text>
    </Card>
  );
}
