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
import type { CompanionSummary } from "@/data/types";
import { dueLabel } from "./dates";
import { plural } from "./labels";

const MAX_DEADLINE_BANNERS = 3;

/**
 * Right panel (prototype frame): agent header, queue of preventive banners, quick chips and the chat.
 * The agent and the ads connection arrive in PR 4: until then the frame shows the server-computed deadline
 * warnings (overdue, or urgent and due today) and the empty state "Conecte Meta Ads no próximo passo"; the
 * chips and the composer stay disabled. The open tasks themselves never reach this component.
 */
export function CompanionPanel({ summary, today }: { summary: CompanionSummary; today: string }) {
  const shown = summary.warnings.slice(0, MAX_DEADLINE_BANNERS);
  const hidden = summary.warningCount - shown.length;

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
            <StatusDot variant="neutral" label="Agente aguardando conexão" />
            <Text type="supporting" weight="medium">
              Desconectado
            </Text>
          </HStack>
        </HStack>
      </Section>

      <VStack paddingInline={5} paddingBlock={3} gap={3}>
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
        <Banner
          status="info"
          title="Conecte Meta Ads no próximo passo"
          description={
            summary.openTaskCount > 0
              ? `Com a conta de anúncios conectada, o agente cruza ${plural(summary.openTaskCount, "tarefa em aberto", "tarefas em aberto")} com as campanhas no ar e avisa antes da falha.`
              : "Com a conta de anúncios conectada, o agente cruza suas tarefas com as campanhas no ar e avisa antes da falha."
          }
          collapsible={false}
        />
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
                title="Conversa disponível com o agente conectado"
                description="Conecte Meta Ads no próximo passo para conversar com o seu agente sobre as tarefas e as campanhas."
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
