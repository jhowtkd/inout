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

export async function queryOne(database: string, text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const pool = new Pool({ ...pgBase(), database });
  try {
    return (await pool.query(text, params)).rows as Record<string, unknown>[];
  } finally {
    await pool.end();
  }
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
 * Creates a database with a random name (at most 63 bytes) and returns that name. Nothing is ever dropped first: on the
 * unlikely event of a name collision (42P04, duplicate_database), another random name is tried, so a database
 * that already exists — whoever owns it — is never touched.
 */
export async function createRandomDatabase(admin: Pool, drawName: () => string): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = drawName();
    if (Buffer.byteLength(candidate, "utf8") > 63) throw new Error("Test database name exceeds 63 bytes.");
    try {
      await admin.query(`CREATE DATABASE ${quoted(candidate)}`);
      return candidate;
    } catch (error) {
      if (pgErrorCode(error).code !== "42P04") throw error;
    }
  }
  throw new Error("Could not create a disposable test database.");
}

/** A database made for one test file that needs a schema of its own (a migration test). */
export interface ScratchDatabase {
  /** The random name of the database this call created. */
  readonly name: string;
  /** A pool on that database; `drop` closes it. */
  readonly pool: Pool;
  /** Closes the pool and drops the database this call created — only that one, and only once. */
  drop(): Promise<void>;
}

/**
 * An empty database (no migration applied) with a random name, for a test that builds its own schema, such as
 * one that applies the migrations one by one. The name never comes from the process id or from PGDATABASE, no
 * `DROP` runs before the `CREATE`, and `drop()` removes only the database this very call created: a database
 * another run (or the development one) happens to have is never at risk.
 */
export async function createScratchDatabase(tag = "scratch"): Promise<ScratchDatabase> {
  const admin = new Pool({ ...pgBase(), database: "postgres" });
  let name: string;
  try {
    name = await createRandomDatabase(admin, () => randomTestDbName(tag));
  } finally {
    await admin.end();
  }
  const pool = new Pool({ ...pgBase(), database: name });
  let dropped = false;
  return {
    name,
    pool,
    async drop() {
      if (dropped) return;
      dropped = true;
      await pool.end();
      if (!isDisposableName(name)) return;
      const dropper = new Pool({ ...pgBase(), database: "postgres" });
      try {
        await dropper.query(`DROP DATABASE IF EXISTS ${quoted(name)} WITH (FORCE)`);
      } finally {
        await dropper.end();
      }
    },
  };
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
    const created = await createRandomDatabase(admin, () => randomTestDbName(tag));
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
