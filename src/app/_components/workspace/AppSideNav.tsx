"use client";

import { Avatar } from "@astryxdesign/core/Avatar";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Theme } from "@astryxdesign/core/theme";
import type { WorkspaceView } from "@/app/workspace-filter";
import { appTheme, useThemeMode } from "@/app/providers";
import type { AuthUser } from "@/auth/users";
import type { AgentAlertSeverity, ClientSummary } from "@/data/types";
import { HEALTH_DOT_VARIANT, HEALTH_LABELS, SEVERITY_DOT_VARIANT, SEVERITY_LABELS } from "./labels";
import { SignOutButton } from "./SignOutButton";
import { useIsPhone } from "./useViewport";

export type NavView = WorkspaceView;

/** Dark side navigation (prototype): identity, light/dark switch, operation views and the clients list. */
export function AppSideNav({
  user,
  clients,
  openTaskCount,
  alertCount,
  clientAlertSeverity = {},
  navView,
  selectedSlug,
  isAdmin,
  onNavigate,
  onSelectClient,
  onCreateClient,
}: {
  user: AuthUser;
  clients: ClientSummary[];
  openTaskCount: number;
  alertCount: number;
  /** Worst open alert severity per client; the dot shows it instead of the stored health. */
  clientAlertSeverity?: Partial<Record<string, AgentAlertSeverity>>;
  navView: NavView | "activityTypes";
  selectedSlug: string | null;
  isAdmin: boolean;
  onNavigate: (view: NavView) => void;
  onSelectClient: (slug: string) => void;
  onCreateClient: () => void;
}) {
  const { mode, toggleMode } = useThemeMode();
  const isPhone = useIsPhone();
  const controlSize = isPhone ? "md" : "sm";

  return (
    <Theme theme={appTheme} mode="dark">
      <SideNav
        header={
          <SideNavHeading
            heading="Inout"
            headerEndContent={
              <Button size={controlSize} variant="ghost" label={mode === "light" ? "Escuro" : "Claro"} onClick={toggleMode} />
            }
          />
        }
        topContent={
          <HStack hAlign="between" vAlign="center" gap={2} paddingInline={2} paddingBlock={1}>
            <Text type="supporting" color="secondary">
              Agência · Mídia Paga
            </Text>
          </HStack>
        }
        footer={
          // The buttons get their own row below the profile: in one row a long name or e-mail pushed
          // them out of the fixed-width menu. The texts shrink inside the remaining width instead.
          <VStack gap={2} paddingInline={2} paddingBlock={1}>
            <HStack gap={2} vAlign="center">
              <Avatar name={user.name ?? user.email} src={user.avatarUrl ?? undefined} size="sm" />
              <StackItem size="fill">
                <VStack gap={0}>
                  <Text type="label" weight="semibold" maxLines={1}>
                    {user.name ?? user.email}
                  </Text>
                  <Text type="supporting" color="secondary" maxLines={1}>
                    {user.email}
                  </Text>
                </VStack>
              </StackItem>
            </HStack>
            <HStack gap={isPhone ? 2 : 1} vAlign="center">
              <SignOutButton />
              <Button size={controlSize} variant="ghost" label="+ Cliente" onClick={onCreateClient} />
            </HStack>
          </VStack>
        }
      >
        <SideNavSection title="Operação">
          <SideNavItem label="Hoje" icon="clock" isSelected={navView === "today"} onClick={() => onNavigate("today")} />
          <SideNavItem
            label="Minhas Tarefas"
            icon="check"
            isSelected={navView === "tasks" && selectedSlug === null}
            endContent={<Badge label={String(openTaskCount)} />}
            onClick={() => onNavigate("tasks")}
          />
          <SideNavItem
            label="Alertas do Agente"
            icon="warning"
            isSelected={navView === "alerts"}
            endContent={<Badge variant={alertCount > 0 ? "error" : "neutral"} label={String(alertCount)} />}
            onClick={() => onNavigate("alerts")}
          />
          <SideNavItem
            label="Resumo Diretoria"
            icon="info"
            isSelected={navView === "director"}
            onClick={() => onNavigate("director")}
          />
        </SideNavSection>

        {isAdmin ? (
          <SideNavSection title="Administração">
            <SideNavItem
              label="Tipos de atividade"
              icon="settings"
              isSelected={navView === "activityTypes"}
              href="/configuracoes/tipos-de-atividade"
            />
          </SideNavSection>
        ) : null}

        <SideNavSection title="Clientes (Espaços)">
          {clients.map((client) => {
            const alertSeverity = clientAlertSeverity[client.id];
            return (
              <SideNavItem
                key={client.id}
                label={client.name}
                icon={
                  alertSeverity ? (
                    <StatusDot
                      variant={SEVERITY_DOT_VARIANT[alertSeverity]}
                      label={`Alerta ${SEVERITY_LABELS[alertSeverity]} do agente`}
                    />
                  ) : (
                    <StatusDot
                      variant={HEALTH_DOT_VARIANT[client.healthStatus]}
                      label={`Saúde: ${HEALTH_LABELS[client.healthStatus]}`}
                    />
                  )
                }
                isSelected={navView === "tasks" && client.slug === selectedSlug}
                endContent={<Badge label={String(client.openRootTaskCount ?? client.openTaskCount)} />}
                onClick={() => onSelectClient(client.slug)}
              />
            );
          })}
        </SideNavSection>
      </SideNav>
    </Theme>
  );
}
