import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { toAgentDayKey } from "@/agent/calendar";
import { getDb, type Database } from "@/db/client";
import { clients, taskEvents, tasks, users } from "@/db/schema";
import { DataError } from "./errors";
import { listTopicTasks, parentTask, topicOfTask } from "./task-counts";
import { writeTaskEvents } from "./task-events";
import { CHASE_CHANNELS, type ChaseChannel, type ChaseStatus, type PriorityViewer, type RegisteredChase } from "./types";
import { parseId } from "./validation";

/** For how long who recorded a chase may undo it. This number is the only place to change it. */
const CHASE_UNDO_WINDOW_MINUTES = 5;
export const CHASE_UNDO_WINDOW_MS = CHASE_UNDO_WINDOW_MINUTES * 60_000;

function parseIds(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length === 0) throw new DataError("invalid_input", `${label}: informe ao menos um.`);
  return [...new Set(value.map((id) => parseId(id, label).toLowerCase()))];
}

function checkNow(now: Date): void {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new DataError("invalid_input", "Data inválida.");
}

/**
 * The latest chase that was not undone, for each value of `key` (the task or its topic). An undo points at the
 * event it cancels, so undoing the later of two chases brings the earlier one back.
 */
async function readChases(db: Pick<Database, "selectDistinctOn">, key: SQL<string>, ids: string[], now: Date): Promise<ChaseStatus[]> {
  const undo = alias(taskEvents, "undo");
  const rows = await db
    .selectDistinctOn([key], {
      key,
      at: taskEvents.createdAt,
      channel: sql<ChaseChannel>`${taskEvents.to} ->> 'channel'`,
      // Flat on purpose: Drizzle turns a joined object into null when its first column is, and a name can be null.
      name: users.name,
      email: users.email,
    })
    .from(taskEvents)
    .innerJoin(tasks, eq(tasks.id, taskEvents.taskId))
    .leftJoin(parentTask, eq(parentTask.id, tasks.parentId))
    .leftJoin(users, eq(users.id, taskEvents.actorUserId))
    .where(
      and(
        inArray(key, ids),
        eq(taskEvents.kind, "client_chased"),
        sql`not exists(select 1 from ${taskEvents} as ${undo} where ${undo.taskId} = ${taskEvents.taskId}
          and ${undo.kind} = 'client_chase_reverted' and ${undo.from} ->> 'eventId' = ${taskEvents.id}::text)`,
      ),
    )
    .orderBy(key, desc(taskEvents.createdAt), desc(taskEvents.id));
  const latest = new Map(rows.map((row) => [row.key, row]));
  return ids.map((id) => {
    const row = latest.get(id);
    if (!row) return { id, chasedToday: false, last: null };
    const { at, channel, name, email } = row;
    const author = email === null ? null : { name, email };
    return { id, chasedToday: toAgentDayKey(at) === toAgentDayKey(now), last: { at, channel, author } };
  });
}

/**
 * Whether each topic (top-level task) was already chased today, and the latest chase of it: any task in or below
 * it counts, whoever chased and whatever happened to the task since. Answers in the order asked.
 */
export async function getTopicChases(topicIds: unknown, now: Date = new Date()): Promise<ChaseStatus[]> {
  const ids = parseIds(topicIds, "Assunto");
  checkNow(now);
  return readChases(getDb().db, topicOfTask, ids, now);
}

/** The same as getTopicChases for the chases of each task alone, without what is below it. */
export async function getTaskChases(taskIds: unknown, now: Date = new Date()): Promise<ChaseStatus[]> {
  const ids = parseIds(taskIds, "Tarefa");
  checkNow(now);
  return readChases(getDb().db, sql<string>`${tasks.id}`, ids, now);
}

/**
 * Records that the client was chased about these topics: one event in each task the topics count for this viewer
 * (an admin, every task; anyone else, their own), all in one transaction. A topic that has none any more refuses
 * the whole record. The event holds the author, the instant and the channel, never the message nor client data.
 * A second chase on the same day is allowed and recorded: the caller decides what to do with `chasedToday`.
 */
export async function registerClientChase(
  viewer: PriorityViewer,
  topicIds: unknown,
  channel: unknown,
  now: Date = new Date(),
  displayedTasks?: unknown,
): Promise<RegisteredChase> {
  const expected = displayedTasks === undefined ? null : parseIds(displayedTasks, "Tarefa").sort();
  const userId = parseId(viewer.userId, "Usuário");
  const ids = parseIds(topicIds, "Assunto");
  if (!CHASE_CHANNELS.includes(channel as ChaseChannel)) throw new DataError("invalid_input", "Canal: valor inválido.");
  checkNow(now);
  return getDb().db.transaction(async (tx) => {
    const planned = await listTopicTasks(tx, viewer, ids, now);
    // Clients before tasks, each in id order, like every writer (lockTreeForWrite). What was read before the
    // locks may be stale, so the rule runs again on the locked rows.
    const clientIds = [...new Set(planned.map((row) => row.clientId))];
    const taskIds = planned.map((row) => row.taskId);
    await tx.select({ id: clients.id }).from(clients).where(inArray(clients.id, clientIds)).orderBy(asc(clients.id)).for("share");
    await tx.select({ id: tasks.id }).from(tasks).where(inArray(tasks.id, taskIds)).orderBy(asc(tasks.id)).for("share");
    const rows = await listTopicTasks(tx, viewer, ids, now);

    const found = new Set(rows.map((row) => row.topicId));
    if ((expected && expected.join() !== taskIds.join()) || rows.map((row) => row.taskId).join() !== taskIds.join() || ids.some((id) => !found.has(id))) {
      throw new DataError("conflict", "Os assuntos mudaram e nada foi registrado. Atualize a lista e tente de novo.");
    }
    const eventIds = await writeTaskEvents(
      tx,
      taskIds.map((taskId) => ({ taskId, actor: { type: "user", userId }, kind: "client_chased", to: { channel } })),
    );
    return { eventIds, topics: await readChases(tx, topicOfTask, ids, now) };
  });
}

/**
 * Undoes a chase, given the events its record answered: only who recorded it, within CHASE_UNDO_WINDOW_MS, once.
 * Writes the opposite event in each task in one transaction, or nothing. The history keeps both. Unlike undoing an
 * advance, it does not matter what happened to the task or the client since; an event that went away with its
 * deleted task is left out.
 */
export async function undoClientChase(userId: unknown, eventIds: unknown, now: Date = new Date(), ownTasksOnly = false): Promise<void> {
  const actorId = parseId(userId, "Usuário");
  const ids = parseIds(eventIds, "Cobrança");
  checkNow(now);
  await getDb().db.transaction(async (tx) => {
    // The task locks make two undos of the same chase wait for each other, so the second sees the first.
    await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(inArray(tasks.id, tx.select({ id: taskEvents.taskId }).from(taskEvents).where(inArray(taskEvents.id, ids))))
      .orderBy(asc(tasks.id))
      .for("update");
    const events = await tx.select().from(taskEvents).where(inArray(taskEvents.id, ids));
    if (events.length === 0 || events.some((event) => event.kind !== "client_chased")) {
      throw new DataError("not_found", "Cobrança não encontrada.");
    }
    if (events.some((event) => event.actorUserId !== actorId)) {
      throw new DataError("conflict", "Só quem registrou a cobrança pode desfazer.");
    }
    if (ownTasksOnly) {
      const visible = await tx.select({ id: tasks.id }).from(tasks)
        .innerJoin(clients, eq(tasks.clientId, clients.id))
        .where(and(inArray(tasks.id, events.map((event) => event.taskId)), eq(tasks.assigneeId, actorId), sql`${clients.archivedAt} is null`));
      const allowed = new Set(visible.map(({ id }) => id));
      if (events.some(({ taskId }) => !allowed.has(taskId))) throw new DataError("forbidden", "A tarefa não está mais com você.");
    }
    const [undone] = await tx
      .select({ id: taskEvents.id })
      .from(taskEvents)
      .where(
        and(
          inArray(taskEvents.taskId, events.map((event) => event.taskId)),
          eq(taskEvents.kind, "client_chase_reverted"),
          inArray(sql`${taskEvents.from} ->> 'eventId'`, ids),
        ),
      )
      .limit(1);
    if (undone) throw new DataError("conflict", "Esta cobrança já foi desfeita.");
    if (events.some((event) => now.getTime() - event.createdAt.getTime() > CHASE_UNDO_WINDOW_MS)) {
      throw new DataError(
        "conflict",
        `Passaram mais de ${CHASE_UNDO_WINDOW_MINUTES} minutos desde o registro: não é possível desfazer a cobrança.`,
      );
    }
    await writeTaskEvents(
      tx,
      events.map((event) => ({
        taskId: event.taskId,
        actor: { type: "user", userId: actorId },
        kind: "client_chase_reverted",
        from: { eventId: event.id, channel: (event.to as { channel: ChaseChannel }).channel },
      })),
    );
  });
}
