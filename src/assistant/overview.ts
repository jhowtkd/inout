import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { toAgentDayKey } from "@/agent/calendar";
import { getDb } from "@/db/client";
import { assistantOverviews as overviews } from "@/db/schema";
import { reserveRefresh } from "./history";
import { generate } from "./loop";
import { modelSettings, responsesClient } from "./openai";
import { collectOverview, overviewScope, simpleOverview, type OverviewPacket } from "./overview-packet";

export type Overview = { answer: string; generatedAt: Date };

export async function dailyOverview(userId: string, admin: boolean, refresh: boolean): Promise<
  { overview: Overview | null } | { error: string }
> {
  const day = toAgentDayKey(new Date());
  if (refresh) {
    const error = await reserveRefresh(userId);
    if (error) return { error };
  }

  return getDb().db.transaction(async tx => {
    // Separate from the quota lock. All reads use this connection; waiting tabs
    // see the committed snapshot at READ COMMITTED. Rollback also frees the lock.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"overview:" + userId + ":" + day}, 0))`);
    const scope = await overviewScope(tx, userId, admin);
    const scopeHash = createHash("sha256").update(scope.map(c => c.id).join(",")).digest("hex");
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

    const start = Date.now();
    const packet = await collectOverview(tx, userId, admin, day, scope);
    const settings = modelSettings();
    const result = key ? await generate({ ...settings, packet }, responsesClient(key)) : null;
    const error = result?.error ?? null;
    const answer = result?.answer ?? ((error ? "Não foi possível gerar o texto com IA.\n\n" : "") + simpleOverview(packet));
    const generatedAt = new Date();
    const snapshot = {
      admin, scopeHash, packet, answer, error, generatedAt, durationMs: generatedAt.getTime() - start,
      model: key ? settings.model : null, inputTokens: result?.inputTokens ?? 0, outputTokens: result?.outputTokens ?? 0,
    };
    await tx.insert(overviews).values({ userId, day, ...snapshot })
      .onConflictDoUpdate({ target: [overviews.userId, overviews.day], set: snapshot });
    return { overview: { answer, generatedAt } };
  });
}
