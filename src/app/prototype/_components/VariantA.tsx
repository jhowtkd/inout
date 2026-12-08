"use client";

import { useState } from "react";
import { TASK_STATUSES, type TaskStatus } from "./data";
import { DirectorSummaryView, TaskDetailPanel, type VariantProps } from "./TaskDetail";

export function VariantA(props: VariantProps) {
  const { state, navView, selectedClientId, searchQuery } = props;
  const [drawerTaskId, setDrawerTaskId] = useState<string | null>(null);
  const [quickByStatus, setQuickByStatus] = useState<Record<string, string>>({});

  const alerts = state.tasks.filter((t) => t.status !== "done" && t.agentAlert);
  const filtered = state.tasks.filter((t) => {
    if (selectedClientId !== "all" && t.clientId !== selectedClientId) return false;
    if (navView === "alerts" && !(t.status !== "done" && t.agentAlert)) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      if (!`${t.code} ${t.title}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const drawerTask = drawerTaskId ? state.tasks.find((t) => t.id === drawerTaskId) ?? null : null;
  const drawerClient = drawerTask ? state.clients.find((c) => c.id === drawerTask.clientId) ?? state.clients[0] : null;
  const activeClient = selectedClientId === "all" ? null : state.clients.find((c) => c.id === selectedClientId);

  return (
    <div className="proto-app-layout">
      <aside className="proto-sidebar">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <strong style={{ fontSize: 15 }}>Inout</strong>
            <div style={{ fontSize: 11, color: "var(--muted)" }}>Agência · Mídia Paga</div>
          </div>
          <button
            type="button"
            className="proto-btn proto-btn-primary"
            onClick={() =>
              props.onCreateTask({
                title: "Nova otimização de campanha",
                clientId: selectedClientId === "all" ? "c1" : selectedClientId,
                status: "todo",
                priority: "normal",
                due: "Hoje",
              })
            }
          >
            + Tarefa
          </button>
        </div>

        <nav style={{ display: "grid", gap: 4 }}>
          <button
            type="button"
            className="proto-nav-btn"
            data-active={navView === "tasks" && selectedClientId === "all"}
            onClick={() => {
              props.onSetNavView("tasks");
              props.onSetClient("all");
            }}
          >
            <span>✓ Minhas Tarefas</span>
            <span>{state.tasks.filter((t) => t.status !== "done").length}</span>
          </button>
          <button
            type="button"
            className="proto-nav-btn"
            data-active={navView === "alerts"}
            onClick={() => {
              props.onSetNavView("alerts");
              props.onSetClient("all");
            }}
          >
            <span>⚡ Alertas do Agente</span>
            <span className="proto-tag proto-tag-critical">{alerts.length}</span>
          </button>
          <button
            type="button"
            className="proto-nav-btn"
            data-active={navView === "director"}
            onClick={() => props.onSetNavView("director")}
          >
            <span>◈ Resumo Diretoria</span>
          </button>
        </nav>

        <div style={{ display: "grid", gap: 4 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--muted)", padding: "0 8px", textTransform: "uppercase" }}>
            Clientes (Espaços)
          </div>
          {state.clients.map((c) => (
            <button
              key={c.id}
              type="button"
              className="proto-nav-btn"
              data-active={navView === "tasks" && selectedClientId === c.id}
              onClick={() => {
                props.onSetNavView("tasks");
                props.onSetClient(c.id);
              }}
            >
              <span>● {c.name}</span>
              <span>{state.tasks.filter((t) => t.clientId === c.id && t.status !== "done").length}</span>
            </button>
          ))}
        </div>

        <div style={{ marginTop: "auto", paddingTop: 10, borderTop: "1px solid var(--border)", display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--muted)" }}>
          <span>Lucas M.</span>
          <button type="button" className="proto-btn" onClick={props.onReset}>Reiniciar</button>
        </div>
      </aside>

      <main className="proto-main">
        {navView === "director" ? (
          <DirectorSummaryView props={props} />
        ) : (
          <div style={{ display: "grid", gap: 16 }}>
            <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div>
                <h1 style={{ margin: 0, fontSize: 18 }}>
                  {navView === "alerts" ? "Alertas Preventivos" : activeClient ? activeClient.name : "Minhas Tarefas"}
                </h1>
                <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--muted)" }}>
                  Variante A · Lista agrupada por status (clique numa tarefa para abrir o drawer com o agente)
                </p>
              </div>
              <input
                className="proto-input"
                placeholder="Buscar tarefa..."
                value={searchQuery}
                onChange={(e) => props.onSetSearch(e.target.value)}
              />
            </header>

            {TASK_STATUSES.map((st) => {
              const group = filtered.filter((t) => t.status === st.id);
              return (
                <section key={st.id} className="proto-card" style={{ padding: 0, overflow: "hidden" }}>
                  <div style={{ padding: "8px 14px", background: "var(--sidebar)", borderBottom: "1px solid var(--border)", fontSize: 12, fontWeight: 700 }}>
                    {st.label} ({group.length})
                  </div>
                  {group.map((t) => {
                    const c = state.clients.find((x) => x.id === t.clientId)!;
                    return (
                      <div
                        key={t.id}
                        style={{
                          padding: "10px 14px",
                          borderBottom: "1px solid var(--border)",
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                          flexWrap: "wrap",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={t.status === "done"}
                          onChange={() => props.onSetStatus(t.id, t.status === "done" ? "in_progress" : "done")}
                        />
                        <button
                          type="button"
                          onClick={() => setDrawerTaskId(t.id)}
                          style={{ flex: 1, textAlign: "left", background: "transparent", border: 0, color: "inherit", cursor: "pointer" }}
                        >
                          <span style={{ fontSize: 11, color: "var(--muted)", marginRight: 8 }}>{t.code}</span>
                          <span className={t.status === "done" ? "proto-done" : ""} style={{ fontSize: 13, fontWeight: 600 }}>
                            {t.title}
                          </span>
                          {t.agentAlert && t.status !== "done" && (
                            <span
                              className={t.agentAlert.severity === "critical" ? "proto-tag proto-tag-critical" : "proto-tag proto-tag-warning"}
                              style={{ marginLeft: 8 }}
                            >
                              ⚡ {t.agentAlert.severity === "critical" ? "Risco no ar" : "Alerta no ar"}
                            </span>
                          )}
                        </button>
                        <span className="proto-tag">{c.name}</span>
                        <span style={{ fontSize: 12, color: "var(--muted)" }}>{t.due}</span>
                      </div>
                    );
                  })}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const val = (quickByStatus[st.id] ?? "").trim();
                      if (!val) return;
                      props.onCreateTask({
                        title: val,
                        clientId: selectedClientId === "all" ? "c1" : selectedClientId,
                        status: st.id as TaskStatus,
                        priority: "normal",
                        due: "Hoje",
                      });
                      setQuickByStatus((prev) => ({ ...prev, [st.id]: "" }));
                    }}
                    style={{ padding: "8px 14px", background: "var(--bg)" }}
                  >
                    <input
                      className="proto-input"
                      style={{ width: "100%", border: 0, background: "transparent" }}
                      placeholder={`+ Adicionar tarefa em ${st.label} e teclar Enter...`}
                      value={quickByStatus[st.id] ?? ""}
                      onChange={(e) => setQuickByStatus((prev) => ({ ...prev, [st.id]: e.target.value }))}
                    />
                  </form>
                </section>
              );
            })}
          </div>
        )}
      </main>

      {drawerTask && drawerClient && (
        <div className="proto-drawer-backdrop" onClick={() => setDrawerTaskId(null)}>
          <div className="proto-drawer" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 14, paddingBottom: 10, borderBottom: "1px solid var(--border)" }}>
              <strong style={{ fontSize: 12, color: "var(--muted)" }}>DETALHE DA TAREFA</strong>
              <button type="button" className="proto-btn" onClick={() => setDrawerTaskId(null)}>Fechar ✕</button>
            </div>
            <TaskDetailPanel task={drawerTask} client={drawerClient} props={props} />
          </div>
        </div>
      )}
    </div>
  );
}
