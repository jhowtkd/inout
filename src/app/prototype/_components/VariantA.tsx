"use client";

import { useState } from "react";
import type { ClientAccount, PrototypeState, PrototypeTask, Severity } from "./data";

export interface VariantProps {
  state: PrototypeState;
  showDirector: boolean;
  onToggleDirector: () => void;
  onReset: () => void;
  onApplySuggestion: (taskId: string, suggestionId: string) => void;
  onApplyAllSuggestions: (taskId: string) => void;
  onToggleSubtask: (taskId: string, subtaskId: string) => void;
  onToggleTaskDone: (taskId: string) => void;
  onToggleEscalate: (taskId: string) => void;
  onNotify: (taskId: string, channel: string) => void;
}

function severityLabel(sev: Severity, done: boolean) {
  if (done) return { text: "● Resolvido", cls: "proto-tag proto-tag-ok" };
  if (sev === "critical") return { text: "● Crítico", cls: "proto-tag proto-tag-critical" };
  if (sev === "warning") return { text: "● Alerta", cls: "proto-tag proto-tag-warning" };
  return { text: "● Em dia", cls: "proto-tag proto-tag-ok" };
}

function DirectorSummary({
  clients,
  tasks,
  onClose,
}: {
  clients: ClientAccount[];
  tasks: PrototypeTask[];
  onClose: () => void;
}) {
  const active = tasks.filter((t) => t.status !== "done");
  const critical = active.filter((t) => t.severity === "critical").length;
  const warning = active.filter((t) => t.severity === "warning").length;
  const escalated = active.filter((t) => t.escalated).length;
  const done = tasks.filter((t) => t.status === "done").length;

  return (
    <section className="proto-card" style={{ marginBottom: 16 }}>
      <div className="proto-header" style={{ marginBottom: 12, paddingBottom: 10 }}>
        <div>
          <h2 className="proto-title">Resumo Executivo · Diretoria</h2>
          <p className="proto-sub">Saúde da carteira de mídia paga e SLAs de escalonamento</p>
        </div>
        <button type="button" className="proto-btn" onClick={onClose}>
          Voltar para Gestor
        </button>
      </div>
      <div className="proto-grid-4" style={{ marginBottom: 12 }}>
        <div className="proto-card">
          <div className="proto-sub">Críticas</div>
          <strong style={{ fontSize: 20, color: "var(--error)" }}>{critical}</strong>
        </div>
        <div className="proto-card">
          <div className="proto-sub">Alertas</div>
          <strong style={{ fontSize: 20, color: "var(--warning)" }}>{warning}</strong>
        </div>
        <div className="proto-card">
          <div className="proto-sub">Escalonados</div>
          <strong style={{ fontSize: 20, color: "var(--primary)" }}>{escalated}</strong>
        </div>
        <div className="proto-card">
          <div className="proto-sub">Resolvidos hoje</div>
          <strong style={{ fontSize: 20, color: "var(--success)" }}>{done}</strong>
        </div>
      </div>
      <table className="proto-table">
        <thead>
          <tr>
            <th>Cliente</th>
            <th>No ar</th>
            <th>CPA ao vivo</th>
            <th>SLA</th>
          </tr>
        </thead>
        <tbody>
          {clients.map((c) => {
            const t = tasks.find((x) => x.clientId === c.id);
            return (
              <tr key={c.id}>
                <td><strong>{c.name}</strong></td>
                <td>{c.channel} · {c.campaignState}</td>
                <td>{c.cpaLive}</td>
                <td>{t?.escalated ? <strong style={{ color: "var(--error)" }}>Escalonado</strong> : c.slaRemaining}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export function VariantA(props: VariantProps) {
  const { state } = props;
  const [selectedId, setSelectedId] = useState(state.tasks[0]?.id ?? "t1");
  const [filter, setFilter] = useState<"all" | Severity>("all");

  const filtered = state.tasks.filter((t) => {
    if (filter === "all") return true;
    if (filter === "ok") return t.status === "done" || t.severity === "ok";
    return t.status !== "done" && t.severity === filter;
  });

  const selected = state.tasks.find((t) => t.id === selectedId) ?? state.tasks[0];
  const client = state.clients.find((c) => c.id === selected.clientId) ?? state.clients[0];
  const badge = severityLabel(selected.severity, selected.status === "done");

  return (
    <div className="proto-container">
      <header className="proto-header">
        <div>
          <h1 className="proto-title">Inout · Central de Risco do Agente</h1>
          <p className="proto-sub">Variante A (Triage Split-Pane) · fila priorizada pelo que pode quebrar primeiro no ar</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="proto-btn" onClick={props.onToggleDirector}>
            {props.showDirector ? "Fechar Diretoria" : "Resumo Diretoria"}
          </button>
          <button type="button" className="proto-btn" onClick={props.onReset}>
            Reiniciar
          </button>
        </div>
      </header>

      {props.showDirector && (
        <DirectorSummary clients={state.clients} tasks={state.tasks} onClose={props.onToggleDirector} />
      )}

      <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
        {(["all", "critical", "warning", "ok"] as const).map((k) => (
          <button
            key={k}
            type="button"
            className={filter === k ? "proto-btn proto-btn-primary" : "proto-btn"}
            onClick={() => setFilter(k)}
          >
            {k === "all" ? "Todas" : k === "critical" ? "Crítico" : k === "warning" ? "Alerta" : "Em dia / Resolvidas"}
          </button>
        ))}
      </div>

      <div className="proto-grid-split">
        <aside className="proto-card" style={{ padding: 0, overflow: "hidden" }}>
          {filtered.map((t) => {
            const c = state.clients.find((x) => x.id === t.clientId)!;
            const b = severityLabel(t.severity, t.status === "done");
            return (
              <button
                key={t.id}
                type="button"
                className="proto-list-btn"
                data-active={t.id === selected.id}
                onClick={() => setSelectedId(t.id)}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 4 }}>
                  <span className="proto-sub">{c.name} · {c.channel}</span>
                  <span className={b.cls}>{b.text}</span>
                </div>
                <div className={t.status === "done" ? "proto-done" : ""} style={{ fontSize: 13, fontWeight: 600 }}>
                  {t.title}
                </div>
                <div className="proto-sub" style={{ marginTop: 6 }}>
                  {t.dueLabel} · {t.escalated ? "Escalonado" : c.slaRemaining}
                </div>
              </button>
            );
          })}
        </aside>

        <main className="proto-card" style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "start" }}>
            <div>
              <div className="proto-sub">{client.name} · {client.channel} · {selected.notifiedChannel}</div>
              <h2 className={selected.status === "done" ? "proto-title proto-done" : "proto-title"}>{selected.title}</h2>
            </div>
            <span className={badge.cls}>{badge.text}</span>
          </div>

          <div className="proto-grid-2">
            <div className="proto-card">
              <div className="proto-sub"><strong>Combinado na tarefa</strong></div>
              <p style={{ fontSize: 12, margin: "6px 0 0" }}>{selected.taskPromise}</p>
            </div>
            <div className="proto-card">
              <div className="proto-sub" style={{ color: "var(--primary)" }}><strong>Lido ao vivo ({client.channel})</strong></div>
              <p style={{ fontSize: 12, margin: "6px 0 0" }}>{selected.liveReality}</p>
              <div className="proto-sub" style={{ marginTop: 8 }}>{client.spendToday} · {client.cpaLive}</div>
            </div>
          </div>

          <div className="proto-card" style={{ background: "var(--sidebar)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <strong style={{ fontSize: 12 }}>Diagnóstico do Agente Pessoal</strong>
              {selected.suggestedSubtasks.some((s) => !s.applied) && (
                <button
                  type="button"
                  className="proto-btn proto-btn-primary"
                  onClick={() => props.onApplyAllSuggestions(selected.id)}
                >
                  Aceitar plano do agente
                </button>
              )}
            </div>
            <p className="proto-sub" style={{ marginTop: 6 }}>{selected.diagnosis}</p>
            {selected.suggestedSubtasks.map((s) => (
              <div
                key={s.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                  marginTop: 8,
                  fontSize: 12,
                }}
              >
                <span>{s.label}</span>
                {s.applied ? (
                  <span className="proto-tag proto-tag-ok">Adicionada</span>
                ) : (
                  <button type="button" className="proto-btn" onClick={() => props.onApplySuggestion(selected.id, s.id)}>
                    + Adicionar
                  </button>
                )}
              </div>
            ))}
          </div>

          <div style={{ display: "grid", gap: 6 }}>
            <div className="proto-sub">Checklist ({selected.subtasks.filter((s) => s.done).length}/{selected.subtasks.length})</div>
            {selected.subtasks.map((sub) => (
              <label key={sub.id} style={{ display: "flex", gap: 8, fontSize: 12, alignItems: "center" }}>
                <input
                  type="checkbox"
                  checked={sub.done}
                  onChange={() => props.onToggleSubtask(selected.id, sub.id)}
                />
                <span className={sub.done ? "proto-done" : ""}>{sub.label}</span>
              </label>
            ))}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", paddingTop: 10, borderTop: "1px solid var(--border)" }}>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="proto-btn" onClick={() => props.onNotify(selected.id, "WhatsApp")}>
                Avisar WhatsApp
              </button>
              <button type="button" className="proto-btn proto-btn-danger" onClick={() => props.onToggleEscalate(selected.id)}>
                {selected.escalated ? "Cancelar escalonamento" : "Escalar p/ Diretoria"}
              </button>
            </div>
            <button type="button" className="proto-btn proto-btn-primary" onClick={() => props.onToggleTaskDone(selected.id)}>
              {selected.status === "done" ? "Reabrir tarefa" : "Marcar risco resolvido"}
            </button>
          </div>
        </main>
      </div>
    </div>
  );
}
