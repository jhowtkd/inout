import { asc, eq, isNull, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { getDb } from "@/db/client";
import { workstreams } from "@/db/schema";
import { assertActiveClient } from "./clients";
import { DataError, pgErrorCode } from "./errors";
import type { ListWorkstreamsOptions, Workstream } from "./types";
import { InputReader, parseId } from "./validation";

const NAME_MAX = 120;
const DUPLICATE_NAME = "Este cliente já tem uma frente com esse nome.";

function rethrowConflict(error: unknown): never {
  const { code, constraint } = pgErrorCode(error);
  if (code === "23505" && constraint === "workstreams_client_name_active_unique") {
    throw new DataError("conflict", DUPLICATE_NAME, { name: DUPLICATE_NAME });
  }
  throw error;
}

/** Active fronts of one client (or of every client when no id is given), in position order. */
export async function listWorkstreams(clientId?: unknown, options: ListWorkstreamsOptions = {}): Promise<Workstream[]> {
  const parsed = clientId === undefined ? undefined : parseId(clientId, "Cliente");
  const { db } = getDb();
  const conditions = [parsed ? eq(workstreams.clientId, parsed) : undefined];
  if (!options.includeArchived) conditions.push(isNull(workstreams.archivedAt));
  const where = conditions.filter((condition) => condition !== undefined);
  return db
    .select()
    .from(workstreams)
    .where(where.length > 0 ? sql.join(where, sql` and `) : undefined)
    .orderBy(asc(workstreams.position), asc(workstreams.createdAt));
}

export async function getWorkstream(id: unknown): Promise<Workstream> {
  const workstreamId = parseId(id, "Frente");
  const { db } = getDb();
  const [workstream] = await db.select().from(workstreams).where(eq(workstreams.id, workstreamId));
  if (!workstream) throw new DataError("not_found", "Frente não encontrada.");
  return workstream;
}

/** Creates a front at the end of its client's order. Only administrators may call this (checked in the action). */
export async function createWorkstream(input: unknown): Promise<Workstream> {
  const reader = new InputReader(input, ["clientId", "name"]);
  const clientId = reader.uuid("clientId", "Cliente");
  const name = reader.string("name", { max: NAME_MAX, label: "Nome" });
  reader.done();

  const { db } = getDb();
  try {
    const [workstream] = await db.transaction(async (tx) => {
      // Client row first, then the per-client position lock: the same order as task writers
      await assertActiveClient(clientId!, tx);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`inout:workstreams:position:${clientId!}`}))`);
      return tx
        .insert(workstreams)
        .values({
          clientId: clientId!,
          name: name!,
          position: sql`(select coalesce(max(${workstreams.position}), -1) + 1 from ${workstreams} where ${workstreams.clientId} = ${clientId!})`,
        })
        .returning();
    });
    return workstream;
  } catch (error) {
    rethrowConflict(error);
  }
}

export async function updateWorkstream(id: unknown, input: unknown): Promise<Workstream> {
  const workstreamId = parseId(id, "Frente");
  const reader = new InputReader(input, ["name", "archived"]);
  const name = reader.has("name") ? reader.string("name", { max: NAME_MAX, label: "Nome" }) : undefined;
  const archived = reader.has("archived") ? reader.boolean("archived", "Arquivada") : undefined;
  reader.done();

  const changes: PgUpdateSetSource<typeof workstreams> = {};
  if (name !== undefined) changes.name = name;
  // Archiving twice keeps the first archived_at; tasks of an archived front keep it as history
  if (archived !== undefined) {
    changes.archivedAt = archived ? sql`coalesce(${workstreams.archivedAt}, now())` : null;
  }
  if (Object.keys(changes).length === 0) return getWorkstream(workstreamId);

  const { db } = getDb();
  try {
    const [workstream] = await db.update(workstreams).set(changes).where(eq(workstreams.id, workstreamId)).returning();
    if (!workstream) throw new DataError("not_found", "Frente não encontrada.");
    return workstream;
  } catch (error) {
    rethrowConflict(error);
  }
}
