import { writeFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { createDb } from "@/db/client";

const HEARTBEAT_INTERVAL_MS = 30_000;
const HEARTBEAT_FILE = "/tmp/inout-worker-alive";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required");

const { db, pool } = createDb(connectionString);

async function beat() {
  await db.execute(sql`select 1`);
  await writeFile(HEARTBEAT_FILE, Date.now().toString());
  console.log(`worker alive at ${new Date().toISOString()}`);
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
