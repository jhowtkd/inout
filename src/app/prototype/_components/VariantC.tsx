"use client";

import { useState } from "react";
import { TASK_PRIORITIES, TASK_STATUSES, type TaskPriority, type TaskStatus } from "./data";
import { DirectorSummaryView, TaskDetailPanel, type VariantProps } from "./TaskDetail";

export function VariantC(props: VariantProps) {
  const { state, navView } = props;
  const [selectedId, setSelectedId] = useState(state.tasks[0]?.id ?? "t1");
  const [title, setTitle] = useState("");
  const [clientId, setClientId] = useState("c1");
  const [priority, setPriority] = useState<TaskPriority>("normal");

  const filtered = state.tasks.filter((t) => {
    if (navView === "alerts") return t.status !== "done" && Boolean(t.agentAlert);
    return true;
  });

  const selected = state.tasks.find((t) => t.id === selectedId) ?? filtered[0] ?? state.tasks[0];
  const selectedClient = state.clients.find((c) => c.id === selected.clientId) ?? state.clients[0];

  return (
    <div className="proto-container" style={{ display: "grid", gap: 16 }}>
      <header className="proto-card" style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 17 }}>Inout · Tabela Operacional + Inspector</h1>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--muted)" }}>
              Variante C · Criação rápida em 1 linha, edição inline de status e painel fixo da tarefa com o agente
            </p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className={navView === "tasks" ? "proto-btn proto-btn-primary" : "proto-btn"} onClick={() => props.onSetNavView("tasks")}>
              Tarefas ({state.tasks.length})
            </button>
            <button type="button" className={navView === "alerts" ? "proto-btn proto-btn-primary" : "proto-btn"} onClick={() => props.onSetNavView("alerts")}>
              ⚡ Alertas
            </button>
            <button type="button" className={navView === "director" ? "proto-btn proto-btn-primary" : "proto-btn"} onClick={() => props.onSetNavView("director")}>
              Diretoria
            </button>
            <button type="button" className="proto-btn" onClick={props.onReset}>Reiniciar</button>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            props.onCreateTask({ title: title.trim(), clientId, status: "todo", priority, due: "Hoje" });
            setTitle("");
          }}
          style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingTop: 10, borderTop: "1px solid var(--border)" }}
        >
          <input
            className="proto-input"
            style={{ flex: 1, minWidth: 200 }}
            placeholder="+ Nova tarefa rápida e tecle Enter..."
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <select className="proto-select" value={clientId} onChange={(e) => setClientId(e.target.value)}>
            {state.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select className="proto-select" value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
            {TASK_PRIORITIES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          <button type="submit" className="proto-btn proto-btn-primary">Criar tarefa</button>
        </form>
      </header>

      {navView === "director" ? (
        <DirectorSummaryView props={props} />
      ) : (
        <div className="proto-table-split">
          <section className="proto-card" style={{ padding: 0, overflowX: "auto" }}>
            <table className="proto-table">
              <thead>
                <tr>
                  <th></th>
                  <th>Tarefa</th>
                  <th>Cliente</th>
                  <th>Status</th>
                  <th>Sinal no ar</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((t) => {
                  const c = state.clients.find((x) => x.id === t.clientId)!;
                  const active = selected.id === t.id;
                  return (
                    <tr
                      key={t.id}
                      onClick={() => setSelectedId(t.id)}
                      style={{ cursor: "pointer", background: active ? "var(--sidebar)" : "transparent" }}
                    >
                      <td onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={t.status === "done"}
                          onChange={() => props.onSetStatus(t.id, t.status === "done" ? "in_progress" : "done")}
                        />
                      </td>
                      <td>
                        <div className={t.status === "done" ? "proto-done" : ""} style={{ fontWeight: 600 }}>{t.title}</div>
                        <div style={{ fontSize: 11, color: "var(--muted)" }}>{t.code} · {t.due}</div>
                      </td>
                      <td>{c.name}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <select
                          className="proto-select"
                          value={t.status}
                          onChange={(e) => props.onSetStatus(t.id, e.target.value as TaskStatus)}
                        >
                          {TASK_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                        </select>
                      </td>
                      <td>
                        {t.agentAlert && t.status !== "done" ? (
                          <strong style={{ color: t.agentAlert.severity === "critical" ? "var(--error)" : "var(--warning)" }}>
                            ⚡ {t.agentAlert.severity === "critical" ? "Crítico" : "Alerta"}
                          </strong>
                        ) : (
                          <span style={{ color: "var(--success)" }}>● OK</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          <aside className="proto-card">
            <TaskDetailPanel task={selected} client={selectedClient} props={props} />
          </aside>
        </div>
      )}
    </div>
  );
}
