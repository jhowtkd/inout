import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { expect, it } from "vitest";
import { createScratchDatabase } from "./agent-test-db";

const TAG = "0013_registro_cobranca";

async function tags(): Promise<string[]> {
  const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8")) as { entries: { tag: string }[] };
  return journal.entries.map((entry) => entry.tag);
}

/** One migration in one transaction, as the migrator runs it. */
async function apply(pool: Pool, tag: string) {
  await pool.query(`begin;${await readFile(`drizzle/${tag}.sql`, "utf8")};commit;`);
}

const eventKinds = async (pool: Pool) =>
  (await pool.query<{ kind: string }>("select unnest(enum_range(null::task_event_kind))::text as kind")).rows.map(
    (row) => row.kind,
  );

/** Every column, index, constraint and enum value except the ones of the event kinds. */
async function schemaOf(pool: Pool) {
  const { rows } = await pool.query(`
    select 'column' as what, table_name || '.' || column_name as name,
      concat_ws(' ', udt_name, is_nullable, column_default) as definition
      from information_schema.columns where table_schema = 'public'
    union all select 'index', indexname, indexdef from pg_indexes where schemaname = 'public'
    union all select 'constraint', conrelid::regclass || '.' || conname, pg_get_constraintdef(oid)
      from pg_constraint where connamespace = 'public'::regnamespace
    union all select 'enum', t.typname || '.' || e.enumlabel, e.enumsortorder::text
      from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname <> 'task_event_kind'
    order by 1, 2, 3`);
  return rows;
}

/** Every row of every table, as text: any rewritten value shows up. */
async function dataOf(pool: Pool) {
  const { rows: tables } = await pool.query<{ name: string }>(
    "select quote_ident(table_name) as name from information_schema.tables where table_schema = 'public' order by 1",
  );
  const data: Record<string, string[]> = {};
  for (const { name } of tables) {
    // xmin and ctid change when a row is rewritten, even with the same values.
    const { rows } = await pool.query<{ row: string }>(
      `select concat_ws('|', t.xmin, t.ctid, to_jsonb(t)::text) as row from ${name} t order by 1`,
    );
    data[name] = rows.map((row) => row.row);
  }
  return data;
}

it("só acrescenta dois valores ao tipo, sem tocar no esquema nem nos dados, e a versão anterior segue gravando", async () => {
  const scratch = await createScratchDatabase("registro_cobr");
  try {
    const { pool } = scratch;
    const all = await tags();
    expect(all).toContain(TAG);
    for (const tag of all.slice(0, all.indexOf(TAG))) await apply(pool, tag);

    // O que a versão no ar grava: pessoa, cliente, tarefa com filha e um evento de cada tipo que ela conhece.
    const { rows: [user] } = await pool.query("insert into users (email) values ('pessoa@example.com') returning id");
    const { rows: [client] } = await pool.query(
      "insert into clients (name, slug) values ('Cliente Exemplo', 'cliente-exemplo') returning id",
    );
    const { rows: [root] } = await pool.query(
      "insert into tasks (client_id, title, status) values ($1, 'Principal', 'awaiting_client') returning id",
      [client.id],
    );
    await pool.query("insert into tasks (client_id, parent_id, title) values ($1, $2, 'Filha')", [client.id, root.id]);
    const oldKinds = await eventKinds(pool);
    const writeEvent = (kind: string) =>
      pool.query(
        `insert into task_events (task_id, actor_type, actor_user_id, kind, "from", "to", from_position)
         values ($1, 'user', $2, $3, '"todo"', '"in_progress"', 1)`,
        [root.id, user.id, kind],
      );
    for (const kind of oldKinds) await writeEvent(kind);

    const [schema, data] = [await schemaOf(pool), await dataOf(pool)];
    expect(data.task_events).toHaveLength(oldKinds.length);
    await apply(pool, TAG);
    expect(await schemaOf(pool)).toEqual(schema);
    expect(await dataOf(pool)).toEqual(data);
    // Os valores antigos ficam na mesma ordem; os novos entram no fim.
    expect(await eventKinds(pool)).toEqual([...oldKinds, "client_chased", "client_chase_reverted"]);

    // A versão anterior continua gravando e lendo, e os tipos novos já são aceitos.
    for (const kind of [...oldKinds, "client_chased", "client_chase_reverted"]) await writeEvent(kind);
    const { rows: [read] } = await pool.query(
      `select count(*)::int as total from task_events where task_id = $1 and kind in ('status_changed', 'status_reverted')`,
      [root.id],
    );
    expect(read.total).toBe(4);

    // Um banco que recebeu os valores à mão não quebra o migrador.
    await apply(pool, TAG);
    expect(await eventKinds(pool)).toHaveLength(oldKinds.length + 2);
  } finally {
    await scratch.drop();
  }
});

it("roda num banco vazio, na sequência completa", async () => {
  const scratch = await createScratchDatabase("cobranca_vazio");
  try {
    for (const tag of await tags()) await apply(scratch.pool, tag);
    expect(await eventKinds(scratch.pool)).toEqual(expect.arrayContaining(["client_chased", "client_chase_reverted"]));
  } finally {
    await scratch.drop();
  }
});

it("não tem nenhum comando além de acrescentar valor ao tipo", async () => {
  const sql = (await readFile(`drizzle/${TAG}.sql`, "utf8")).replaceAll(/--.*$/gm, "");
  const statements = sql.split(";").map((statement) => statement.trim()).filter(Boolean);
  expect(statements).toHaveLength(2);
  for (const statement of statements) {
    expect(statement).toMatch(/^ALTER TYPE "public"\."task_event_kind" ADD VALUE IF NOT EXISTS '\w+'$/);
  }
});
