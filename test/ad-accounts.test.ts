import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { eq, inArray, like } from "drizzle-orm";
import type { PoolClient } from "pg";
import { findLiveAlert, monthKeyOf, nextMonthKey, toAgentDayKey } from "@/agent";
import { applyDraft } from "@/agent/notify";
import { closeSharedDb, getDb } from "@/db/client";
import { adAccountBalance, adAccountCollectedDays, adAccountDaily, adAccounts, agentAlerts, clients } from "@/db/schema";
import {
  createAdAccount,
  createClient,
  DataError,
  getAccountBudgetForMonth,
  getAdAccount,
  getBalance,
  getLastCollectedDay,
  listActiveAdAccounts,
  listAdAccounts,
  listAgentAlerts,
  listDailyInsights,
  markDaysCollected,
  monthSpendTotal,
  setAccountBudgetForMonth,
  storeBalance,
  storeCollectedRange,
  storeDailyInsights,
  updateAdAccount,
  updateClient,
} from "@/data";
import { createFixtures } from "./fixtures";

const fx = createFixtures();

async function cleanup() {
  const { db } = getDb();
  const ownClients = db.select({ id: clients.id }).from(clients).where(like(clients.slug, `${fx.run}-%`));
  const ownAccounts = db.select({ id: adAccounts.id }).from(adAccounts).where(inArray(adAccounts.clientId, ownClients));
  await db.delete(agentAlerts).where(inArray(agentAlerts.clientId, ownClients));
  await db.delete(adAccountDaily).where(inArray(adAccountDaily.adAccountId, ownAccounts));
  await db.delete(adAccountCollectedDays).where(inArray(adAccountCollectedDays.adAccountId, ownAccounts));
  await db.delete(adAccountBalance).where(inArray(adAccountBalance.adAccountId, ownAccounts));
  await db.delete(adAccounts).where(inArray(adAccounts.id, ownAccounts));
  await fx.cleanup();
}

afterEach(cleanup);
afterAll(() => closeSharedDb());

async function newClient() {
  return createClient({ name: fx.name(), slug: fx.slug() });
}

/** Waits until a backend is blocked on a lock by a query matching `pattern` (the save reached the database). */
async function waitForLockWait(pattern: string): Promise<void> {
  const { pool } = getDb();
  for (let attempt = 0; attempt < 250; attempt += 1) {
    const { rows } = await pool.query<{ waiting: number }>(
      "select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query ilike $1",
      [pattern],
    );
    if (rows[0].waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`no backend waited on a lock for ${pattern}`);
}

describe("createAdAccount", () => {
  it("creates an account with the pace defaults", async () => {
    const client = await newClient();
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "100000000000001",
      name: "Conta Principal",
      monthlyBudgetCents: 310000,
    });
    expect(account).toMatchObject({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "100000000000001",
      name: "Conta Principal",
      monthlyBudgetCents: 310000,
      paceTolerancePct: 10,
      paceMinDiffCents: 20000,
      isPrepaid: false,
      active: true,
    });
  });

  it("accepts an undefined budget and custom limits", async () => {
    const client = await newClient();
    const account = await createAdAccount({
      clientId: client.id,
      platform: "google",
      externalAccountId: "200000000000002",
      name: "Conta Futura",
      monthlyBudgetCents: null,
      paceTolerancePct: 25,
      paceMinDiffCents: 50000,
      isPrepaid: true,
    });
    expect(account).toMatchObject({ monthlyBudgetCents: null, paceTolerancePct: 25, paceMinDiffCents: 50000, isPrepaid: true });
  });

  it("rejects a duplicate platform id, an invalid id and an archived client", async () => {
    const client = await newClient();
    await createAdAccount({ clientId: client.id, platform: "meta", externalAccountId: "100000000000003", name: "Uma" });
    await expect(
      createAdAccount({ clientId: client.id, platform: "meta", externalAccountId: "100000000000003", name: "Outra" }),
    ).rejects.toThrowError(DataError);
    // The same id on another platform is a different account.
    const other = await createAdAccount({
      clientId: client.id,
      platform: "google",
      externalAccountId: "100000000000003",
      name: "Outra",
    });
    expect(other.platform).toBe("google");

    await expect(
      createAdAccount({ clientId: client.id, platform: "meta", externalAccountId: "act_zzz", name: "Ruim" }),
    ).rejects.toThrow("ID na plataforma: só números.");

    await updateClient(client.id, { archived: true });
    await expect(
      createAdAccount({ clientId: client.id, platform: "meta", externalAccountId: "100000000000004", name: "Nova" }),
    ).rejects.toThrow("Cliente arquivado não recebe tarefas novas.");
  });
});

describe("nektSourceSlug", () => {
  const base = { platform: "meta", externalAccountId: "100000000000041", name: "Conta com fonte" } as const;

  it("starts without a source and stores the slug, trimmed, when given", async () => {
    const client = await newClient();
    const bare = await createAdAccount({ ...base, clientId: client.id });
    expect(bare.nektSourceSlug).toBeNull();

    const withSource = await createAdAccount({
      ...base,
      clientId: client.id,
      externalAccountId: "100000000000042",
      nektSourceSlug: "  facebook-ads-AbC1  ",
    });
    expect(withSource.nektSourceSlug).toBe("facebook-ads-AbC1");
    expect((await getAdAccount(withSource.id)).nektSourceSlug).toBe("facebook-ads-AbC1");
    expect((await listActiveAdAccounts("meta")).find((account) => account.id === withSource.id)?.nektSourceSlug).toBe(
      "facebook-ads-AbC1",
    );
  });

  it("accepts letters, digits, hyphen and underscore only", async () => {
    const client = await newClient();
    for (const slug of ["facebook-ads-AbC1", "facebook_ads_abc1", "A", "0-9_a-Z"]) {
      const account = await createAdAccount({
        ...base,
        clientId: client.id,
        externalAccountId: `1000000000${String(Math.abs(hashOf(slug)) % 100000).padStart(5, "0")}`,
        nektSourceSlug: slug,
      });
      expect(account.nektSourceSlug).toBe(slug);
    }
  });

  it("refuses a slug that could change the request path or carry text", async () => {
    const client = await newClient();
    const hostile = [
      "../sources",
      "a/b",
      "a b",
      "fonte?expand[]=x",
      "fonte#frag",
      "fonte%2F..%2Fx",
      "fonte;drop",
      "fonte\nx",
      "fonte\u0000",
      "fônte",
      "fonte.com",
      "a".repeat(101),
    ];
    for (const slug of hostile) {
      await expect(
        createAdAccount({ ...base, clientId: client.id, nektSourceSlug: slug }),
        JSON.stringify(slug),
      ).rejects.toThrowError(DataError);
    }
    await expect(createAdAccount({ ...base, clientId: client.id, nektSourceSlug: 42 })).rejects.toThrow(
      "Fonte na Nekt: informe um texto.",
    );
    await expect(createAdAccount({ ...base, clientId: client.id, nektSourceSlug: "a/b" })).rejects.toMatchObject({
      fieldErrors: { nektSourceSlug: "Fonte na Nekt: use só letras, números, hífen e sublinhado." },
    });
  });

  it("registers, changes and clears the source on update, and refuses a hostile one", async () => {
    const client = await newClient();
    const account = await createAdAccount({ ...base, clientId: client.id, externalAccountId: "100000000000043" });
    expect((await updateAdAccount(account.id, { nektSourceSlug: "facebook-ads-AbC1" })).nektSourceSlug).toBe(
      "facebook-ads-AbC1",
    );
    expect((await updateAdAccount(account.id, { nektSourceSlug: "facebook-ads-XyZ9" })).nektSourceSlug).toBe(
      "facebook-ads-XyZ9",
    );
    // An update without the field leaves the source alone.
    expect((await updateAdAccount(account.id, { name: "Outro nome" })).nektSourceSlug).toBe("facebook-ads-XyZ9");
    await expect(updateAdAccount(account.id, { nektSourceSlug: "x/../y" })).rejects.toThrowError(DataError);
    expect((await getAdAccount(account.id)).nektSourceSlug).toBe("facebook-ads-XyZ9");
    // Null and blank text both clear it.
    expect((await updateAdAccount(account.id, { nektSourceSlug: null })).nektSourceSlug).toBeNull();
    await updateAdAccount(account.id, { nektSourceSlug: "facebook-ads-AbC1" });
    expect((await updateAdAccount(account.id, { nektSourceSlug: "   " })).nektSourceSlug).toBeNull();
  });

  it("lets two accounts share one source (a login reads accounts of several clients)", async () => {
    const first = await newClient();
    const second = await newClient();
    const a = await createAdAccount({ ...base, clientId: first.id, externalAccountId: "100000000000044", nektSourceSlug: "facebook-ads-AbC1" });
    const b = await createAdAccount({ ...base, clientId: second.id, externalAccountId: "100000000000045", nektSourceSlug: "facebook-ads-AbC1" });
    expect([a.nektSourceSlug, b.nektSourceSlug]).toEqual(["facebook-ads-AbC1", "facebook-ads-AbC1"]);
  });
});

/** A small stable number per text, to give each looped account its own id. */
function hashOf(text: string): number {
  let value = 7;
  for (const char of text) value = (value * 31 + char.charCodeAt(0)) | 0;
  return value;
}

describe("updateAdAccount", () => {
  it("updates the budget, limits and flags, and deactivates instead of deleting", async () => {
    const client = await newClient();
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "100000000000005",
      name: "Conta",
      monthlyBudgetCents: 100000,
    });
    const updated = await updateAdAccount(account.id, {
      name: "Conta Renomeada",
      monthlyBudgetCents: 200000,
      paceTolerancePct: 15,
      paceMinDiffCents: 30000,
      isPrepaid: true,
    });
    expect(updated).toMatchObject({
      name: "Conta Renomeada",
      monthlyBudgetCents: 200000,
      paceTolerancePct: 15,
      paceMinDiffCents: 30000,
      isPrepaid: true,
      active: true,
    });
    const cleared = await updateAdAccount(account.id, { monthlyBudgetCents: null });
    expect(cleared.monthlyBudgetCents).toBeNull();
    const off = await updateAdAccount(account.id, { active: false });
    expect(off.active).toBe(false);
    // Still there: deactivating keeps the history.
    expect((await getAdAccount(account.id)).active).toBe(false);
  });

  it("refuses identity changes and unknown accounts", async () => {
    const client = await newClient();
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "100000000000006",
      name: "Conta",
    });
    await expect(updateAdAccount(account.id, { platform: "google" })).rejects.toThrowError(DataError);
    await expect(updateAdAccount(account.id, { externalAccountId: "999" })).rejects.toThrowError(DataError);
    await expect(updateAdAccount("00000000-0000-4000-8000-000000000000", { name: "x" })).rejects.toThrow(
      "Conta de anúncio não encontrada.",
    );
  });
});

describe("monthly budgets", () => {
  it("stores the planned budget per month, current and next editable apart", async () => {
    const client = await newClient();
    const current = monthKeyOf(toAgentDayKey(new Date()));
    const next = nextMonthKey(current);
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "100000000000007",
      name: "Conta",
      monthlyBudgetCents: 100000,
      nextMonthBudgetCents: 50000,
    });
    expect(account.budgets).toEqual([
      { adAccountId: account.id, month: current, budgetCents: 100000 },
      { adAccountId: account.id, month: next, budgetCents: 50000 },
    ]);
    expect(await getAccountBudgetForMonth(account.id, current)).toBe(100000);
    expect(await getAccountBudgetForMonth(account.id, next)).toBe(50000);
    expect(await getAccountBudgetForMonth(account.id, "2020-01")).toBeNull();

    // A month of its own (always the one after next, never a fixed date the calendar can reach),
    // set, changed and cleared without touching the others.
    const later = nextMonthKey(next);
    await setAccountBudgetForMonth(account.id, later, 70000);
    expect(await getAccountBudgetForMonth(account.id, later)).toBe(70000);
    await setAccountBudgetForMonth(account.id, later, 80000);
    expect(await getAccountBudgetForMonth(account.id, later)).toBe(80000);
    await setAccountBudgetForMonth(account.id, later, null);
    expect(await getAccountBudgetForMonth(account.id, later)).toBeNull();
    expect(await getAccountBudgetForMonth(account.id, current)).toBe(100000);

    // The plain update still edits the current month (and the next one when asked).
    const updated = await updateAdAccount(account.id, { monthlyBudgetCents: 120000, nextMonthBudgetCents: null });
    expect(updated.monthlyBudgetCents).toBe(120000);
    expect(await getAccountBudgetForMonth(account.id, current)).toBe(120000);
    expect(await getAccountBudgetForMonth(account.id, next)).toBeNull();
    const listed = await listAdAccounts(client.id);
    expect(listed[0].budgets).toEqual([{ adAccountId: account.id, month: current, budgetCents: 120000 }]);
  });

  it("refuses a budget save from a form opened in a previous month, writing nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-15T12:00:00-03:00"));
      const client = await newClient();
      const account = await createAdAccount({
        clientId: client.id,
        platform: "meta",
        externalAccountId: "100000000000050",
        name: "Conta",
        monthlyBudgetCents: 100000,
        nextMonthBudgetCents: 50000,
      });
      expect(await getAccountBudgetForMonth(account.id, "2027-01")).toBe(50000);

      // The form was opened in December; the server month is already January when it saves.
      vi.setSystemTime(new Date("2027-01-02T12:00:00-03:00"));
      await expect(
        updateAdAccount(account.id, {
          name: "Conta Renomeada",
          monthlyBudgetCents: 100000,
          nextMonthBudgetCents: 50000,
          budgetMonth: "2026-12",
        }),
      ).rejects.toThrow("reabra o formulário");
      // Nothing landed: January keeps its budget, February stays undefined, the name is untouched.
      expect(await getAccountBudgetForMonth(account.id, "2027-01")).toBe(50000);
      expect(await getAccountBudgetForMonth(account.id, "2027-02")).toBeNull();
      expect((await getAdAccount(account.id)).name).toBe("Conta");

      await expect(
        createAdAccount({
          clientId: client.id,
          platform: "meta",
          externalAccountId: "100000000000051",
          name: "Conta Nova",
          monthlyBudgetCents: 100000,
          budgetMonth: "2026-12",
        }),
      ).rejects.toThrow("reabra o formulário");
      expect(await listAdAccounts(client.id)).toHaveLength(1);

      // A form opened in the server's month saves normally.
      const updated = await updateAdAccount(account.id, { monthlyBudgetCents: 60000, budgetMonth: "2027-01" });
      expect(updated.monthlyBudgetCents).toBe(60000);
      expect(await getAccountBudgetForMonth(account.id, "2027-01")).toBe(60000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes no budget when an update waiting on the account row crosses the month turn", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { pool } = getDb();
    let holder: PoolClient | undefined;
    try {
      vi.setSystemTime(new Date("2026-12-15T12:00:00-03:00"));
      const client = await newClient();
      const account = await createAdAccount({
        clientId: client.id,
        platform: "meta",
        externalAccountId: "100000000000052",
        name: "Conta",
        monthlyBudgetCents: 100000,
        nextMonthBudgetCents: 50000,
      });

      // Another connection holds the account row, so the save waits in the database while the
      // clock crosses midnight into January: the December numbers must land in no month at all.
      vi.setSystemTime(new Date("2026-12-31T23:59:59-03:00"));
      holder = await pool.connect();
      const held = holder;
      await held.query("begin");
      await held.query("select id from ad_accounts where id = $1 for update", [account.id]);

      const save = updateAdAccount(account.id, {
        name: "Conta Renomeada",
        monthlyBudgetCents: 110000,
        nextMonthBudgetCents: 55000,
        budgetMonth: "2026-12",
      });
      const refused = expect(save).rejects.toThrow("reabra o formulário");
      try {
        await waitForLockWait("%ad_accounts%");
        vi.setSystemTime(new Date("2027-01-01T00:00:01-03:00"));
      } finally {
        await held.query("rollback");
        held.release();
        holder = undefined;
      }
      await refused;

      expect(await getAccountBudgetForMonth(account.id, "2026-12")).toBe(100000);
      expect(await getAccountBudgetForMonth(account.id, "2027-01")).toBe(50000);
      expect(await getAccountBudgetForMonth(account.id, "2027-02")).toBeNull();
      const stored = await getAdAccount(account.id);
      expect(stored.name).toBe("Conta");
      expect(stored.monthlyBudgetCents).toBe(100000);
    } finally {
      if (holder) {
        await holder.query("rollback").catch(() => undefined);
        holder.release();
      }
      vi.useRealTimers();
    }
  });

  it("creates no account when a creation waiting on the client row crosses the month turn", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { pool } = getDb();
    let holder: PoolClient | undefined;
    try {
      vi.setSystemTime(new Date("2026-12-15T12:00:00-03:00"));
      const client = await newClient();

      // The creation locks the client row first (assertActiveClient): holding it makes the save
      // wait in the database while the clock crosses midnight into January.
      vi.setSystemTime(new Date("2026-12-31T23:59:59-03:00"));
      holder = await pool.connect();
      const held = holder;
      await held.query("begin");
      await held.query("select id from clients where id = $1 for update", [client.id]);

      const save = createAdAccount({
        clientId: client.id,
        platform: "meta",
        externalAccountId: "100000000000053",
        name: "Conta Nova",
        monthlyBudgetCents: 110000,
        nextMonthBudgetCents: 55000,
        budgetMonth: "2026-12",
      });
      const refused = expect(save).rejects.toThrow("reabra o formulário");
      try {
        await waitForLockWait("%clients%");
        vi.setSystemTime(new Date("2027-01-01T00:00:01-03:00"));
      } finally {
        await held.query("rollback");
        held.release();
        holder = undefined;
      }
      await refused;

      expect(await listAdAccounts(client.id)).toHaveLength(0);
    } finally {
      if (holder) {
        await holder.query("rollback").catch(() => undefined);
        holder.release();
      }
      vi.useRealTimers();
    }
  });

  it("rejects an invalid month or budget", async () => {
    const client = await newClient();
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "100000000000008",
      name: "Conta",
    });
    await expect(setAccountBudgetForMonth(account.id, "2026-13", 100)).rejects.toThrowError(DataError);
    await expect(setAccountBudgetForMonth(account.id, "jan/27", 100)).rejects.toThrowError(DataError);
    await expect(setAccountBudgetForMonth(account.id, "2027-01", 0)).rejects.toThrowError(DataError);
    await expect(setAccountBudgetForMonth("00000000-0000-4000-8000-000000000000", "2027-01", 100)).rejects.toThrow(
      "Conta de anúncio não encontrada.",
    );
  });
});

describe("deactivation", () => {
  it("resolves the live alerts without erasing the history", async () => {
    const client = await newClient();
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "100000000000030",
      name: "Conta",
    });
    const dedupeKey = `${account.id}:overspend_month:2026-12`;
    await applyDraft(
      {
        kind: "overspend_month",
        severity: "critical",
        title: "Gasto acima da verba",
        detail: "Detalhe com números e fonte.",
        metrics: { monthTotalCents: 150000 },
        dataAsOf: "2026-12-09",
        dedupeKey,
      },
      { agent: "meta_ads", clientId: client.id, adAccountId: account.id },
      new Date("2026-12-10T12:00:00-03:00"),
    );
    expect((await findLiveAlert(dedupeKey))?.state).toBe("open");

    await updateAdAccount(account.id, { active: false });

    expect(await findLiveAlert(dedupeKey)).toBeNull();
    const resolved = await listAgentAlerts({ state: "resolved" });
    expect(resolved.map((alert) => alert.dedupeKey)).toContain(dedupeKey);
  });

  it("resolves the client alerts when the client is archived", async () => {
    const client = await newClient();
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "100000000000031",
      name: "Conta",
    });
    const dedupeKey = `${account.id}:pace_above:2026-12`;
    await applyDraft(
      {
        kind: "pace_above",
        severity: "warning",
        title: "Ritmo acima",
        detail: "Detalhe com números e fonte.",
        metrics: {},
        dataAsOf: "2026-12-09",
        dedupeKey,
      },
      { agent: "meta_ads", clientId: client.id, adAccountId: account.id },
      new Date("2026-12-10T12:00:00-03:00"),
    );
    expect((await findLiveAlert(dedupeKey))?.state).toBe("open");

    const { archivedAt } = await updateClient(client.id, { archived: true });

    expect(await findLiveAlert(dedupeKey)).toBeNull();
    await updateAdAccount(account.id, { active: false });
    await updateClient(client.id, { archived: false }, archivedAt!);
    expect(await findLiveAlert(dedupeKey)).toBeNull();
  });
});

describe("listAdAccounts", () => {
  it("lists by client ordered by name", async () => {
    const first = await newClient();
    const second = await newClient();
    await createAdAccount({ clientId: first.id, platform: "meta", externalAccountId: "100000000000007", name: "Zeta" });
    await createAdAccount({ clientId: first.id, platform: "meta", externalAccountId: "100000000000008", name: "Alfa" });
    await createAdAccount({ clientId: second.id, platform: "meta", externalAccountId: "100000000000009", name: "Beta" });
    expect((await listAdAccounts(first.id)).map((account) => account.name)).toEqual(["Alfa", "Zeta"]);
    expect((await listAdAccounts(second.id)).map((account) => account.name)).toEqual(["Beta"]);
  });
});

describe("changing the source of an account", () => {
  const base = { platform: "meta" as const, name: "Conta" };
  const collected = new Date("2026-12-10T12:00:00-03:00");

  /** An account on `facebook-ads-AbC1` with December 1-10 stored and marked collected, and the end of November marked. */
  async function collectedAccount(externalAccountId: string, nektSourceSlug: string | null = "facebook-ads-AbC1") {
    const client = await newClient();
    const account = await createAdAccount({ ...base, clientId: client.id, externalAccountId, nektSourceSlug });
    const rows = Array.from({ length: 10 }, (_, index) => ({
      day: `2026-12-${String(index + 1).padStart(2, "0")}`,
      spendCents: 10000,
      impressions: 100,
      clicks: 10,
      leads: null,
    }));
    await storeDailyInsights(account.id, rows, collected, { from: "2026-12-01", to: "2026-12-10" });
    await markDaysCollected(account.id, "2026-11-25", "2026-12-10", collected);
    return account;
  }

  async function markedDays(accountId: string): Promise<string[]> {
    const rows = await getDb().db.select().from(adAccountCollectedDays).where(eq(adAccountCollectedDays.adAccountId, accountId));
    return rows.map((row) => row.day).sort();
  }

  /** Runs `work` with the clock at `at` (only Date is faked, so the database keeps working). */
  async function atClock<T>(at: string, work: () => Promise<T>): Promise<T> {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(at));
      return await work();
    } finally {
      vi.useRealTimers();
    }
  }

  it("forgets the collected days of the month the next round will evaluate, and keeps the spend and the earlier months", async () => {
    const account = await collectedAccount("100000000000061");
    expect(await getLastCollectedDay(account.id, "2026-12-10")).toBe("2026-12-10");

    await atClock("2026-12-11T09:00:00-03:00", () => updateAdAccount(account.id, { nektSourceSlug: "facebook-ads-XyZ9" }));

    // December's days are no longer "collected": the next collection starts over from the first of the month...
    expect(await markedDays(account.id)).toEqual(["2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30"]);
    expect(await getLastCollectedDay(account.id, "2026-12-10")).toBe("2026-11-30");
    // ...and the history of spend is untouched: it is replaced by that collection, not erased by the edit.
    expect(await monthSpendTotal(account.id, "2026-12-01", "2026-12-10")).toBe(100000);
    expect((await listDailyInsights(account.id, "2026-12-01", "2026-12-10")).map((row) => row.day)).toHaveLength(10);
    expect((await getAdAccount(account.id)).nektSourceSlug).toBe("facebook-ads-XyZ9");
  });

  it("forgets the closing of the month before as well in the first days of a month, which the collection rereads", async () => {
    // On the 2nd the last 3 days reach back into the month before, so that month is judged again with the new source.
    const early = await collectedAccount("100000000000062");
    await atClock("2026-12-02T09:00:00-03:00", () => updateAdAccount(early.id, { nektSourceSlug: "facebook-ads-XyZ9" }));
    expect(await markedDays(early.id)).toEqual([]);
    // On the 5th it does not: November stays as it was collected.
    const later = await collectedAccount("100000000000063");
    await atClock("2026-12-05T09:00:00-03:00", () => updateAdAccount(later.id, { nektSourceSlug: "facebook-ads-XyZ9" }));
    expect(await markedDays(later.id)).toHaveLength(6);
  });

  it("forgets them when the first source is registered, or when the source is cleared", async () => {
    // An account read before Nekt (spend stored from the platform itself) changes source the day one is registered.
    const first = await collectedAccount("100000000000064", null);
    await atClock("2026-12-11T09:00:00-03:00", () => updateAdAccount(first.id, { nektSourceSlug: "facebook-ads-AbC1" }));
    expect(await getLastCollectedDay(first.id, "2026-12-10")).toBe("2026-11-30");

    const cleared = await collectedAccount("100000000000065");
    await atClock("2026-12-11T09:00:00-03:00", () => updateAdAccount(cleared.id, { nektSourceSlug: null }));
    expect(await getLastCollectedDay(cleared.id, "2026-12-10")).toBe("2026-11-30");
  });

  it("forgets nothing when the source stays the same, or when another field changes", async () => {
    const account = await collectedAccount("100000000000066");
    await atClock("2026-12-11T09:00:00-03:00", async () => {
      // The edit form sends the whole registration: the same slug is not a change.
      await updateAdAccount(account.id, { nektSourceSlug: "facebook-ads-AbC1", name: "Outro nome", monthlyBudgetCents: 50000 });
      await updateAdAccount(account.id, { isPrepaid: true, active: true });
      await updateAdAccount(account.id, { nektSourceSlug: "  facebook-ads-AbC1  " });
    });
    expect(await getLastCollectedDay(account.id, "2026-12-10")).toBe("2026-12-10");
    expect(await markedDays(account.id)).toHaveLength(16);
  });

  it("forgets nothing when the edit fails as a whole, because the marks go with the same transaction", async () => {
    const account = await collectedAccount("100000000000067");
    await atClock("2026-12-11T09:00:00-03:00", async () => {
      // A form opened in another month is refused, and nothing it carried may land — the source included.
      await expect(
        updateAdAccount(account.id, { nektSourceSlug: "facebook-ads-XyZ9", monthlyBudgetCents: 50000, budgetMonth: "2026-11" }),
      ).rejects.toThrowError(DataError);
    });
    expect((await getAdAccount(account.id)).nektSourceSlug).toBe("facebook-ads-AbC1");
    expect(await getLastCollectedDay(account.id, "2026-12-10")).toBe("2026-12-10");
  });
});

describe("storing a collection for the registration that was read", () => {
  const collected = new Date("2026-12-11T08:30:00-03:00");
  const range = { from: "2026-12-08", to: "2026-12-10" };
  const rows = ["2026-12-08", "2026-12-09", "2026-12-10"].map((day) => ({ day, spendCents: 10000, impressions: 100, clicks: 10, leads: null }));

  async function newAccount(externalAccountId: string, nektSourceSlug = "facebook-ads-AbC1") {
    const client = await newClient();
    return createAdAccount({ clientId: client.id, platform: "meta", externalAccountId, name: "Conta", nektSourceSlug });
  }
  const readOf = (account: { id: string; externalAccountId: string; nektSourceSlug: string | null }) => ({
    accountId: account.id,
    externalAccountId: account.externalAccountId,
    nektSourceSlug: account.nektSourceSlug!,
  });
  async function marks(accountId: string): Promise<number> {
    return (await getDb().db.select().from(adAccountCollectedDays).where(eq(adAccountCollectedDays.adAccountId, accountId))).length;
  }

  it("stores the rows and marks the range in one go when the account is registered as it was read", async () => {
    const account = await newAccount("100000000000071");
    await storeCollectedRange(readOf(account), rows, collected, range);
    expect(await monthSpendTotal(account.id, "2026-12-01", "2026-12-10")).toBe(30000);
    expect(await getLastCollectedDay(account.id, "2026-12-10")).toBe("2026-12-10");
    expect(await marks(account.id)).toBe(3);
    // The same range replaces the rows, as storeDailyInsights always did.
    await storeCollectedRange(readOf(account), [rows[2]!], collected, range);
    expect(await monthSpendTotal(account.id, "2026-12-01", "2026-12-10")).toBe(10000);
  });

  it("discards the response, writing nothing and keeping what was there, when the account moved to another source after the read", async () => {
    const account = await newAccount("100000000000072");
    await storeCollectedRange(readOf(account), rows, collected, range);
    const read = readOf(account);
    await updateAdAccount(account.id, { nektSourceSlug: "facebook-ads-XyZ9" });
    const marksBefore = await marks(account.id);
    const stale = [{ day: "2026-12-10", spendCents: 99999, impressions: 1, clicks: 1, leads: null }];
    await expect(storeCollectedRange(read, stale, collected, range)).rejects.toMatchObject({
      name: "DataError",
      code: "conflict",
      message: "O cadastro da conta mudou durante a leitura; a resposta foi descartada e a conta será lida de novo na próxima rodada.",
    });
    // Neither the rows of the old source nor a mark: the three days stored before are as they were.
    expect((await listDailyInsights(account.id, "2026-12-01", "2026-12-10")).map((row) => row.spendCents)).toEqual([10000, 10000, 10000]);
    expect(await marks(account.id)).toBe(marksBefore);
  });

  it("discards the response of an account that is gone, or whose registration differs in the id", async () => {
    const account = await newAccount("100000000000073");
    await expect(storeCollectedRange({ ...readOf(account), externalAccountId: "100000000000099" }, rows, collected, range)).rejects.toMatchObject({ code: "conflict" });
    await getDb().db.delete(adAccounts).where(eq(adAccounts.id, account.id));
    await expect(storeCollectedRange(readOf(account), rows, collected, range)).rejects.toMatchObject({ code: "conflict" });
    expect(await getDb().db.select().from(adAccountDaily).where(eq(adAccountDaily.adAccountId, account.id))).toEqual([]);
  });

  it("waits for an edit in flight on the account row and then discards, because the check and the write share one locked transaction", async () => {
    const account = await newAccount("100000000000074");
    const read = readOf(account);
    const { pool } = getDb();
    const holder = await pool.connect();
    let released = false;
    try {
      // Another connection is in the middle of moving the account to another source, not yet committed.
      await holder.query("begin");
      await holder.query("update ad_accounts set nekt_source_slug = $1 where id = $2", ["facebook-ads-XyZ9", account.id]);
      const write = storeCollectedRange(read, rows, collected, range);
      const refused = expect(write).rejects.toMatchObject({ code: "conflict" });
      // The write reached the database and is held on the account row: it checks only after the edit commits.
      await waitForLockWait("%ad_accounts%");
      await holder.query("commit");
      released = true;
      await refused;
    } finally {
      if (!released) await holder.query("rollback").catch(() => undefined);
      holder.release();
    }
    expect(await listDailyInsights(account.id, "2026-12-01", "2026-12-10")).toEqual([]);
    expect(await marks(account.id)).toBe(0);
    expect((await getAdAccount(account.id)).nektSourceSlug).toBe("facebook-ads-XyZ9");
  });
});

describe("daily storage", () => {
  it("reimporting the same day updates instead of duplicating", async () => {
    const client = await newClient();
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "100000000000010",
      name: "Conta",
    });
    const collected = new Date("2026-12-10T12:00:00-03:00");
    const range = { from: "2026-12-09", to: "2026-12-09" };
    await storeDailyInsights(
      account.id,
      [{ day: "2026-12-09", spendCents: 10000, impressions: 100, clicks: 10, leads: 2 }],
      collected,
      range,
    );
    await storeDailyInsights(
      account.id,
      [{ day: "2026-12-09", spendCents: 12000, impressions: 110, clicks: 11, leads: null }],
      collected,
      range,
    );
    const rows = await listDailyInsights(account.id, "2026-12-01", "2026-12-09");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ day: "2026-12-09", spendCents: 12000, impressions: 110, clicks: 11, leads: null });
    expect(await monthSpendTotal(account.id, "2026-12-01", "2026-12-09")).toBe(12000);
  });

  it("leaves no row for a day without spend, and clears a row adjusted to zero", async () => {
    const client = await newClient();
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "100000000000011",
      name: "Conta",
    });
    const collected = new Date("2026-12-10T12:00:00-03:00");
    await storeDailyInsights(
      account.id,
      [
        { day: "2026-12-08", spendCents: 0, impressions: 0, clicks: 0, leads: null },
        { day: "2026-12-09", spendCents: 5000, impressions: 50, clicks: 5, leads: null },
      ],
      collected,
      { from: "2026-12-08", to: "2026-12-09" },
    );
    expect((await listDailyInsights(account.id, "2026-12-01", "2026-12-09")).map((row) => row.day)).toEqual(["2026-12-09"]);
    await storeDailyInsights(
      account.id,
      [{ day: "2026-12-09", spendCents: 0, impressions: 0, clicks: 0, leads: null }],
      collected,
      { from: "2026-12-09", to: "2026-12-09" },
    );
    expect(await listDailyInsights(account.id, "2026-12-01", "2026-12-09")).toEqual([]);
    expect(await monthSpendTotal(account.id, "2026-12-01", "2026-12-09")).toBe(0);
  });

  it("replaces the requested range, dropping days the platform no longer reports", async () => {
    const client = await newClient();
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "100000000000020",
      name: "Conta",
    });
    const collected = new Date("2026-12-10T12:00:00-03:00");
    const range = { from: "2026-12-07", to: "2026-12-09" };
    await storeDailyInsights(
      account.id,
      [{ day: "2026-12-09", spendCents: 150000, impressions: 100, clicks: 10, leads: null }],
      collected,
      range,
    );
    expect(await monthSpendTotal(account.id, "2026-12-01", "2026-12-09")).toBe(150000);
    // A successful re-read of the same range omits the corrected day: the stale R$ 1.500 goes.
    await storeDailyInsights(account.id, [], collected, range);
    expect(await listDailyInsights(account.id, "2026-12-01", "2026-12-09")).toEqual([]);
    expect(await monthSpendTotal(account.id, "2026-12-01", "2026-12-09")).toBe(0);
  });

  it("tracks collected days so the round backfills once and fills gaps", async () => {
    const client = await newClient();
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "100000000000021",
      name: "Conta",
    });
    const collected = new Date("2026-12-10T12:00:00-03:00");
    expect(await getLastCollectedDay(account.id, "2026-12-09")).toBeNull();
    await markDaysCollected(account.id, "2026-12-07", "2026-12-09", collected);
    expect(await getLastCollectedDay(account.id, "2026-12-09")).toBe("2026-12-09");
    expect(await getLastCollectedDay(account.id, "2026-12-07")).toBe("2026-12-07");
    // Re-marking is idempotent and never moves the cursor backwards.
    await markDaysCollected(account.id, "2026-12-01", "2026-12-03", collected);
    expect(await getLastCollectedDay(account.id, "2026-12-09")).toBe("2026-12-09");
  });

  it("overwrites the last known balance", async () => {
    const client = await newClient();
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "100000000000012",
      name: "Conta",
    });
    expect(await getBalance(account.id)).toBeNull();
    await storeBalance(account.id, 50000, new Date("2026-12-09T12:00:00-03:00"));
    await storeBalance(account.id, 40000, new Date("2026-12-10T12:00:00-03:00"));
    const balance = await getBalance(account.id);
    expect(balance?.balanceCents).toBe(40000);
  });
});
