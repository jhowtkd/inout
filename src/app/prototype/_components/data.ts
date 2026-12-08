// THROWAWAY PROTOTYPE DATA (Astryx V2 + V3 Combined)
// Fictional agency accounts, tasks, alerts, and companion chat in memory only (no DB persistence).

export type TaskStatus = "in_progress" | "todo" | "review" | "done";
export type TaskPriority = "urgent" | "high" | "normal" | "low";
export type Severity = "critical" | "warning" | "ok";

export const TASK_STATUSES: { id: TaskStatus; label: string }[] = [
  { id: "in_progress", label: "Em andamento" },
  { id: "todo", label: "A fazer" },
  { id: "review", label: "Em revisão" },
  { id: "done", label: "Concluído" },
];

export const TASK_PRIORITIES: { id: TaskPriority; label: string }[] = [
  { id: "urgent", label: "Urgente" },
  { id: "high", label: "Alta" },
  { id: "normal", label: "Normal" },
  { id: "low", label: "Baixa" },
];

export interface ClientAccount {
  id: string;
  name: string;
  channel: string;
  spendToday: string;
  cpaLive: string;
  health: Severity;
  campaignState: string;
  slaRemaining: string;
}

export interface AgentAlert {
  severity: "critical" | "warning";
  headline: string;
  notified: string;
  escalated: boolean;
  liveCheck: string;
  diagnosis: string;
  suggestedSubtasks: { id: string; label: string; applied: boolean }[];
}

export interface PrototypeTask {
  id: string;
  code: string;
  clientId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee: { initials: string; name: string };
  due: string;
  subtasks: { id: string; label: string; done: boolean; fromAgent?: boolean }[];
  agentAlert: AgentAlert | null;
}

export interface CompanionMessage {
  id: string;
  sender: "assistant" | "user";
  text: string;
  time: string;
}

export interface ActivityEntry {
  id: string;
  time: string;
  text: string;
}

export interface PrototypeState {
  clients: ClientAccount[];
  tasks: PrototypeTask[];
  companionMessages: CompanionMessage[];
  activityLog: ActivityEntry[];
}

export function createInitialPrototypeState(): PrototypeState {
  return {
    clients: [
      {
        id: "c1",
        name: "Clínica Aurora",
        channel: "Meta Ads",
        spendToday: "R$ 1.840 / R$ 2.000",
        cpaLive: "R$ 62 (meta R$ 42)",
        health: "critical",
        campaignState: "3 conjuntos saturados",
        slaRemaining: "22 min p/ escalar",
      },
      {
        id: "c2",
        name: "Café Brasa",
        channel: "Google Ads",
        spendToday: "R$ 920 / R$ 1.200",
        cpaLive: "R$ 19 (meta R$ 22)",
        health: "warning",
        campaignState: "Saldo acaba às 17h",
        slaRemaining: "1h 15m p/ escalar",
      },
      {
        id: "c3",
        name: "Studio Nômade",
        channel: "Meta + Google",
        spendToday: "R$ 640 / R$ 1.000",
        cpaLive: "R$ 31 (meta R$ 35)",
        health: "warning",
        campaignState: "Remarketing pausado",
        slaRemaining: "2h 40m p/ escalar",
      },
      {
        id: "c4",
        name: "Veloce Fit",
        channel: "Meta Ads",
        spendToday: "R$ 1.120 / R$ 1.500",
        cpaLive: "R$ 24 (meta R$ 28)",
        health: "ok",
        campaignState: "Entrega estável · ROAS 4,6x",
        slaRemaining: "Dentro do SLA",
      },
    ],
    tasks: [
      {
        id: "t1",
        code: "IN-104",
        clientId: "c1",
        title: "Trocar criativos do funil de implantes",
        description: "Subir 4 novos vídeos aprovados na pasta Q4 e pausar anúncios com frequência acima de 4,5.",
        status: "in_progress",
        priority: "urgent",
        assignee: { initials: "LM", name: "Lucas M." },
        due: "Hoje · 11:00",
        subtasks: [
          { id: "s1", label: "Baixar vídeos revisados do Drive", done: true },
          { id: "s2", label: "Configurar UTM da campanha de implantes", done: false },
        ],
        agentAlert: {
          severity: "critical",
          headline: "CPA +48% acima da meta no Meta Ads",
          notified: "App + WhatsApp (09:12)",
          escalated: false,
          liveCheck:
            "Frequência bateu 5,8 e CPA subiu para R$ 62 (meta R$ 42) nas últimas 18h enquanto a tarefa segue aberta há 3 dias.",
          diagnosis:
            "Criativos saturaram antes da troca prevista. Mantendo o ritmo atual, R$ 580 serão desperdiçados hoje.",
          suggestedSubtasks: [
            { id: "sg1", label: 'Pausar conjunto "Lookalike 2%" com CPA > R$ 60', applied: false },
            { id: "sg2", label: "Subir 2 vídeos aprovados da pasta Q4 imediatamente", applied: false },
          ],
        },
      },
      {
        id: "t2",
        code: "IN-108",
        clientId: "c2",
        title: "Validar recarga de boleto semanal Google Ads",
        description: "Confirmar compensação do boleto semanal junto ao financeiro para manter campanhas de busca ativas.",
        status: "todo",
        priority: "high",
        assignee: { initials: "LM", name: "Lucas M." },
        due: "Hoje · 13:30",
        subtasks: [],
        agentAlert: {
          severity: "warning",
          headline: "Saldo pré-pago zera hoje às 17h",
          notified: "App + Slack (09:05)",
          escalated: false,
          liveCheck: "Gasto acelerou +34% na campanha institucional; saldo atual não segura até sexta.",
          diagnosis: "Sem PIX emergencial ou redução de teto hoje, a conta pausa no horário de pico.",
          suggestedSubtasks: [
            { id: "sg3", label: "Pedir PIX emergencial de R$ 1.500 ao financeiro", applied: false },
            { id: "sg4", label: "Reduzir orçamento diário genérico em 20% até compensar", applied: false },
          ],
        },
      },
      {
        id: "t3",
        code: "IN-112",
        clientId: "c3",
        title: "Ativar campanha de remarketing lançamento",
        description: "Publicar conjunto de visitantes 14d e validar disparo do evento InitiateCheckout.",
        status: "review",
        priority: "high",
        assignee: { initials: "LM", name: "Lucas M." },
        due: "Hoje · 16:00",
        subtasks: [{ id: "s3", label: "Configurar público visitantes 14d", done: true }],
        agentAlert: {
          severity: "warning",
          headline: "Tarefa em revisão, mas conjunto está pausado no ar",
          notified: "App (08:48)",
          escalated: false,
          liveCheck: "No Meta Ads o conjunto segue em Rascunho/Pausado com R$ 0 de gasto há 19h.",
          diagnosis: "Divergência entre andamento da tarefa e veiculação real na conta.",
          suggestedSubtasks: [
            { id: "sg5", label: "Publicar conjunto de remarketing e checar pixel de checkout", applied: false },
          ],
        },
      },
      {
        id: "t4",
        code: "IN-115",
        clientId: "c4",
        title: "Revisar relatório semanal de ROAS e CPA",
        description: "Consolidar aprendizados da semana e enviar resumo de sexta para o cliente.",
        status: "todo",
        priority: "normal",
        assignee: { initials: "LM", name: "Lucas M." },
        due: "Hoje · 18:00",
        subtasks: [{ id: "s4", label: "Conferir atribuição 7d clique", done: false }],
        agentAlert: null,
      },
      {
        id: "t5",
        code: "IN-119",
        clientId: "c1",
        title: "Ajustar palavras-chave negativas de implante gratuito",
        description: "Limpar termos desqualificados nos últimos 7 dias na campanha de pesquisa.",
        status: "todo",
        priority: "normal",
        assignee: { initials: "LM", name: "Lucas M." },
        due: "Amanhã",
        subtasks: [],
        agentAlert: null,
      },
      {
        id: "t6",
        code: "IN-121",
        clientId: "c4",
        title: "Subir teste A/B de oferta frete grátis",
        description: "Testar variação de headline com frete grátis acima de R$ 199 no conjunto aberto.",
        status: "in_progress",
        priority: "normal",
        assignee: { initials: "LM", name: "Lucas M." },
        due: "Amanhã",
        subtasks: [
          { id: "s5", label: "Duplicar conjunto vencedor", done: true },
          { id: "s6", label: "Trocar copy principal e CTA", done: false },
        ],
        agentAlert: null,
      },
      {
        id: "t7",
        code: "IN-101",
        clientId: "c2",
        title: "Conferir tag de conversão compra aprovada",
        description: "Validar disparo via Tag Manager após atualização do checkout.",
        status: "done",
        priority: "high",
        assignee: { initials: "LM", name: "Lucas M." },
        due: "Ontem",
        subtasks: [{ id: "s7", label: "Testar compra real no Preview GTM", done: true }],
        agentAlert: null,
      },
      {
        id: "t8",
        code: "IN-099",
        clientId: "c3",
        title: "Planejar divisão de verba do mês",
        description: "Alocar 65% aquisição, 25% remarketing e 10% testes de criativo.",
        status: "done",
        priority: "low",
        assignee: { initials: "LM", name: "Lucas M." },
        due: "Seg",
        subtasks: [],
        agentAlert: null,
      },
    ],
    companionMessages: [
      {
        id: "cm1",
        sender: "assistant",
        time: "09:12",
        text: "Bom dia, Lucas! Cruzei suas 8 tarefas com Meta Ads e Google Ads. Clínica Aurora está com CPA +48% e Café Brasa zera saldo às 17h. Quer criar as subtarefas sugeridas acima ou priorizar o dia?",
      },
    ],
    activityLog: [
      { id: "al1", time: "09:12", text: "Agente detectou CPA +48% em Clínica Aurora (Meta Ads) e avisou no WhatsApp." },
      { id: "al2", time: "09:05", text: "Agente sinalizou saldo acabando às 17h em Café Brasa (Google Ads)." },
      { id: "al3", time: "08:48", text: "Divergência encontrada: remarketing do Studio Nômade pausado no ar." },
      { id: "al4", time: "08:30", text: "Resumo matinal enviado para a diretoria (4 contas ativas)." },
    ],
  };
}
