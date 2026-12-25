"use client";

import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { ClientNavItems, type AppNavProps } from "./AppSideNav";
import { AlertsIcon, DirectorIcon, InoutMark, PlusIcon, TasksIcon, TodayIcon } from "./FrameMarks";
import { ProfileMenu } from "./ProfileMenu";

const DESTINATIONS = [
  { view: "today", label: "Hoje", icon: TodayIcon },
  { view: "tasks", label: "Tarefas", icon: TasksIcon },
  { view: "alerts", label: "Alertas", icon: AlertsIcon },
  { view: "director", label: "Diretoria", icon: DirectorIcon },
] as const;

/**
 * Menu of the three box layout: the mark on top, the destinations, the clients and the profile at the foot.
 * The clients stay here until their own screen exists (#177). Below 1280 px the menu is AppSideNav.
 */
export function FrameMenu({ alertCount, onNavigate, onCreateClient, user, isAdmin, ...clients }: AppNavProps) {
  const { navView, selectedSlug } = clients;
  return (
    <SideNav
      className="inout-frame-menu"
      aria-label="Principal"
      header={<SideNavHeading heading="Inout" icon={<InoutMark />} />}
      footer={<ProfileMenu user={user} isAdmin={isAdmin} />}
    >
      <SideNavSection title="Telas" isHeaderHidden>
        {DESTINATIONS.map(({ view, label, icon }) => (
          <SideNavItem
            key={view}
            size="lg"
            label={label}
            icon={icon}
            isSelected={navView === view && !(view === "tasks" && selectedSlug !== null)}
            endContent={
              view === "alerts" ? (
                <Text as="span" color="secondary">
                  {alertCount}
                  <VisuallyHidden> {alertCount === 1 ? "aberto" : "abertos"}</VisuallyHidden>
                </Text>
              ) : undefined
            }
            onClick={() => onNavigate(view)}
          />
        ))}
      </SideNavSection>
      <SideNavSection
        title="Clientes"
        endContent={
          <Button
            size="sm"
            variant="ghost"
            isIconOnly
            label="Novo cliente"
            tooltip="Novo cliente"
            icon={<Icon icon={PlusIcon} />}
            onClick={onCreateClient}
          />
        }
      >
        <ClientNavItems {...clients} />
      </SideNavSection>
    </SideNav>
  );
}
