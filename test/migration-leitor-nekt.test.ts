import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

/**
 * The leitor_nekt migration against a scratch database: applies every earlier migration, inserts data the
 * version in production could have written, applies the migration under test and checks it is additive — the
 * data stays, the version in production keeps working against the new schema, and the new values exist.
 */
function adminPool(database: string): Pool {
  return new Pool({
    host: process.env.PGHOST,
    port: process.env.PGPORT ? Number(process.env.PGPORT) : undefined,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database,
  });
}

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

const SCRATCH_DB = `inout_migration_nekt_${process.pid}`;
let scratch: Pool | null = null;

async function scratchPool(): Promise<Pool> {
  if (!scratch) {
    const admin = adminPool("postgres");
    try {
      await admin.query(`DROP DATABASE IF EXISTS "${SCRATCH_DB}"`);
      await admin.query(`CREATE DATABASE "${SCRATCH_DB}"`);
    } finally {
      await admin.end();
    }
    scratch = adminPool(SCRATCH_DB);
  }
  return scratch;
}

afterAll(async () => {
  await scratch?.end();
  scratch = null;
  const admin = adminPool("postgres");
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${SCRATCH_DB}"`);
  } finally {
    await admin.end();
  }
});

describe("leitor_nekt migration", () => {
  it("is additive: keeps the data of the version in production, which keeps working, and adds the new values", async () => {
    const files = await migrationFiles();
    const target = files.indexOf("0005_leitor_nekt.sql");
    expect(target).toBeGreaterThanOrEqual(0);
    expect(target).toBe(files.length - 1);
    const pool = await scratchPool();
    for (const file of files.slice(0, target)) await applyMigration(pool, file);

    // What the version before this one wrote: an account with no source column and an alert of an old kind.
    const client = await pool.query(`INSERT INTO clients (name, slug) VALUES ('Cliente Exemplo', 'cliente-exemplo') RETURNING id`);
    const clientId = client.rows[0].id as string;
    const account = await pool.query(
      `INSERT INTO ad_accounts (client_id, platform, external_account_id, name, monthly_budget_cents)
       VALUES ($1, 'meta', '1000000000001', 'Conta Exemplo', 100000) RETURNING id`,
      [clientId],
    );
    const accountId = account.rows[0].id as string;
    await pool.query(
      `INSERT INTO agent_alerts (agent, client_id, ad_account_id, kind, severity, title, detail, metrics, dedupe_key)
       VALUES ('meta_ads', $1, $2, 'collection_failed', 'warning', 'Falha na coleta', 'detalhe', '{}', 'antigo:1')`,
      [clientId, accountId],
    );
    const kindsBefore = (await pool.query(`SELECT unnest(enum_range(NULL::agent_alert_kind))::text AS kind`)).rows.map(
      (row) => row.kind as string,
    );

    await applyMigration(pool, files[target]!);

    // The account and the alert are untouched; the new column starts empty.
    const after = await pool.query(`SELECT name, monthly_budget_cents, nekt_source_slug FROM ad_accounts WHERE id = $1`, [accountId]);
    expect(after.rows).toEqual([{ name: "Conta Exemplo", monthly_budget_cents: 100000, nekt_source_slug: null }]);
    expect((await pool.query(`SELECT kind, state FROM agent_alerts WHERE ad_account_id = $1`, [accountId])).rows).toEqual([
      { kind: "collection_failed", state: "open" },
    ]);

    // The column is plain nullable text, so the old version's INSERT (which never names it) still works.
    const column = await pool.query(
      `SELECT data_type, is_nullable, column_default FROM information_schema.columns
       WHERE table_name = 'ad_accounts' AND column_name = 'nekt_source_slug'`,
    );
    expect(column.rows).toEqual([{ data_type: "text", is_nullable: "YES", column_default: null }]);
    const legacy = await pool.query(
      `INSERT INTO ad_accounts (client_id, platform, external_account_id, name) VALUES ($1, 'meta', '1000000000002', 'Outra') RETURNING nekt_source_slug`,
      [clientId],
    );
    expect(legacy.rows[0].nekt_source_slug).toBeNull();

    // The old kinds keep their order and the two new ones come after them.
    const kindsAfter = (await pool.query(`SELECT unnest(enum_range(NULL::agent_alert_kind))::text AS kind`)).rows.map(
      (row) => row.kind as string,
    );
    expect(kindsAfter).toEqual([...kindsBefore, "source_stale", "source_failed"]);

    // The new kinds can be written (after the migration committed), and a source slug stored.
    await pool.query(`UPDATE ad_accounts SET nekt_source_slug = 'facebook-ads-AbC1' WHERE id = $1`, [accountId]);
    for (const [kind, severity] of [
      ["source_stale", "warning"],
      ["source_failed", "critical"],
    ]) {
      await pool.query(
        `INSERT INTO agent_alerts (agent, client_id, ad_account_id, kind, severity, title, detail, metrics, dedupe_key)
         VALUES ('meta_ads', $1, $2, $3, $4, 'Aviso', 'detalhe', '{}', $5)`,
        [clientId, accountId, kind, severity, `${accountId}:${kind}:2026-12-11`],
      );
    }
    expect((await pool.query(`SELECT count(*)::int AS n FROM agent_alerts WHERE kind IN ('source_stale', 'source_failed')`)).rows[0].n).toBe(2);
  });

  it("can be applied twice without failing (IF NOT EXISTS), for a database that got it by hand", async () => {
    const files = await migrationFiles();
    const pool = await scratchPool();
    await expect(applyMigration(pool, files[files.length - 1]!)).resolves.toBeUndefined();
    const kinds = (await pool.query(`SELECT unnest(enum_range(NULL::agent_alert_kind))::text AS kind`)).rows.map((row) => row.kind as string);
    expect(kinds.filter((kind) => kind === "source_stale")).toHaveLength(1);
  });
});
