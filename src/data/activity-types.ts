import { asc, eq, isNull, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { getDb } from "@/db/client";
import { activityTypes } from "@/db/schema";
import { DataError, pgErrorCode } from "./errors";
import { ACTIVITY_AREAS, type ActivityType, type ListActivityTypesOptions } from "./types";
import { InputReader, parseId } from "./validation";

const NAME_MAX = 120;
const DUPLICATE_NAME = "Já existe um tipo de atividade com esse nome.";

function rethrowConflict(error: unknown): never {
  const { code, constraint } = pgErrorCode(error);
  if (code === "23505" && constraint === "activity_types_name_active_unique") {
    throw new DataError("conflict", DUPLICATE_NAME, { name: DUPLICATE_NAME });
  }
  throw error;
}

export async function listActivityTypes(options: ListActivityTypesOptions = {}): Promise<ActivityType[]> {
  const { db } = getDb();
  return db
    .select()
    .from(activityTypes)
    .where(options.includeArchived ? undefined : isNull(activityTypes.archivedAt))
    .orderBy(asc(activityTypes.position), asc(activityTypes.createdAt));
}

export async function getActivityType(id: unknown): Promise<ActivityType> {
  const typeId = parseId(id, "Tipo de atividade");
  const { db } = getDb();
  const [type] = await db.select().from(activityTypes).where(eq(activityTypes.id, typeId));
  if (!type) throw new DataError("not_found", "Tipo de atividade não encontrado.");
  return type;
}

/** Creates an active type at the end of the order. Only administrators may call this (checked in the action). */
export async function createActivityType(input: unknown): Promise<ActivityType> {
  const reader = new InputReader(input, ["name", "area", "skipsInternalReview", "isUmbrella"]);
  const name = reader.string("name", { max: NAME_MAX, label: "Nome" });
  const area = reader.has("area") ? reader.oneOf("area", ACTIVITY_AREAS, "Área") : undefined;
  const skipsInternalReview = reader.has("skipsInternalReview")
    ? reader.boolean("skipsInternalReview", "Dispensa aprovação interna")
    : undefined;
  const isUmbrella = reader.has("isUmbrella") ? reader.boolean("isUmbrella", "Guarda-chuva") : undefined;
  reader.done();
  if (area === undefined) {
    throw new DataError("invalid_input", "Área: obrigatória.", { area: "Área: obrigatória." });
  }

  const { db } = getDb();
  try {
    const [type] = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('inout:activity-types:position'))`);
      return tx
        .insert(activityTypes)
        .values({
          name: name!,
          area,
          skipsInternalReview: skipsInternalReview ?? false,
          isUmbrella: isUmbrella ?? false,
          position: sql`(select coalesce(max(${activityTypes.position}), -1) + 1 from ${activityTypes})`,
        })
        .returning();
    });
    return type;
  } catch (error) {
    rethrowConflict(error);
  }
}

export async function updateActivityType(id: unknown, input: unknown): Promise<ActivityType> {
  const typeId = parseId(id, "Tipo de atividade");
  const reader = new InputReader(input, ["name", "area", "skipsInternalReview", "isUmbrella", "position", "archived"]);
  const name = reader.has("name") ? reader.string("name", { max: NAME_MAX, label: "Nome" }) : undefined;
  const area = reader.has("area") ? reader.oneOf("area", ACTIVITY_AREAS, "Área") : undefined;
  const skipsInternalReview = reader.has("skipsInternalReview")
    ? reader.boolean("skipsInternalReview", "Dispensa aprovação interna")
    : undefined;
  const isUmbrella = reader.has("isUmbrella") ? reader.boolean("isUmbrella", "Guarda-chuva") : undefined;
  const position = reader.has("position") ? reader.int("position", { min: 0, max: 1_000_000, label: "Posição" }) : undefined;
  const archived = reader.has("archived") ? reader.boolean("archived", "Arquivado") : undefined;
  reader.done();

  const changes: PgUpdateSetSource<typeof activityTypes> = {};
  if (name !== undefined) changes.name = name;
  if (area !== undefined) changes.area = area;
  if (skipsInternalReview !== undefined) changes.skipsInternalReview = skipsInternalReview;
  if (isUmbrella !== undefined) changes.isUmbrella = isUmbrella;
  if (position !== undefined) changes.position = position;
  // Archiving twice keeps the first archived_at; tasks of an archived type keep it as history
  if (archived !== undefined) {
    changes.archivedAt = archived ? sql`coalesce(${activityTypes.archivedAt}, now())` : null;
  }
  if (Object.keys(changes).length === 0) return getActivityType(typeId);

  const { db } = getDb();
  try {
    const [type] = await db.update(activityTypes).set(changes).where(eq(activityTypes.id, typeId)).returning();
    if (!type) throw new DataError("not_found", "Tipo de atividade não encontrado.");
    return type;
  } catch (error) {
    rethrowConflict(error);
  }
}

/**
 * Renumbers every active type 0..n-1 in the given order. The list must hold exactly the active ids, so a
 * concurrent archival is noticed instead of silently renumbered around.
 */
export async function reorderActivityTypes(ids: unknown): Promise<ActivityType[]> {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new DataError("invalid_input", "Ordenação: informe os tipos em ordem.", {
      ids: "Ordenação: informe os tipos em ordem.",
    });
  }
  const seen = new Set<string>();
  for (const id of ids) {
    const parsed = parseId(id, "Tipo de atividade");
    if (seen.has(parsed)) {
      throw new DataError("invalid_input", "Ordenação: tipo repetido.", { ids: "Ordenação: tipo repetido." });
    }
    seen.add(parsed);
  }

  const { db } = getDb();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('inout:activity-types:position'))`);
    const active = await tx
      .select({ id: activityTypes.id })
      .from(activityTypes)
      .where(isNull(activityTypes.archivedAt));
    const activeIds = new Set(active.map((row) => row.id));
    if (seen.size !== activeIds.size || [...seen].some((id) => !activeIds.has(id))) {
      throw new DataError("invalid_input", "Ordenação: inclua todos os tipos ativos, sem repetir.", {
        ids: "Ordenação: inclua todos os tipos ativos, sem repetir.",
      });
    }
    for (const [position, id] of [...seen].map((id, position) => [position, id] as const)) {
      await tx.update(activityTypes).set({ position }).where(eq(activityTypes.id, id));
    }
    return tx
      .select()
      .from(activityTypes)
      .where(isNull(activityTypes.archivedAt))
      .orderBy(asc(activityTypes.position), asc(activityTypes.createdAt));
  });
}
