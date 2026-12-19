"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, Layout, LayoutContent, LayoutHeader, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { useToast } from "@astryxdesign/core/Toast";
import { AppSideNav } from "@/app/_components/workspace/AppSideNav";
import { ClientFormDialog } from "@/app/_components/workspace/ClientFormDialog";
import type { AuthUser } from "@/auth/users";
import type { ActivityType, AgentAlertSeverity, ClientSummary } from "@/data/types";
import { ActivityTypesManager } from "./ActivityTypesManager";

/** Renders the activity types catalogue inside the same AppShell navigation used on "/". */
export function ActivityTypesShell({
  user,
  types,
  clients,
  openTaskCount,
  alertCount,
  clientAlertSeverity,
}: {
  user: AuthUser;
  types: ActivityType[];
  clients: ClientSummary[];
  openTaskCount: number;
  alertCount: number;
  clientAlertSeverity: Partial<Record<string, AgentAlertSeverity>>;
}) {
  const router = useRouter();
  const showToast = useToast();
  const [isCreatingClient, setIsCreatingClient] = useState(false);

  return (
    <AppShell
      height="fill"
      variant="elevated"
      mobileNav={{ breakpoint: "md" }}
      sideNav={
        <AppSideNav
          user={user}
          clients={clients}
          openTaskCount={openTaskCount}
          alertCount={alertCount}
          clientAlertSeverity={clientAlertSeverity}
          navView="activityTypes"
          selectedSlug={null}
          isAdmin={user.role === "admin"}
          onNavigate={(view) => {
            if (view === "today") router.push("/?visao=hoje");
            else if (view === "alerts") router.push("/?visao=alertas");
            else if (view === "director") router.push("/?visao=diretoria");
            else router.push("/");
          }}
          onSelectClient={(slug) => router.push(`/?cliente=${encodeURIComponent(slug)}`)}
          onCreateClient={() => setIsCreatingClient(true)}
        />
      }
    >
      <Layout
        height="fill"
        header={
          <LayoutHeader hasDivider padding={6} paddingBlockEnd={5}>
            <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap" width="100%">
              <VStack gap={0.5}>
                <Heading level={1}>Tipos de atividade</Heading>
                <Text type="supporting" color="secondary">
                  O catálogo do que uma tarefa pode ser. Arquivar esconde dos seletores sem perder o histórico.
                </Text>
              </VStack>
              <Link href="/">Voltar às tarefas</Link>
            </HStack>
          </LayoutHeader>
        }
        content={
          <LayoutContent padding={6} isScrollable>
            <ActivityTypesManager types={types} showHeader={false} />
          </LayoutContent>
        }
      />

      {isCreatingClient ? (
        <ClientFormDialog
          onClose={() => setIsCreatingClient(false)}
          onSaved={(client, isNew) => {
            setIsCreatingClient(false);
            showToast({ body: isNew ? `${client.name} cadastrado.` : `${client.name} atualizado.` });
            router.push(`/?cliente=${encodeURIComponent(client.slug)}`);
          }}
        />
      ) : null}
    </AppShell>
  );
}
