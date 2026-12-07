import { sql } from "drizzle-orm";
import { createDb } from "@/db/client";

function databaseDown() {
  return Response.json({ status: "error", database: "down" }, { status: 503 });
}

export async function GET() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return databaseDown();

  const { db, pool } = createDb(connectionString);
  try {
    await db.execute(sql`select 1`);
    return Response.json({ status: "ok", database: "up" });
  } catch (error) {
    console.error("health check: database unreachable", error instanceof Error ? error.name : "unknown error");
    return databaseDown();
  } finally {
    await pool.end();
  }
}
