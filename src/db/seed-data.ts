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
  dueInDays?: number;
  subtasks?: { label: string; done?: boolean; source?: "manual" | "agent" }[];
};

export type SeedClient = Omit<typeof clients.$inferInsert, "id" | "createdAt" | "updatedAt"> & { tasks: SeedTask[] };

export const SEED: SeedClient[] = [
  {
    name: "Padaria Aurora (demo)",
    slug: "demo-padaria-aurora",
    channel: "meta_ads",
    healthStatus: "ok",
    slaTargetMinutes: 240,
    tasks: [
      {
        title: "Subir criativos da campanha de Natal",
        description: "Três variações de carrossel com o cardápio de fim de ano.",
        status: "in_progress",
        priority: "high",
        dueInDays: 2,
        subtasks: [
          { label: "Aprovar textos com o cliente", done: true },
          { label: "Exportar artes em 1080x1350" },
          { label: "Conferir pixel na página de encomendas", source: "agent" },
        ],
      },
      { title: "Relatório semanal de resultados", status: "todo", priority: "normal", dueInDays: 5 },
      { title: "Revisar público de remarketing", status: "done", priority: "low" },
    ],
  },
  {
    name: "Clínica Horizonte (demo)",
    slug: "demo-clinica-horizonte",
    channel: "google_ads",
    healthStatus: "warning",
    slaTargetMinutes: 120,
    tasks: [
      {
        title: "Ajustar lances das campanhas de pesquisa",
        description: "O custo por lead subiu nas últimas duas semanas.",
        status: "review",
        priority: "urgent",
        dueInDays: 1,
        subtasks: [
          { label: "Listar termos com custo acima da meta", done: true, source: "agent" },
          { label: "Negativar termos irrelevantes" },
        ],
      },
      { title: "Criar landing page de check-up", status: "todo", priority: "high", dueInDays: 7 },
    ],
  },
  {
    name: "Loja Vento Sul (demo)",
    slug: "demo-loja-vento-sul",
    channel: "both",
    healthStatus: "critical",
    slaTargetMinutes: 60,
    tasks: [
      {
        title: "Recarregar saldo da conta de anúncios",
        status: "todo",
        priority: "urgent",
        dueInDays: 0,
        subtasks: [{ label: "Confirmar forma de pagamento com o financeiro" }],
      },
      { title: "Planejar calendário de posts de janeiro", status: "todo", priority: "low", dueInDays: 14 },
      { title: "Conferir estoque antes de escalar a campanha", status: "in_progress", priority: "normal" },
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
