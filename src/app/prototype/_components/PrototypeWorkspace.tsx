"use client";

import { Suspense, useState } from "react";
import {
  PROTOTYPE_VARIANTS,
  createInitialPrototypeState,
  type PrototypeState,
  type VariantKey,
} from "./data";
import { PrototypeSwitcher } from "./PrototypeSwitcher";
import { VariantA, type VariantProps } from "./VariantA";
import { VariantB } from "./VariantB";
import { VariantC } from "./VariantC";

export function PrototypeWorkspace({ initialVariant }: { initialVariant: VariantKey }) {
  const [variant, setVariant] = useState<VariantKey>(initialVariant);
  const [state, setState] = useState<PrototypeState>(() => createInitialPrototypeState());
  const [showDirector, setShowDirector] = useState(false);

  const nowTime = () => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };

  const props: VariantProps = {
    state,
    showDirector,
    onToggleDirector: () => setShowDirector((v) => !v),
    onReset: () => setState(createInitialPrototypeState()),
    onApplySuggestion: (taskId, suggestionId) =>
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => {
          if (t.id !== taskId) return t;
          const s = t.suggestedSubtasks.find((x) => x.id === suggestionId);
          if (!s || s.applied) return t;
          return {
            ...t,
            suggestedSubtasks: t.suggestedSubtasks.map((x) =>
              x.id === suggestionId ? { ...x, applied: true } : x,
            ),
            subtasks: [...t.subtasks, { id: `ap-${s.id}`, label: s.label, done: false, fromAgent: true }],
          };
        }),
        activityLog: [{ time: nowTime(), text: "Subtarefa do agente aplicada à tarefa." }, ...prev.activityLog],
      })),
    onApplyAllSuggestions: (taskId) =>
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => {
          if (t.id !== taskId) return t;
          const pending = t.suggestedSubtasks.filter((x) => !x.applied);
          if (pending.length === 0) return t;
          return {
            ...t,
            suggestedSubtasks: t.suggestedSubtasks.map((x) => ({ ...x, applied: true })),
            subtasks: [
              ...t.subtasks,
              ...pending.map((s) => ({ id: `ap-${s.id}`, label: s.label, done: false, fromAgent: true })),
            ],
          };
        }),
        activityLog: [{ time: nowTime(), text: "Plano completo do agente aplicado." }, ...prev.activityLog],
      })),
    onToggleSubtask: (taskId, subtaskId) =>
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id !== taskId
            ? t
            : {
                ...t,
                subtasks: t.subtasks.map((s) => (s.id === subtaskId ? { ...s, done: !s.done } : s)),
              },
        ),
      })),
    onToggleTaskDone: (taskId) =>
      setState((prev) => {
        const target = prev.tasks.find((t) => t.id === taskId);
        if (!target) return prev;
        const nextStatus = target.status === "done" ? "open" : "done";
        return {
          ...prev,
          tasks: prev.tasks.map((t) =>
            t.id === taskId ? { ...t, status: nextStatus, escalated: nextStatus === "done" ? false : t.escalated } : t,
          ),
          clients: prev.clients.map((c) =>
            c.id === target.clientId
              ? {
                  ...c,
                  health: nextStatus === "done" ? "ok" : target.severity,
                  slaRemaining: nextStatus === "done" ? "Risco tratado" : "Em alerta",
                }
              : c,
          ),
          activityLog: [
            { time: nowTime(), text: nextStatus === "done" ? `Tarefa concluída: ${target.title}` : `Tarefa reaberta: ${target.title}` },
            ...prev.activityLog,
          ],
        };
      }),
    onToggleEscalate: (taskId) =>
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, escalated: !t.escalated } : t)),
        activityLog: [{ time: nowTime(), text: "Status de escalonamento para a diretoria atualizado." }, ...prev.activityLog],
      })),
    onNotify: (taskId, channel) =>
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, notifiedChannel: `App + ${channel} (agora)` } : t)),
        activityLog: [{ time: nowTime(), text: `Alerta preventivo reenviado via ${channel}.` }, ...prev.activityLog],
      })),
  };

  const active = state.tasks.filter((t) => t.status !== "done");
  const crit = active.filter((t) => t.severity === "critical").length;
  const warn = active.filter((t) => t.severity === "warning").length;
  const done = state.tasks.filter((t) => t.status === "done").length;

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
          summary={`${crit}C/${warn}A/${done}✓`}
        />
      </Suspense>
    </div>
  );
}
