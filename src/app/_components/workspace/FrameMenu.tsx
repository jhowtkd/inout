"use client";

import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import type { AppNavProps } from "./frameNav";
import { DESTINATIONS, InoutMark } from "./FrameMarks";
import { ProfileMenu } from "./ProfileMenu";

/**
 * Menu of the three box layout: the mark on top, the destinations and the profile at the foot. Below 1280 px the
 * way around is the dock.
 */
export function FrameMenu({ alertCount, navView, onNavigate, user, isAdmin }: AppNavProps) {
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
            isSelected={navView === view}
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
    </SideNav>
  );
}
