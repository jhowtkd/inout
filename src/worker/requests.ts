import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db/client";
import { agentRuns, agentRunRequests } from "@/db/schema";
import { runConfiguredRound, type ConfiguredRoundDeps } from "./round";

export interface RunRequestDeps {
  buildClient?: ConfiguredRoundDeps["buildClient"];
  signal?: AbortSignal;
}

/**
 * Reads the "Rodar agora" queue: reconciles requests marked running with the run that answers them
 * (a watchdog-failed run turns its request failed, a finished one turns it done) and runs the oldest
 * pending request as a manual round. The round lock inside runConfiguredRound serializes it with the
 * schedule; when another round holds the lock the request stays pending for the next beat. A manual
 * round neither holds the scheduled slot off nor resolves the schedule's alerts (see agent/run.ts).
 */
export async function processAgentRunRequests(now: Date = new Date(), deps: RunRequestDeps = {}): Promise<void> {
  const { db } = getDb();
  const running = await db
    .select({ requestId: agentRunRequests.id, runId: agentRunRequests.runId, runStatus: agentRuns.status })
    .from(agentRunRequests)
    .leftJoin(agentRuns, eq(agentRunRequests.runId, agentRuns.id))
    .where(and(eq(agentRunRequests.agent, "meta_ads"), eq(agentRunRequests.status, "running")));
  for (const row of running) {
    if (row.runStatus === "ok" || row.runStatus === "failed") {
      await db
        .update(agentRunRequests)
        .set({ status: row.runStatus === "ok" ? "done" : "failed" })
        .where(and(eq(agentRunRequests.id, row.requestId), eq(agentRunRequests.status, "running")));
    } else if (!row.runId || !row.runStatus) {
      // The linked run disappeared: nothing answered this request, so let the next beat retry it.
      await db
        .update(agentRunRequests)
        .set({ status: "pending", runId: null })
        .where(and(eq(agentRunRequests.id, row.requestId), eq(agentRunRequests.status, "running")));
    }
  }

  const [pending] = await db
    .select()
    .from(agentRunRequests)
    .where(and(eq(agentRunRequests.agent, "meta_ads"), eq(agentRunRequests.status, "pending")))
    .orderBy(asc(agentRunRequests.requestedAt))
    .limit(1);
  if (!pending) return;

  const { result } = await runConfiguredRound(
    {
      trigger: "manual",
      ...(deps.signal ? { signal: deps.signal } : {}),
      onRunStarted: async (run) => {
        await db
          .update(agentRunRequests)
          .set({ status: "running", runId: run.id })
          .where(and(eq(agentRunRequests.id, pending.id), eq(agentRunRequests.status, "pending")));
      },
    },
    { now, buildClient: deps.buildClient },
  );
  // Locked by another round (or skipped): the request stays pending for the next beat.
  if (result.status !== "ran") return;
  await db
    .update(agentRunRequests)
    .set({ status: result.run.status === "failed" ? "failed" : "done", runId: result.run.id })
    .where(and(eq(agentRunRequests.id, pending.id), inArray(agentRunRequests.status, ["pending", "running"])));
}
