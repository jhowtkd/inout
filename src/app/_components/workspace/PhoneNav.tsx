"use client";

import type { Ref, SVGProps } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Icon } from "@astryxdesign/core/Icon";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import type { NavView } from "./AppSideNav";
import { formatCount } from "./labels";

export type PhoneTab = "today" | "tasks" | "alerts" | "agent";

type GlyphProps = SVGProps<SVGSVGElement>;

function TodayGlyph(props: GlyphProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M4 4.8h12V16H4zM4 8.2h12M7 3v3M13 3v3M9 12.2h2" />
    </svg>
  );
}

function TasksGlyph(props: GlyphProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M4 5.5l1.4 1.4L8 4.3M4 10.5l1.4 1.4L8 9.3M4 15.5l1.4 1.4L8 14.3M11 5.5h6M11 10.5h6M11 15.5h6" />
    </svg>
  );
}

function AlertsGlyph(props: GlyphProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M10 3.2l7 12.3H3L10 3.2zM10 8.4v3.4M10 13.9v.1" />
    </svg>
  );
}

function AgentGlyph(props: GlyphProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M10 3v2.4M10 14.6V17M3 10h2.4M14.6 10H17M10 7.2a2.8 2.8 0 100 5.6 2.8 2.8 0 000-5.6z" />
    </svg>
  );
}

/**
 * Bottom tab bar for phones (D7): Hoje, Tarefas, Alertas and Agente. Tabs change views; the Agent tab opens
 * the bottom sheet and stays selected while it is open.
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
      <Tab value="today" label="Hoje" icon={<Icon icon={TodayGlyph} color="inherit" />} />
      <Tab value="tasks" label="Tarefas" icon={<Icon icon={TasksGlyph} color="inherit" />} />
      <Tab
        value="alerts"
        label="Alertas"
        icon={<Icon icon={AlertsGlyph} color="inherit" />}
        endContent={alertCount > 0 ? <Badge variant="error" label={formatCount(alertCount)} /> : undefined}
      />
      <Tab value="agent" label="Agente" icon={<Icon icon={AgentGlyph} color="inherit" />} ref={agentTabRef} />
    </TabList>
  );
}
