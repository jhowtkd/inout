import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { createRandomDatabase, createScratchDatabase, queryOne, setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";

// Passes through, except where a test makes the next random draw land on a name that is already taken.
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, randomBytes: vi.fn(actual.randomBytes) };
});

async function createLongNameDatabase(): Promise<string> {
  const admin = new Pool({ database: "postgres" });
  try {
    return await createRandomDatabase(admin, () => `s${randomBytes(31).toString("hex")}`);
  } finally {
    await admin.end();
  }
}

// The helper under test switches PGDATABASE in this worker only: every test file runs in its own
// worker with its own copy of process.env, so no other suite sees the switch.
describe("disposable test database", () => {
  it("rejects a 64-byte name before issuing CREATE DATABASE", async () => {
    const admin = new Pool({ database: "postgres" });
    const query = vi.spyOn(admin, "query").mockImplementation(() => {
      throw new Error("Unexpected SQL");
    });
    try {
      await expect(createRandomDatabase(admin, () => "á".repeat(32))).rejects.toThrow("exceeds 63 bytes");
      expect(query).not.toHaveBeenCalled();
    } finally {
      await admin.end();
    }
  });

  it("retries a collision without replacing the 63-character database", async () => {
    const owner = await createLongNameDatabase();
    try {
      await queryOne(owner, "CREATE TABLE sentinel AS SELECT 1 AS id");
      vi.mocked(randomBytes).mockReturnValueOnce(Buffer.from(owner.slice(1), "hex") as never);
      const other = await createLongNameDatabase();
      try {
        expect(other).not.toBe(owner);
        expect(await queryOne(owner, "SELECT id FROM sentinel")).toEqual([{ id: 1 }]);
      } finally {
        await queryOne("postgres", `DROP DATABASE "${other}"`);
      }
    } finally {
      await queryOne("postgres", `DROP DATABASE IF EXISTS "${owner}"`);
    }
  });

  it("never touches the configured database, even with a 63-character name", async () => {
    // Postgres truncates identifiers past 63 bytes: a disposable name derived from a 63-character
    // PGDATABASE could collide with the configured database itself. The sentinel proves it survives.
    const original = process.env.PGDATABASE;
    const dev63 = await createLongNameDatabase();
    try {
      expect(dev63).toHaveLength(63);
      await queryOne(dev63, "CREATE TABLE sentinel (id integer PRIMARY KEY, note text)");
      await queryOne(dev63, "INSERT INTO sentinel VALUES (1, 'sobreviva')");

      process.env.PGDATABASE = dev63;
      let disposable: string;
      try {
        await setupAgentTestDb("sentinela");
        disposable = process.env.PGDATABASE!;

        // The setup created a database of its own and left the configured one alone.
        expect(await queryOne(dev63, "SELECT note FROM sentinel WHERE id = 1")).toEqual([{ note: "sobreviva" }]);
        expect(disposable).not.toBe(dev63);
        expect(disposable.length).toBeLessThan(63);
      } finally {
        await teardownAgentTestDb();
      }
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

describe("scratch database of a migration test", () => {
  it("is empty, has a random name that never repeats and is not built from the process id", async () => {
    const first = await createScratchDatabase("migration_nekt");
    const second = await createScratchDatabase("migration_nekt");
    try {
      expect(first.name).toMatch(/^agent_test_migration_nekt_[0-9a-f]{16}$/);
      expect(second.name).toMatch(/^agent_test_migration_nekt_[0-9a-f]{16}$/);
      expect(second.name).not.toBe(first.name);
      expect((await first.pool.query("SELECT current_database() AS db")).rows).toEqual([{ db: first.name }]);
      // Nothing is applied: the test builds its own schema.
      const tables = await first.pool.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'");
      expect(tables.rows).toEqual([{ n: 0 }]);
    } finally {
      await first.drop();
      await second.drop();
    }
  });

  it("drops the database it created and only that one: a database that already has the name the old test built survives", async () => {
    // The migration test used to name its database after the process id and to DROP it before creating it.
    const bystander = `inout_migration_nekt_${process.pid}`;
    // No DROP to make room: if a database with this name is already there, the create fails and nothing is touched.
    await queryOne("postgres", `CREATE DATABASE "${bystander}"`);
    try {
      await queryOne(bystander, "CREATE TABLE sentinel (id integer PRIMARY KEY, note text)");
      await queryOne(bystander, "INSERT INTO sentinel VALUES (1, 'sobreviva')");
      const scratch = await createScratchDatabase("migration_nekt");
      expect(scratch.name).not.toBe(bystander);
      // Both exist while the test runs: creating the scratch database dropped nothing.
      expect(await queryOne(bystander, "SELECT note FROM sentinel WHERE id = 1")).toEqual([{ note: "sobreviva" }]);
      await scratch.drop();

      expect(await queryOne("postgres", "SELECT datname FROM pg_database WHERE datname = $1", [scratch.name])).toEqual([]);
      expect(await queryOne(bystander, "SELECT note FROM sentinel WHERE id = 1")).toEqual([{ note: "sobreviva" }]);
      // Dropping again is a no-op, not a second DROP of whatever may have taken the name since.
      await expect(scratch.drop()).resolves.toBeUndefined();
    } finally {
      await queryOne("postgres", `DROP DATABASE IF EXISTS "${bystander}" WITH (FORCE)`);
    }
  }, 60_000);

  it("never drops a database that already has the name it drew: it draws another one", async () => {
    // Two draws that land on the same name: the second CREATE collides and must not DROP what is there.
    const fixed = Buffer.from("00112233445566ff", "hex");
    vi.mocked(randomBytes).mockReturnValueOnce(fixed as never);
    const owner = await createScratchDatabase("collide");
    try {
      expect(owner.name).toBe("agent_test_collide_00112233445566ff");
      await owner.pool.query("CREATE TABLE sentinel (id integer PRIMARY KEY, note text)");
      await owner.pool.query("INSERT INTO sentinel VALUES (1, 'sobreviva')");

      vi.mocked(randomBytes).mockReturnValueOnce(fixed as never);
      const other = await createScratchDatabase("collide");
      expect(other.name).not.toBe(owner.name);
      await other.drop();

      expect((await owner.pool.query("SELECT note FROM sentinel WHERE id = 1")).rows).toEqual([{ note: "sobreviva" }]);
    } finally {
      await owner.drop();
    }
    expect(await queryOne("postgres", "SELECT datname FROM pg_database WHERE datname = 'agent_test_collide_00112233445566ff'")).toEqual([]);
  }, 60_000);
});
