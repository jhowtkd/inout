import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { adAccounts, agentAlerts, agentRuns, clients, tasks, users } from "@/db/schema";
import { DataError } from "./errors";
import { createTask } from "./tasks";
import {
  AGENT_ALERT_STATES,
  type AgentAlert,
  type AgentAlertListItem,
  type AgentAlertState,
  type AgentName,
  type AgentRun,
  type AgentRunTrigger,
  type Task,
  type TaskPriority,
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

/** Alerts with their client and account names, critical first, then most recently notified. */
export async function listAgentAlerts(filter: unknown = {}): Promise<AgentAlertListItem[]> {
  const { states } = parseAlertFilter(filter);
  const { db } = getDb();
  const rows = await db
    .select({
      alert: agentAlerts,
      clientName: clients.name,
      clientSlug: clients.slug,
      accountName: adAccounts.name,
    })
    .from(agentAlerts)
    .leftJoin(clients, eq(agentAlerts.clientId, clients.id))
    .leftJoin(adAccounts, eq(agentAlerts.adAccountId, adAccounts.id))
    .where(states ? inArray(agentAlerts.state, states) : undefined)
    .orderBy(SEVERITY_RANK, desc(agentAlerts.lastNotifiedAt), desc(agentAlerts.createdAt));
  return rows.map((row) => ({ ...row.alert, clientName: row.clientName, clientSlug: row.clientSlug, accountName: row.accountName }));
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

/** Marks an open alert as seen. Seeing twice keeps the first acknowledgement; resolved stays resolved. */
export async function acknowledgeAlert(id: unknown, userId: unknown): Promise<AgentAlert> {
  const alertId = parseId(id, "Aviso");
  const viewerId = parseId(userId, "Usuário");
  await assertUser(viewerId);
  const { db } = getDb();
  const [alert] = await db.select().from(agentAlerts).where(eq(agentAlerts.id, alertId));
  if (!alert) throw new DataError("not_found", "Aviso não encontrado.");
  if (alert.state === "resolved") throw new DataError("conflict", "Este aviso já foi resolvido.");
  if (alert.state === "acknowledged") return alert;
  const [seen] = await db
    .update(agentAlerts)
    .set({ state: "acknowledged", acknowledgedBy: viewerId })
    .where(eq(agentAlerts.id, alertId))
    .returning();
  return seen;
}

const CORRECTIVE_PRIORITY: Record<AgentAlert["severity"], TaskPriority> = {
  critical: "urgent",
  warning: "high",
  info: "normal",
};

/**
 * Creates the corrective task of an alert: a top-level task of the alert client through the data
 * layer, linked back on `created_task_id`, with the alert acknowledged. Calling twice returns the
 * same task instead of a second one; alerts without a client (a missed run) have nowhere to file it.
 */
export async function createCorrectiveTask(alertId: unknown, userId: unknown): Promise<{ alert: AgentAlert; task: Task }> {
  const id = parseId(alertId, "Aviso");
  const ownerId = parseId(userId, "Usuário");
  await assertUser(ownerId);
  const { db } = getDb();

  const [alert] = await db.select().from(agentAlerts).where(eq(agentAlerts.id, id));
  if (!alert) throw new DataError("not_found", "Aviso não encontrado.");
  if (alert.state === "resolved") throw new DataError("conflict", "Este aviso já foi resolvido.");
  if (!alert.clientId) throw new DataError("invalid_input", "Este aviso não pertence a um cliente.");
  if (alert.createdTaskId) {
    const [task] = await db.select().from(tasks).where(eq(tasks.id, alert.createdTaskId));
    if (task) return { alert, task };
  }

  const task = await createTask({
    clientId: alert.clientId,
    title: `Corrigir: ${alert.title}`.slice(0, 200),
    description: `Aviso do agente ${alert.agent} (${alert.kind}) com dados até ${alert.dataAsOf ?? "—"}.\n\n${alert.detail}`.slice(0, 5000),
    priority: CORRECTIVE_PRIORITY[alert.severity],
    assigneeId: ownerId,
  });

  // The claim is conditional so two clicks racing each other link the same first task: the loser
  // removes the duplicate it just created and returns the winner instead.
  const [claimed] = await db
    .update(agentAlerts)
    .set({ createdTaskId: task.id, state: "acknowledged", acknowledgedBy: ownerId })
    .where(and(eq(agentAlerts.id, id), sql`${agentAlerts.createdTaskId} is null`, sql`${agentAlerts.state} != 'resolved'`))
    .returning();
  if (claimed) return { alert: claimed, task };

  await db.delete(tasks).where(eq(tasks.id, task.id));
  const [current] = await db.select().from(agentAlerts).where(eq(agentAlerts.id, id));
  if (!current || current.state === "resolved" || !current.createdTaskId) {
    throw new DataError("conflict", "Este aviso já foi resolvido.");
  }
  const [existing] = await db.select().from(tasks).where(eq(tasks.id, current.createdTaskId));
  if (!existing) throw new DataError("conflict", "A tarefa corretiva deste aviso foi excluída.");
  return { alert: current, task: existing };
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
