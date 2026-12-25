// The resolved alerts summed up for the alerts view (#176), with the database.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createClient, getResolvedAlerts } from "@/data";
import { getDb } from "@/db/client";
import { adAccounts, agentAlerts } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures } from "./fixtures";

// The summary is global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("resolved_alerts"), 60_000);
afterAll(() => teardownAgentTestDb());

describe("getResolvedAlerts", { timeout: 30_000 }, () => {
  afterEach(async () => {
    await getDb().db.delete(agentAlerts);
  });

  let count = 0;
  async function account(clientName: string) {
    count += 1;
    const client = await createClient({ name: clientName, slug: fx.slug() });
    const [row] = await getDb()
      .db.insert(adAccounts)
      .values({ clientId: client.id, platform: "meta", externalAccountId: `90000${count}`, name: `Conta ${count}` })
      .returning();
    return { clientId: client.id, adAccountId: row!.id };
  }
  const insert = (values: Partial<typeof agentAlerts.$inferInsert>, resolvedAt: string) => {
    count += 1;
    return getDb().db.insert(agentAlerts).values({
      agent: "meta_ads",
      kind: "source_stale",
      severity: "warning",
      state: "resolved",
      title: `Aviso ${count}`,
      detail: "Detalhe.",
      metrics: {},
      dedupeKey: `chave-${count}`,
      updatedAt: new Date(resolvedAt),
      ...values,
    });
  };

  it("is empty while nothing was resolved", async () => {
    await insert({ state: "open" }, "2026-12-14T12:00:00Z");
    await insert({ state: "acknowledged" }, "2026-12-14T12:00:00Z");
    expect(await getResolvedAlerts()).toEqual({ total: 0, lines: [] });
  });

  it("joins the ones of the same kind and day, keeps the two newest lines and counts them all", async () => {
    const [farol, girassol] = [await account("Ótica Farol"), await account("Clínica Girassol")];
    // The same day in São Paulo, although the second one is already the 15th in UTC.
    await insert(farol, "2026-12-14T12:00:00Z");
    await insert({ ...girassol, title: "O último" }, "2026-12-15T02:30:00Z");
    await insert({ ...farol, kind: "pace_above", title: "Ritmo" }, "2026-12-14T09:00:00Z");
    await insert(farol, "2026-12-13T12:00:00Z");
    await insert({ kind: "run_missed" }, "2026-12-01T12:00:00Z");

    const { total, lines } = await getResolvedAlerts();
    expect(total).toBe(5);
    expect(lines).toMatchObject([
      { count: 2, accounts: 2, clientNames: ["Clínica Girassol", "Ótica Farol"], alert: { title: "O último", clientName: "Clínica Girassol" } },
      { count: 1, accounts: 1, clientNames: ["Ótica Farol"], alert: { title: "Ritmo", accountName: expect.stringMatching(/^Conta/) } },
    ]);
  });

  it("counts an account once, and none for an alert of every account", async () => {
    const farol = await account("Ótica Farol");
    await insert(farol, "2026-12-14T12:00:00Z");
    await insert(farol, "2026-12-14T13:00:00Z");
    await insert({ kind: "run_missed" }, "2026-12-13T12:00:00Z");
    expect((await getResolvedAlerts()).lines).toMatchObject([{ count: 2, accounts: 1 }, { count: 1, accounts: 0, clientNames: [] }]);
  });
});
