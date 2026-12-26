import { lastSlotBefore } from "@/agent/schedule";
import type { AgentRun } from "@/data/types";

/** The latest round, null when there was none, or "failed" when the page could not read it (#167). */
export type AgentRunRead = AgentRun | null | "failed";

/** "unknown" is the round that could not be read, which says nothing about the agent. */
export type QuietState = "unknown" | "never" | "running" | "failed" | "stale" | "ok";

/**
 * Which quiet story to tell when no alert is open: only a successful round covering the latest
 * slot is "all clear". A failure, a running round or a stale round means the numbers may be
 * outdated, and says so instead of celebrating.
 */
export function quietState(lastRun: AgentRunRead, now: Date): QuietState {
  if (lastRun === "failed") return "unknown";
  if (!lastRun) return "never";
  if (lastRun.status === "running") return "running";
  if (lastRun.status === "failed") return "failed";
  return lastRun.startedAt.getTime() >= lastSlotBefore(now).getTime() ? "ok" : "stale";
}
