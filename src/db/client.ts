import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export function createDb(connectionString: string) {
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 3_000 });
  // pg emits "error" on idle clients (a database restart, for example) and Node aborts the process without a listener
  pool.on("error", (error) => console.error("database pool error:", error.message));
  return { db: drizzle(pool, { schema }), pool };
}
