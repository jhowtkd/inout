import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { and, eq, sql } from "drizzle-orm";
import { toAgentDayKey } from "@/agent/calendar";
import { getDb, type DbTransaction } from "@/db/client";
import { assistantOverviewLeases as leases, assistantOverviews as overviews, users } from "@/db/schema";
import { reserveRefresh } from "./history";
import { generate } from "./loop";
import { modelSettings, responsesClient } from "./openai";
import { collectOverview, overviewScope, simpleOverview, type OverviewPacket } from "./overview-packet";

export type Overview = { answer: string; generatedAt: Date };

/** When today's saved summary was generated, if one exists; null before the first load of the day. */
export async function latestOverviewAt(userId: string): Promise<Date | null> {
  const { db } = getDb();
  const [saved] = await db
    .select({ generatedAt: overviews.generatedAt })
    .from(overviews)
    .where(and(eq(overviews.userId, userId), eq(overviews.day, toAgentDayKey(new Date()))));
  return saved?.generatedAt ?? null;
}

async function readScope(tx: DbTransaction, userId: string) {
  const [user] = await tx.select({ role: users.role }).from(users).where(eq(users.id, userId)).for("share");
  if (!user) throw new Error("Usuário não encontrado.");
  const admin = user.role === "admin";
  const { scope, taskIds } = await overviewScope(tx, userId, admin);
  const clientIds = scope.map(c => c.id).join(",");
  const scopeHash = createHash("sha256").update(admin ? clientIds : clientIds + "|" + taskIds.join(",")).digest("hex");
  return { admin, scope, scopeHash };
}

async function prepare(tx: DbTransaction, userId: string, day: string, refresh: boolean, deadline: number, signal?: AbortSignal) {
  // Don't queue connections behind another tab collecting the packet.
  const lock = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtextextended(${"overview:" + userId + ":" + day}, 0)) as acquired`);
  if (!lock.rows[0].acquired) return null;
  const owner = and(eq(leases.userId, userId), eq(leases.day, day));
  await tx.delete(leases).where(and(owner, sql`${leases.expiresAt} <= now()`));
  const [active] = await tx.select({ token: leases.token }).from(leases).where(owner);
  if (active) return null;

  const start = Date.now();
  const { admin, scope, scopeHash } = await readScope(tx, userId);
  let key = process.env.OPENAI_API_KEY?.trim();
  if (!refresh) {
    const [saved] = await tx.select().from(overviews)
      .where(and(eq(overviews.userId, userId), eq(overviews.day, day)));
    if (saved && saved.admin === admin && saved.scopeHash === scopeHash) {
      const answer = !key && saved.model ? simpleOverview(saved.packet as OverviewPacket) : saved.answer;
      return { overview: { answer, generatedAt: saved.generatedAt } };
    }
    // A changed scope invalidates the snapshot, not the daily call limit.
    if (saved) key = undefined;
    if (process.env.ASSISTANT_DAILY_OVERVIEW === "off") return { overview: null };
  }

  const packet = await collectOverview(tx, userId, admin, day, scope);
  if (signal?.aborted) return null;
  if (Date.now() >= deadline) return null;
  const [lease] = await tx.insert(leases).values({
    userId, day, expiresAt: sql`clock_timestamp() + interval '75 seconds'`,
  }).returning();
  return { lease, admin, packet, scopeHash, key, start };
}

export async function dailyOverview(userId: string, refresh: boolean, signal?: AbortSignal): Promise<
  { overview: Overview | null } | { error: string; status: 409 | 429 | 499 | 503 }
> {
  const day = toAgentDayKey(new Date());
  if (refresh) {
    const error = await reserveRefresh(userId);
    if (error) return { error, status: 429 };
  }

  const { db } = getDb();
  const deadline = Date.now() + 90_000;
  let delay = 100;
  while (!signal?.aborted) {
    if (Date.now() >= deadline) {
      return { error: "O resumo ainda está sendo gerado. Tente de novo em instantes.", status: 503 };
    }
    const job = await db.transaction(tx => prepare(tx, userId, day, refresh, deadline, signal));
    if (!job) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) continue;
      try {
        await wait(Math.min(delay + Math.random() * 100, remaining), undefined, { signal });
      } catch (error) {
        if (!signal?.aborted) throw error;
        break;
      }
      delay = Math.min(delay * 2, 1000);
      continue;
    }
    if (!job.lease) return { overview: job.overview };

    // Once we own the lease, finish publishing even if the tab closes.
    const { lease, key, start } = job;
    try {
      const settings = modelSettings();
      const result = key ? await generate({ ...settings, packet: job.packet }, responsesClient(key)) : null;
      const overview = await db.transaction(async tx => {
        // Only the current owner can publish; a late response must not replace its successor.
        const [claimed] = await tx.delete(leases).where(and(
          eq(leases.userId, userId), eq(leases.day, day), eq(leases.token, lease.token),
        )).returning({ valid: sql<boolean>`${leases.expiresAt} > clock_timestamp()` });
        if (!claimed || (refresh && !claimed.valid)) return null;

        const { admin, scope, scopeHash } = await readScope(tx, userId);
        const changed = admin !== job.admin || scopeHash !== job.scopeHash;
        const packet = changed ? await collectOverview(tx, userId, admin, day, scope) : job.packet;
        const error = result?.error ?? null;
        const answer = changed ? simpleOverview(packet) : result?.answer ??
          ((error ? "Não foi possível gerar o texto com IA.\n\n" : "") + simpleOverview(packet));
        const generatedAt = new Date();
        const snapshot = {
          admin, scopeHash, packet, answer, error, generatedAt, durationMs: generatedAt.getTime() - start,
          model: key ? settings.model : null, inputTokens: result?.inputTokens ?? 0, outputTokens: result?.outputTokens ?? 0,
        };
        await tx.insert(overviews).values({ userId, day, ...snapshot })
          .onConflictDoUpdate({ target: [overviews.userId, overviews.day], set: snapshot });
        return { answer, generatedAt };
      });
      if (overview) return { overview };
      if (refresh) return { error: "Não foi possível confirmar a atualização. Tente de novo.", status: 409 };
    } catch (error) {
      // The publish transaction rolled back the lease claim; release it so the next tab can retry now.
      try {
        await db.delete(leases).where(and(
          eq(leases.userId, userId), eq(leases.day, day), eq(leases.token, lease.token),
        ));
      } catch {
        // Best effort: the lease expires on its own in 75 seconds.
      }
      throw error;
    }
  }
  return { error: "Pedido cancelado.", status: 499 };
}
