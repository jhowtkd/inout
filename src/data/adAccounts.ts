import { and, asc, between, eq, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { getDb } from "@/db/client";
import { adAccountBalance, adAccountDaily, adAccounts } from "@/db/schema";
import { assertActiveClient } from "./clients";
import { DataError, pgErrorCode } from "./errors";
import { AD_PLATFORMS, type AdAccount, type AdAccountBalance, type AdAccountDaily, type AdPlatform } from "./types";
import { InputReader, parseId } from "./validation";

const ACCOUNT_KEYS = [
  "clientId",
  "platform",
  "externalAccountId",
  "name",
  "monthlyBudgetCents",
  "paceTolerancePct",
  "paceMinDiffCents",
  "isPrepaid",
  "active",
] as const;
// The identity (client, platform, platform id) never changes, so an update carrying one is rejected
// as an unknown field.
const UPDATE_KEYS = ["name", "monthlyBudgetCents", "paceTolerancePct", "paceMinDiffCents", "isPrepaid", "active"] as const;
const NAME_MAX = 120;
const EXTERNAL_ID_PATTERN = /^\d{1,32}$/;
const CENTS_MAX = 2147483647;

const DUPLICATE_ACCOUNT = "Já existe uma conta com esse ID nessa plataforma.";

function readAccountFields(reader: InputReader, mode: "create" | "update") {
  const required = (key: string) => mode === "create" || reader.has(key);
  const clientId = mode === "create" ? reader.uuid("clientId", "Cliente") : undefined;
  const platform = mode === "create" ? reader.oneOf("platform", AD_PLATFORMS, "Plataforma") : undefined;
  const externalAccountId =
    mode === "create"
      ? reader.string("externalAccountId", {
          max: 32,
          label: "ID na plataforma",
          pattern: EXTERNAL_ID_PATTERN,
          patternMessage: "ID na plataforma: só números.",
        })
      : undefined;
  const name = required("name") ? reader.string("name", { max: NAME_MAX, label: "Nome" }) : undefined;
  const monthlyBudgetCents = reader.has("monthlyBudgetCents")
    ? reader.nullableInt("monthlyBudgetCents", { min: 1, max: CENTS_MAX, label: "Verba do mês" })
    : undefined;
  const paceTolerancePct = reader.has("paceTolerancePct")
    ? reader.int("paceTolerancePct", { min: 0, max: 100, label: "Tolerância do ritmo" })
    : undefined;
  const paceMinDiffCents = reader.has("paceMinDiffCents")
    ? reader.int("paceMinDiffCents", { min: 0, max: CENTS_MAX, label: "Diferença mínima" })
    : undefined;
  const isPrepaid = reader.has("isPrepaid") ? reader.boolean("isPrepaid", "Pré-paga") : undefined;
  const active = reader.has("active") ? reader.boolean("active", "Ativa") : undefined;
  return { clientId, platform, externalAccountId, name, monthlyBudgetCents, paceTolerancePct, paceMinDiffCents, isPrepaid, active };
}

function rethrowConflict(error: unknown): never {
  const { code, constraint } = pgErrorCode(error);
  if (code === "23505" && constraint === "ad_accounts_platform_external_uniq") {
    throw new DataError("conflict", DUPLICATE_ACCOUNT, { externalAccountId: DUPLICATE_ACCOUNT });
  }
  throw error;
}

/** Accounts of a client (or every account when no client is given), ordered by name. */
export async function listAdAccounts(clientId?: unknown): Promise<AdAccount[]> {
  const { db } = getDb();
  if (clientId === undefined) return db.select().from(adAccounts).orderBy(asc(adAccounts.name), asc(adAccounts.id));
  const id = parseId(clientId, "Cliente");
  return db.select().from(adAccounts).where(eq(adAccounts.clientId, id)).orderBy(asc(adAccounts.name), asc(adAccounts.id));
}

/** Active accounts of a platform, for the collection round, in stable order. */
export async function listActiveAdAccounts(platform: AdPlatform): Promise<AdAccount[]> {
  const { db } = getDb();
  return db
    .select()
    .from(adAccounts)
    .where(and(eq(adAccounts.platform, platform), eq(adAccounts.active, true)))
    .orderBy(asc(adAccounts.name), asc(adAccounts.id));
}

export async function getAdAccount(id: unknown): Promise<AdAccount> {
  const accountId = parseId(id, "Conta de anúncio");
  const { db } = getDb();
  const [account] = await db.select().from(adAccounts).where(eq(adAccounts.id, accountId));
  if (!account) throw new DataError("not_found", "Conta de anúncio não encontrada.");
  return account;
}

export async function createAdAccount(input: unknown): Promise<AdAccount> {
  const reader = new InputReader(input, ACCOUNT_KEYS);
  const fields = readAccountFields(reader, "create");
  reader.done();

  const { db } = getDb();
  try {
    const [account] = await db.transaction(async (tx) => {
      await assertActiveClient(fields.clientId!, tx);
      return tx
        .insert(adAccounts)
        .values({
          clientId: fields.clientId!,
          platform: fields.platform!,
          externalAccountId: fields.externalAccountId!,
          name: fields.name!,
          monthlyBudgetCents: fields.monthlyBudgetCents ?? null,
          paceTolerancePct: fields.paceTolerancePct ?? 10,
          paceMinDiffCents: fields.paceMinDiffCents ?? 20000,
          isPrepaid: fields.isPrepaid ?? false,
          active: fields.active ?? true,
        })
        .returning();
    });
    return account;
  } catch (error) {
    rethrowConflict(error);
  }
}

/** Partial update; the identity (client, platform, platform id) never changes. Deactivate instead of deleting. */
export async function updateAdAccount(id: unknown, input: unknown): Promise<AdAccount> {
  const accountId = parseId(id, "Conta de anúncio");
  const reader = new InputReader(input, UPDATE_KEYS);
  const fields = readAccountFields(reader, "update");
  reader.done();

  const changes: PgUpdateSetSource<typeof adAccounts> = {};
  if (fields.name !== undefined) changes.name = fields.name;
  if (fields.monthlyBudgetCents !== undefined) changes.monthlyBudgetCents = fields.monthlyBudgetCents;
  if (fields.paceTolerancePct !== undefined) changes.paceTolerancePct = fields.paceTolerancePct;
  if (fields.paceMinDiffCents !== undefined) changes.paceMinDiffCents = fields.paceMinDiffCents;
  if (fields.isPrepaid !== undefined) changes.isPrepaid = fields.isPrepaid;
  if (fields.active !== undefined) changes.active = fields.active;
  if (Object.keys(changes).length === 0) return getAdAccount(accountId);

  const { db } = getDb();
  const [account] = await db.update(adAccounts).set(changes).where(eq(adAccounts.id, accountId)).returning();
  if (!account) throw new DataError("not_found", "Conta de anúncio não encontrada.");
  return account;
}

export interface DailyRowInput {
  day: string;
  spendCents: number;
  impressions: number;
  clicks: number;
  leads: number | null;
}

/**
 * Stores a collection: rows with activity overwrite the same day (reimport is idempotent), while a
 * day without spend leaves no row — an all-zero reimport even removes a row a previous collection
 * stored, so an adjustment to zero reads as "no data" instead of stale spend.
 */
export async function storeDailyInsights(accountId: string, rows: DailyRowInput[], collectedAt: Date): Promise<void> {
  const active = rows.filter((row) => row.spendCents > 0 || row.impressions > 0 || row.clicks > 0);
  const empty = rows.filter((row) => row.spendCents <= 0 && row.impressions <= 0 && row.clicks <= 0);
  const { db } = getDb();
  await db.transaction(async (tx) => {
    for (const row of active) {
      await tx
        .insert(adAccountDaily)
        .values({
          adAccountId: accountId,
          day: row.day,
          spendCents: row.spendCents,
          impressions: row.impressions,
          clicks: row.clicks,
          leads: row.leads,
          collectedAt,
        })
        .onConflictDoUpdate({
          target: [adAccountDaily.adAccountId, adAccountDaily.day],
          set: {
            spendCents: row.spendCents,
            impressions: row.impressions,
            clicks: row.clicks,
            leads: row.leads,
            collectedAt,
          },
        });
    }
    for (const row of empty) {
      await tx
        .delete(adAccountDaily)
        .where(and(eq(adAccountDaily.adAccountId, accountId), eq(adAccountDaily.day, row.day)));
    }
  });
}

/** Overwrites the last known balance of an account. */
export async function storeBalance(accountId: string, balanceCents: number, collectedAt: Date): Promise<void> {
  const { db } = getDb();
  await db
    .insert(adAccountBalance)
    .values({ adAccountId: accountId, balanceCents, collectedAt })
    .onConflictDoUpdate({
      target: adAccountBalance.adAccountId,
      set: { balanceCents, collectedAt },
    });
}

/** Daily rows of an account between two days (inclusive), oldest first. */
export async function listDailyInsights(accountId: string, fromDay: string, toDay: string): Promise<AdAccountDaily[]> {
  const { db } = getDb();
  return db
    .select()
    .from(adAccountDaily)
    .where(and(eq(adAccountDaily.adAccountId, accountId), between(adAccountDaily.day, fromDay, toDay)))
    .orderBy(asc(adAccountDaily.day));
}

export async function getBalance(accountId: string): Promise<AdAccountBalance | null> {
  const { db } = getDb();
  const [row] = await db.select().from(adAccountBalance).where(eq(adAccountBalance.adAccountId, accountId));
  return row ?? null;
}

/** Month-to-date total in cents from stored rows (a missing day counts as zero). */
export async function monthSpendTotal(accountId: string, monthStart: string, asOf: string): Promise<number> {
  const { db } = getDb();
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${adAccountDaily.spendCents}), 0)::int` })
    .from(adAccountDaily)
    .where(and(eq(adAccountDaily.adAccountId, accountId), between(adAccountDaily.day, monthStart, asOf)));
  return row.total;
}
