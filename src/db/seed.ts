// Development-only seed: fictitious clients and tasks so the work area has something to show.
// Idempotent: a client that already exists (same slug) is left alone, with its tasks; running twice adds nothing.
import { STATUS_ORDER } from "@/data/transitions";
import { createDb } from "./client";
import { activityTypes, clients, taskEvents, tasks, workstreams } from "./schema";
import { seedAgentData } from "./seed-agent";
import { SEED, assignStatusPositions, type SeedStatus, type SeedTask } from "./seed-data";

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

if (process.env.NODE_ENV === "production") {
  console.error("db:seed is for development only and refuses to run with NODE_ENV=production");
  process.exit(1);
}

type SeedFrontTask = SeedTask & { workstream?: string };

/** Every task in creation order (parents before children), so positions follow the listing. */
function flatten(tasks: SeedFrontTask[]): SeedFrontTask[] {
  return tasks.flatMap((task) => [
    task,
    ...flatten((task.children ?? []).map((child) => ({ ...child, workstream: task.workstream }))),
  ]);
}

/** Coherent history for a seed task: created, then the forward chain that leads to its status. */
function seedEventsFor(
  status: SeedStatus,
  isUmbrella: boolean,
): { kind: "created" | "status_changed"; from: string | null; to: string | null }[] {
  const events: { kind: "created" | "status_changed"; from: string | null; to: string | null }[] = [
    { kind: "created", from: null, to: null },
  ];
  if (isUmbrella) return events;
  const target = STATUS_ORDER.indexOf(status);
  for (let step = 0; step < target; step += 1) {
    events.push({ kind: "status_changed", from: STATUS_ORDER[step]!, to: STATUS_ORDER[step + 1]! });
  }
  return events;
}

const { db, pool } = createDb();
try {
  // Positions follow the creation order across clients, one sequence per status group
  const positions = assignStatusPositions(SEED.flatMap((client) => flatten(client.tasks).map((task) => task.status)));
  let order = 0;
  const created = await db.transaction(async (tx) => {
    const typeByName = new Map((await tx.select().from(activityTypes)).map((type) => [type.name, type]));
    const names: string[] = [];
    for (const { tasks: seedTasks, workstreams: seedFronts, ...client } of SEED) {
      const [inserted] = await tx
        .insert(clients)
        .values(client)
        .onConflictDoNothing({ target: clients.slug })
        .returning({ id: clients.id });
      if (!inserted) {
        order += flatten(seedTasks).length;
        continue;
      }
      names.push(client.name);

      const frontIds = new Map<string, string>();
      for (const [position, name] of seedFronts.entries()) {
        const [front] = await tx
          .insert(workstreams)
          .values({ clientId: inserted.id, name, position })
          .returning({ id: workstreams.id });
        frontIds.set(name, front.id);
      }

      const insertTask = async (task: SeedFrontTask, parentId: string | null): Promise<void> => {
        const position = positions[order++]!;
        const type = task.activityType ? typeByName.get(task.activityType) : undefined;
        if (task.activityType && !type) throw new Error(`seed: unknown activity type "${task.activityType}"`);
        const [row] = await tx
          .insert(tasks)
          .values({
            clientId: inserted.id,
            parentId,
            title: task.title,
            description: task.description ?? null,
            status: task.status,
            priority: task.priority,
            dueAt: task.dueInDays === undefined ? null : new Date(Date.now() + task.dueInDays * DAY_MS),
            activityTypeId: type?.id ?? null,
            workstreamId: task.workstream ? (frontIds.get(task.workstream) ?? null) : null,
            copyUrl: task.copyUrl ?? null,
            kvUrl: task.kvUrl ?? null,
            creativeUrl: task.creativeUrl ?? null,
            landingPageUrl: task.landingPageUrl ?? null,
            position,
          })
          .returning({ id: tasks.id });

        const history = seedEventsFor(task.status, type?.isUmbrella ?? false);
        for (const [index, event] of history.entries()) {
          await tx.insert(taskEvents).values({
            taskId: row.id,
            actorType: "system",
            actorLabel: "seed",
            kind: event.kind,
            from: event.from,
            to: event.to,
            // Oldest first: created, then each step a minute apart
            createdAt: new Date(Date.now() - (history.length - index) * MINUTE_MS),
          });
        }

        for (const child of task.children ?? []) {
          await insertTask({ ...child, workstream: task.workstream }, row.id);
        }
      };
      for (const task of seedTasks) await insertTask(task, null);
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
