import { writeFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { MetaAdsClient } from "@/ads";
import { checkMissedRun, recordMisconfiguredRun, runMetaAdsRound, shouldRunNow } from "@/agent";
import { getLastAgentRun } from "@/data/agentAlerts";
import { createDb } from "@/db/client";
import { readMetaConfig } from "./metaConfig";

const HEARTBEAT_INTERVAL_MS = 30_000;
const HEARTBEAT_FILE = "/tmp/inout-worker-alive";

const { db, pool } = createDb();

async function beat() {
  await db.execute(sql`select 1`);
  await writeFile(HEARTBEAT_FILE, Date.now().toString());
  console.log(`worker alive at ${new Date().toISOString()}`);
  await agentBeat(new Date());
}

/**
 * The agent schedule, checked on every beat: the Meta Ads round runs once per business-day slot
 * (8:30 São Paulo), then the watchdog turns a missing round into an alert. Agent failures are
 * logged and recorded, never fatal to the worker.
 */
async function agentBeat(now: Date) {
  try {
    const last = await getLastAgentRun("meta_ads");
    if (shouldRunNow(last?.startedAt ?? null, now)) {
      const config = readMetaConfig();
      if (!config) {
        await recordMisconfiguredRun(now);
      } else {
        await runMetaAdsRound(new MetaAdsClient(config), now);
      }
    }
    await checkMissedRun(now);
  } catch (error) {
    console.error("agent beat failed:", error instanceof Error ? error.message : error);
  }
}

await beat();
const timer = setInterval(() => {
  beat().catch((error) => {
    console.error("worker heartbeat failed:", error);
    process.exit(1);
  });
}, HEARTBEAT_INTERVAL_MS);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    clearInterval(timer);
    await pool.end();
    console.log("worker stopped");
  });
}
