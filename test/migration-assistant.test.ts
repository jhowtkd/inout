import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { createScratchDatabase } from "./agent-test-db";

it("adiciona o histórico sobre o Hub populado sem mudar as linhas antigas", async () => {
  const scratch = await createScratchDatabase("assistant");
  try {
    const { pool } = scratch;
    const { entries } = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
    for (const { tag } of entries) {
      if (tag === "0007_assistente") break;
      await pool.query(await readFile(`drizzle/${tag}.sql`, "utf8"));
    }
    await pool.query("insert into users (email) values ('um@example.com')");
    await pool.query("insert into clients (name,slug) values ('Cliente Alfa','alfa')");
    await pool.query(await readFile("drizzle/0007_assistente.sql", "utf8"));
    expect((await pool.query("select name from clients")).rows).toEqual([{ name: "Cliente Alfa" }]);
    await pool.query("insert into assistant_conversations (user_id) select id from users");
    expect((await pool.query(`insert into assistant_messages (conversation_id, question, model)
      select id, 'Há alertas?', 'fake' from assistant_conversations`)).rowCount).toBe(1);
    await pool.query(await readFile("drizzle/0008_resumo_diario.sql", "utf8"));
    expect((await pool.query("select question from assistant_messages")).rows).toEqual([{ question: "Há alertas?" }]);
    expect((await pool.query("select name from clients")).rows).toEqual([{ name: "Cliente Alfa" }]);
    await pool.query(`insert into assistant_overviews
      (user_id, day, admin, packet, answer, input_tokens, output_tokens, duration_ms, generated_at)
      select id, current_date, false, '{}', 'Anterior', 0, 0, 0, now() from users`);
    await pool.query(await readFile("drizzle/0009_reserva_resumo.sql", "utf8"));
    expect((await pool.query("select answer, scope_hash from assistant_overviews")).rows)
      .toEqual([{ answer: "Anterior", scope_hash: null }]);
    expect((await pool.query("select * from assistant_overview_leases")).rows).toEqual([]);
  } finally {
    await scratch.drop();
  }
});
