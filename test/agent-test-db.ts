import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { closeSharedDb } from "@/db/client";

const SUFFIX = "_agent_test";

let devDatabase: string | null = null;
let testDatabase: string | null = null;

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
 * Moves this test file to a disposable database: `<PGDATABASE>_agent_test[_<tag>]`, dropped and
 * recreated empty, then migrated. The agent round reads and writes every active account, so it must
 * never run against the development database (seed and interface data stay untouched). Each test
 * file runs in its own worker with its own copy of `process.env`, and the teardown restores
 * PGDATABASE, so other suites never see the switch. Files running rounds in parallel take distinct
 * tags so they never share a database.
 */
export async function setupAgentTestDb(tag = ""): Promise<void> {
  const current = process.env.PGDATABASE;
  if (!current) throw new Error("PGDATABASE must be set");
  devDatabase = current.includes(SUFFIX) ? current.slice(0, current.indexOf(SUFFIX)) : current;
  const testDb = `${devDatabase}${SUFFIX}${tag ? `_${tag}` : ""}`;
  testDatabase = testDb;
  const admin = new Pool({ ...pgBase(), database: "postgres" });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${quoted(testDb)} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${quoted(testDb)}`);
  } finally {
    await admin.end();
  }
  process.env.PGDATABASE = testDb;
  const target = new Pool({ ...pgBase(), database: testDb });
  try {
    await migrate(drizzle(target), { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
  } finally {
    await target.end();
  }
}

/** Closes the pools, drops the disposable database and points PGDATABASE back at development. */
export async function teardownAgentTestDb(): Promise<void> {
  const testDb = testDatabase;
  await closeSharedDb();
  if (devDatabase && testDb) {
    const admin = new Pool({ ...pgBase(), database: "postgres" });
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${quoted(testDb)} WITH (FORCE)`);
    } finally {
      await admin.end();
    }
    if (process.env.PGDATABASE === testDb) process.env.PGDATABASE = devDatabase;
  }
  devDatabase = null;
  testDatabase = null;
}
