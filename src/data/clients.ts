import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { getDb, type Database } from "@/db/client";
import { activityTypes, adAccounts, clients, tasks } from "@/db/schema";
import { archiveClientAlerts } from "./agentAlerts";
import { DataError, pgErrorCode } from "./errors";
import { taskOpenCondition } from "./tasks";
import {
  CLIENT_CHANNELS,
  CLIENT_HEALTH_STATUSES,
  type Client,
  type ClientSummary,
  type ListClientsOptions,
} from "./types";
import { InputReader, SLUG_PATTERN, parseId, slugify } from "./validation";

const CLIENT_KEYS = ["name", "slug", "channel", "healthStatus", "slaTargetMinutes"] as const;
const NAME_MAX = 120;
const SLUG_MAX = 64;
const SLA_MAX_MINUTES = 60 * 24 * 30;

const DUPLICATE_SLUG = "Identificador na URL: já existe um cliente com esse identificador.";

function readClientFields(reader: InputReader, mode: "create" | "update") {
  const required = (key: string) => mode === "create" || reader.has(key);
  const name = required("name") ? reader.string("name", { max: NAME_MAX, label: "Nome" }) : undefined;
  const slug = reader.has("slug")
    ? reader.string("slug", {
        max: SLUG_MAX,
        label: "Identificador na URL",
        pattern: SLUG_PATTERN,
        patternMessage: "Identificador na URL: use letras minúsculas, números e hífens (ex.: cliente-exemplo).",
      })
    : undefined;
  const channel = reader.has("channel") ? reader.oneOf("channel", CLIENT_CHANNELS, "Canal") : undefined;
  const healthStatus = reader.has("healthStatus")
    ? reader.oneOf("healthStatus", CLIENT_HEALTH_STATUSES, "Saúde")
    : undefined;
  const slaTargetMinutes = reader.has("slaTargetMinutes")
    ? reader.nullableInt("slaTargetMinutes", { min: 1, max: SLA_MAX_MINUTES, label: "Meta de SLA" })
    : undefined;
  return { name, slug, channel, healthStatus, slaTargetMinutes };
}

function rethrowConflict(error: unknown): never {
  const { code, constraint } = pgErrorCode(error);
  if (code === "23505" && constraint === "clients_slug_unique") {
    throw new DataError("conflict", DUPLICATE_SLUG, { slug: DUPLICATE_SLUG });
  }
  throw error;
}

export async function listClients(options: ListClientsOptions = {}): Promise<ClientSummary[]> {
  const { db } = getDb();
  // Count roots and descendants separately so each task's subtree is checked for open work only once.
  const counts = db
    .select({
      clientId: tasks.clientId,
      isRoot: isNull(tasks.parentId).as("is_root"),
      total: sql`count(*)`.as("total"),
      open: sql`count(*) filter (where ${taskOpenCondition()})`.as("open_count"),
    })
    .from(tasks)
    .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
    .groupBy(tasks.clientId, isNull(tasks.parentId))
    .as("task_counts");
  const rows = await db
    .select({
      client: clients,
      totalTaskCount: sql<number>`coalesce(sum(${counts.total}), 0)::int`,
      openTaskCount: sql<number>`coalesce(sum(${counts.open}), 0)::int`,
      openRootTaskCount: sql<number>`coalesce(sum(${counts.open}) filter (where ${counts.isRoot}), 0)::int`,
      connectedAdAccountCount: db.$count(
        adAccounts,
        and(
          eq(adAccounts.clientId, clients.id),
          eq(adAccounts.platform, "meta"),
          eq(adAccounts.active, true),
          sql`btrim(${adAccounts.nektSourceSlug}) <> ''`,
        ),
      ),
    })
    .from(clients)
    .leftJoin(counts, eq(counts.clientId, clients.id))
    .where(options.includeArchived ? undefined : isNull(clients.archivedAt))
    .groupBy(clients.id)
    .orderBy(asc(clients.name), asc(clients.slug));
  return rows.map(({ client, ...counts }) => ({ ...client, ...counts }));
}

/** Minimal active-client projection for name/slug lookup by the assistant tools. */
export async function listActiveClientRefs(db: Pick<Database, "select"> = getDb().db) {
  return db
    .select({ id: clients.id, name: clients.name, slug: clients.slug })
    .from(clients)
    .where(isNull(clients.archivedAt))
    .orderBy(asc(clients.name), asc(clients.id));
}

export async function getClient(id: unknown): Promise<Client> {
  const clientId = parseId(id, "Cliente");
  const { db } = getDb();
  const [client] = await db.select().from(clients).where(eq(clients.id, clientId));
  if (!client) throw new DataError("not_found", "Cliente não encontrado.");
  return client;
}

export async function getClientBySlug(slug: unknown): Promise<Client | null> {
  if (typeof slug !== "string" || !SLUG_PATTERN.test(slug)) return null;
  const { db } = getDb();
  const [client] = await db.select().from(clients).where(eq(clients.slug, slug));
  return client ?? null;
}

export async function createClient(input: unknown): Promise<Client> {
  const reader = new InputReader(input, CLIENT_KEYS);
  const fields = readClientFields(reader, "create");
  reader.done();

  const slug = fields.slug ?? slugify(fields.name!);
  if (!SLUG_PATTERN.test(slug)) {
    const message = "Identificador na URL: não foi possível gerar a partir do nome; informe um.";
    throw new DataError("invalid_input", message, { slug: message });
  }

  const { db } = getDb();
  try {
    const [client] = await db
      .insert(clients)
      .values({
        name: fields.name!,
        slug,
        channel: fields.channel,
        healthStatus: fields.healthStatus,
        slaTargetMinutes: fields.slaTargetMinutes ?? null,
      })
      .returning();
    return client;
  } catch (error) {
    rethrowConflict(error);
  }
}

export async function updateClient(id: unknown, input: unknown, undoArchiveAt?: Date): Promise<Client> {
  const clientId = parseId(id, "Cliente");
  const reader = new InputReader(input, [...CLIENT_KEYS, "archived"]);
  const fields = readClientFields(reader, "update");
  const archived = reader.has("archived") ? reader.boolean("archived", "Arquivado") : undefined;
  reader.done();

  if (undoArchiveAt !== undefined && (archived !== false || !(undoArchiveAt instanceof Date) || !Number.isFinite(undoArchiveAt.getTime()))) {
    throw new DataError("invalid_input", "Arquivamento inválido.");
  }
  const changes: PgUpdateSetSource<typeof clients> = {};
  if (fields.name !== undefined) changes.name = fields.name;
  if (fields.slug !== undefined) changes.slug = fields.slug;
  if (fields.channel !== undefined) changes.channel = fields.channel;
  if (fields.healthStatus !== undefined) changes.healthStatus = fields.healthStatus;
  if (fields.slaTargetMinutes !== undefined) changes.slaTargetMinutes = fields.slaTargetMinutes;
  // Archiving twice keeps the first archived_at
  if (archived !== undefined) changes.archivedAt = archived ? sql`coalesce(${clients.archivedAt}, now())` : null;
  if (Object.keys(changes).length === 0) return getClient(clientId);

  const { db } = getDb();
  try {
    return await db.transaction(async (tx) => {
      // A toast from an earlier archive must never undo a later one. JS dates read milliseconds.
      const sameArchive = undoArchiveAt && sql`date_trunc('milliseconds', ${clients.archivedAt}) = ${undoArchiveAt.toISOString()}::timestamptz`;
      const [client] = await tx.update(clients).set(changes).where(and(eq(clients.id, clientId), sameArchive)).returning();
      if (!client && undoArchiveAt) throw new DataError("conflict", "Este arquivamento não está mais em vigor.");
      if (!client) throw new DataError("not_found", "Cliente não encontrado.");
      if (archived !== undefined) await archiveClientAlerts(client.id, tx, archived ? "archive" : undoArchiveAt ? "undo" : "discard");
      return client;
    });
  } catch (error) {
    rethrowConflict(error);
  }
}

/** Clients with tasks, ad accounts or agent alerts must be archived instead of deleted. */
export async function deleteClient(id: unknown): Promise<void> {
  const clientId = parseId(id, "Cliente");
  const { db } = getDb();
  try {
    const deleted = await db.delete(clients).where(eq(clients.id, clientId)).returning({ id: clients.id });
    if (deleted.length === 0) throw new DataError("not_found", "Cliente não encontrado.");
  } catch (error) {
    if (pgErrorCode(error).code === "23503") {
      throw new DataError(
        "conflict",
        "Este cliente tem tarefas, contas de anúncio ou avisos do agente. Arquive o cliente em vez de excluir.",
      );
    }
    throw error;
  }
}

/**
 * Rejects a task input that points to a missing or archived client.
 * Call it inside the writing transaction (with its `tx`) so the check and the write see the same client row:
 * the SELECT ... FOR UPDATE holds the row until the transaction ends, and a concurrent archiving either lands
 * first (then this rejects) or waits for the write (then it archives a task that already exists).
 */
export async function assertActiveClient(clientId: string, db: Pick<Database, "select"> = getDb().db): Promise<void> {
  const [row] = await db
    .select({ id: clients.id, archivedAt: clients.archivedAt })
    .from(clients)
    .where(eq(clients.id, clientId))
    .for("update");
  if (!row) throw new DataError("invalid_input", "Cliente não encontrado.", { clientId: "Cliente não encontrado." });
  if (row.archivedAt) {
    throw new DataError("invalid_input", "Cliente arquivado não recebe tarefas novas.", {
      clientId: "Cliente arquivado não recebe tarefas novas.",
    });
  }
}
