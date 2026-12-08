"use client";

import type { VariantProps } from "./VariantA";

const BUCKETS = [
  { key: "agora" as const, label: "Agora · Intervenção imediata" },
  { key: "proximas2h" as const, label: "Próximas 2 horas" },
  { key: "hoje" as const, label: "Restante de hoje" },
];

export function VariantC(props: VariantProps) {
  const { state } = props;
  const alerts = state.tasks.filter((t) => t.status !== "done" && t.severity !== "ok");

  return (
    <div className="proto-container">
      <div className="proto-grid-focus">
        <main style={{ display: "grid", gap: 16 }}>
          <header className="proto-header" style={{ marginBottom: 0 }}>
            <div>
              <h1 className="proto-title">Hoje, sem surpresas no ar</h1>
              <p className="proto-sub">Variante C (Foco Hoje + Copiloto) · execução calma à esquerda, agente vigiando à direita</p>
            </div>
            <button type="button" className="proto-btn" onClick={props.onReset}>
              Reiniciar
            </button>
          </header>

          {BUCKETS.map((bucket) => (
            <section key={bucket.key} style={{ display: "grid", gap: 8 }}>
              <div className="proto-sub" style={{ fontWeight: 700, textTransform: "uppercase" }}>
                {bucket.label}
              </div>
              {state.tasks
                .filter((t) => t.dueBucket === bucket.key)
                .map((t) => {
                  const c = state.clients.find((x) => x.id === t.clientId)!;
                  return (
                    <article key={t.id} className="proto-card" style={{ display: "grid", gap: 8 }}>
                      <label style={{ display: "flex", gap: 10, alignItems: "start", cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={t.status === "done"}
                          onChange={() => props.onToggleTaskDone(t.id)}
                          style={{ marginTop: 3 }}
                        />
                        <div>
                          <div className={t.status === "done" ? "proto-done" : ""} style={{ fontSize: 14, fontWeight: 600 }}>
                            {t.title}
                          </div>
                          <div className="proto-sub">
                            {c.name} · {c.channel} · {c.cpaLive}
                            {t.escalated ? " · ESCALONADO" : ""}
                          </div>
                        </div>
                      </label>
                      {t.subtasks.length > 0 && (
                        <div style={{ paddingLeft: 24, display: "grid", gap: 4 }}>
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
                        </div>
                      )}
                    </article>
                  );
                })}
            </section>
          ))}
        </main>

        <aside className="proto-card" style={{ background: "var(--sidebar)", display: "grid", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <strong style={{ fontSize: 14 }}>Seu Agente Pessoal</strong>
              <div className="proto-sub">{alerts.length} alerta(s) ativo(s) em Meta + Google Ads</div>
            </div>
            <span className="proto-tag proto-tag-ok">● Online</span>
          </div>

          {alerts.map((t) => {
            const c = state.clients.find((x) => x.id === t.clientId)!;
            const pending = t.suggestedSubtasks.filter((s) => !s.applied).length;
            return (
              <div key={t.id} className="proto-card" style={{ display: "grid", gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <strong>{c.name}</strong>
                  <span className="proto-sub">{c.slaRemaining}</span>
                </div>
                <p className="proto-sub" style={{ margin: 0 }}>{t.diagnosis}</p>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {pending > 0 && (
                    <button
                      type="button"
                      className="proto-btn proto-btn-primary"
                      onClick={() => props.onApplyAllSuggestions(t.id)}
                    >
                      Criar {pending} subtarefa(s)
                    </button>
                  )}
                  <button type="button" className="proto-btn" onClick={() => props.onNotify(t.id, "WhatsApp")}>
                    WhatsApp
                  </button>
                  <button type="button" className="proto-btn proto-btn-danger" onClick={() => props.onToggleEscalate(t.id)}>
                    {t.escalated ? "Desescalar" : "Escalar"}
                  </button>
                </div>
              </div>
            );
          })}

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
            <div className="proto-sub" style={{ marginBottom: 6 }}><strong>Eventos recentes</strong></div>
            {state.activityLog.slice(0, 4).map((ev, i) => (
              <div key={i} className="proto-sub" style={{ marginBottom: 4 }}>
                <strong>{ev.time}</strong> {ev.text}
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
