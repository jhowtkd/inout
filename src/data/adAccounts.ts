import { and, asc, between, eq, gte, inArray, isNotNull, isNull, lte, notInArray, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { collectionWindowStart, monthKeyOf, nextMonthKey, previousDayKey, toAgentDayKey } from "@/agent/calendar";
import { getDb, type Database, type DbTransaction } from "@/db/client";
import { adAccountActiveAds, adAccountBalance, adAccountBudgets, adAccountCollectedDays, adAccountDaily, adAccounts, agentAlerts, clients } from "@/db/schema";
import { resolveAccountAlerts } from "./agentAlerts";
import { assertActiveClient } from "./clients";
import { DataError, pgErrorCode } from "./errors";
import {
  AD_PLATFORMS,
  type AdAccount,
  type AdAccountBalance,
  type AdAccountBudget,
  type AdAccountDaily,
  type AdAccountWithBudgets,
  type AdPlatform,
} from "./types";
import { InputReader, parseId } from "./validation";

const ACCOUNT_KEYS = [
  "clientId",
  "platform",
  "externalAccountId",
  "name",
  "nektSourceSlug",
  "monthlyBudgetCents",
  "nextMonthBudgetCents",
  "budgetMonth",
  "paceTolerancePct",
  "paceMinDiffCents",
  "isPrepaid",
  "active",
] as const;
// The identity (client, platform, platform id) never changes, so an update carrying one is rejected
// as an unknown field.
const UPDATE_KEYS = [
  "name",
  "nektSourceSlug",
  "monthlyBudgetCents",
  "nextMonthBudgetCents",
  "budgetMonth",
  "paceTolerancePct",
  "paceMinDiffCents",
  "isPrepaid",
  "active",
] as const;
const NAME_MAX = 120;
const EXTERNAL_ID_PATTERN = /^\d{1,32}$/;
/** The slug of a Nekt source goes into a request path, so only these characters are ever accepted. */
export const NEKT_SOURCE_SLUG_PATTERN = /^[-a-zA-Z0-9_]+$/;
export const NEKT_SOURCE_SLUG_MAX = 100;
const MONTH_KEY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const CENTS_MAX = 2147483647;

/** The "YYYY-MM" the monthlyBudgetCents field refers to: this month in the agency zone. */
function currentMonthKey(): string {
  return monthKeyOf(toAgentDayKey(new Date()));
}

const STALE_FORM_MONTH =
  "O mês virou enquanto o formulário estava aberto. Feche e reabra o formulário para conferir as verbas antes de salvar.";

/**
 * Refuses a budget save whose form opened in another month: the numbers on screen belong to the
 * months the form showed, never to the server's new ones. Callers compute `current` once, inside
 * the transaction, and write both budgets from that same value — so a save that waited on a row
 * lock past midnight is refused and rolled back whole instead of landing in the new month.
 */
function assertBudgetMonthIsCurrent(
  fields: {
    budgetMonth?: string;
    monthlyBudgetCents?: number | null;
    nextMonthBudgetCents?: number | null;
  },
  current: string,
): void {
  const touchesBudgets = fields.monthlyBudgetCents !== undefined || fields.nextMonthBudgetCents !== undefined;
  if (touchesBudgets && fields.budgetMonth !== undefined && fields.budgetMonth !== current) {
    throw new DataError("invalid_input", STALE_FORM_MONTH);
  }
}

/** Upserts (or clears, when null) the planned budget of one account and month. */
async function syncBudget(
  tx: DbTransaction,
  accountId: string,
  month: string,
  budgetCents: number | null,
): Promise<void> {
  if (budgetCents === null) {
    await tx
      .delete(adAccountBudgets)
      .where(and(eq(adAccountBudgets.adAccountId, accountId), eq(adAccountBudgets.month, month)));
    return;
  }
  await tx
    .insert(adAccountBudgets)
    .values({ adAccountId: accountId, month, budgetCents })
    .onConflictDoUpdate({ target: [adAccountBudgets.adAccountId, adAccountBudgets.month], set: { budgetCents } });
}

type Reader = Pick<Database, "select">;

/** Attaches each account's budgets by month (oldest first) in one extra query. */
async function withBudgets<T extends AdAccount>(accounts: T[], db: Reader = getDb().db): Promise<(T & { budgets: AdAccountBudget[] })[]> {
  if (accounts.length === 0) return [];
  const rows = await db
    .select()
    .from(adAccountBudgets)
    .where(
      inArray(
        adAccountBudgets.adAccountId,
        accounts.map((account) => account.id),
      ),
    )
    .orderBy(asc(adAccountBudgets.month));
  const byAccount = new Map<string, AdAccountBudget[]>();
  for (const row of rows) {
    const list = byAccount.get(row.adAccountId) ?? [];
    list.push(row);
    byAccount.set(row.adAccountId, list);
  }
  return accounts.map((account) => ({ ...account, budgets: byAccount.get(account.id) ?? [] }));
}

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
  // Empty or null clears the source: the account then waits, uncollected, for someone to register it.
  const nektSourceSlug = reader.has("nektSourceSlug")
    ? reader.nullableText("nektSourceSlug", {
        max: NEKT_SOURCE_SLUG_MAX,
        label: "Fonte na Nekt",
        pattern: NEKT_SOURCE_SLUG_PATTERN,
        patternMessage: "Fonte na Nekt: use só letras, números, hífen e sublinhado.",
      })
    : undefined;
  const monthlyBudgetCents = reader.has("monthlyBudgetCents")
    ? reader.nullableInt("monthlyBudgetCents", { min: 1, max: CENTS_MAX, label: "Verba do mês" })
    : undefined;
  const nextMonthBudgetCents = reader.has("nextMonthBudgetCents")
    ? reader.nullableInt("nextMonthBudgetCents", { min: 1, max: CENTS_MAX, label: "Verba do próximo mês" })
    : undefined;
  const budgetMonth = reader.has("budgetMonth")
    ? reader.string("budgetMonth", {
        max: 7,
        label: "Mês de referência",
        pattern: MONTH_KEY_PATTERN,
        patternMessage: "Mês de referência: use o formato AAAA-MM.",
      })
    : undefined;
  const paceTolerancePct = reader.has("paceTolerancePct")
    ? reader.int("paceTolerancePct", { min: 0, max: 100, label: "Tolerância do ritmo" })
    : undefined;
  const paceMinDiffCents = reader.has("paceMinDiffCents")
    ? reader.int("paceMinDiffCents", { min: 0, max: CENTS_MAX, label: "Diferença mínima" })
    : undefined;
  const isPrepaid = reader.has("isPrepaid") ? reader.boolean("isPrepaid", "Pré-paga") : undefined;
  const active = reader.has("active") ? reader.boolean("active", "Ativa") : undefined;
  return {
    clientId,
    platform,
    externalAccountId,
    name,
    nektSourceSlug,
    monthlyBudgetCents,
    nextMonthBudgetCents,
    budgetMonth,
    paceTolerancePct,
    paceMinDiffCents,
    isPrepaid,
    active,
  };
}

function rethrowConflict(error: unknown): never {
  const { code, constraint } = pgErrorCode(error);
  if (code === "23505" && constraint === "ad_accounts_platform_external_uniq") {
    throw new DataError("conflict", DUPLICATE_ACCOUNT, { externalAccountId: DUPLICATE_ACCOUNT });
  }
  throw error;
}

/** Accounts of a client (or every account when no client is given), ordered by name, with budgets. */
export async function listAdAccounts(clientId?: unknown, db: Reader = getDb().db): Promise<AdAccountWithBudgets[]> {
  const filter = clientId === undefined ? undefined : eq(adAccounts.clientId, parseId(clientId, "Cliente"));
  return withBudgets(await db.select().from(adAccounts).where(filter).orderBy(asc(adAccounts.name), asc(adAccounts.id)), db);
}

/** Active accounts of a platform with live clients, for the collection round, in stable order, with budgets. */
export async function listActiveAdAccounts(platform: AdPlatform): Promise<AdAccountWithBudgets[]> {
  const { db } = getDb();
  const accounts = await db
    .select({
      id: adAccounts.id,
      clientId: adAccounts.clientId,
      platform: adAccounts.platform,
      externalAccountId: adAccounts.externalAccountId,
      name: adAccounts.name,
      nektSourceSlug: adAccounts.nektSourceSlug,
      monthlyBudgetCents: adAccounts.monthlyBudgetCents,
      paceTolerancePct: adAccounts.paceTolerancePct,
      paceMinDiffCents: adAccounts.paceMinDiffCents,
      isPrepaid: adAccounts.isPrepaid,
      active: adAccounts.active,
      createdAt: adAccounts.createdAt,
      updatedAt: adAccounts.updatedAt,
    })
    .from(adAccounts)
    .innerJoin(clients, eq(adAccounts.clientId, clients.id))
    .where(and(eq(adAccounts.platform, platform), eq(adAccounts.active, true), isNull(clients.archivedAt)))
    .orderBy(asc(adAccounts.name), asc(adAccounts.id));
  return withBudgets(accounts);
}

/**
 * Whether the round may publish for an account right now: still active, and its client not
 * archived since the round listed it. The round re-checks after collecting, before publishing.
 */
export async function isAccountCollectible(accountId: string, sourceSlug?: string): Promise<boolean> {
  const { db } = getDb();
  const [row] = await db
    .select({ id: adAccounts.id })
    .from(adAccounts)
    .innerJoin(clients, eq(adAccounts.clientId, clients.id))
    .where(and(
      eq(adAccounts.id, accountId), eq(adAccounts.active, true), isNull(clients.archivedAt),
      sourceSlug === undefined ? undefined : eq(adAccounts.nektSourceSlug, sourceSlug),
    ));
  return row !== undefined;
}

export async function getAdAccount(id: unknown): Promise<AdAccountWithBudgets> {
  const accountId = parseId(id, "Conta de anúncio");
  const { db } = getDb();
  const [account] = await db.select().from(adAccounts).where(eq(adAccounts.id, accountId));
  if (!account) throw new DataError("not_found", "Conta de anúncio não encontrada.");
  const [withBudget] = await withBudgets([account]);
  return withBudget;
}

/** Planned budget of an account in a month ("YYYY-MM"), or null when that month has none. */
export async function getAccountBudgetForMonth(accountId: string, month: string): Promise<number | null> {
  const { db } = getDb();
  const [row] = await db
    .select({ budgetCents: adAccountBudgets.budgetCents })
    .from(adAccountBudgets)
    .where(and(eq(adAccountBudgets.adAccountId, accountId), eq(adAccountBudgets.month, month)));
  return row?.budgetCents ?? null;
}

/**
 * Sets (or clears, with null) the planned budget of one month without touching any other: the
 * closing of a month always judges it against its own budget. Setting the current month also
 * mirrors ad_accounts.monthly_budget_cents for display.
 */
export async function setAccountBudgetForMonth(
  id: unknown,
  month: unknown,
  budgetCents: unknown,
): Promise<AdAccountBudget | null> {
  const accountId = parseId(id, "Conta de anúncio");
  const reader = new InputReader({ month, budgetCents }, ["month", "budgetCents"]);
  const monthKey = reader.string("month", {
    max: 7,
    label: "Mês",
    pattern: MONTH_KEY_PATTERN,
    patternMessage: "Mês: use o formato AAAA-MM.",
  });
  const cents = reader.nullableInt("budgetCents", { min: 1, max: CENTS_MAX, label: "Verba do mês" });
  reader.done();

  const { db } = getDb();
  return db.transaction(async (tx) => {
    const [account] = await tx.select({ id: adAccounts.id }).from(adAccounts).where(eq(adAccounts.id, accountId));
    if (!account) throw new DataError("not_found", "Conta de anúncio não encontrada.");
    await syncBudget(tx, accountId, monthKey!, cents ?? null);
    if (monthKey === currentMonthKey()) {
      await tx.update(adAccounts).set({ monthlyBudgetCents: cents ?? null }).where(eq(adAccounts.id, accountId));
    }
    return cents === null || cents === undefined ? null : { adAccountId: accountId, month: monthKey!, budgetCents: cents };
  });
}

export async function createAdAccount(input: unknown): Promise<AdAccountWithBudgets> {
  const reader = new InputReader(input, ACCOUNT_KEYS);
  const fields = readAccountFields(reader, "create");
  reader.done();

  const { db } = getDb();
  try {
    const account = await db.transaction(async (tx) => {
      await assertActiveClient(fields.clientId!, tx);
      const [created] = await tx
        .insert(adAccounts)
        .values({
          clientId: fields.clientId!,
          platform: fields.platform!,
          externalAccountId: fields.externalAccountId!,
          name: fields.name!,
          nektSourceSlug: fields.nektSourceSlug ?? null,
          monthlyBudgetCents: fields.monthlyBudgetCents ?? null,
          paceTolerancePct: fields.paceTolerancePct ?? 10,
          paceMinDiffCents: fields.paceMinDiffCents ?? 20000,
          isPrepaid: fields.isPrepaid ?? false,
          active: fields.active ?? true,
        })
        .returning();
      const budgets: AdAccountBudget[] = [];
      const current = currentMonthKey();
      assertBudgetMonthIsCurrent(fields, current);
      if (fields.monthlyBudgetCents !== undefined && fields.monthlyBudgetCents !== null) {
        await syncBudget(tx, created.id, current, fields.monthlyBudgetCents);
        budgets.push({ adAccountId: created.id, month: current, budgetCents: fields.monthlyBudgetCents });
      }
      if (fields.nextMonthBudgetCents !== undefined && fields.nextMonthBudgetCents !== null) {
        const next = nextMonthKey(current);
        await syncBudget(tx, created.id, next, fields.nextMonthBudgetCents);
        budgets.push({ adAccountId: created.id, month: next, budgetCents: fields.nextMonthBudgetCents });
      }
      return { ...created, budgets };
    });
    return account;
  } catch (error) {
    rethrowConflict(error);
  }
}

/**
 * Forgets that the days from `fromDay` on were collected, so the next collection reads them again whole. Only the
 * marks go: the rows of spend stay until a collection replaces them, so an edit never erases the history.
 */
async function forgetCollectedDays(tx: DbTransaction, accountId: string, fromDay: string): Promise<void> {
  await tx
    .delete(adAccountCollectedDays)
    .where(and(eq(adAccountCollectedDays.adAccountId, accountId), gte(adAccountCollectedDays.day, fromDay)));
}

/**
 * Partial update; the identity (client, platform, platform id) never changes. Deactivate instead
 * of deleting. monthlyBudgetCents edits the current month's budget, nextMonthBudgetCents the
 * next one's — each month keeps its own, so an early next-month edit never rewrites this month.
 *
 * A change of the Nekt source (a first one, another one, or none) means the spend already stored for the month
 * under evaluation came from somewhere else: the collected-day marks of that window are forgotten, in the same
 * transaction as the change, so the next collection rereads the whole window from the new source and replaces it
 * before anything is evaluated. Re-sending the same source is not a change.
 */
export async function updateAdAccount(id: unknown, input: unknown): Promise<AdAccountWithBudgets> {
  const accountId = parseId(id, "Conta de anúncio");
  const reader = new InputReader(input, UPDATE_KEYS);
  const fields = readAccountFields(reader, "update");
  reader.done();

  const changes: PgUpdateSetSource<typeof adAccounts> = {};
  if (fields.name !== undefined) changes.name = fields.name;
  if (fields.nektSourceSlug !== undefined) changes.nektSourceSlug = fields.nektSourceSlug;
  if (fields.monthlyBudgetCents !== undefined) changes.monthlyBudgetCents = fields.monthlyBudgetCents;
  if (fields.paceTolerancePct !== undefined) changes.paceTolerancePct = fields.paceTolerancePct;
  if (fields.paceMinDiffCents !== undefined) changes.paceMinDiffCents = fields.paceMinDiffCents;
  if (fields.isPrepaid !== undefined) changes.isPrepaid = fields.isPrepaid;
  if (fields.active !== undefined) changes.active = fields.active;
  const touchesBudgets = fields.monthlyBudgetCents !== undefined || fields.nextMonthBudgetCents !== undefined;
  if (Object.keys(changes).length === 0 && !touchesBudgets) return getAdAccount(accountId);

  const { db } = getDb();
  await db.transaction(async (tx) => {
    // The row is locked before the change, so the source it had is the one the change is compared with.
    let previousSource: string | null | undefined;
    if (fields.nektSourceSlug !== undefined) {
      const [before] = await tx
        .select({ nektSourceSlug: adAccounts.nektSourceSlug })
        .from(adAccounts)
        .where(eq(adAccounts.id, accountId))
        .for("update");
      previousSource = before ? before.nektSourceSlug : undefined;
    }
    let row: AdAccount | undefined;
    if (Object.keys(changes).length > 0) {
      [row] = await tx.update(adAccounts).set(changes).where(eq(adAccounts.id, accountId)).returning();
    } else {
      [row] = await tx.select().from(adAccounts).where(eq(adAccounts.id, accountId));
    }
    const current = currentMonthKey();
    assertBudgetMonthIsCurrent(fields, current);
    if (!row) throw new DataError("not_found", "Conta de anúncio não encontrada.");
    const changedSource = previousSource !== undefined && previousSource !== row.nektSourceSlug;
    if (changedSource || fields.active === false) {
      await tx.delete(adAccountActiveAds).where(eq(adAccountActiveAds.adAccountId, accountId));
    }
    if (changedSource) {
      const dataAsOf = previousDayKey(toAgentDayKey(new Date()));
      await forgetCollectedDays(tx, accountId, collectionWindowStart(dataAsOf));
    }
    if (fields.monthlyBudgetCents !== undefined) await syncBudget(tx, accountId, current, fields.monthlyBudgetCents);
    if (fields.nextMonthBudgetCents !== undefined) {
      await syncBudget(tx, accountId, nextMonthKey(current), fields.nextMonthBudgetCents);
    }
    if (fields.active === false) {
      await resolveAccountAlerts(accountId, tx);
      // Deactivation supersedes undoing a concurrent client archive.
      await tx.update(agentAlerts)
        .set({ stateBeforeArchive: null, updatedAt: sql`${agentAlerts.updatedAt}` })
        .where(and(eq(agentAlerts.adAccountId, accountId), isNotNull(agentAlerts.stateBeforeArchive)));
    }
    return row;
  });
  return getAdAccount(accountId);
}

export interface DailyRowInput {
  day: string;
  spendCents: number;
  impressions: number;
  clicks: number;
  leads: number | null;
}

export interface DayRange {
  /** First day requested, as YYYY-MM-DD (inclusive). */
  from: string;
  /** Last day requested, as YYYY-MM-DD (inclusive). */
  to: string;
}

/** The body of `storeDailyInsights`, on the transaction the caller gives it. */
async function replaceDailyRange(
  tx: Pick<Database, "insert" | "delete">,
  accountId: string,
  rows: DailyRowInput[],
  collectedAt: Date,
  range: DayRange,
): Promise<void> {
  const inRange = rows.filter((row) => row.day >= range.from && row.day <= range.to);
  const active = inRange.filter((row) => row.spendCents > 0 || row.impressions > 0 || row.clicks > 0);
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
  const activeDays = [...new Set(active.map((row) => row.day))];
  await tx
    .delete(adAccountDaily)
    .where(
      and(
        eq(adAccountDaily.adAccountId, accountId),
        between(adAccountDaily.day, range.from, range.to),
        ...(activeDays.length > 0 ? [notInArray(adAccountDaily.day, activeDays)] : []),
      ),
    );
}

/** The body of `markDaysCollected`, on the executor the caller gives it. */
async function insertCollectedDays(
  executor: Pick<Database, "insert">,
  accountId: string,
  from: string,
  to: string,
  collectedAt: Date,
): Promise<void> {
  const start = new Date(`${from}T12:00:00.000Z`);
  const end = new Date(`${to}T12:00:00.000Z`);
  const values: { adAccountId: string; day: string; collectedAt: Date }[] = [];
  for (let cursor = start; cursor <= end; cursor = new Date(cursor.getTime() + 86_400_000)) {
    values.push({ adAccountId: accountId, day: cursor.toISOString().slice(0, 10), collectedAt });
  }
  if (values.length === 0) return;
  await executor.insert(adAccountCollectedDays).values(values).onConflictDoNothing();
}

/**
 * Stores a successful collection by replacing the requested range in one transaction: rows with
 * activity overwrite the same day, while a day the platform omits or reports all-zero leaves no
 * row — a correction to zero reads as "no data" instead of stale spend. Call only after every page
 * arrived; a failed collection stores nothing and deletes nothing.
 */
export async function storeDailyInsights(
  accountId: string,
  rows: DailyRowInput[],
  collectedAt: Date,
  range: DayRange,
): Promise<void> {
  const { db } = getDb();
  await db.transaction((tx) => replaceDailyRange(tx, accountId, rows, collectedAt, range));
}

/**
 * Records a successfully collected range, even when the platform reported no rows for it, so the
 * next round treats those days as covered instead of a gap. Idempotent: re-marking changes nothing.
 */
export async function markDaysCollected(
  accountId: string,
  from: string,
  to: string,
  collectedAt: Date,
): Promise<void> {
  const { db } = getDb();
  await insertCollectedDays(db, accountId, from, to, collectedAt);
}

/** What a collection was read for: the account, and the Nekt source its rows came from. */
export interface CollectionTarget {
  accountId: string;
  /** The platform id the platform was asked about. */
  externalAccountId: string;
  /** The source the platform was asked through. */
  nektSourceSlug: string;
}

const REGISTRATION_CHANGED =
  "O cadastro da conta mudou durante a leitura; a resposta foi descartada e a conta será lida de novo na próxima rodada.";

/**
 * Stores a collection only if the account is still registered the way it was when the platform was asked:
 * the same platform id and the same Nekt source. The check and the write are one transaction that starts by
 * locking the account row (`SELECT … FOR UPDATE`), so an edit of the registration either committed before the
 * check — and the response, which came from the old registration, is discarded with a `conflict` and nothing is
 * written — or waits until the write is done, and then forgets the marks it just made (see `updateAdAccount`).
 * The rows and the collected-day marks land together or not at all.
 */
export async function storeCollectedRange(
  target: CollectionTarget,
  rows: DailyRowInput[],
  collectedAt: Date,
  range: DayRange,
): Promise<void> {
  const { db } = getDb();
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ externalAccountId: adAccounts.externalAccountId, nektSourceSlug: adAccounts.nektSourceSlug })
      .from(adAccounts)
      .where(eq(adAccounts.id, target.accountId))
      .for("update");
    if (
      !current ||
      current.externalAccountId !== target.externalAccountId ||
      current.nektSourceSlug !== target.nektSourceSlug
    ) {
      throw new DataError("conflict", REGISTRATION_CHANGED);
    }
    await replaceDailyRange(tx, target.accountId, rows, collectedAt, range);
    await insertCollectedDays(tx, target.accountId, range.from, range.to, collectedAt);
  });
}

/** Latest collected day of an account at or before `through` (YYYY-MM-DD), or null when none. */
export async function getLastCollectedDay(accountId: string, through: string): Promise<string | null> {
  const { db } = getDb();
  const [row] = await db
    .select({ day: sql<string | null>`max(${adAccountCollectedDays.day})` })
    .from(adAccountCollectedDays)
    .where(and(eq(adAccountCollectedDays.adAccountId, accountId), lte(adAccountCollectedDays.day, through)));
  return row?.day ?? null;
}

/** A concurrent change of source either wins the lock or invalidates this count on its own commit. */
export async function storeActiveAds(account: AdAccount, count: number, syncedAt: Date) {
  const { db } = getDb();
  await db.transaction(async tx => {
    const [current] = await tx.select({ source: adAccounts.nektSourceSlug, active: adAccounts.active })
      .from(adAccounts).where(eq(adAccounts.id, account.id)).for("update");
    if (!current?.active || current.source !== account.nektSourceSlug) return;
    await tx.insert(adAccountActiveAds).values({ adAccountId: account.id, count, syncedAt });
  });
}

/** Keep uncollected accounts in the result so the assistant cannot report a partial total. */
export async function listActiveAdCounts(clientId: string) {
  return getDb().db.select({ count: adAccountActiveAds.count, syncedAt: adAccountActiveAds.syncedAt })
    .from(adAccounts)
    .innerJoin(clients, eq(adAccounts.clientId, clients.id))
    .leftJoin(adAccountActiveAds, eq(adAccounts.id, adAccountActiveAds.adAccountId))
    .where(and(eq(adAccounts.clientId, clientId), eq(adAccounts.platform, "meta"), eq(adAccounts.active, true), isNull(clients.archivedAt)));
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

/** One aggregate per account with observations, never a guess about missing days. */
export async function dailyTotals(ids: string[], from: string, to: string, db: Reader = getDb().db) {
  const d = adAccountDaily;
  return db.select({
    id: d.adAccountId,
    asOf: sql<string>`max(${d.day})::text`,
    cents: sql`sum(${d.spendCents})`.mapWith(Number),
    impressions: sql`sum(${d.impressions})`.mapWith(Number),
    clicks: sql`sum(${d.clicks})`.mapWith(Number),
    leads: sql<number | null>`case when count(*) = count(${d.leads}) then sum(${d.leads}) end`.mapWith(Number),
  }).from(d).where(and(inArray(d.adAccountId, ids), between(d.day, from, to))).groupBy(d.adAccountId);
}
