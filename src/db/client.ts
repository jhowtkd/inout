import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const REQUIRED_VARIABLES = ["PGHOST", "PGUSER", "PGDATABASE"] as const;
const CONNECTION_VARIABLES = ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE"] as const;

export type Database = ReturnType<typeof drizzle<typeof schema>>;
/** A transaction of the shared database: data functions accept one to join the caller's unit of work. */
export type DbTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export interface DbHandle {
  db: Database;
  pool: Pool;
}

function assertConfigured() {
  const missing = REQUIRED_VARIABLES.filter((name) => !process.env[name]);
  if (missing.length > 0) throw new Error(`${missing.join(", ")} must be set`);
}

function openPool(options: { allowExitOnIdle?: boolean } = {}): DbHandle {
  // pg reads PGHOST, PGPORT, PGUSER, PGPASSWORD and PGDATABASE itself, so the password never goes through a URL
  const pool = new Pool({ connectionTimeoutMillis: 3_000, ...options });
  // pg emits "error" on idle clients (a database restart, for example) and Node aborts the process without a listener
  pool.on("error", (error) => console.error("database pool error:", error.message));
  return { db: drizzle(pool, { schema }), pool };
}

/** Opens a dedicated pool that the caller owns and must close (migrations, worker, scripts). */
export function createDb(): DbHandle {
  assertConfigured();
  return openPool();
}

interface SharedDb extends DbHandle {
  key: string;
}

// Kept on globalThis so that Next dev reloads of this module reuse the pool instead of opening a new one each time
const globalForDb = globalThis as typeof globalThis & { __inoutSharedDb?: SharedDb };

/**
 * Returns the single pool of this process, shared by route handlers, server actions and the data layer.
 * The pool is tied to the PG* values it was opened with: if they change (tests stub them), the old pool
 * is closed and a new one takes its place, so there is never more than one shared pool per process.
 */
export function getDb(): DbHandle {
  assertConfigured();
  const key = CONNECTION_VARIABLES.map((name) => process.env[name] ?? "").join("\u0000");
  const current = globalForDb.__inoutSharedDb;
  if (current?.key === key) return current;

  if (current) {
    current.pool.end().catch((error: unknown) => {
      console.error("database pool close failed:", error instanceof Error ? error.message : error);
    });
  }
  // allowExitOnIdle lets scripts and tests finish without closing the shared pool explicitly
  const next: SharedDb = { ...openPool({ allowExitOnIdle: true }), key };
  globalForDb.__inoutSharedDb = next;
  return next;
}

/** Closes the shared pool, if any. For scripts and test teardown; the web server never calls it. */
export async function closeSharedDb(): Promise<void> {
  const current = globalForDb.__inoutSharedDb;
  globalForDb.__inoutSharedDb = undefined;
  await current?.pool.end();
}
