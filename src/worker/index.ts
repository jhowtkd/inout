import { closeSharedDb } from "@/db/client";
import { beat, HEARTBEAT_INTERVAL_MS, stopAgentBeats } from "./beat";

const SHUTDOWN_TIMEOUT_MS = 15_000;

await beat();
const timer = setInterval(() => {
  beat().catch((error) => {
    console.error("worker heartbeat failed:", error);
    process.exit(1);
  });
}, HEARTBEAT_INTERVAL_MS);

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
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

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void shutdown();
  });
}
