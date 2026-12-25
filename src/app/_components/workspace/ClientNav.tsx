"use client";

import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import type { WorkspaceView } from "@/app/workspace-filter";
import type { AuthUser } from "@/auth/users";
import type { AgentAlertSeverity, ClientSummary } from "@/data/types";
import { PlusIcon } from "./FrameMarks";
import { HEALTH_DOT_VARIANT, HEALTH_LABELS, SEVERITY_DOT_VARIANT, SEVERITY_LABELS } from "./labels";

export type NavView = WorkspaceView;

export interface ClientNavProps {
  clients: ClientSummary[];
  /** Worst open alert severity per client; the dot shows it instead of the stored health. */
  clientAlertSeverity?: Partial<Record<string, AgentAlertSeverity>>;
  navView: NavView | "activityTypes";
  selectedSlug: string | null;
  onSelectClient: (slug: string) => void;
  onCreateClient: () => void;
}

/** What the frame needs to get around: the menu and the agent's box, or the top and the dock (WorkspaceFrame). */
export interface AppNavProps extends ClientNavProps {
  user: AuthUser;
  alertCount: number;
  isAdmin: boolean;
  onNavigate: (view: NavView) => void;
}

/** One row per client: the dot tells its worst open alert, or its health. */
export function ClientNavSection({
  clients,
  clientAlertSeverity = {},
  navView,
  selectedSlug,
  onSelectClient,
  onCreateClient,
  size = "md",
}: ClientNavProps & {
  /** `lg` where a finger picks: 44 px rows. */
  size?: "md" | "lg";
}) {
  return (
    <SideNavSection
      title="Clientes"
      endContent={
        <Button
          size={size === "lg" ? "lg" : "sm"}
          variant="ghost"
          isIconOnly
          label="Novo cliente"
          tooltip="Novo cliente"
          icon={<Icon icon={PlusIcon} />}
          onClick={onCreateClient}
        />
      }
    >
      {clients.map((client) => {
        const alertSeverity = clientAlertSeverity[client.id];
        return (
          <SideNavItem
            key={client.id}
            size={size}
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
  );
}
