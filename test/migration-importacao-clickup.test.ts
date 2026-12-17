import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createScratchDatabase, type ScratchDatabase } from "./agent-test-db";

/**
 * The importacao_clickup migration against a scratch database: applies every earlier migration, inserts what
 * the version in production could have written, applies the migration under test and checks it is additive —
 * the data stays, the version in production keeps working against the new schema, and the new rules exist.
 */
async function migrationFiles(): Promise<string[]> {
  const journal = JSON.parse(await readFile(join(process.cwd(), "drizzle", "meta", "_journal.json"), "utf8")) as {
    entries: { tag: string }[];
  };
  return journal.entries.map((entry) => `${entry.tag}.sql`);
}

async function migrationSql(file: string): Promise<string> {
  return readFile(join(process.cwd(), "drizzle", file), "utf8");
}

async function applyMigration(pool: Pool, file: string): Promise<void> {
  const statements = (await migrationSql(file))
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
  scratch ??= await createScratchDatabase("migration_clickup");
  return scratch.pool;
}

afterAll(async () => {
  await scratch?.drop();
  scratch = null;
});

const TARGET = "0006_importacao_clickup.sql";

describe("importacao_clickup migration", () => {
  it("only adds: two nullable columns and a partial unique index, and nothing is dropped or rewritten", async () => {
    const sql = (await migrationSql(TARGET)).replace(/--[^\n]*/g, "");
    expect(sql).not.toMatch(/\b(DROP|RENAME|DELETE|TRUNCATE|UPDATE)\b/i);
    expect(sql).not.toMatch(/ALTER\s+(TABLE\s+\S+\s+ALTER|COLUMN|TYPE)/i);
    // Every added column stays nullable and without a default (the index predicate "is not null" is not a column rule)
    const columns = sql.split(";").filter((statement) => /ADD COLUMN/i.test(statement));
    expect(columns).toHaveLength(2);
    for (const statement of columns) expect(statement).not.toMatch(/NOT NULL|DEFAULT/i);
  });

  it("keeps what the version in production wrote, which keeps working, and adds the new rules", async () => {
    const files = await migrationFiles();
    const target = files.indexOf(TARGET);
    expect(target).toBeGreaterThanOrEqual(0);
    const pool = await scratchPool();
    for (const file of files.slice(0, target)) await applyMigration(pool, file);

    // What the version before this one wrote: a client with tasks, one of them a child, one with an event.
    const client = await pool.query(`INSERT INTO clients (name, slug) VALUES ('Cliente Alfa', 'cliente-alfa') RETURNING id`);
    const clientId = client.rows[0].id as string;
    const mother = await pool.query(
      `INSERT INTO tasks (client_id, title, description, status, priority) VALUES ($1, 'Tarefa mãe', 'descrição', 'in_progress', 'high') RETURNING id, number, code`,
      [clientId],
    );
    const motherId = mother.rows[0].id as string;
    await pool.query(`INSERT INTO tasks (client_id, parent_id, title) VALUES ($1, $2, 'Tarefa filha')`, [clientId, motherId]);
    await pool.query(`INSERT INTO task_events (task_id, actor_type, kind) VALUES ($1, 'user', 'created')`, [motherId]);

    await applyMigration(pool, files[target]!);

    // The rows are untouched and the new columns start empty
    const after = await pool.query(
      `SELECT title, description, status, priority, number, code, external_ref, external_synced_at FROM tasks WHERE id = $1`,
      [motherId],
    );
    expect(after.rows).toEqual([
      {
        title: "Tarefa mãe",
        description: "descrição",
        status: "in_progress",
        priority: "high",
        number: mother.rows[0].number,
        code: mother.rows[0].code,
        external_ref: null,
        external_synced_at: null,
      },
    ]);
    expect((await pool.query(`SELECT count(*)::int AS n FROM tasks`)).rows[0].n).toBe(2);
    expect((await pool.query(`SELECT count(*)::int AS n FROM task_events`)).rows[0].n).toBe(1);

    // Plain nullable columns without a default: the old version's INSERT (which never names them) still works
    const columns = await pool.query(
      `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
       WHERE table_name = 'tasks' AND column_name IN ('external_ref', 'external_synced_at') ORDER BY column_name`,
    );
    expect(columns.rows).toEqual([
      { column_name: "external_ref", data_type: "text", is_nullable: "YES", column_default: null },
      { column_name: "external_synced_at", data_type: "timestamp with time zone", is_nullable: "YES", column_default: null },
    ]);
    const legacy = await pool.query(`INSERT INTO tasks (client_id, title) VALUES ($1, 'Feita pela versão antiga') RETURNING external_ref`, [clientId]);
    expect(legacy.rows[0].external_ref).toBeNull();
    // Any number of tasks without a reference: the index only looks at filled ones
    await pool.query(`INSERT INTO tasks (client_id, title) VALUES ($1, 'Outra sem referência')`, [clientId]);

    // A filled reference is unique
    await pool.query(`UPDATE tasks SET external_ref = 'abc123' WHERE id = $1`, [motherId]);
    await expect(
      pool.query(`INSERT INTO tasks (client_id, title, external_ref) VALUES ($1, 'Duplicada', 'abc123')`, [clientId]),
    ).rejects.toMatchObject({ code: "23505", constraint: "tasks_external_ref_unique" });
    const index = await pool.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'tasks_external_ref_unique'`);
    expect(index.rows[0].indexdef).toMatch(/UNIQUE INDEX .* \(external_ref\) WHERE \(external_ref IS NOT NULL\)/);
  });

  it("can be applied twice without failing (IF NOT EXISTS), for a database that got it by hand", async () => {
    const files = await migrationFiles();
    const pool = await scratchPool();
    await expect(applyMigration(pool, files[files.indexOf(TARGET)]!)).resolves.toBeUndefined();
    const indexes = await pool.query(`SELECT count(*)::int AS n FROM pg_indexes WHERE indexname = 'tasks_external_ref_unique'`);
    expect(indexes.rows[0].n).toBe(1);
  });
});
