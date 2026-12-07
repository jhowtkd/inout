import { sql } from "drizzle-orm";
import { createDb } from "@/db/client";

function databaseDown() {
  return Response.json({ status: "error", database: "down" }, { status: 503 });
}

export async function GET() {
  try {
    const { db, pool } = createDb();
    try {
      await db.execute(sql`select 1`);
      return Response.json({ status: "ok", database: "up" });
    } finally {
      await pool.end();
    }
  } catch (error) {
    console.error("health check failed:", error instanceof Error ? error.message : "unknown error");
    return databaseDown();
  }
}
