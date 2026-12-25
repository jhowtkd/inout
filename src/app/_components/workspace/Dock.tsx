"use client";

import { useLayoutEffect, useRef, type Ref } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import type { AgentRun } from "@/data/types";
import { describeAgentStatus } from "./AgentStatus";
import type { AppNavProps } from "./ClientNav";
import { AgentMark, DESTINATIONS, OpenUpIcon } from "./FrameMarks";
import { formatCount } from "./labels";

const INVITATION = "Pergunte ao agente";

/**
 * Below 1280 px, over the foot of the screen (#168): the line of the agent, which opens the conversation, and
 * the tabs under it. Its height goes to the page, which keeps that much room free (frame.css): the text of the
 * dock follows the browser font, so it is measured and not assumed.
 */
export function Dock({
  navView,
  alertCount,
  onNavigate,
  lastRun,
  lastRunReadAt,
  isAsking,
  notice,
  isAgentOpen,
  onOpenAgent,
  agentRef,
}: Pick<AppNavProps, "navView" | "alertCount" | "onNavigate"> & {
  lastRun: AgentRun | null;
  lastRunReadAt?: Date;
  /** A question is on its way. */
  isAsking: boolean;
  /** What the agent says about this screen; without it, the invitation. */
  notice?: string;
  isAgentOpen: boolean;
  onOpenAgent: () => void;
  agentRef: Ref<HTMLButtonElement>;
}) {
  const dockRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const dock = dockRef.current;
    if (!dock || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      root.style.setProperty("--inout-dock-height", `${dock.offsetHeight}px`);
    });
    observer.observe(dock);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--inout-dock-height");
    };
  }, []);

  const words = notice ?? INVITATION;
  const now = new Date();
  const status = describeAgentStatus({ lastRun, now, readAt: lastRunReadAt ?? now, isActive: isAsking });
  return (
    <VStack ref={dockRef} as="section" className="inout-dock" aria-label="Agente e navegação">
      <Button
        ref={agentRef}
        className="inout-dock-agent"
        variant="ghost"
        size="lg"
        width="100%"
        label={`Abrir o agente: ${status.text}. ${words}`}
        aria-haspopup="dialog"
        aria-expanded={isAgentOpen}
        onClick={onOpenAgent}
      >
        <HStack as="span" gap={3} vAlign="center" width="100%">
          <AgentMark />
          <StackItem as="span" size="fill" className="inout-dock-words">
            <VStack as="span" gap={0}>
              <HStack as="span" gap={1.5} vAlign="center">
                <StatusDot variant={status.variant} label={status.label} isPulsing={status.isPulsing} />
                <Text as="span" type="supporting" color="secondary" maxLines={1}>
                  {status.text}
                </Text>
              </HStack>{" "}
              <Text as="span" color="primary" maxLines={notice ? 2 : 1}>
                {words}
              </Text>
            </VStack>
          </StackItem>
          <Icon icon={OpenUpIcon} color="secondary" />
        </HStack>
      </Button>
      <TabList
        className="inout-dock-tabs"
        aria-label="Principal"
        layout="fill"
        size="lg"
        value={navView}
        onChange={(next) => {
          const destination = DESTINATIONS.find(({ view }) => view === next);
          if (destination) onNavigate(destination.view);
        }}
      >
        {DESTINATIONS.map(({ view, label, icon }) => (
          <Tab
            key={view}
            value={view}
            label={label}
            icon={<Icon icon={icon} />}
            endContent={
              view === "alerts" && alertCount > 0 ? (
                <Text as="span" className="inout-dock-count">
                  {formatCount(alertCount)}
                  <VisuallyHidden> {alertCount === 1 ? "aberto" : "abertos"}</VisuallyHidden>
                </Text>
              ) : undefined
            }
          />
        ))}
      </TabList>
    </VStack>
  );
}
