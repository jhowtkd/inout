"use client";

import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { ClientNavSection, type AppNavProps } from "./ClientNav";
import { DESTINATIONS, InoutMark } from "./FrameMarks";
import { ProfileMenu } from "./ProfileMenu";

/**
 * Menu of the three box layout: the mark on top, the destinations, the clients and the profile at the foot.
 * The clients stay here until their own screen exists (#177). Below 1280 px the way around is the dock.
 */
export function FrameMenu({ alertCount, onNavigate, user, isAdmin, ...clients }: AppNavProps) {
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
      <ClientNavSection {...clients} />
    </SideNav>
  );
}
