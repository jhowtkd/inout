// Fictitious development data for db:seed, in its own module so the position numbering can be tested
// without running the seed. Every name here is invented; never put real client data in this file
// (the repository is public).
import { TASK_PRIORITIES, TASK_STATUSES } from "@/data/enums";
import { clients } from "./schema";

export type SeedStatus = (typeof TASK_STATUSES)[number];
export type SeedPriority = (typeof TASK_PRIORITIES)[number];

export type SeedTask = {
  title: string;
  description?: string;
  status: SeedStatus;
  priority: SeedPriority;
  /** Activity type by name (must exist in the catalogue); omitted means no type. */
  activityType?: string;
  dueInDays?: number;
  copyUrl?: string;
  kvUrl?: string;
  creativeUrl?: string;
  landingPageUrl?: string;
  children?: SeedTask[];
};

export type SeedClient = Omit<typeof clients.$inferInsert, "id" | "createdAt" | "updatedAt"> & {
  workstreams: string[];
  tasks: (SeedTask & { workstream?: string })[];
};

export const SEED: SeedClient[] = [
  {
    name: "Padaria Aurora (demo)",
    slug: "demo-padaria-aurora",
    channel: "meta_ads",
    healthStatus: "ok",
    slaTargetMinutes: 240,
    workstreams: ["Varejo", "Encomendas"],
    tasks: [
      {
        title: "Campanha de Natal",
        description: "Guarda-chuva da campanha de fim de ano: criativo e landing page.",
        status: "not_started",
        priority: "high",
        activityType: "Tarefa Guarda-chuva",
        workstream: "Varejo",
        children: [
          {
            title: "Criativo da campanha",
            status: "in_progress",
            priority: "high",
            activityType: "Design",
            creativeUrl: "https://exemplo.test/criativo-natal",
            children: [
              {
                title: "Copy do carrossel",
                status: "client_review",
                priority: "normal",
                activityType: "Copy",
                copyUrl: "https://exemplo.test/copy-natal",
              },
              { title: "Arte do carrossel", status: "internal_review", priority: "normal", activityType: "Design" },
            ],
          },
          {
            title: "Landing page de encomendas",
            status: "todo",
            priority: "normal",
            activityType: "Landing page",
            landingPageUrl: "https://exemplo.test/lp-natal",
            children: [{ title: "Implementação da página", status: "not_started", priority: "normal" }],
          },
        ],
      },
      {
        title: "Subir criativos da campanha de Natal",
        description: "Três variações de carrossel com o cardápio de fim de ano.",
        status: "awaiting_client",
        priority: "high",
        activityType: "Tráfego pago",
        workstream: "Varejo",
        dueInDays: 2,
        kvUrl: "https://exemplo.test/kv-natal",
      },
      {
        title: "Relatório semanal de resultados",
        status: "briefing",
        priority: "normal",
        workstream: "Encomendas",
        dueInDays: 5,
      },
      { title: "Revisar público de remarketing", status: "done", priority: "low", activityType: "Revisão campanha" },
    ],
  },
  {
    name: "Clínica Horizonte (demo)",
    slug: "demo-clinica-horizonte",
    channel: "google_ads",
    healthStatus: "warning",
    slaTargetMinutes: 120,
    workstreams: ["Captação"],
    tasks: [
      {
        title: "Ajustar lances das campanhas de pesquisa",
        description: "O custo por lead subiu nas últimas duas semanas.",
        status: "internal_review",
        priority: "urgent",
        activityType: "Tráfego pago",
        workstream: "Captação",
        dueInDays: 1,
      },
      {
        title: "Criar landing page de check-up",
        status: "todo",
        priority: "high",
        activityType: "Landing page",
        workstream: "Captação",
        dueInDays: 7,
      },
      { title: "Planejar verba do próximo trimestre", status: "not_started", priority: "normal", activityType: "Planejamento" },
    ],
  },
  {
    name: "Loja Vento Sul (demo)",
    slug: "demo-loja-vento-sul",
    channel: "both",
    healthStatus: "critical",
    slaTargetMinutes: 60,
    workstreams: ["E-commerce"],
    tasks: [
      {
        title: "Recarregar saldo da conta de anúncios",
        status: "in_progress",
        priority: "urgent",
        activityType: "Pagamento Mídia/NF",
        workstream: "E-commerce",
        dueInDays: 0,
      },
      {
        title: "Planejar calendário de posts de janeiro",
        status: "client_review",
        priority: "low",
        activityType: "Cronograma Social Media",
        workstream: "E-commerce",
        dueInDays: 14,
      },
      { title: "Conferir estoque antes de escalar a campanha", status: "briefing", priority: "normal" },
    ],
  },
];

/**
 * Positions for tasks created in order: each status group is numbered 0, 1, 2... in creation order, so the
 * list (ordered by status, then position) shows seed tasks in the order they were written, not per client.
 */
export function assignStatusPositions(statuses: readonly SeedStatus[]): number[] {
  const next = new Map<SeedStatus, number>();
  return statuses.map((status) => {
    const position = next.get(status) ?? 0;
    next.set(status, position + 1);
    return position;
  });
}
