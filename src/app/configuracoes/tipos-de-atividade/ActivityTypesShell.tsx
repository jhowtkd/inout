"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { CommandPalette } from "@/app/_components/workspace/CommandPalette";
import { QuickCreateDialog } from "@/app/_components/workspace/QuickCreateDialog";
import { useAssistant } from "@/app/_components/workspace/useAssistant";
import { PartFailure } from "@/app/_components/workspace/PartFailure";
import type { AgentRunRead } from "@/app/_components/workspace/quietState";
import { useCatalog } from "@/app/_components/workspace/useCatalog";
import { useQuickCreate } from "@/app/_components/workspace/useQuickCreate";
import { useToday } from "@/app/_components/workspace/useToday";
import { WorkspaceFrame } from "@/app/_components/workspace/WorkspaceFrame";
import { EMPTY_WORKSPACE_FILTER, workspaceAddress, type WorkspaceView } from "@/app/workspace-filter";
import type { WorkspacePart } from "@/app/workspace-parts";
import type { AssistantQuota, Chat } from "@/assistant/history";
import type { AuthUser } from "@/auth/users";
import type { ActivityType, ClientSummary, Workstream } from "@/data/types";
import { ActivityTypesManager } from "./ActivityTypesManager";

/** Renders the activity types catalogue inside the same frame used on "/": the ways around, the commands on top and the agent. */
export function ActivityTypesShell({
  failedParts = [],
  user,
  types,
  clients: landedClients,
  workstreams: landedWorkstreams,
  alertCount,
  agentRun,
  agentRunReadAt,
  initialChat,
  initialQuota,
}: {
  /** The parts the page could not read (#167). */
  failedParts?: readonly WorkspacePart[];
  user: AuthUser;
  types: ActivityType[];
  clients: ClientSummary[];
  /** Only the active fronts. */
  workstreams: Workstream[];
  /** Null when the alerts could not be read. */
  alertCount: number | null;
  agentRun: AgentRunRead;
  agentRunReadAt: Date;
  initialChat: Chat | null;
  initialQuota: AssistantQuota | null;
}) {
  const hasFailed = (part: WorkspacePart) => failedParts.includes(part);
  const { clients, workstreams } = useCatalog(
    { clients: landedClients, workstreams: landedWorkstreams, activityTypes: types },
    hasFailed("catalog"),
  );
  const router = useRouter();
  const today = useToday();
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
        alertCount,
        navView: "activityTypes",
        isAdmin: user.role === "admin",
        onNavigate: openView,
      }}
      top={
        <>
          <CommandPalette
            clients={clients}
            hasClientsFailed={hasFailed("catalog")}
            onOpenTask={openTask}
            onOpenClient={openClient}
            onOpenView={openView}
            onNewTask={() => setIsNewTaskOpen(true)}
          />
          <QuickCreateDialog
            isOpen={isNewTaskOpen}
            onOpenChange={setIsNewTaskOpen}
            hasFailed={hasFailed("catalog")}
            clients={clients}
            workstreams={workstreams}
            today={today}
            quickCreate={quickCreate}
          />
        </>
      }
      agent={{
        assistant,
        hasFailed: hasFailed("assistant"),
        lastRun: agentRun,
        lastRunReadAt: agentRunReadAt,
        today,
        onOpenTask: openTask,
      }}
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
    >
      {hasFailed("activityTypes") ? (
        <PartFailure title="Não foi possível carregar os tipos de atividade" />
      ) : (
        <ActivityTypesManager types={types} showHeader={false} />
      )}
    </WorkspaceFrame>
  );
}
