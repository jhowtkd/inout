"use client";

import { useState } from "react";
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type ClientAccount,
  type PrototypeState,
  type PrototypeTask,
  type TaskPriority,
  type TaskStatus,
} from "./data";

export interface VariantProps {
  state: PrototypeState;
  navView: "tasks" | "alerts" | "director";
  selectedClientId: string;
  searchQuery: string;
  onSetNavView: (view: "tasks" | "alerts" | "director") => void;
  onSetClient: (clientId: string) => void;
  onSetSearch: (q: string) => void;
  onReset: () => void;
  onCreateTask: (input: {
    title: string;
    clientId: string;
    status: TaskStatus;
    priority: TaskPriority;
    due: string;
  }) => void;
  onSetStatus: (taskId: string, status: TaskStatus) => void;
  onSetPriority: (taskId: string, priority: TaskPriority) => void;
  onAddSubtask: (taskId: string, label: string) => void;
  onToggleSubtask: (taskId: string, subId: string) => void;
  onApplySuggestion: (taskId: string, sugId: string) => void;
  onApplyAllSuggestions: (taskId: string) => void;
  onNotify: (taskId: string, channel: string) => void;
  onToggleEscalate: (taskId: string) => void;
}

export function TaskDetailPanel({
  task,
  client,
  props,
}: {
  task: PrototypeTask;
  client: ClientAccount;
  props: VariantProps;
}) {
  const [newSub, setNewSub] = useState("");
  const doneSubs = task.subtasks.filter((s) => s.done).length;

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--muted)" }}>
        <span><strong>{task.code}</strong> · {client.name} · {client.channel}</span>
        <span>{task.due}</span>
      </div>

      <div>
        <h3 className={task.status === "done" ? "proto-done" : ""} style={{ margin: 0, fontSize: 16 }}>
          {task.title}
        </h3>
        <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--muted)" }}>{task.description}</p>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <label style={{ display: "grid", gap: 4, fontSize: 11, color: "var(--muted)" }}>
          Status
          <select
            className="proto-select"
            value={task.status}
            onChange={(e) => props.onSetStatus(task.id, e.target.value as TaskStatus)}
          >
            {TASK_STATUSES.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 11, color: "var(--muted)" }}>
          Prioridade
          <select
            className="proto-select"
            value={task.priority}
            onChange={(e) => props.onSetPriority(task.id, e.target.value as TaskPriority)}
          >
            {TASK_PRIORITIES.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </label>
      </div>

      {task.agentAlert && task.status !== "done" ? (
        <div className="proto-card" style={{ background: "var(--sidebar)", display: "grid", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12 }}>
            <strong style={{ color: task.agentAlert.severity === "critical" ? "var(--error)" : "var(--warning)" }}>
              ⚡ {task.agentAlert.headline}
            </strong>
            <span style={{ color: "var(--muted)", fontSize: 11 }}>{task.agentAlert.notified}</span>
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            <strong style={{ color: "var(--fg)" }}>No ar:</strong> {task.agentAlert.liveCheck}
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            <strong style={{ color: "var(--fg)" }}>Diagnóstico:</strong> {task.agentAlert.diagnosis}
          </div>
          {task.agentAlert.suggestedSubtasks.map((s) => (
            <div key={s.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12 }}>
              <span>{s.label}</span>
              {s.applied ? (
                <span className="proto-tag proto-tag-ok">Adicionada</span>
              ) : (
                <button type="button" className="proto-btn" onClick={() => props.onApplySuggestion(task.id, s.id)}>
                  + Inserir
                </button>
              )}
            </div>
          ))}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="proto-btn" onClick={() => props.onNotify(task.id, "WhatsApp")}>
              WhatsApp
            </button>
            <button type="button" className="proto-btn" onClick={() => props.onNotify(task.id, "Slack")}>
              Slack
            </button>
            <button type="button" className="proto-btn proto-btn-danger" onClick={() => props.onToggleEscalate(task.id)}>
              {task.agentAlert.escalated ? "Cancelar escalonamento" : "Escalar Diretoria"}
            </button>
          </div>
        </div>
      ) : (
        <div className="proto-card" style={{ background: "var(--sidebar)", fontSize: 12, color: "var(--muted)" }}>
          <strong style={{ color: "var(--fg)" }}>Agente Pessoal:</strong> {client.channel} sem divergências ({client.campaignState}).
        </div>
      )}

      <div style={{ display: "grid", gap: 8 }}>
        <strong style={{ fontSize: 12 }}>Subtarefas ({doneSubs}/{task.subtasks.length})</strong>
        {task.subtasks.map((sub) => (
          <label key={sub.id} style={{ display: "flex", gap: 8, fontSize: 12, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={sub.done}
              onChange={() => props.onToggleSubtask(task.id, sub.id)}
            />
            <span className={sub.done ? "proto-done" : ""}>{sub.label}</span>
          </label>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newSub.trim()) return;
            props.onAddSubtask(task.id, newSub.trim());
            setNewSub("");
          }}
          style={{ display: "flex", gap: 8 }}
        >
          <input
            className="proto-input"
            style={{ flex: 1 }}
            placeholder="Adicionar subtarefa..."
            value={newSub}
            onChange={(e) => setNewSub(e.target.value)}
          />
          <button type="submit" className="proto-btn">Adicionar</button>
        </form>
      </div>
    </div>
  );
}

export function DirectorSummaryView({ props }: { props: VariantProps }) {
  const { clients, tasks } = props.state;
  const activeAlerts = tasks.filter((t) => t.status !== "done" && t.agentAlert);
  const crit = activeAlerts.filter((t) => t.agentAlert?.severity === "critical").length;
  const warn = activeAlerts.filter((t) => t.agentAlert?.severity === "warning").length;
  const esc = activeAlerts.filter((t) => t.agentAlert?.escalated).length;
  const done = tasks.filter((t) => t.status === "done").length;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 17 }}>Resumo Executivo da Diretoria</h2>
          <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--muted)" }}>
            Consolidado automático por cliente · riscos, tarefas e SLA
          </p>
        </div>
        <button type="button" className="proto-btn" onClick={() => props.onSetNavView("tasks")}>
          Voltar às tarefas
        </button>
      </div>
      <div className="proto-grid-4">
        <div className="proto-card"><div style={{ fontSize: 12, color: "var(--muted)" }}>Críticos</div><strong style={{ fontSize: 22, color: "var(--error)" }}>{crit}</strong></div>
        <div className="proto-card"><div style={{ fontSize: 12, color: "var(--muted)" }}>Alertas</div><strong style={{ fontSize: 22, color: "var(--warning)" }}>{warn}</strong></div>
        <div className="proto-card"><div style={{ fontSize: 12, color: "var(--muted)" }}>Escalonados</div><strong style={{ fontSize: 22, color: "var(--primary)" }}>{esc}</strong></div>
        <div className="proto-card"><div style={{ fontSize: 12, color: "var(--muted)" }}>Concluídas</div><strong style={{ fontSize: 22, color: "var(--success)" }}>{done}/{tasks.length}</strong></div>
      </div>
      <div className="proto-card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="proto-table">
          <thead>
            <tr>
              <th>Cliente</th>
              <th>Mídia no ar</th>
              <th>CPA ao vivo</th>
              <th>SLA</th>
            </tr>
          </thead>
          <tbody>
            {clients.map((c) => {
              const escTask = tasks.find((t) => t.clientId === c.id && t.agentAlert?.escalated);
              return (
                <tr key={c.id}>
                  <td><strong>{c.name}</strong></td>
                  <td>{c.channel} · {c.campaignState}</td>
                  <td>{c.cpaLive}</td>
                  <td>{escTask ? <strong style={{ color: "var(--error)" }}>Escalonado ({escTask.code})</strong> : c.slaRemaining}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
