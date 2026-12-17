import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createScratchDatabase, queryOne, type ScratchDatabase } from "./agent-test-db";

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, randomBytes: vi.fn(actual.randomBytes) };
});

/**
 * The nucleo_fluxo migration against a scratch database: applies every earlier migration, inserts legacy
 * data (the four old statuses plus subtasks), applies the migration under test, and checks that nothing was
 * lost. Needs a Postgres superuser (the same one the other suites use).
 */
async function migrationFiles(): Promise<string[]> {
  const journal = JSON.parse(await readFile(join(process.cwd(), "drizzle", "meta", "_journal.json"), "utf8")) as {
    entries: { tag: string }[];
  };
  return journal.entries.map((entry) => `${entry.tag}.sql`);
}

async function applyMigration(pool: Pool, file: string): Promise<void> {
  const sql = await readFile(join(process.cwd(), "drizzle", file), "utf8");
  const statements = sql
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const statement of statements) await client.query(statement);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

let scratch: ScratchDatabase | null = null;

async function scratchPool(): Promise<Pool> {
  scratch ??= await createScratchDatabase("migration_nucleo");
  return scratch.pool;
}

async function dropScratch(): Promise<void> {
  await scratch?.drop();
  scratch = null;
}

it("leaves the owner untouched when every CREATE collides", async () => {
  const owner = await createScratchDatabase("migration_nucleo");
  try {
    await owner.pool.query("CREATE TABLE sentinel AS SELECT 1 AS id");
    const suffix = Buffer.from(owner.name.slice(-16), "hex");
    vi.mocked(randomBytes).mockReturnValue(suffix as never);
    try {
      await expect(scratchPool()).rejects.toThrow("Could not create a disposable test database");
    } finally {
      vi.mocked(randomBytes).mockReset();
      await dropScratch();
    }
    expect(await queryOne(owner.name, "SELECT id FROM sentinel")).toEqual([{ id: 1 }]);
  } finally {
    await owner.drop();
  }
}, 60_000);

describe("drops only its own migration database and preserves the old PID database", () => {
  const bystander = `inout_migration_test_${process.pid}`;
  let createdBystander = false;
  let migrationName: string;

  beforeAll(async () => {
    await queryOne("postgres", `CREATE DATABASE "${bystander}"`);
    createdBystander = true;
    await queryOne(bystander, "CREATE TABLE sentinel AS SELECT 'sobreviva'::text AS note");
  });

  // Run after the migration group's teardown, never dropping a pre-existing PID database.
  afterAll(async () => {
    if (!createdBystander) return;
    try {
      expect(await queryOne(bystander, "SELECT note FROM sentinel")).toEqual([{ note: "sobreviva" }]);
      expect(await queryOne("postgres", "SELECT datname FROM pg_database WHERE datname = $1", [migrationName])).toEqual([]);
    } finally {
      await queryOne("postgres", `DROP DATABASE IF EXISTS "${bystander}"`);
    }
  });

  describe("nucleo_fluxo migration", () => {
    afterAll(dropScratch);

    it("preserves legacy data: old statuses map over, subtasks become child tasks", async () => {
      const files = await migrationFiles();
      const target = files.indexOf("0003_nucleo_fluxo.sql");
      expect(target).toBeGreaterThanOrEqual(0);
      const pool = await scratchPool();
      const { rows } = await pool.query<{ name: string }>("SELECT current_database() AS name");
      migrationName = rows[0]!.name;
      expect(migrationName).toMatch(/^agent_test_migration_nucleo_[0-9a-f]{16}$/);
      expect(await queryOne(bystander, "SELECT note FROM sentinel")).toEqual([{ note: "sobreviva" }]);

      for (const file of files.slice(0, target)) await applyMigration(pool, file);

      // Legacy data under the old schema: one task per old status, plus a checklist on the review one
      const client = await pool.query(`INSERT INTO clients (name, slug) VALUES ('Legado SA', 'legado-sa') RETURNING id`);
      const clientId = client.rows[0].id as string;
      const tasks = await pool.query(
        `INSERT INTO tasks (client_id, title, status) VALUES
          ($1, 'Tarefa a fazer', 'todo'),
          ($1, 'Tarefa fazendo', 'in_progress'),
          ($1, 'Tarefa em revisão', 'review'),
          ($1, 'Tarefa concluída', 'done')
         RETURNING id, title`,
        [clientId],
      );
      const reviewId = tasks.rows.find((row) => row.title === "Tarefa em revisão").id as string;
      await pool.query(
        `INSERT INTO subtasks (task_id, label, done, source, position) VALUES
          ($1, 'Passo pronto', true, 'manual', 0),
          ($1, 'Passo do agente', false, 'agent', 1)`,
        [reviewId],
      );

      await applyMigration(pool, files[target]!);

      const statuses = await pool.query(`SELECT title, status::text AS status FROM tasks WHERE parent_id IS NULL ORDER BY title`);
      expect(statuses.rows).toEqual([
        { title: "Tarefa a fazer", status: "todo" },
        { title: "Tarefa concluída", status: "done" },
        { title: "Tarefa em revisão", status: "internal_review" },
        { title: "Tarefa fazendo", status: "in_progress" },
      ]);

      const children = await pool.query(
        `SELECT title, status::text AS status, source::text AS source, position, client_id AS "clientId"
         FROM tasks WHERE parent_id = $1 ORDER BY position`,
        [reviewId],
      );
      expect(children.rows).toEqual([
        { title: "Passo pronto", status: "done", source: "manual", position: 0, clientId },
        { title: "Passo do agente", status: "not_started", source: "agent", position: 1, clientId },
      ]);

      // The migrated children carry a created event each
      const events = await pool.query(
        `SELECT kind::text AS kind FROM task_events WHERE task_id IN (SELECT id FROM tasks WHERE parent_id = $1)`,
        [reviewId],
      );
      expect(events.rows).toEqual([{ kind: "created" }, { kind: "created" }]);

      // The old table and enum value are gone; the catalogue shipped with its umbrella
      await expect(pool.query(`SELECT * FROM subtasks LIMIT 1`)).rejects.toThrow();
      const values = await pool.query(
        `SELECT enumlabel FROM pg_enum JOIN pg_type ON pg_type.oid = enumtypid WHERE typname = 'task_status' ORDER BY enumsortorder`,
      );
      expect(values.rows.map((row) => row.enumlabel)).toEqual([
        "not_started",
        "briefing",
        "todo",
        "in_progress",
        "internal_review",
        "client_review",
        "awaiting_client",
        "done",
      ]);
      const types = await pool.query(`SELECT name, is_umbrella AS umbrella FROM activity_types ORDER BY position`);
      expect(types.rows).toHaveLength(20);
      expect(types.rows.filter((row) => row.umbrella).map((row) => row.name)).toEqual(["Tarefa Guarda-chuva"]);
    });
  });
});
