import { closeSharedDb } from "@/db/client";
import { beat, HEARTBEAT_INTERVAL_MS } from "./beat";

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
    await closeSharedDb();
    console.log("worker stopped");
  });
}
