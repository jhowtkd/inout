"use client";

import type { Ref } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import type { NavView } from "./AppSideNav";
import { formatCount } from "./labels";

export type PhoneTab = "today" | "tasks" | "alerts" | "agent";

/**
 * Bottom tab bar for phones (D7): Hoje, Tarefas, Alertas and Agente. Tabs change views; the Agent tab opens
 * the bottom sheet and stays selected while it is open. Names and the alert count only: with icons the four
 * tabs do not fit a phone 360 px wide, and "Agente" is the only way into the conversation.
 */
export function PhoneTabBar({
  view,
  isAgentOpen,
  alertCount,
  onSelect,
  agentTabRef,
}: {
  view: NavView;
  isAgentOpen: boolean;
  alertCount: number;
  onSelect: (tab: PhoneTab) => void;
  agentTabRef?: Ref<HTMLButtonElement>;
}) {
  const value = isAgentOpen ? "agent" : view === "today" || view === "tasks" || view === "alerts" ? view : "";
  return (
    <TabList
      value={value}
      onChange={(next) => {
        if (next === "today" || next === "tasks" || next === "alerts" || next === "agent") onSelect(next);
      }}
      layout="fill"
      size="lg"
      aria-label="Seções"
    >
      <Tab value="today" label="Hoje" />
      <Tab value="tasks" label="Tarefas" />
      <Tab
        value="alerts"
        label="Alertas"
        endContent={alertCount > 0 ? <Badge variant="error" label={formatCount(alertCount)} /> : undefined}
      />
      <Tab value="agent" label="Agente" ref={agentTabRef} />
    </TabList>
  );
}
