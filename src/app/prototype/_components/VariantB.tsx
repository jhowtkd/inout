"use client";

import { useState } from "react";
import type { TaskStatus } from "./data";
import { DirectorSummaryView, TaskDetailPanel, type VariantProps } from "./TaskDetail";

const BOARD_COLUMNS: { id: TaskStatus; label: string }[] = [
  { id: "todo", label: "A fazer" },
  { id: "in_progress", label: "Em andamento" },
  { id: "review", label: "Em revisão" },
  { id: "done", label: "Concluído" },
];

export function VariantB(props: VariantProps) {
  const { state, navView, selectedClientId, searchQuery } = props;
  const [drawerTaskId, setDrawerTaskId] = useState<string | null>(null);
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [quickCol, setQuickCol] = useState<Record<string, string>>({});

  const filtered = state.tasks.filter((t) => {
    if (selectedClientId !== "all" && t.clientId !== selectedClientId) return false;
    if (onlyAlerts && !(t.status !== "done" && t.agentAlert)) return false;
    if (searchQuery.trim() && !`${t.code} ${t.title}`.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    return true;
  });

  const drawerTask = drawerTaskId ? state.tasks.find((t) => t.id === drawerTaskId) ?? null : null;
  const drawerClient = drawerTask ? state.clients.find((c) => c.id === drawerTask.clientId) ?? state.clients[0] : null;

  return (
    <div className="proto-container" style={{ display: "grid", gap: 16 }}>
      <header className="proto-card" style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 17 }}>Inout · Quadro Kanban da Agência</h1>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--muted)" }}>
              Variante B · Mova cartões entre colunas e aceite ações do agente direto no card
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              className="proto-input"
              placeholder="Filtrar quadro..."
              value={searchQuery}
              onChange={(e) => props.onSetSearch(e.target.value)}
            />
            <button
              type="button"
              className={onlyAlerts ? "proto-btn proto-btn-primary" : "proto-btn"}
              onClick={() => setOnlyAlerts((v) => !v)}
            >
              ⚡ Só alertas
            </button>
            <button
              type="button"
              className="proto-btn"
              onClick={() => props.onSetNavView(navView === "director" ? "tasks" : "director")}
            >
              {navView === "director" ? "Voltar ao Quadro" : "Resumo Diretoria"}
            </button>
            <button type="button" className="proto-btn" onClick={props.onReset}>Reiniciar</button>
          </div>
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            className={selectedClientId === "all" ? "proto-btn proto-btn-primary" : "proto-btn"}
            onClick={() => props.onSetClient("all")}
          >
            Todos os clientes
          </button>
          {state.clients.map((c) => (
            <button
              key={c.id}
              type="button"
              className={selectedClientId === c.id ? "proto-btn proto-btn-primary" : "proto-btn"}
              onClick={() => props.onSetClient(c.id)}
            >
              {c.name}
            </button>
          ))}
        </div>
      </header>

      {navView === "director" ? (
        <DirectorSummaryView props={props} />
      ) : (
        <div className="proto-kanban">
          {BOARD_COLUMNS.map((col, idx) => {
            const colTasks = filtered.filter((t) => t.status === col.id);
            return (
              <section key={col.id} className="proto-card" style={{ background: "var(--sidebar)", display: "grid", gap: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontWeight: 700 }}>
                  <span>{col.label}</span>
                  <span>{colTasks.length}</span>
                </div>

                {colTasks.map((t) => {
                  const c = state.clients.find((x) => x.id === t.clientId)!;
                  const pending = t.agentAlert?.suggestedSubtasks.filter((s) => !s.applied).length ?? 0;
                  return (
                    <article key={t.id} className="proto-card" style={{ display: "grid", gap: 8 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}>
                        <span className="proto-tag">{c.name}</span>
                        <span style={{ color: "var(--muted)" }}>{t.code}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDrawerTaskId(t.id)}
                        style={{ textAlign: "left", background: "transparent", border: 0, color: "inherit", cursor: "pointer", padding: 0, fontWeight: 600, fontSize: 13 }}
                        className={t.status === "done" ? "proto-done" : ""}
                      >
                        {t.title}
                      </button>

                      {t.agentAlert && t.status !== "done" && (
                        <div style={{ padding: 8, borderRadius: 8, border: "1px solid var(--border)", background: "var(--bg)", fontSize: 11, display: "grid", gap: 6 }}>
                          <strong style={{ color: t.agentAlert.severity === "critical" ? "var(--error)" : "var(--warning)" }}>
                            ⚡ {t.agentAlert.headline}
                          </strong>
                          {pending > 0 && (
                            <button type="button" className="proto-btn proto-btn-primary" onClick={() => props.onApplyAllSuggestions(t.id)}>
                              +{pending} subtarefa(s) do agente
                            </button>
                          )}
                        </div>
                      )}

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, color: "var(--muted)", paddingTop: 6, borderTop: "1px solid var(--border)" }}>
                        <span>{t.due} · ☑ {t.subtasks.filter((s) => s.done).length}/{t.subtasks.length}</span>
                        <div style={{ display: "flex", gap: 4 }}>
                          {idx > 0 && (
                            <button type="button" className="proto-btn" onClick={() => props.onSetStatus(t.id, BOARD_COLUMNS[idx - 1].id)}>←</button>
                          )}
                          {idx < BOARD_COLUMNS.length - 1 && (
                            <button type="button" className="proto-btn" onClick={() => props.onSetStatus(t.id, BOARD_COLUMNS[idx + 1].id)}>→</button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const val = (quickCol[col.id] ?? "").trim();
                    if (!val) return;
                    props.onCreateTask({
                      title: val,
                      clientId: selectedClientId === "all" ? "c1" : selectedClientId,
                      status: col.id,
                      priority: "normal",
                      due: "Hoje",
                    });
                    setQuickCol((prev) => ({ ...prev, [col.id]: "" }));
                  }}
                >
                  <input
                    className="proto-input"
                    style={{ width: "100%", background: "var(--card)" }}
                    placeholder={`+ Novo cartão em ${col.label}...`}
                    value={quickCol[col.id] ?? ""}
                    onChange={(e) => setQuickCol((prev) => ({ ...prev, [col.id]: e.target.value }))}
                  />
                </form>
              </section>
            );
          })}
        </div>
      )}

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
