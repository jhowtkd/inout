// Development-only seed: fictitious clients and tasks so the work area has something to show.
// Idempotent: a client that already exists (same slug) is left alone, with its tasks; running twice adds nothing.
// Every name here is invented; never put real client data in this file (the repository is public).
import { createDb } from "./client";
import { clients, subtasks, tasks } from "./schema";

type SeedTask = {
  title: string;
  description?: string;
  status: (typeof tasks.$inferInsert)["status"];
  priority: (typeof tasks.$inferInsert)["priority"];
  dueInDays?: number;
  subtasks?: { label: string; done?: boolean; source?: "manual" | "agent" }[];
};

type SeedClient = Omit<typeof clients.$inferInsert, "id" | "createdAt" | "updatedAt"> & { tasks: SeedTask[] };

const SEED: SeedClient[] = [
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

const DAY_MS = 24 * 60 * 60 * 1000;

if (process.env.NODE_ENV === "production") {
  console.error("db:seed is for development only and refuses to run with NODE_ENV=production");
  process.exit(1);
}

const { db, pool } = createDb();
try {
  const created = await db.transaction(async (tx) => {
    const names: string[] = [];
    for (const { tasks: seedTasks, ...client } of SEED) {
      const [inserted] = await tx
        .insert(clients)
        .values(client)
        .onConflictDoNothing({ target: clients.slug })
        .returning({ id: clients.id });
      if (!inserted) continue;
      names.push(client.name);

      for (const [index, task] of seedTasks.entries()) {
        const [row] = await tx
          .insert(tasks)
          .values({
            clientId: inserted.id,
            title: task.title,
            description: task.description ?? null,
            status: task.status,
            priority: task.priority,
            dueAt: task.dueInDays === undefined ? null : new Date(Date.now() + task.dueInDays * DAY_MS),
            position: index,
          })
          .returning({ id: tasks.id });
        if (task.subtasks?.length) {
          await tx.insert(subtasks).values(
            task.subtasks.map((subtask, position) => ({
              taskId: row.id,
              label: subtask.label,
              done: subtask.done ?? false,
              source: subtask.source ?? "manual",
              position,
            })),
          );
        }
      }
    }
    return names;
  });
  console.log(
    created.length > 0
      ? `seed applied: ${created.length} demo clients created (${created.join(", ")})`
      : "seed already applied: demo clients exist, nothing to do",
  );
} finally {
  await pool.end();
}
