import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { createScratchDatabase } from "./agent-test-db";

it("deduplica alertas vivos e cria os índices parciais sem perder o histórico", async () => {
  const scratch = await createScratchDatabase("alertas_prazos");
  try {
    const { pool } = scratch;
    const { entries } = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8")) as { entries: { tag: string }[] };
    for (const { tag } of entries) {
      if (tag === "0010_indices_alertas_e_prazos") break;
      await pool.query(await readFile(`drizzle/${tag}.sql`, "utf8"));
    }

    const insert = async (dedupeKey: string, state: string, notified: string, created: string) => {
      const { rows } = await pool.query<{ id: string }>(
        `insert into agent_alerts
          (agent, kind, severity, state, title, detail, metrics, dedupe_key, last_notified_at, created_at, updated_at)
         values ('meta_ads', 'collection_failed', 'warning', $1, 'Aviso', 'detalhe', '{}'::jsonb, $2, $3, $4, $4)
         returning id`,
        [state, dedupeKey, notified, created],
      );
      return rows[0].id;
    };
    const stateOf = async (id: string) =>
      (await pool.query<{ state: string }>("select state from agent_alerts where id = $1", [id])).rows[0].state;

    const openOld = await insert("dup:open", "open", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");
    const ackNew = await insert("dup:open", "acknowledged", "2026-02-01T00:00:00Z", "2026-02-01T00:00:00Z");
    const ackNewer = await insert("dup:ack", "acknowledged", "2026-03-01T00:00:00Z", "2026-03-01T00:00:00Z");
    const ackOlder = await insert("dup:ack", "acknowledged", "2026-02-01T00:00:00Z", "2026-02-01T00:00:00Z");
    const resolvedOne = await insert("dup:resolved", "resolved", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");
    const resolvedTwo = await insert("dup:resolved", "resolved", "2026-01-02T00:00:00Z", "2026-01-02T00:00:00Z");
    const single = await insert("single", "open", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");

    await pool.query(await readFile("drizzle/0010_indices_alertas_e_prazos.sql", "utf8"));

    expect(await stateOf(openOld)).toBe("open");
    expect(await stateOf(ackNew)).toBe("resolved");
    expect(await stateOf(ackNewer)).toBe("acknowledged");
    expect(await stateOf(ackOlder)).toBe("resolved");
    expect(await stateOf(resolvedOne)).toBe("resolved");
    expect(await stateOf(resolvedTwo)).toBe("resolved");
    expect(await stateOf(single)).toBe("open");

    // O índice único agora vale para todo alerta vivo: open ou acknowledged
    await expect(insert("single", "open", "2026-04-01T00:00:00Z", "2026-04-01T00:00:00Z"))
      .rejects.toMatchObject({ code: "23505" });
    await expect(insert("single", "acknowledged", "2026-04-01T00:00:00Z", "2026-04-01T00:00:00Z"))
      .rejects.toMatchObject({ code: "23505" });
    const reopened = await insert("dup:resolved", "open", "2026-04-01T00:00:00Z", "2026-04-01T00:00:00Z");
    expect(await stateOf(reopened)).toBe("open");

    const { rows: defs } = await pool.query<{ indexname: string; indexdef: string }>(
      "select indexname, indexdef from pg_indexes where schemaname = current_schema() and indexname = any($1::text[])",
      [["agent_alerts_open_dedupe_uniq", "agent_alerts_ad_account_live_idx", "tasks_due_at_id_idx"]],
    );
    expect(defs.map((row) => row.indexname).sort()).toEqual([
      "agent_alerts_ad_account_live_idx",
      "agent_alerts_open_dedupe_uniq",
      "tasks_due_at_id_idx",
    ]);
    const def = (name: string) => defs.find((row) => row.indexname === name)?.indexdef ?? "";
    expect(def("agent_alerts_open_dedupe_uniq")).toMatch(/unique index.*\(dedupe_key\).*where.*resolved/i);
    expect(def("agent_alerts_ad_account_live_idx")).toMatch(/where.*resolved/i);
    expect(def("tasks_due_at_id_idx")).toMatch(/where.*due_at.*not null/i);
  } finally {
    await scratch.drop();
  }
});
