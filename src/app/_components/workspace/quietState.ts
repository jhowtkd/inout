import { lastSlotBefore } from "@/agent/schedule";
import type { AgentRun } from "@/data/types";

export type QuietState = "never" | "running" | "failed" | "stale" | "ok";

/**
 * Which quiet story to tell when no alert is open: only a successful round covering the latest
 * slot is "all clear". A failure, a running round or a stale round means the numbers may be
 * outdated, and says so instead of celebrating.
 */
export function quietState(lastRun: AgentRun | null, now: Date): QuietState {
  if (!lastRun) return "never";
  if (lastRun.status === "running") return "running";
  if (lastRun.status === "failed") return "failed";
  return lastRun.startedAt.getTime() >= lastSlotBefore(now).getTime() ? "ok" : "stale";
}
