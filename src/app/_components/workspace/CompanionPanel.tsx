"use client";

import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { ChatComposer, ChatLayout, ChatMessageList } from "@astryxdesign/core/Chat";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Section } from "@astryxdesign/core/Section";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import type { AgentAlertListItem, AgentRun, CompanionSummary } from "@/data/types";
import { AlertActions } from "./AlertActions";
import { dueLabel } from "./dates";
import { plural, timeAgo } from "./labels";
import { quietState } from "./quietState";

const MAX_DEADLINE_BANNERS = 3;

const ALERT_BANNER_STATUS = { critical: "error", warning: "warning", info: "info" } as const;

/**
 * Right panel: agent header, the queue of preventive banners (open agent alerts first, then the
 * deadline warnings) and the chat. The status mirrors the latest round — online with its age, a
 * collection failure, or never ran — and the chat stays disabled until it arrives.
 */
export function CompanionPanel({
  summary,
  alerts,
  lastRun,
  today,
  onOpenClient,
}: {
  summary: CompanionSummary;
  alerts: AgentAlertListItem[];
  lastRun: AgentRun | null;
  today: string;
  onOpenClient: (slug: string) => void;
}) {
  const shown = summary.warnings.slice(0, MAX_DEADLINE_BANNERS);
  const hidden = summary.warningCount - shown.length;
  // Like useToday: each side renders with its own clock (they agree except at a minute boundary).
  const now = new Date();

  return (
    <VStack height="100%" gap={0}>
      <Section paddingInline={5} paddingBlock={4} dividers={["bottom"]}>
        <HStack hAlign="between" vAlign="center" gap={3}>
          <VStack gap={0.5}>
            <Heading level={3}>Seu Agente Pessoal</Heading>
            <Text type="supporting" color="secondary">
              {plural(summary.openTaskCount, "tarefa em aberto", "tarefas em aberto")}
            </Text>
          </VStack>
          <HStack gap={1.5} vAlign="center">
            <Badge variant="purple" label="Agente IA" />
            <AgentStatus lastRun={lastRun} now={now} />
          </HStack>
        </HStack>
      </Section>

      <VStack paddingInline={5} paddingBlock={3} gap={3}>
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

      <Section paddingInline={5} paddingBlock={0} variant="transparent">
        <Divider label="Conversar com o agente" />
      </Section>

      <HStack paddingInline={5} paddingBlock={2} gap={2} wrap="wrap">
        <Token size="sm" color="purple" label="Priorizar dia" isDisabled />
        <Token size="sm" color="purple" label="Msg p/ cliente" isDisabled />
        <Token size="sm" color="purple" label="Resumo diretoria" isDisabled />
      </HStack>

      <StackItem size="fill">
        <VStack height="100%" gap={0}>
        <ChatLayout
          density="compact"
          scrollButton={null}
          composer={
            <ChatComposer
              density="compact"
              elevation="none"
              placeholder="Perguntar ao seu agente..."
              value=""
              onChange={() => undefined}
              onSubmit={() => undefined}
              isDisabled
            />
          }
        >
          <ChatMessageList
            density="compact"
            align="top"
            gap={2}
            emptyState={
              <EmptyState
                isCompact
                title="Conversa com o agente em breve"
                description="Em breve você conversa com o seu agente sobre as tarefas e as campanhas."
              />
            }
          >
            {[]}
          </ChatMessageList>
        </ChatLayout>
        </VStack>
      </StackItem>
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
