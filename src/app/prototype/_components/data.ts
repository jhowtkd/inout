// THROWAWAY PROTOTYPE DATA — fictional agency accounts, in-memory only (no DB persistence).

export type VariantKey = "A" | "B" | "C";

export interface VariantMeta {
  key: VariantKey;
  name: string;
}

export const PROTOTYPE_VARIANTS: VariantMeta[] = [
  { key: "A", name: "Central de Risco" },
  { key: "B", name: "Matriz por Cliente" },
  { key: "C", name: "Foco Hoje + Copiloto" },
];

export type Severity = "critical" | "warning" | "ok";

export interface ClientAccount {
  id: string;
  name: string;
  channel: string;
  owner: string;
  spendToday: string;
  cpaLive: string;
  health: Severity;
  campaignState: string;
  slaRemaining: string;
}

export interface SuggestedSubtask {
  id: string;
  label: string;
  applied: boolean;
}

export interface TaskSubtask {
  id: string;
  label: string;
  done: boolean;
  fromAgent?: boolean;
}

export interface PrototypeTask {
  id: string;
  clientId: string;
  title: string;
  dueBucket: "agora" | "proximas2h" | "hoje";
  dueLabel: string;
  status: "open" | "done";
  severity: Severity;
  escalated: boolean;
  notifiedChannel: string;
  taskPromise: string;
  liveReality: string;
  diagnosis: string;
  suggestedSubtasks: SuggestedSubtask[];
  subtasks: TaskSubtask[];
}

export interface PrototypeState {
  clients: ClientAccount[];
  tasks: PrototypeTask[];
  activityLog: { time: string; text: string }[];
}

export function createInitialPrototypeState(): PrototypeState {
  return {
    activityLog: [
      { time: "09:12", text: "Agente detectou CPA +48% em Clínica Aurora (Meta Ads) sem ajuste na tarefa." },
      { time: "09:05", text: "Agente avisou no WhatsApp sobre saldo baixo em Café Brasa (Google Ads)." },
      { time: "08:30", text: "Resumo diário enviado para a diretoria: 4 contas monitoradas, 2 em alerta." },
    ],
    clients: [
      {
        id: "c1",
        name: "Clínica Aurora",
        channel: "Meta Ads",
        owner: "Lucas M.",
        spendToday: "R$ 1.840 / R$ 2.000",
        cpaLive: "R$ 62 (meta R$ 42)",
        health: "critical",
        campaignState: "Ativa · 3 conjuntos saturados",
        slaRemaining: "22 min p/ escalar",
      },
      {
        id: "c2",
        name: "Café Brasa",
        channel: "Google Ads",
        owner: "Lucas M.",
        spendToday: "R$ 920 / R$ 1.200",
        cpaLive: "R$ 19 (meta R$ 22)",
        health: "warning",
        campaignState: "Saldo pré-pago acaba às 17h",
        slaRemaining: "1h 15m p/ escalar",
      },
      {
        id: "c3",
        name: "Studio Nômade",
        channel: "Meta + Google",
        owner: "Lucas M.",
        spendToday: "R$ 640 / R$ 1.000",
        cpaLive: "R$ 31 (meta R$ 35)",
        health: "warning",
        campaignState: "Campanha institucional pausada",
        slaRemaining: "2h 40m p/ escalar",
      },
      {
        id: "c4",
        name: "Veloce Fit",
        channel: "Meta Ads",
        owner: "Lucas M.",
        spendToday: "R$ 1.120 / R$ 1.500",
        cpaLive: "R$ 24 (meta R$ 28)",
        health: "ok",
        campaignState: "Saudável · entrega estável",
        slaRemaining: "Dentro do SLA",
      },
    ],
    tasks: [
      {
        id: "t1",
        clientId: "c1",
        title: "Trocar criativos do funil de implantes",
        dueBucket: "agora",
        dueLabel: "Hoje · 11:00",
        status: "open",
        severity: "critical",
        escalated: false,
        notifiedChannel: "App + WhatsApp (09:12)",
        taskPromise: 'Tarefa marcada "Em andamento" há 3 dias, aguardando subida de 4 novos vídeos.',
        liveReality: "Meta Ads mostra frequência 5,8 e CPA em R$ 62 (+48% acima da meta de R$ 42) nas últimas 18h.",
        diagnosis: "Os criativos antigos saturaram antes da troca prometida. Mantendo o ritmo atual, R$ 580 serão desperdiçados hoje.",
        suggestedSubtasks: [
          { id: "st1", label: 'Pausar conjunto "Lookalike 2%" com CPA > R$ 60', applied: false },
          { id: "st2", label: "Subir 2 criativos aprovados da pasta Q4 para conter frequência", applied: false },
        ],
        subtasks: [{ id: "ex1", label: "Baixar vídeos revisados do Drive", done: true }],
      },
      {
        id: "t2",
        clientId: "c2",
        title: "Validar recarga de boleto semanal Google Ads",
        dueBucket: "proximas2h",
        dueLabel: "Hoje · 13:30",
        status: "open",
        severity: "warning",
        escalated: false,
        notifiedChannel: "App + Slack (09:05)",
        taskPromise: "Recarga prevista para sexta-feira, sem alerta de antecipação.",
        liveReality: "Consumo acelerou +34% por campanha de busca institucional; saldo zera hoje às 17h.",
        diagnosis: "Se o boleto não compensar hoje, a conta pausa no horário de pico do e-commerce.",
        suggestedSubtasks: [
          { id: "st3", label: "Acionar financeiro do cliente para PIX emergencial de R$ 1.500", applied: false },
          { id: "st4", label: "Reduzir teto diário da campanha genérica em 20% até compensação", applied: false },
        ],
        subtasks: [],
      },
      {
        id: "t3",
        clientId: "c3",
        title: "Ativar campanha de remarketing lançamento",
        dueBucket: "hoje",
        dueLabel: "Hoje · 16:00",
        status: "open",
        severity: "warning",
        escalated: false,
        notifiedChannel: "App (08:48)",
        taskPromise: 'Tarefa concluída ontem como "Campanha publicada".',
        liveReality: 'No Meta Ads, o conjunto segue em "Rascunho / Pausado" com R$ 0 de gasto há 19h.',
        diagnosis: "Divergência entre status da tarefa (concluída) e veiculação real (pausada).",
        suggestedSubtasks: [
          { id: "st5", label: "Publicar conjunto de remarketing e conferir pixel de checkout", applied: false },
        ],
        subtasks: [{ id: "ex2", label: "Configurar público visitantes 14d", done: true }],
      },
      {
        id: "t4",
        clientId: "c4",
        title: "Revisar relatório semanal de ROAS",
        dueBucket: "hoje",
        dueLabel: "Hoje · 18:00",
        status: "open",
        severity: "ok",
        escalated: false,
        notifiedChannel: "Sem alertas",
        taskPromise: "Entrega de resumo executivo às 18h.",
        liveReality: "Campanhas rodando dentro da meta (CPA R$ 24, ROAS 4,6x).",
        diagnosis: "Nenhuma anomalia detectada. Agente já pré-preencheu métricas da semana.",
        suggestedSubtasks: [],
        subtasks: [{ id: "ex3", label: "Conferir atribuição 7d clique", done: false }],
      },
    ],
  };
}
