import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { getDb, type Database, type DbTransaction } from "@/db/client";
import { adAccounts, agentAlerts, agentRuns, clients, tasks, users } from "@/db/schema";
import { DataError } from "./errors";
import { alertScopeFor } from "./priorities";
import { createTask, lockStatusGroup } from "./tasks";
import {
  AGENT_ALERT_STATES,
  type AgentAlert,
  type AgentAlertListItem,
  type AgentAlertState,
  type AgentName,
  type AgentRun,
  type AgentRunTrigger,
  type PriorityViewer,
  type ResolvedAlerts,
  type Task,
  type TaskPriority,
  type WorstAlert,
} from "./types";
import { InputReader, parseId } from "./validation";

// Critical first, then warning, then info; inside a severity the most recently notified goes top.
const SEVERITY_RANK = sql`case ${agentAlerts.severity} when 'critical' then 0 when 'warning' then 1 else 2 end`;

function parseAlertFilter(filter: unknown): { states?: AgentAlertState[] } {
  const reader = new InputReader(filter ?? {}, ["state"]);
  let states: AgentAlertState[] | undefined;
  if (reader.has("state")) {
    const raw = (filter as { state: unknown }).state;
    const list = Array.isArray(raw) ? raw : [raw];
    const valid = list.every((value) => typeof value === "string" && (AGENT_ALERT_STATES as readonly string[]).includes(value));
    if (valid && list.length > 0) states = list as AgentAlertState[];
    else reader.oneOf("state", [] as const, "Estado");
  }
  reader.done();
  return { states };
}

function parseAlertPage(page: unknown): { limit?: number; offset?: number } {
  const reader = new InputReader(page ?? {}, ["limit", "offset"]);
  const limit = reader.has("limit")
    ? reader.int("limit", { min: 1, max: 200, label: "Limite" })
    : undefined;
  const offset = reader.has("offset")
    ? reader.int("offset", { min: 0, max: 1000000, label: "Deslocamento" })
    : undefined;
  reader.done();
  return { limit, offset };
}

/** Alerts with the names of their client and account and the code of their task, for whoever adds the condition. */
function selectListItems(db: Pick<Database, "select">) {
  return db
    .select({
      alert: agentAlerts,
      clientName: clients.name,
      clientSlug: clients.slug,
      accountName: adAccounts.name,
      createdTaskCode: tasks.code,
    })
    .from(agentAlerts)
    .leftJoin(clients, eq(agentAlerts.clientId, clients.id))
    .leftJoin(adAccounts, eq(agentAlerts.adAccountId, adAccounts.id))
    .leftJoin(tasks, eq(agentAlerts.createdTaskId, tasks.id));
}

function toListItem({ alert, ...names }: Awaited<ReturnType<typeof selectListItems>>[number]): AgentAlertListItem {
  return { ...alert, ...names };
}

/**
 * Alerts with their client and account names, critical first, then most recently notified. The
 * optional page (limit/offset) slices in the database, so the history view never loads everything.
 */
export async function listAgentAlerts(
  filter: unknown = {}, page: unknown = {}, db: Pick<Database, "select"> = getDb().db,
): Promise<AgentAlertListItem[]> {
  const { states } = parseAlertFilter(filter);
  const { limit, offset } = parseAlertPage(page);
  const query = selectListItems(db)
    .where(states ? inArray(agentAlerts.state, states) : undefined)
    .orderBy(SEVERITY_RANK, desc(agentAlerts.lastNotifiedAt), desc(agentAlerts.createdAt), asc(agentAlerts.id));
  if (limit !== undefined) query.limit(limit);
  if (offset !== undefined) query.offset(offset);
  const rows = await query;
  return rows.map(toListItem);
}

const RESOLVED_LINES = 2;

/**
 * The last resolved alerts for the alerts view: those of one kind resolved on the same day are one line. The day is of
 * updated_at, which stands for the resolution as it does in the text of a resolved alert.
 */
export async function getResolvedAlerts(): Promise<ResolvedAlerts> {
  const { db } = getDb();
  const day = sql`(${agentAlerts.updatedAt} at time zone 'America/Sao_Paulo')::date`;
  const newest = sql`max(${agentAlerts.updatedAt})`;
  const groups = await db
    .select({
      id: sql<string>`(array_agg(${agentAlerts.id} order by ${agentAlerts.updatedAt} desc, ${agentAlerts.id}))[1]`,
      count: sql<number>`count(*)::int`,
      accounts: sql<number>`count(distinct ${agentAlerts.adAccountId})::int`,
      clientNames: sql<string[]>`coalesce(array_agg(distinct ${clients.name}) filter (where ${clients.name} is not null), '{}')`,
      total: sql<number>`(sum(count(*)) over ())::int`,
    })
    .from(agentAlerts)
    .leftJoin(clients, eq(agentAlerts.clientId, clients.id))
    .where(eq(agentAlerts.state, "resolved"))
    .groupBy(agentAlerts.kind, day)
    .orderBy(desc(newest), asc(agentAlerts.kind))
    .limit(RESOLVED_LINES);
  if (groups.length === 0) return { total: 0, lines: [] };
  const rows = await selectListItems(db).where(inArray(agentAlerts.id, groups.map(({ id }) => id)));
  const lines = groups.flatMap(({ id, count, accounts, clientNames }) => {
    const row = rows.find(({ alert }) => alert.id === id);
    return row ? [{ alert: toListItem(row), count, accounts, clientNames }] : [];
  });
  return { total: groups[0]!.total, lines };
}

/** The first open alert in the order of listAgentAlerts, among the ones the person answers for (alertScopeFor). */
export async function getWorstOpenAlert({ userId, isAdmin }: PriorityViewer): Promise<WorstAlert | null> {
  const [row] = await getDb()
    .db.select({ id: agentAlerts.id, title: agentAlerts.title, severity: agentAlerts.severity, clientName: clients.name })
    .from(agentAlerts)
    .leftJoin(clients, eq(agentAlerts.clientId, clients.id))
    .where(and(eq(agentAlerts.state, "open"), alertScopeFor({ userId: parseId(userId, "Usuário"), isAdmin })))
    .orderBy(SEVERITY_RANK, desc(agentAlerts.lastNotifiedAt), desc(agentAlerts.createdAt), asc(agentAlerts.id))
    .limit(1);
  return row ?? null;
}

/** The open alerts of the clients the person answers for (alertScopeFor): the worst first and, in a severity, the oldest. */
export async function listOpenClientAlerts(
  { userId, isAdmin }: PriorityViewer,
  db: Pick<Database, "select"> = getDb().db,
): Promise<AgentAlertListItem[]> {
  const rows = await selectListItems(db)
    .where(
      and(
        eq(agentAlerts.state, "open"),
        isNotNull(agentAlerts.clientId),
        alertScopeFor({ userId: parseId(userId, "Usuário"), isAdmin }),
      ),
    )
    .orderBy(SEVERITY_RANK, asc(agentAlerts.createdAt), asc(agentAlerts.id));
  return rows.map(toListItem);
}

/**
 * The alert that created a task (the round trip link of a corrective task), or null when the task did
 * not come from an alert or the alert no longer points to it. Same shape as listAgentAlerts, so the
 * alerts view can show and focus the alert straight from the task panel.
 */
export async function getAgentAlertForTask(taskId: unknown): Promise<AgentAlertListItem | null> {
  const id = parseId(taskId, "Tarefa");
  const { db } = getDb();
  const [row] = await selectListItems(db)
    .where(eq(agentAlerts.createdTaskId, id))
    .orderBy(desc(agentAlerts.createdAt), asc(agentAlerts.id))
    .limit(1);
  return row ? toListItem(row) : null;
}

/**
 * When the data source last finished a sync that produced alerts (the newest metrics.syncedAt of the
 * agent), or null when no alert carries a sync instant yet. The alerts view shows it in the source line.
 */
export async function getLastAgentSync(agent: AgentName = "meta_ads"): Promise<Date | null> {
  const { db } = getDb();
  const [row] = await db
    .select({ syncedAt: sql<string | null>`max(${agentAlerts.metrics}->>'syncedAt')` })
    .from(agentAlerts)
    .where(eq(agentAlerts.agent, agent));
  const raw = row?.syncedAt;
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function getAgentAlert(id: unknown): Promise<AgentAlert> {
  const alertId = parseId(id, "Aviso");
  const { db } = getDb();
  const [alert] = await db.select().from(agentAlerts).where(eq(agentAlerts.id, alertId));
  if (!alert) throw new DataError("not_found", "Aviso não encontrado.");
  return alert;
}

async function assertUser(userId: string): Promise<void> {
  const { db } = getDb();
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId));
  if (!user) throw new DataError("invalid_input", "Usuário não encontrado.");
}

/**
 * Marks an open alert as seen. The write lands only while the alert is still open, so a worker
 * resolving it in parallel wins over the acknowledgement; seeing twice keeps the first viewer.
 */
export async function acknowledgeAlert(id: unknown, userId: unknown): Promise<AgentAlert> {
  const alertId = parseId(id, "Aviso");
  const viewerId = parseId(userId, "Usuário");
  await assertUser(viewerId);
  const { db } = getDb();
  const [seen] = await db
    .update(agentAlerts)
    .set({ state: "acknowledged", acknowledgedBy: viewerId })
    .where(and(eq(agentAlerts.id, alertId), eq(agentAlerts.state, "open")))
    .returning();
  if (seen) return seen;
  const [current] = await db.select().from(agentAlerts).where(eq(agentAlerts.id, alertId));
  if (!current) throw new DataError("not_found", "Aviso não encontrado.");
  if (current.state === "acknowledged") return current;
  throw new DataError("conflict", "Este aviso já foi resolvido.");
}

const CORRECTIVE_PRIORITY: Record<AgentAlert["severity"], TaskPriority> = {
  critical: "urgent",
  warning: "high",
  info: "normal",
};

/**
 * Creates the corrective task of an alert: a top-level task of the alert client through the data
 * layer, linked back on `created_task_id`, with the alert acknowledged. The alert row is locked
 * and task plus link commit in one transaction, so a second click waits and returns the same task
 * instead of a duplicate, and any failure leaves no orphan task behind. Alerts without a client (a
 * missed run) have nowhere to file it.
 */
export async function createCorrectiveTask(alertId: unknown, userId: unknown): Promise<{ alert: AgentAlert; task: Task }> {
  const id = parseId(alertId, "Aviso");
  const ownerId = parseId(userId, "Usuário");
  await assertUser(ownerId);
  const { db } = getDb();

  return db.transaction(async (tx) => {
    // Planning read (no locks yet): the lock order is the single one used by every writer:
    // status group -> clients -> agent_alerts -> tasks. createTask locks the status group before the
    // client, and updateClient archiving a client locks clients before agent_alerts; taking any of
    // these in the opposite order would deadlock with a concurrent create/update/archive.
    const [planned] = await tx.select({ clientId: agentAlerts.clientId }).from(agentAlerts).where(eq(agentAlerts.id, id));
    if (!planned) throw new DataError("not_found", "Aviso não encontrado.");
    if (planned.clientId) {
      await lockStatusGroup(tx, "not_started");
      await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, planned.clientId)).for("update");
    }
    const [alert] = await tx.select().from(agentAlerts).where(eq(agentAlerts.id, id)).for("update");
    if (!alert) throw new DataError("not_found", "Aviso não encontrado.");
    if (alert.state === "resolved") throw new DataError("conflict", "Este aviso já foi resolvido.");
    if (!alert.clientId) throw new DataError("invalid_input", "Este aviso não pertence a um cliente.");
    if (alert.createdTaskId) {
      const [task] = await tx.select().from(tasks).where(eq(tasks.id, alert.createdTaskId));
      if (task) return { alert, task };
    }

    const task = await createTask(
      {
        clientId: alert.clientId,
        title: `Corrigir: ${alert.title}`.slice(0, 200),
        description: `Aviso do agente ${alert.agent} (${alert.kind}) com dados até ${alert.dataAsOf ?? "—"}.\n\n${alert.detail}`.slice(
          0,
          5000,
        ),
        priority: CORRECTIVE_PRIORITY[alert.severity],
        assigneeId: ownerId,
        source: "agent",
      },
      { type: "user", userId: ownerId },
      tx,
    );
    const [claimed] = await tx
      .update(agentAlerts)
      .set({ createdTaskId: task.id, state: "acknowledged", acknowledgedBy: ownerId })
      .where(eq(agentAlerts.id, id))
      .returning();
    return { alert: claimed, task };
  });
}

/**
 * Resolves every live alert matching the condition, without erasing the history. Returns the
 * resolved count; accepts a transaction so the caller closes alerts in the same unit of work.
 */
export async function resolveAlerts(
  condition: ReturnType<typeof and>,
  db: Database | DbTransaction = getDb().db,
): Promise<{ resolved: number }> {
  const rows = await db
    .update(agentAlerts)
    .set({ state: "resolved" })
    .where(condition)
    .returning({ id: agentAlerts.id });
  return { resolved: rows.length };
}

/**
 * Resolves every live alert of an account (deactivation) or a client (archiving), without erasing
 * the history: unwatched accounts and archived clients leave the open queue and the counters.
 */
export async function resolveAccountAlerts(
  adAccountId: string,
  db: Database | DbTransaction = getDb().db,
): Promise<{ resolved: number }> {
  return resolveAlerts(and(eq(agentAlerts.adAccountId, adAccountId), liveStates()), db);
}

/** Only undo restores the alerts. Reopening a client later discards the saved states. */
export async function archiveClientAlerts(clientId: string, tx: DbTransaction, action: "archive" | "undo" | "discard") {
  if (action === "archive") {
    await tx.update(agentAlerts)
      .set({ stateBeforeArchive: sql`${agentAlerts.state}`, state: "resolved" })
      .where(and(eq(agentAlerts.clientId, clientId), liveStates()));
    return;
  }
  // A newer live alert from a concurrent worker takes precedence over the archived copy.
  const restore = sql`case when exists (
    select 1 from agent_alerts newer where newer.dedupe_key = ${agentAlerts.dedupeKey} and newer.state <> 'resolved'
  ) then ${agentAlerts.state} else ${agentAlerts.stateBeforeArchive} end`;
  await tx.update(agentAlerts)
    .set({
      stateBeforeArchive: null,
      ...(action === "undo" ? { state: restore } : { updatedAt: sql`${agentAlerts.updatedAt}` }),
    })
    .where(and(eq(agentAlerts.clientId, clientId), eq(agentAlerts.state, "resolved"), isNotNull(agentAlerts.stateBeforeArchive)));
}

function liveStates() {
  return inArray(agentAlerts.state, ["open", "acknowledged"]);
}

/** Latest run of an agent (scheduled ones only when asked), or null when it never ran. */
export async function getLastAgentRun(agent: AgentName = "meta_ads", trigger?: AgentRunTrigger): Promise<AgentRun | null> {
  const { db } = getDb();
  const [run] = await db
    .select()
    .from(agentRuns)
    .where(trigger ? and(eq(agentRuns.agent, agent), eq(agentRuns.trigger, trigger)) : eq(agentRuns.agent, agent))
    .orderBy(desc(agentRuns.startedAt))
    .limit(1);
  return run ?? null;
}
