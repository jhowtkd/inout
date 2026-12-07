import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const REQUIRED_VARIABLES = ["PGHOST", "PGUSER", "PGDATABASE"] as const;

export function createDb() {
  const missing = REQUIRED_VARIABLES.filter((name) => !process.env[name]);
  if (missing.length > 0) throw new Error(`${missing.join(", ")} must be set`);

  // pg reads PGHOST, PGPORT, PGUSER, PGPASSWORD and PGDATABASE itself, so the password never goes through a URL
  const pool = new Pool({ connectionTimeoutMillis: 3_000 });
  // pg emits "error" on idle clients (a database restart, for example) and Node aborts the process without a listener
  pool.on("error", (error) => console.error("database pool error:", error.message));
  return { db: drizzle(pool, { schema }), pool };
}
