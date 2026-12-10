// Development-only seed: fictitious clients and tasks so the work area has something to show.
// Idempotent: a client that already exists (same slug) is left alone, with its tasks; running twice adds nothing.
import { createDb } from "./client";
import { clients, subtasks, tasks } from "./schema";
import { SEED, assignStatusPositions } from "./seed-data";
import { seedAgentData } from "./seed-agent";

const DAY_MS = 24 * 60 * 60 * 1000;

if (process.env.NODE_ENV === "production") {
  console.error("db:seed is for development only and refuses to run with NODE_ENV=production");
  process.exit(1);
}

const { db, pool } = createDb();
try {
  // Positions follow the creation order across clients, one sequence per status group
  const positions = assignStatusPositions(SEED.flatMap((client) => client.tasks.map((task) => task.status)));
  let order = 0;
  const created = await db.transaction(async (tx) => {
    const names: string[] = [];
    for (const { tasks: seedTasks, ...client } of SEED) {
      const [inserted] = await tx
        .insert(clients)
        .values(client)
        .onConflictDoNothing({ target: clients.slug })
        .returning({ id: clients.id });
      if (!inserted) {
        order += seedTasks.length;
        continue;
      }
      names.push(client.name);

      for (const task of seedTasks) {
        const position = positions[order++]!;
        const [row] = await tx
          .insert(tasks)
          .values({
            clientId: inserted.id,
            title: task.title,
            description: task.description ?? null,
            status: task.status,
            priority: task.priority,
            dueAt: task.dueInDays === undefined ? null : new Date(Date.now() + task.dueInDays * DAY_MS),
            position,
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
  const agent = await seedAgentData();
  console.log(
    agent.accounts > 0 || agent.alerts > 0
      ? `agent seed applied: ${agent.accounts} ad accounts, ${agent.alerts} alerts opened`
      : "agent seed already applied: demo ad accounts exist, nothing to do",
  );
} finally {
  await pool.end();
}
