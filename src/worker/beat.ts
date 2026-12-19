import { writeFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { checkMissedRun, shouldRunNow } from "@/agent";
import { getLastAgentRun } from "@/data/agentAlerts";
import { getDb } from "@/db/client";
import { processAgentRunRequests } from "./requests";
import { runConfiguredRound, type ConfiguredRoundDeps } from "./round";

export const HEARTBEAT_INTERVAL_MS = 30_000;
export const HEARTBEAT_FILE = "/tmp/inout-worker-alive";

// Runs started from a beat (detached from the heartbeat). Shutdown aborts their waits and waits for
// them to settle before the shared database pool is closed.
const activeBeats = new Map<AbortController, Promise<void>>();

/** Cancels in-flight waits and waits up to `timeoutMs` for running beats to settle. */
export async function stopAgentBeats(timeoutMs = 15_000): Promise<void> {
  const pending = [...activeBeats.values()];
  if (pending.length === 0) return;
  for (const controller of activeBeats.keys()) controller.abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.allSettled(pending),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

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
  const controller = new AbortController();
  const running = agentBeat(now, deps, controller.signal).finally(() => {
    activeBeats.delete(controller);
  });
  activeBeats.set(controller, running);
  running.catch((error: unknown) => {
    console.error("agent beat failed:", error instanceof Error ? error.message : error);
  });
}

/**
 * The agent schedule, checked on every beat: first the watchdog turns a missing round into an
 * alert, then the Meta Ads round (read through Nekt) runs once per business-day slot (8:30 São Paulo),
 * and finally any pending "Rodar agora" request runs as a manual round. Checking the miss first keeps
 * a late recovery from hiding the stale morning it replaces. Agent failures are logged and recorded,
 * never fatal to the worker.
 */
export async function agentBeat(now: Date = new Date(), deps: BeatDeps = {}, signal?: AbortSignal): Promise<void> {
  try {
    await checkMissedRun(now);
    const last = await getLastAgentRun("meta_ads", "scheduled");
    if (shouldRunNow(last?.startedAt ?? null, now)) {
      await runConfiguredRound(
        { trigger: "scheduled", skipUnlessDue: true, ...(signal ? { signal } : {}) },
        { now, buildClient: deps.buildClient },
      );
    }
    // "Rodar agora": pending admin requests run as manual rounds, never as the scheduled slot.
    await processAgentRunRequests(now, {
      buildClient: deps.buildClient,
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    console.error("agent beat failed:", error instanceof Error ? error.message : error);
  }
}
