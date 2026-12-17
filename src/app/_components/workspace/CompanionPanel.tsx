"use client";

import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { ChatComposer, ChatLayout, ChatMessageList, ChatMessage, ChatMessageBubble } from "@astryxdesign/core/Chat";
import { Markdown, type MarkdownProps } from "@astryxdesign/core/Markdown";
import { Fragment, useState, type Ref } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Section } from "@astryxdesign/core/Section";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import type { AgentAlertListItem, AgentRun, CompanionSummary } from "@/data/types";
import { AlertActions } from "./AlertActions";
import { dueLabel, formatDateTime, formatDayKeyBR, formatDayKeyShort, toDayKey } from "./dates";
import { plural, timeAgo, formatCount } from "./labels";
import { quietState } from "./quietState";
import type { useOverview } from "./useOverview";
import type { useAssistant } from "./useAssistant";

const MAX_DEADLINE_BANNERS = 3;

function dayKeyOf(value?: Date | string): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : toDayKey(date);
}

const ALERT_BANNER_STATUS = { critical: "error", warning: "warning", info: "info" } as const;

/**
 * Right panel: agent header, the queue of preventive banners (open agent alerts first, then the
 * deadline warnings) and the chat. The status mirrors the latest round — online with its age, a
 * collection failure, or never ran — independently of the chat.
 */
export function CompanionPanel({
  overview,
  assistant,
  summary,
  alerts,
  lastRun,
  today,
  onOpenClient,
  onClose,
  closeButtonRef,
  closeLabel = "Fechar agente",
  closeIcon = "close",
}: {
  overview?: ReturnType<typeof useOverview>;
  assistant?: ReturnType<typeof useAssistant>;
  summary: CompanionSummary;
  alerts: AgentAlertListItem[];
  lastRun: AgentRun | null;
  today: string;
  onOpenClient: (slug: string) => void;
  onClose?: () => void;
  closeButtonRef?: Ref<HTMLButtonElement>;
  closeLabel?: string;
  closeIcon?: "close" | "chevronsRight";
}) {
  const [showNotices, setShowNotices] = useState(false);
  const noticeCount = alerts.length + summary.warningCount;
  const shown = summary.warnings.slice(0, MAX_DEADLINE_BANNERS);
  const hidden = summary.warningCount - shown.length;
  // Like useToday: each side renders with its own clock (they agree except at a minute boundary).
  const now = new Date();

  return (
    <VStack height="100%" gap={0}>
      <Section paddingInline={5} paddingBlock={4} dividers={["bottom"]}>
        <VStack gap={1.5}>
          <HStack hAlign="between" vAlign="center" gap={2}>
            <HStack gap={2} vAlign="center" wrap="wrap" style={{ minWidth: 0 }}>
              <Heading level={3}>Seu Agente Pessoal</Heading>
              <StackItem size="static">
                <Badge variant="purple" label="Agente IA" />
              </StackItem>
            </HStack>
            {onClose ? (
              <StackItem size="static">
                <Button
                  size="sm"
                  variant="ghost"
                  ref={closeButtonRef}
                  label={closeLabel}
                  tooltip={closeLabel}
                  icon={<Icon icon={closeIcon} color="inherit" />}
                  isIconOnly
                  onClick={onClose}
                />
              </StackItem>
            ) : null}
          </HStack>
          <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
            <Text type="supporting" color="secondary">
              {summary.openRootTaskCount !== undefined && summary.openRootTaskCount !== summary.openTaskCount
                ? `${plural(summary.openRootTaskCount, "tarefa principal em aberto", "tarefas principais em aberto")} (${formatCount(summary.openTaskCount)} com filhas)`
                : plural(summary.openTaskCount, "tarefa em aberto", "tarefas em aberto")}
            </Text>
            <HStack gap={1.5} vAlign="center" style={{ whiteSpace: "nowrap", flexShrink: 0 }}>
              <AgentStatus lastRun={lastRun} now={now} />
            </HStack>
          </HStack>
        </VStack>
      </Section>

      {assistant || overview ? (
        <Section paddingInline={5} paddingBlock={2} dividers={["bottom"]}>
          <HStack hAlign="between" vAlign="center" gap={2}>
            <Button size="sm" label={showNotices ? (assistant ? "Voltar ao chat" : "Voltar ao resumo") : `Avisos (${noticeCount})`}
              onClick={() => setShowNotices(open => !open)} />
            {assistant && !showNotices && <Button size="sm" label="Nova conversa" onClick={assistant.reset} isDisabled={assistant.busy} />}
          </HStack>
        </Section>
      ) : null}
      {overview && !showNotices && <DailySummary state={overview} hasChat={!!assistant} today={today} />}
      {overview && assistant && !showNotices ? <Divider label="Conversa" /> : null}
      {((!assistant && !overview) || showNotices) && (
        <VStack isScrollable style={{ minHeight: 0, flex: 1 }} paddingInline={5} paddingBlock={3} gap={3}>
          {alerts.map((alert) => (
            <Banner
              key={alert.id}
              status={ALERT_BANNER_STATUS[alert.severity]}
              title={alert.title}
              description={`${alert.clientName ?? "Todas as contas"}${alert.accountName ? ` · ${alert.accountName}` : ""} — ${alert.detail}`}
              collapsible={false}
            >
              <AlertActions alert={alert} onOpenClient={onOpenClient} />
            </Banner>
          ))}
          {shown.map((warning) => (
            <Banner
              key={warning.id}
              status={warning.state === "overdue" ? "error" : "warning"}
              title={`${warning.clientName} · ${warning.code}`}
              description={`${warning.title} · ${warning.state === "overdue" ? dueLabel(warning.dueAt, today) : "Urgente, vence hoje"}`}
              collapsible={false}
            />
          ))}
          {hidden > 0 ? (
            <Text type="supporting" color="secondary">
              {`+ ${plural(hidden, "tarefa com prazo apertado", "tarefas com prazo apertado")}`}
            </Text>
          ) : null}
          {alerts.length === 0 && shown.length === 0 ? <QuietBanner lastRun={lastRun} now={now} /> : null}
        </VStack>
      )}
      {!assistant ? (
        <Section paddingInline={5} paddingBlock={3}>
          <Text color="secondary">Assistente não configurado</Text>
        </Section>
      ) : !showNotices ? (
        <StackItem size="fill" style={{ minHeight: 0, display: "flex", flexDirection: "column" }}>
          <ChatLayout
            density="compact"
            composer={
              <ChatComposer
                density="compact"
                elevation="none"
                placeholder="Perguntar ao seu agente..."
                value={assistant.draft}
                onChange={value => assistant.edit(value)}
                onSubmit={value => assistant.submit(value)}
                isDisabled={assistant.busy}
                status={assistant.error ? { type: "error", message: assistant.error } : undefined}
              />
            }
          >
            <ChatMessageList density="compact" align="top" gap={5}>
              {!assistant.turns.length && !assistant.pending ? (
                <VStack gap={2} hAlign="start">
                  {["O que vence esta semana?", "Quais tarefas minhas estão atrasadas?", "Tem algum alerta aberto?"].map(q => (
                    <Token key={q} color="purple" size="sm" label={q} onClick={() => assistant.submit(q)} />
                  ))}
                </VStack>
              ) : null}
              {assistant.turns.map((turn, i) => {
                const turnDay = dayKeyOf(turn.createdAt);
                const previousDay = i > 0 ? dayKeyOf(assistant.turns[i - 1]?.createdAt) : null;
                return (
                  <Fragment key={i}>
                    {turnDay !== null && turnDay !== previousDay ? (
                      <Divider label={turnDay === today ? `Hoje, ${formatDayKeyShort(turnDay)}` : formatDayKeyBR(turnDay)} />
                    ) : null}
                    <Exchange question={turn.question} reply={turn.answer ?? turn.error ?? "Resposta indisponível."} />
                  </Fragment>
                );
              })}
              {assistant.pending ? <Exchange question={assistant.pending} reply="Pensando…" /> : null}
            </ChatMessageList>
          </ChatLayout>
        </StackItem>
      ) : null}
    </VStack>
  );
}

// Replies may quote imported text. Keep destinations inert and never fetch remote images.
const replyComponents: MarkdownProps["components"] = {
  link: ({ children }) => <>{children}</>,
  image: ({ alt }) => <>{alt}</>,
};

function SafeMarkdown({ text }: { text: string }) {
  return <Markdown density="compact" headingLevelStart={4} components={replyComponents}>{text}</Markdown>;
}

// Keep the summary above the auto-scrolling transcript, with room for the composer on phones.
function DailySummary({ state, hasChat, today }: { state: ReturnType<typeof useOverview>; hasChat: boolean; today: string }) {
  const [collapsed, setCollapsed] = useState(false);
  const { snapshot, busy, error, refresh } = state;
  const generatedDay = snapshot ? toDayKey(snapshot.generatedAt) : null;
  return (
    <VStack paddingInline={5} paddingBlock={3} gap={2} style={{ maxHeight: hasChat ? "40%" : undefined, minHeight: 0, overflowWrap: "anywhere" }}>
      <HStack hAlign="between" vAlign="center" gap={2}>
        <VStack gap={0.5}>
          <Heading level={4}>Resumo do dia</Heading>
          {snapshot && generatedDay && (
            <Text type="supporting" color="secondary">
              {generatedDay === today
                ? `Hoje (${formatDayKeyShort(today)}) · ${formatDateTime(snapshot.generatedAt)}`
                : `Resumo de ${formatDayKeyShort(generatedDay)} · ${formatDateTime(snapshot.generatedAt)}`}
            </Text>
          )}
        </VStack>
        {snapshot && hasChat && <Button size="sm" label={collapsed ? "Mostrar" : "Ocultar"} onClick={() => setCollapsed(!collapsed)} />}
        <Button size="sm" label={busy ? "Gerando…" : "Atualizar"} isDisabled={busy}
          onClick={() => { setCollapsed(false); void refresh(); }} />
      </HStack>
      {error && <Text type="supporting">{error}</Text>}
      {snapshot && !collapsed && (
        <VStack isScrollable style={{ minHeight: 0, minWidth: 0 }}>
          <SafeMarkdown text={snapshot.answer} />
        </VStack>
      )}
    </VStack>
  );
}

function Exchange({ question, reply }: { question: string; reply: string }) {
  return (
    <VStack gap={3} style={{ overflowWrap: "anywhere", minWidth: 0 }}>
      <ChatMessage sender="user" style={{ whiteSpace: "pre-wrap" }}><ChatMessageBubble>{question}</ChatMessageBubble></ChatMessage>
      <ChatMessage sender="assistant">
        <SafeMarkdown text={reply} />
      </ChatMessage>
    </VStack>
  );
}

function AgentStatus({ lastRun, now }: { lastRun: AgentRun | null; now: Date }) {
  if (!lastRun) {
    return (
      <>
        <StatusDot variant="neutral" label="Agente nunca rodou" />
        <Text type="supporting" weight="medium">
          Nunca rodou
        </Text>
      </>
    );
  }
  if (lastRun.status === "failed") {
    return (
      <>
        <StatusDot variant="error" label="Falha na coleta" />
        <Text type="supporting" weight="medium">
          Falha na coleta
        </Text>
      </>
    );
  }
  if (lastRun.status === "running") {
    return (
      <>
        <StatusDot variant="accent" label="Rodada em andamento" isPulsing />
        <Text type="supporting" weight="medium">
          Rodando agora
        </Text>
      </>
    );
  }
  const when = lastRun.finishedAt ?? lastRun.startedAt;
  return (
    <>
      <StatusDot variant="success" label="Agente online" />
      <Text type="supporting" weight="medium">
        {`Online · rodada ${timeAgo(when, now)}`}
      </Text>
    </>
  );
}

function QuietBanner({ lastRun, now }: { lastRun: AgentRun | null; now: Date }) {
  switch (quietState(lastRun, now)) {
    case "never":
      return (
        <Banner
          status="info"
          title="O agente ainda não rodou"
          description="A primeira rodada acontece em dia útil às 8h30. Os avisos preventivos aparecem aqui."
          collapsible={false}
        />
      );
    case "running":
      return (
        <Banner
          status="info"
          title="Rodada em andamento"
          description="A coleta está rodando agora; os números podem estar desatualizados até ela terminar."
          collapsible={false}
        />
      );
    case "failed":
      return (
        <Banner
          status="warning"
          title="Falha na coleta"
          description="A última rodada falhou, então os dados podem estar desatualizados. Confira se o worker está no ar."
          collapsible={false}
        />
      );
    case "stale":
      return (
        <Banner
          status="warning"
          title="Rodada atrasada"
          description="A última rodada bem-sucedida não cobriu o horário de hoje; os dados podem estar desatualizados."
          collapsible={false}
        />
      );
    case "ok": {
      const when = lastRun!.finishedAt ?? lastRun!.startedAt;
      return (
        <Banner
          status="info"
          title="Tudo dentro do planejado"
          description={`Última rodada ${timeAgo(when, now)}, sem avisos novos.`}
          collapsible={false}
        />
      );
    }
  }
}
