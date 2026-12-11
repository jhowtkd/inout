import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Pool } from "pg";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";

function pgBase() {
  return {
    host: process.env.PGHOST,
    port: process.env.PGPORT ? Number(process.env.PGPORT) : undefined,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
  };
}

async function queryOne(database: string, text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const pool = new Pool({ ...pgBase(), database });
  try {
    return (await pool.query(text, params)).rows as Record<string, unknown>[];
  } finally {
    await pool.end();
  }
}

// The helper under test switches PGDATABASE in this worker only: every test file runs in its own
// worker with its own copy of process.env, so no other suite sees the switch.
describe("disposable test database", () => {
  it("never touches the configured database, even with a 63-character name", async () => {
    // Postgres truncates identifiers past 63 bytes: a disposable name derived from a 63-character
    // PGDATABASE could collide with the configured database itself. The sentinel proves it survives.
    const dev63 = `s${randomBytes(31).toString("hex")}`;
    expect(dev63).toHaveLength(63);
    await queryOne("postgres", `DROP DATABASE IF EXISTS "${dev63}" WITH (FORCE)`);
    await queryOne("postgres", `CREATE DATABASE "${dev63}"`);
    await queryOne(dev63, "CREATE TABLE sentinel (id integer PRIMARY KEY, note text)");
    await queryOne(dev63, "INSERT INTO sentinel VALUES (1, 'sobreviva')");

    const original = process.env.PGDATABASE;
    process.env.PGDATABASE = dev63;
    try {
      await setupAgentTestDb("sentinela");
      const disposable = process.env.PGDATABASE!;

      // The setup created a database of its own and left the configured one alone.
      expect(await queryOne(dev63, "SELECT note FROM sentinel WHERE id = 1")).toEqual([{ note: "sobreviva" }]);
      expect(disposable).not.toBe(dev63);
      expect(disposable.length).toBeLessThan(63);

      await teardownAgentTestDb();
      expect(process.env.PGDATABASE).toBe(dev63);

      // The teardown dropped only the database this run created.
      expect(await queryOne(dev63, "SELECT note FROM sentinel WHERE id = 1")).toEqual([{ note: "sobreviva" }]);
      expect(await queryOne("postgres", "SELECT datname FROM pg_database WHERE datname = $1", [disposable])).toEqual(
        [],
      );
    } finally {
      if (original === undefined) delete process.env.PGDATABASE;
      else process.env.PGDATABASE = original;
      await queryOne("postgres", `DROP DATABASE IF EXISTS "${dev63}" WITH (FORCE)`);
    }
  }, 120_000);
});
