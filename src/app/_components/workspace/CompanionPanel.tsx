"use client";

import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { ChatComposer, ChatLayout, ChatMessageList, ChatMessage, ChatMessageBubble } from "@astryxdesign/core/Chat";
import { Markdown, type MarkdownProps } from "@astryxdesign/core/Markdown";
import { Fragment, useRef, useState, type Ref } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Section } from "@astryxdesign/core/Section";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { listDeadlineWarningsAction } from "@/app/actions";
import {
  DEADLINE_WARNINGS_PAGE_SIZE,
  type AgentAlertListItem,
  type AgentRun,
  type CompanionDeadlineWarning,
  type CompanionSummary,
  type DeadlineWarningFilter,
  type PriorityItem,
  type PriorityTaskItem,
} from "@/data/types";
import { AlertActions } from "./AlertActions";
import { presentAlert } from "./alertCopy";
import { AlertTechnicalDetails } from "./AlertDetails";
import { dueLabel, formatDateTime, formatDayKeyBR, formatDayKeyShort, toDayKey } from "./dates";
import { plural, timeAgo, formatCount } from "./labels";
import { priorityTone, priorityToneLabel, priorityWhy } from "./priorityCopy";
import { quietState } from "./quietState";
import type { useOverview } from "./useOverview";
import type { useAssistant } from "./useAssistant";

const MAX_DEADLINE_BANNERS = 3;

function dayKeyOf(value?: Date | string): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : toDayKey(date);
}

const WARNING_FILTER_OPTIONS: readonly { value: DeadlineWarningFilter; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "overdue", label: "Atrasadas" },
  { value: "today", label: "Urgentes hoje" },
];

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
  priorities = [],
  showFocus = false,
  onOpenClient,
  onOpenTask,
  onOpenPriorityTask,
  onOpenAlerts,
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
  /** "Comece por aqui" items, shown while the person is away from the task view. */
  priorities?: PriorityItem[];
  showFocus?: boolean;
  onOpenClient: (slug: string) => void;
  /** Opens the corrective task of an alert in the detail panel. */
  onOpenTask?: (taskCode: string) => void;
  onOpenPriorityTask?: (task: PriorityTaskItem["task"]) => void;
  onOpenAlerts?: () => void;
  onClose?: () => void;
  closeButtonRef?: Ref<HTMLButtonElement>;
  closeLabel?: string;
  closeIcon?: "close" | "chevronsRight";
}) {
  const [showNotices, setShowNotices] = useState(false);
  const summaryKey = `${today}:${summary.warningCount}:${summary.warnings.map((w) => w.id).join(",")}`;
  const [syncedSummaryKey, setSyncedSummaryKey] = useState(summaryKey);
  const [warningFilter, setWarningFilter] = useState<DeadlineWarningFilter>("all");
  const [loadedWarnings, setLoadedWarnings] = useState<CompanionDeadlineWarning[] | null>(null);
  const [loadedTotal, setLoadedTotal] = useState(summary.warningCount);
  const [loadedHasMore, setLoadedHasMore] = useState(false);
  const [isLoadingWarnings, setIsLoadingWarnings] = useState(false);
  const [warningsError, setWarningsError] = useState<string | null>(null);
  const warningsRequestId = useRef(0);

  if (syncedSummaryKey !== summaryKey) {
    setSyncedSummaryKey(summaryKey);
    setWarningFilter("all");
    setLoadedWarnings(null);
    setLoadedTotal(summary.warningCount);
    setLoadedHasMore(false);
    setIsLoadingWarnings(false);
    setWarningsError(null);
  }

  const noticeCount = alerts.length + summary.warningCount;
  const initialShown = summary.warnings.slice(0, MAX_DEADLINE_BANNERS);
  const displayedWarnings = loadedWarnings ?? initialShown;
  const totalWarnings = loadedWarnings !== null ? loadedTotal : summary.warningCount;
  const hasMoreWarnings = loadedWarnings !== null ? loadedHasMore : summary.warningCount > initialShown.length;
  const remainingWarnings = Math.max(0, totalWarnings - displayedWarnings.length);
  const noticeBreakdown = `${plural(alerts.length, "alerta de mídia", "alertas de mídia")} e ${plural(summary.warningCount, "prazo apertado", "prazos apertados")}`;
  // Like useToday: each side renders with its own clock (they agree except at a minute boundary).
  const now = new Date();

  const loadWarnings = async (nextFilter: DeadlineWarningFilter, offset: number, append: boolean) => {
    const id = ++warningsRequestId.current;
    setIsLoadingWarnings(true);
    setWarningsError(null);
    if (!append) {
      setLoadedWarnings([]);
    }
    try {
      const result = await listDeadlineWarningsAction({
        filter: nextFilter,
        limit: DEADLINE_WARNINGS_PAGE_SIZE,
        offset,
      });
      if (warningsRequestId.current !== id) return;
      if (!result.ok) {
        setIsLoadingWarnings(false);
        setWarningsError("Não foi possível carregar os prazos. Tente de novo.");
        return;
      }
      const normalized = result.data.warnings.map((warning) => ({
        ...warning,
        dueAt: warning.dueAt instanceof Date ? warning.dueAt : new Date(warning.dueAt),
      }));
      const base = append ? (loadedWarnings ?? initialShown) : [];
      const seen = new Set(base.map((warning) => warning.id));
      setLoadedWarnings([...base, ...normalized.filter((warning) => !seen.has(warning.id))]);
      setLoadedTotal(result.data.total);
      setLoadedHasMore(result.data.hasMore);
      setIsLoadingWarnings(false);
    } catch {
      if (warningsRequestId.current !== id) return;
      setIsLoadingWarnings(false);
      setWarningsError("Não foi possível carregar os prazos. Tente de novo.");
    }
  };

  const selectWarningFilter = (nextFilter: DeadlineWarningFilter) => {
    if (nextFilter === warningFilter && !warningsError) return;
    setWarningFilter(nextFilter);
    void loadWarnings(nextFilter, 0, false);
  };

  return (
    <VStack height="100%" gap={0}>
      <Section paddingInline={5} paddingBlock={4} dividers={["bottom"]}>
        <VStack gap={1.5}>
          <HStack hAlign="between" vAlign="center" gap={2}>
            <HStack gap={2} vAlign="center" wrap="wrap" style={{ minWidth: 0 }}>
              <Heading level={2}>Seu Agente Pessoal</Heading>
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
            <Button
              size="sm"
              label={showNotices ? (assistant ? "Voltar ao chat" : "Voltar ao resumo") : `Avisos (${formatCount(noticeCount)})`}
              tooltip={!showNotices && noticeCount > 0 ? noticeBreakdown : undefined}
              onClick={() => setShowNotices(open => !open)}
            />
            {assistant && !showNotices && <Button size="sm" label="Nova conversa" onClick={assistant.reset} isDisabled={assistant.busy} />}
          </HStack>
        </Section>
      ) : null}
      {overview && !showNotices && <DailySummary state={overview} hasChat={!!assistant} today={today} />}
      {showFocus && priorities.length > 0 && !showNotices ? (
        <Section paddingInline={5} paddingBlock={3} dividers={["bottom"]}>
          <VStack gap={2}>
            <Heading level={3}>Comece por</Heading>
            <List density="compact" edge="flush">
              {priorities.map((item) => {
                const key = item.kind === "task" ? `task:${item.task.id}` : `alert:${item.alert.id}`;
                const title = item.kind === "task" ? item.task.title : item.alert.title;
                const tag = item.kind === "task" ? item.task.code : "AVISO";
                return (
                  <ListItem
                    key={key}
                    itemKey={key}
                    align="start"
                    startContent={<StatusDot variant={priorityTone(item)} label={priorityToneLabel(item)} />}
                    label={
                      <HStack gap={1.5} vAlign="center" wrap="wrap">
                        <Text type="code" color="secondary">
                          {tag}
                        </Text>
                        <Text weight="medium">{title}</Text>
                      </HStack>
                    }
                    description={
                      <Text type="supporting" color="secondary">
                        {priorityWhy(item)}
                      </Text>
                    }
                    onClick={() => {
                      if (item.kind === "task") onOpenPriorityTask?.(item.task);
                      else onOpenAlerts?.();
                    }}
                  />
                );
              })}
            </List>
          </VStack>
        </Section>
      ) : null}
      {overview && assistant && !showNotices ? <Divider label="Conversa" /> : null}
      {((!assistant && !overview) || showNotices) && (
        <VStack isScrollable style={{ minHeight: 0, flex: 1 }} paddingInline={5} paddingBlock={3} gap={3}>
          {noticeCount > 0 ? (
            <Text type="supporting" color="secondary">
              {`${plural(alerts.length, "alerta de mídia", "alertas de mídia")} · ${plural(summary.warningCount, "prazo apertado", "prazos apertados")}`}
            </Text>
          ) : null}
          {alerts.map((alert) => {
            const presented = presentAlert(alert);
            const accountPrefix = `${alert.clientName ?? "Todas as contas"}${alert.accountName ? ` · ${alert.accountName}` : ""}`;
            const bannerDescription = `${accountPrefix} — ${presented.summary}${presented.action ? ` ${presented.action}` : ""}`;
            return (
              <Banner
                key={alert.id}
                status={ALERT_BANNER_STATUS[alert.severity]}
                title={presented.title}
                description={bannerDescription}
                collapsible={false}
              >
                <VStack gap={2}>
                  <AlertActions alert={alert} onOpenClient={onOpenClient} onOpenTask={onOpenTask} />
                  <AlertTechnicalDetails lines={presented.technical} />
                </VStack>
              </Banner>
            );
          })}
          {summary.warningCount > 0 ? (
            <HStack gap={1} wrap="wrap">
              {WARNING_FILTER_OPTIONS.map((option) => (
                <Button
                  key={option.value}
                  size="sm"
                  variant={warningFilter === option.value ? "secondary" : "ghost"}
                  label={option.label}
                  aria-pressed={warningFilter === option.value}
                  onClick={() => selectWarningFilter(option.value)}
                />
              ))}
            </HStack>
          ) : null}
          {displayedWarnings.map((warning) => (
            <Banner
              key={warning.id}
              status={warning.state === "overdue" ? "error" : "warning"}
              title={`${warning.clientName} · ${warning.code}`}
              description={`${warning.title} · ${warning.state === "overdue" ? dueLabel(warning.dueAt, today) : "Urgente, vence hoje"}`}
              collapsible={false}
            />
          ))}
          {isLoadingWarnings && displayedWarnings.length === 0 ? (
            <Text type="supporting" color="secondary">
              Carregando prazos…
            </Text>
          ) : null}
          {displayedWarnings.length === 0 && !isLoadingWarnings && !warningsError && warningFilter !== "all" ? (
            <Text type="supporting" color="secondary">
              Nenhuma tarefa neste filtro.
            </Text>
          ) : null}
          {warningsError ? (
            <VStack gap={2} hAlign="start">
              <Text type="supporting">{warningsError}</Text>
              <Button
                size="sm"
                variant="secondary"
                label="Tentar de novo"
                onClick={() => {
                  const retryAppend = (loadedWarnings?.length ?? 0) > 0 || (warningFilter === "all" && loadedWarnings === null);
                  const retryOffset = retryAppend ? (loadedWarnings ?? initialShown).length : 0;
                  void loadWarnings(warningFilter, retryOffset, retryAppend);
                }}
              />
            </VStack>
          ) : null}
          {hasMoreWarnings && !warningsError ? (
            <HStack gap={2} wrap="wrap">
              <Button
                size="sm"
                variant="secondary"
                label={
                  remainingWarnings > 0
                    ? `${loadedWarnings === null ? "Ver mais" : "Carregar mais"} (${plural(remainingWarnings, "tarefa restante", "tarefas restantes")})`
                    : "Carregar mais"
                }
                isLoading={isLoadingWarnings}
                onClick={() => void loadWarnings(warningFilter, displayedWarnings.length, true)}
              />
            </HStack>
          ) : null}
          {loadedWarnings !== null && warningFilter === "all" && loadedWarnings.length > MAX_DEADLINE_BANNERS && !isLoadingWarnings ? (
            <HStack hAlign="start">
              <Button size="sm" variant="ghost" label="Mostrar menos" onClick={() => setLoadedWarnings(null)} />
            </HStack>
          ) : null}
          {alerts.length === 0 && summary.warningCount === 0 ? <QuietBanner lastRun={lastRun} now={now} /> : null}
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
          <Heading level={3}>Resumo do dia</Heading>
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
