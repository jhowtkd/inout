import { writeFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { checkMissedRun, shouldRunNow } from "@/agent";
import { getLastAgentRun } from "@/data/agentAlerts";
import { getDb } from "@/db/client";
import { runConfiguredRound, type ConfiguredRoundDeps } from "./round";

export const HEARTBEAT_INTERVAL_MS = 30_000;
export const HEARTBEAT_FILE = "/tmp/inout-worker-alive";

export interface BeatDeps {
  /** Builds the platform client; tests inject a stub, production uses the Nekt client. */
  buildClient?: ConfiguredRoundDeps["buildClient"];
}

export async function beat(now: Date = new Date(), deps: BeatDeps = {}): Promise<void> {
  const { db } = getDb();
  await db.execute(sql`select 1`);
  await writeFile(HEARTBEAT_FILE, Date.now().toString());
  console.log(`worker alive at ${now.toISOString()}`);
  // The collection runs detached: a stuck platform call must never hold the heartbeat nor the next
  // beats. Overlapping beats serialize on the round lock; agentBeat itself never throws.
  agentBeat(now, deps).catch((error: unknown) => {
    console.error("agent beat failed:", error instanceof Error ? error.message : error);
  });
}

/**
 * The agent schedule, checked on every beat: first the watchdog turns a missing round into an
 * alert, then the Meta Ads round (read through Nekt) runs once per business-day slot (8:30 São Paulo).
 * Checking the miss first keeps a late recovery from hiding the stale morning it replaces. Agent
 * failures are logged and recorded, never fatal to the worker.
 */
export async function agentBeat(now: Date = new Date(), deps: BeatDeps = {}): Promise<void> {
  try {
    await checkMissedRun(now);
    const last = await getLastAgentRun("meta_ads", "scheduled");
    if (shouldRunNow(last?.startedAt ?? null, now)) {
      await runConfiguredRound({ trigger: "scheduled", skipUnlessDue: true }, { now, buildClient: deps.buildClient });
    }
  } catch (error) {
    console.error("agent beat failed:", error instanceof Error ? error.message : error);
  }
}
