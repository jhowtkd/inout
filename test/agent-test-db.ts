import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { pgErrorCode } from "@/data/errors";
import { closeSharedDb } from "@/db/client";

let devDatabase: string | null = null;
let testDatabase: string | null = null;
/** The database this run actually created: the only one the teardown may drop. */
let createdDatabase: string | null = null;

function pgBase() {
  return {
    host: process.env.PGHOST,
    port: process.env.PGPORT ? Number(process.env.PGPORT) : undefined,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
  };
}

function quoted(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/**
 * A short random database name (`agent_test[_<tag>]_<16 hex>`), never derived from PGDATABASE.
 * Postgres truncates identifiers past 63 bytes, so a name built on the configured database could
 * collide with it; this one stays well below the limit and unique per run.
 */
function randomTestDbName(tag: string): string {
  const clean = tag
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "")
    .slice(0, 16);
  const rand = randomBytes(8).toString("hex");
  return clean ? `agent_test_${clean}_${rand}` : `agent_test_${rand}`;
}

function isDisposableName(name: string): boolean {
  return /^agent_test_[a-z0-9_]+$/.test(name) && name.length < 63;
}

/**
 * Moves this test file to a disposable database: freshly created with a short random name, then
 * migrated. The agent round reads and writes every active account, so it must never run against
 * the development database (seed and interface data stay untouched). Each test file runs in its
 * own worker with its own copy of `process.env`, and the teardown restores PGDATABASE, so other
 * suites never see the switch. Nothing is ever dropped before creating: on the unlikely event of
 * a name collision, another random name is tried.
 */
export async function setupAgentTestDb(tag = ""): Promise<void> {
  const current = process.env.PGDATABASE;
  if (!current) throw new Error("PGDATABASE must be set");
  devDatabase = current;
  const admin = new Pool({ ...pgBase(), database: "postgres" });
  try {
    let created: string | null = null;
    for (let attempt = 0; attempt < 5 && !created; attempt += 1) {
      const candidate = randomTestDbName(tag);
      try {
        await admin.query(`CREATE DATABASE ${quoted(candidate)}`);
        created = candidate;
      } catch (error) {
        // 42P04 (duplicate_database): another run took this random name; try another.
        if (pgErrorCode(error).code !== "42P04") throw error;
      }
    }
    if (!created) throw new Error("Could not create a disposable test database.");
    testDatabase = created;
    createdDatabase = created;
  } finally {
    await admin.end();
  }
  process.env.PGDATABASE = testDatabase;
  const target = new Pool({ ...pgBase(), database: testDatabase });
  try {
    await migrate(drizzle(target), { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
  } finally {
    await target.end();
  }
}

/**
 * Closes the pools, drops the disposable database this run created and points PGDATABASE back at
 * development. A database this run did not create is never dropped, even when the names match.
 */
export async function teardownAgentTestDb(): Promise<void> {
  const testDb = testDatabase;
  const created = createdDatabase;
  await closeSharedDb();
  try {
    if (testDb && created && testDb === created && isDisposableName(testDb)) {
      const admin = new Pool({ ...pgBase(), database: "postgres" });
      try {
        await admin.query(`DROP DATABASE IF EXISTS ${quoted(testDb)} WITH (FORCE)`);
      } finally {
        await admin.end();
      }
    }
  } finally {
    if (devDatabase && testDb && process.env.PGDATABASE === testDb) process.env.PGDATABASE = devDatabase;
    devDatabase = null;
    testDatabase = null;
    createdDatabase = null;
  }
}
