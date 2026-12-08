"use client";

import { Suspense, useState } from "react";
import {
  PROTOTYPE_VARIANTS,
  createInitialPrototypeState,
  type PrototypeState,
  type Severity,
  type VariantKey,
} from "./data";
import { PrototypeSwitcher } from "./PrototypeSwitcher";
import type { VariantProps } from "./TaskDetail";
import { VariantA } from "./VariantA";
import { VariantB } from "./VariantB";
import { VariantC } from "./VariantC";

function computeClientHealth(tasks: PrototypeState["tasks"], clientId: string): Severity {
  const openAlerts = tasks.filter((t) => t.clientId === clientId && t.status !== "done" && t.agentAlert);
  if (openAlerts.some((t) => t.agentAlert?.severity === "critical")) return "critical";
  if (openAlerts.some((t) => t.agentAlert?.severity === "warning")) return "warning";
  return "ok";
}

export function PrototypeWorkspace({ initialVariant }: { initialVariant: VariantKey }) {
  const [variant, setVariant] = useState<VariantKey>(initialVariant);
  const [state, setState] = useState<PrototypeState>(() => createInitialPrototypeState());
  const [navView, setNavView] = useState<"tasks" | "alerts" | "director">("tasks");
  const [selectedClientId, setSelectedClientId] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  const props: VariantProps = {
    state,
    navView,
    selectedClientId,
    searchQuery,
    onSetNavView: setNavView,
    onSetClient: setSelectedClientId,
    onSetSearch: setSearchQuery,
    onReset: () => {
      setState(createInitialPrototypeState());
      setNavView("tasks");
      setSelectedClientId("all");
      setSearchQuery("");
    },
    onCreateTask: ({ title, clientId, status, priority, due }) =>
      setState((prev) => ({
        ...prev,
        tasks: [
          {
            id: `t-${Date.now()}`,
            code: `IN-${122 + prev.tasks.length}`,
            clientId,
            title,
            description: "Tarefa criada no protótipo — agente monitorará a conta automaticamente.",
            status,
            priority,
            assignee: { initials: "LM", name: "Lucas M." },
            due,
            subtasks: [],
            agentAlert: null,
          },
          ...prev.tasks,
        ],
      })),
    onSetStatus: (taskId, status) =>
      setState((prev) => {
        const tasks = prev.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status,
                agentAlert: t.agentAlert
                  ? { ...t.agentAlert, escalated: status === "done" ? false : t.agentAlert.escalated }
                  : null,
              }
            : t,
        );
        return {
          tasks,
          clients: prev.clients.map((c) => ({ ...c, health: computeClientHealth(tasks, c.id) })),
        };
      }),
    onSetPriority: (taskId, priority) =>
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, priority } : t)),
      })),
    onAddSubtask: (taskId, label) =>
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id === taskId ? { ...t, subtasks: [...t.subtasks, { id: `m-${Date.now()}`, label, done: false }] } : t,
        ),
      })),
    onToggleSubtask: (taskId, subId) =>
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id === taskId
            ? { ...t, subtasks: t.subtasks.map((s) => (s.id === subId ? { ...s, done: !s.done } : s)) }
            : t,
        ),
      })),
    onApplySuggestion: (taskId, sugId) =>
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => {
          if (t.id !== taskId || !t.agentAlert) return t;
          const target = t.agentAlert.suggestedSubtasks.find((s) => s.id === sugId);
          if (!target || target.applied) return t;
          return {
            ...t,
            agentAlert: {
              ...t.agentAlert,
              suggestedSubtasks: t.agentAlert.suggestedSubtasks.map((s) =>
                s.id === sugId ? { ...s, applied: true } : s,
              ),
            },
            subtasks: [...t.subtasks, { id: `ag-${target.id}`, label: target.label, done: false, fromAgent: true }],
          };
        }),
      })),
    onApplyAllSuggestions: (taskId) =>
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => {
          if (t.id !== taskId || !t.agentAlert) return t;
          const pending = t.agentAlert.suggestedSubtasks.filter((s) => !s.applied);
          if (pending.length === 0) return t;
          return {
            ...t,
            agentAlert: {
              ...t.agentAlert,
              suggestedSubtasks: t.agentAlert.suggestedSubtasks.map((s) => ({ ...s, applied: true })),
            },
            subtasks: [
              ...t.subtasks,
              ...pending.map((s) => ({ id: `ag-${s.id}`, label: s.label, done: false, fromAgent: true })),
            ],
          };
        }),
      })),
    onNotify: (taskId, channel) =>
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id === taskId && t.agentAlert
            ? { ...t, agentAlert: { ...t.agentAlert, notified: `App + ${channel} (agora)` } }
            : t,
        ),
      })),
    onToggleEscalate: (taskId) =>
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id === taskId && t.agentAlert
            ? { ...t, agentAlert: { ...t.agentAlert, escalated: !t.agentAlert.escalated } }
            : t,
        ),
      })),
  };

  const openCount = state.tasks.filter((t) => t.status !== "done").length;
  const alertCount = state.tasks.filter((t) => t.status !== "done" && t.agentAlert).length;

  return (
    <div className="proto-shell">
      {variant === "A" && <VariantA {...props} />}
      {variant === "B" && <VariantB {...props} />}
      {variant === "C" && <VariantC {...props} />}
      <Suspense fallback={null}>
        <PrototypeSwitcher
          variants={PROTOTYPE_VARIANTS}
          current={variant}
          onSelect={setVariant}
          summary={`${openCount} abertas · ⚡${alertCount}`}
        />
      </Suspense>
    </div>
  );
}
