import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { agentRuns, agentRunRequests } from "@/db/schema";
import { DataError, isDataError, pgErrorCode } from "./errors";
import type { AgentName, AgentRunRequest, AgentRunRequestWithRun } from "./types";
import { parseId } from "./validation";

/** Minimum wait between two "Rodar agora" requests, even after the first one already finished (D4). */
export const AGENT_RUN_REQUEST_COOLDOWN_MS = 10 * 60_000;

const REQUEST_LOCK_KEY = "inout:agent:meta_ads:request";

/**
 * Records an admin's request for a manual round. Refuses while a request is still pending or running
 * and for ten minutes after the latest request (D4). The advisory transaction lock serializes
 * simultaneous clicks; the partial unique index on live requests is the database backstop.
 */
export async function requestAgentRun(requestedBy: unknown, now: Date = new Date()): Promise<AgentRunRequest> {
  const userId = parseId(requestedBy, "Usuário");
  if (Number.isNaN(now.getTime())) throw new DataError("invalid_input", "Data do pedido inválida.");
  const { db } = getDb();
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${REQUEST_LOCK_KEY}))`);
      const [latest] = await tx
        .select()
        .from(agentRunRequests)
        .where(eq(agentRunRequests.agent, "meta_ads"))
        .orderBy(desc(agentRunRequests.requestedAt))
        .limit(1);
      if (latest && (latest.status === "pending" || latest.status === "running")) {
        throw new DataError(
          "conflict",
          latest.status === "pending"
            ? "Já existe um pedido de rodada aguardando o worker."
            : "A rodada pedida ainda está em andamento.",
        );
      }
      if (latest && now.getTime() - latest.requestedAt.getTime() < AGENT_RUN_REQUEST_COOLDOWN_MS) {
        throw new DataError("conflict", "Aguarde 10 minutos entre pedidos de rodada.");
      }
      const [created] = await tx
        .insert(agentRunRequests)
        .values({ agent: "meta_ads", requestedBy: userId, requestedAt: now, status: "pending" })
        .returning();
      return created;
    });
  } catch (error) {
    if (isDataError(error)) throw error;
    if (pgErrorCode(error).code === "23505") {
      throw new DataError("conflict", "Já existe um pedido de rodada aguardando o worker.");
    }
    throw error;
  }
}

/** Latest request of an agent with the run that answered it, or null when nobody ever asked. */
export async function getLatestAgentRunRequest(agent: AgentName = "meta_ads"): Promise<AgentRunRequestWithRun | null> {
  const { db } = getDb();
  const [row] = await db
    .select({ request: agentRunRequests, run: agentRuns })
    .from(agentRunRequests)
    .leftJoin(agentRuns, eq(agentRunRequests.runId, agentRuns.id))
    .where(eq(agentRunRequests.agent, agent))
    .orderBy(desc(agentRunRequests.requestedAt))
    .limit(1);
  if (!row) return null;
  return { ...row.request, run: row.run ?? null };
}
