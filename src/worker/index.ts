import { closeSharedDb } from "@/db/client";
import { beat, HEARTBEAT_INTERVAL_MS, stopAgentBeats } from "./beat";

const SHUTDOWN_TIMEOUT_MS = 15_000;

let stopping = false;
let timer: ReturnType<typeof setInterval> | undefined;
let firstBeat: Promise<void> = Promise.resolve();

async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  if (timer) clearInterval(timer);
  // Wait for a first beat still starting so the detached round it may start is aborted before closing the pool
  await firstBeat.catch(() => {});
  try {
    await stopAgentBeats(SHUTDOWN_TIMEOUT_MS);
  } catch (error) {
    console.error("worker shutdown failed:", error instanceof Error ? error.message : error);
  }
  try {
    await closeSharedDb();
  } catch (error) {
    console.error("worker database close failed:", error instanceof Error ? error.message : error);
  } finally {
    console.log("worker stopped");
  }
}

// Registered before the first beat: a signal during startup also drains the worker and closes the pool
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void shutdown();
  });
}

firstBeat = beat();
await firstBeat;
if (!stopping) {
  timer = setInterval(() => {
    beat().catch((error) => {
      console.error("worker heartbeat failed:", error);
      process.exit(1);
    });
  }, HEARTBEAT_INTERVAL_MS);
}
