"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { useToast } from "@astryxdesign/core/Toast";
import { ClientFormDialog } from "@/app/_components/workspace/ClientFormDialog";
import { CommandPalette } from "@/app/_components/workspace/CommandPalette";
import { CompanionPanel } from "@/app/_components/workspace/CompanionPanel";
import { QuickCreateDialog } from "@/app/_components/workspace/QuickCreateDialog";
import { useAssistant } from "@/app/_components/workspace/useAssistant";
import { useQuickCreate } from "@/app/_components/workspace/useQuickCreate";
import { useToday } from "@/app/_components/workspace/useToday";
import { WorkspaceFrame } from "@/app/_components/workspace/WorkspaceFrame";
import { EMPTY_WORKSPACE_FILTER, workspaceAddress, type WorkspaceView } from "@/app/workspace-filter";
import type { AssistantQuota, Chat } from "@/assistant/history";
import type { AuthUser } from "@/auth/users";
import type { ActivityType, AgentAlertSeverity, AgentRun, ClientSummary, Workstream } from "@/data/types";
import { ActivityTypesManager } from "./ActivityTypesManager";

/** Renders the activity types catalogue inside the same frame used on "/": menu, commands on top and agent. */
export function ActivityTypesShell({
  user,
  types,
  clients,
  workstreams,
  openTaskCount,
  alertCount,
  clientAlertSeverity,
  agentRun,
  agentRunReadAt,
  initialChat,
  initialQuota,
}: {
  user: AuthUser;
  types: ActivityType[];
  clients: ClientSummary[];
  /** Only the active fronts. */
  workstreams: Workstream[];
  openTaskCount: number;
  alertCount: number;
  clientAlertSeverity: Partial<Record<string, AgentAlertSeverity>>;
  agentRun: AgentRun | null;
  agentRunReadAt: Date;
  initialChat: Chat | null;
  initialQuota: AssistantQuota | null;
}) {
  const router = useRouter();
  const showToast = useToast();
  const today = useToday();
  const [isCreatingClient, setIsCreatingClient] = useState(false);
  const [isNewTaskOpen, setIsNewTaskOpen] = useState(false);
  const quickCreate = useQuickCreate({ clients, selectedClient: null, pageClientSlug: null });
  const assistant = useAssistant(initialChat, { client: null, front: null }, { quota: initialQuota });

  const openView = (view: WorkspaceView) => router.push(workspaceAddress(EMPTY_WORKSPACE_FILTER, view));
  const openClient = (slug: string) =>
    router.push(workspaceAddress({ ...EMPTY_WORKSPACE_FILTER, clientSlug: slug }, "tasks"));
  const openTask = (code: string) =>
    router.push(workspaceAddress({ ...EMPTY_WORKSPACE_FILTER, taskCode: code }, "today"));

  return (
    <WorkspaceFrame
      nav={{
        user,
        clients,
        openTaskCount,
        alertCount,
        clientAlertSeverity,
        navView: "activityTypes",
        selectedSlug: null,
        isAdmin: user.role === "admin",
        onNavigate: openView,
        onSelectClient: openClient,
        onCreateClient: () => setIsCreatingClient(true),
      }}
      top={
        <>
          <CommandPalette
            clients={clients}
            onOpenTask={openTask}
            onOpenClient={openClient}
            onOpenView={openView}
            onNewTask={() => setIsNewTaskOpen(true)}
            isQuiet
          />
          <QuickCreateDialog
            isOpen={isNewTaskOpen}
            onOpenChange={setIsNewTaskOpen}
            clients={clients}
            workstreams={workstreams}
            today={today}
            quickCreate={quickCreate}
          />
        </>
      }
      agent={
        <CompanionPanel
          assistant={assistant}
          lastRun={agentRun}
          lastRunReadAt={agentRunReadAt}
          today={today}
          onOpenTask={openTask}
          isDocked
        />
      }
      header={
        <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap" width="100%">
          <VStack gap={0.5}>
            <Heading level={1}>Tipos de atividade</Heading>
            <Text type="supporting" color="secondary">
              O catálogo do que uma tarefa pode ser. Arquivar esconde dos seletores sem perder o histórico.
            </Text>
          </VStack>
          <Link href={workspaceAddress(EMPTY_WORKSPACE_FILTER, "tasks")}>Voltar às tarefas</Link>
        </HStack>
      }
      overlays={
        isCreatingClient ? (
          <ClientFormDialog
            onClose={() => setIsCreatingClient(false)}
            onSaved={(client, isNew) => {
              setIsCreatingClient(false);
              showToast({ body: isNew ? `${client.name} cadastrado.` : `${client.name} atualizado.` });
              openClient(client.slug);
            }}
          />
        ) : null
      }
    >
      <ActivityTypesManager types={types} showHeader={false} />
    </WorkspaceFrame>
  );
}
