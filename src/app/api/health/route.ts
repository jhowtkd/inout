import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";

function databaseDown() {
  return Response.json({ status: "error", database: "down" }, { status: 503 });
}

export async function GET() {
  try {
    // The shared pool of the process: a health probe every 30s must not open and close a pool each time
    await getDb().db.execute(sql`select 1`);
    return Response.json({ status: "ok", database: "up" });
  } catch (error) {
    console.error("health check failed:", error instanceof Error ? error.message : "unknown error");
    return databaseDown();
  }
}
