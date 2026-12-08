"use client";

import { useState } from "react";
import type { VariantProps } from "./VariantA";

export function VariantB(props: VariantProps) {
  const { state } = props;
  const [expandedClientId, setExpandedClientId] = useState<string | null>(state.clients[0]?.id ?? "c1");

  return (
    <div className="proto-container" style={{ display: "grid", gap: 16 }}>
      <header className="proto-card">
        <div className="proto-header" style={{ marginBottom: 12 }}>
          <div>
            <h1 className="proto-title">Inout · Carteira de Clientes ao Vivo</h1>
            <p className="proto-sub">Variante B (Matriz por Cliente) · pulso das contas no topo e tarefas agrupadas por cliente</p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="proto-btn" onClick={props.onToggleDirector}>
              {props.showDirector ? "Ocultar Diretoria" : "Resumo Diretoria"}
            </button>
            <button type="button" className="proto-btn" onClick={props.onReset}>
              Reiniciar
            </button>
          </div>
        </div>

        <div className="proto-grid-4">
          {state.clients.map((c) => {
            const t = state.tasks.find((x) => x.clientId === c.id)!;
            const active = expandedClientId === c.id;
            return (
              <button
                key={c.id}
                type="button"
                className="proto-card"
                style={{
                  textAlign: "left",
                  cursor: "pointer",
                  borderColor: active ? "var(--primary)" : "var(--border)",
                  background: active ? "var(--sidebar)" : "var(--card)",
                }}
                onClick={() => setExpandedClientId(c.id)}
              >
                <div style={{ fontSize: 13, fontWeight: 700 }}>{c.name}</div>
                <div className="proto-sub">{c.channel}</div>
                <div style={{ fontSize: 12, marginTop: 6 }}>{t.status === "done" ? "Resolvido" : c.cpaLive}</div>
              </button>
            );
          })}
        </div>
      </header>

      <section className="proto-card" style={{ padding: 0, overflow: "hidden" }}>
        {state.clients.map((c) => {
          const t = state.tasks.find((x) => x.clientId === c.id)!;
          const open = expandedClientId === c.id;
          return (
            <div key={c.id} style={{ padding: 16, borderBottom: "1px solid var(--border)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <strong style={{ fontSize: 14 }}>{c.name}</strong>{" "}
                  <span className="proto-sub">({c.channel} · {c.spendToday})</span>
                  <div className={t.status === "done" ? "proto-done" : ""} style={{ fontSize: 13, marginTop: 4 }}>
                    {t.title} — <span className="proto-sub">{c.campaignState}</span>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  {t.escalated && <span className="proto-tag proto-tag-critical">Escalonado</span>}
                  <button
                    type="button"
                    className="proto-btn"
                    onClick={() => setExpandedClientId(open ? null : c.id)}
                  >
                    {open ? "Fechar" : "Inspecionar"}
                  </button>
                </div>
              </div>

              {open && (
                <div className="proto-grid-2" style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
                  <div style={{ display: "grid", gap: 8 }}>
                    <strong style={{ fontSize: 12, color: "var(--primary)" }}>Análise do Agente Pessoal</strong>
                    <div className="proto-sub"><strong>No ar:</strong> {t.liveReality}</div>
                    <div className="proto-sub"><strong>Diagnóstico:</strong> {t.diagnosis}</div>
                    {t.suggestedSubtasks.map((s) => (
                      <div key={s.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12 }}>
                        <span>{s.label}</span>
                        {s.applied ? (
                          <span className="proto-tag proto-tag-ok">Na tarefa</span>
                        ) : (
                          <button
                            type="button"
                            className="proto-btn proto-btn-primary"
                            onClick={() => props.onApplySuggestion(t.id, s.id)}
                          >
                            Criar subtarefa
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="proto-card" style={{ display: "grid", gap: 8 }}>
                    <strong style={{ fontSize: 12 }}>Checklist e ações</strong>
                    {t.subtasks.map((sub) => (
                      <label key={sub.id} style={{ display: "flex", gap: 8, fontSize: 12 }}>
                        <input
                          type="checkbox"
                          checked={sub.done}
                          onChange={() => props.onToggleSubtask(t.id, sub.id)}
                        />
                        <span className={sub.done ? "proto-done" : ""}>{sub.label}</span>
                      </label>
                    ))}
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingTop: 8 }}>
                      <button type="button" className="proto-btn proto-btn-primary" onClick={() => props.onToggleTaskDone(t.id)}>
                        {t.status === "done" ? "Reabrir" : "Concluir"}
                      </button>
                      <button type="button" className="proto-btn" onClick={() => props.onNotify(t.id, "Slack")}>
                        Slack
                      </button>
                      <button type="button" className="proto-btn proto-btn-danger" onClick={() => props.onToggleEscalate(t.id)}>
                        {t.escalated ? "Desescalar" : "Escalar"}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
