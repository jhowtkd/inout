import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { shouldRunNow } from "@/agent";
import {
  AGENT_RUN_REQUEST_COOLDOWN_MS,
  createAdAccount,
  createClient,
  DataError,
  getLastAgentRun,
  getLatestAgentRunRequest,
  requestAgentRun,
  setAccountBudgetForMonth,
} from "@/data";
import { getDb } from "@/db/client";
import {
  adAccountBalance,
  adAccountCollectedDays,
  adAccountDaily,
  adAccounts,
  agentAlerts,
  agentRunRequests,
  agentRuns,
} from "@/db/schema";
import { agentBeat } from "@/worker/beat";
import { processAgentRunRequests } from "@/worker/requests";
import { row, stubClient } from "./agent-helpers";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures } from "./fixtures";
import { KEY } from "./nekt-fake";

const fx = createFixtures();

// Own disposable database ("requests" tag): the worker runs rounds and reads every active account.
beforeAll(() => setupAgentTestDb("requests"), 60_000);

async function cleanup() {
  const { db } = getDb();
  await db.delete(agentRunRequests);
  await db.delete(agentAlerts);
  await db.delete(adAccountDaily);
  await db.delete(adAccountCollectedDays);
  await db.delete(adAccountBalance);
  await db.delete(adAccounts);
  await db.delete(agentRuns);
  await fx.cleanup();
  vi.unstubAllEnvs();
}

afterEach(cleanup);
afterAll(teardownAgentTestDb);

async function newAccount(externalId: string) {
  const client = await createClient({ name: fx.name(), slug: fx.slug() });
  const account = await createAdAccount({
    clientId: client.id,
    platform: "meta",
    externalAccountId: externalId,
    name: `Conta ${externalId}`,
    nektSourceSlug: "facebook-ads-AbC1",
    monthlyBudgetCents: 100000,
  });
  // The simulated rounds run in December 2026: give that month the budget explicitly.
  await setAccountBudgetForMonth(account.id, "2026-12", 100000);
  return { client, account };
}

describe("requestAgentRun and getLatestAgentRunRequest", () => {
  it("records a pending request with who asked and when, and refuses a second while it is live", async () => {
    const user = await fx.createUser();
    const now = new Date("2026-12-10T14:00:00-03:00");
    const created = await requestAgentRun(user.id, now);
    expect(created).toMatchObject({
      agent: "meta_ads",
      requestedBy: user.id,
      requestedAt: now,
      status: "pending",
      runId: null,
    });

    const latest = await getLatestAgentRunRequest("meta_ads");
    expect(latest).toMatchObject({ id: created.id, status: "pending", run: null });

    await expect(requestAgentRun(user.id, new Date(now.getTime() + 1000))).rejects.toMatchObject({
      name: "DataError",
      code: "conflict",
      message: "Já existe um pedido de rodada aguardando o worker.",
    });
    await expect(requestAgentRun("nao-e-uuid", now)).rejects.toMatchObject({
      name: "DataError",
      code: "invalid_input",
    });
    expect(await getDb().db.select().from(agentRunRequests)).toHaveLength(1);
  });

  it("turns two simultaneous requests into one pending request", async () => {
    const user = await fx.createUser();
    const now = new Date("2026-12-10T14:00:00-03:00");
    const results = await Promise.allSettled([
      requestAgentRun(user.id, now),
      requestAgentRun(user.id, now),
    ]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(DataError);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: "conflict" });
    expect(await getDb().db.select().from(agentRunRequests)).toHaveLength(1);
  });

  it("waits ten minutes after the latest request, even after it finished, and refuses while running", async () => {
    const user = await fx.createUser();
    const firstAt = new Date("2026-12-10T14:00:00-03:00");
    const first = await requestAgentRun(user.id, firstAt);

    await getDb()
      .db.update(agentRunRequests)
      .set({ status: "running" })
      .where(eq(agentRunRequests.id, first.id));
    await expect(requestAgentRun(user.id, new Date(firstAt.getTime() + 1000))).rejects.toMatchObject({
      message: "A rodada pedida ainda está em andamento.",
    });

    await getDb()
      .db.update(agentRunRequests)
      .set({ status: "done" })
      .where(eq(agentRunRequests.id, first.id));
    await expect(
      requestAgentRun(user.id, new Date(firstAt.getTime() + AGENT_RUN_REQUEST_COOLDOWN_MS - 1)),
    ).rejects.toMatchObject({ message: "Aguarde 10 minutos entre pedidos de rodada." });

    const second = await requestAgentRun(user.id, new Date(firstAt.getTime() + AGENT_RUN_REQUEST_COOLDOWN_MS));
    expect(second.status).toBe("pending");
    expect(second.id).not.toBe(first.id);
  });
});

describe("processAgentRunRequests", () => {
  it("runs a pending request as a manual round, links it and leaves the schedule alone", async () => {
    const user = await fx.createUser();
    const { account } = await newAccount("610000000000001");
    const now = new Date("2026-12-10T12:00:00-03:00");
    const asked = await requestAgentRun(user.id, new Date(now.getTime() - 60_000));
    vi.stubEnv("NEKT_API_KEY", KEY);

    await processAgentRunRequests(now, {
      buildClient: () =>
        stubClient({
          rows: {
            "610000000000001": [row("2026-12-07", 20000), row("2026-12-08", 20000), row("2026-12-09", 20000)],
          },
        }),
    });

    const latest = await getLatestAgentRunRequest("meta_ads");
    expect(latest).toMatchObject({ id: asked.id, status: "done" });
    expect(latest?.run).toMatchObject({
      agent: "meta_ads",
      trigger: "manual",
      status: "ok",
      accountsRead: 1,
      alertsOpened: 1,
      error: null,
    });
    expect(latest?.runId).toBe(latest?.run?.id);
    expect(account.id).toBeTruthy();
    // A manual round neither satisfies the 8:30 slot nor resolves its missed-run alert.
    expect(await getLastAgentRun("meta_ads", "scheduled")).toBeNull();
    expect(shouldRunNow(null, now)).toBe(true);
    expect(await getDb().db.select().from(agentRuns)).toHaveLength(1);
  });

  it("records the failed run and the error when the round fails", async () => {
    const user = await fx.createUser();
    const now = new Date("2026-12-10T14:00:00-03:00");
    const asked = await requestAgentRun(user.id, new Date(now.getTime() - 60_000));
    vi.stubEnv("NEKT_API_KEY", "");

    await processAgentRunRequests(now, { buildClient: () => stubClient({}) });

    const latest = await getLatestAgentRunRequest("meta_ads");
    expect(latest).toMatchObject({ id: asked.id, status: "failed" });
    expect(latest?.run).toMatchObject({
      trigger: "manual",
      status: "failed",
      error: "Chave da Nekt não configurada.",
    });
    expect(latest?.runId).toBe(latest?.run?.id);
  });

  it("leaves the request pending when another round holds the round lock", async () => {
    const holder = await getDb().pool.connect();
    try {
      const locked = await holder.query("select pg_try_advisory_lock(hashtext($1)) as locked", [
        "inout:agent:meta_ads:run",
      ]);
      expect(locked.rows[0]?.locked).toBe(true);
      const user = await fx.createUser();
      const now = new Date("2026-12-10T14:00:00-03:00");
      await requestAgentRun(user.id, new Date(now.getTime() - 60_000));
      vi.stubEnv("NEKT_API_KEY", KEY);

      await processAgentRunRequests(now, { buildClient: () => stubClient({}) });

      const latest = await getLatestAgentRunRequest("meta_ads");
      expect(latest).toMatchObject({ status: "pending", runId: null, run: null });
      expect(await getDb().db.select().from(agentRuns)).toHaveLength(0);
    } finally {
      await holder.query("select pg_advisory_unlock(hashtext($1))", ["inout:agent:meta_ads:run"]);
      holder.release();
    }
  });

  it("reconciles a running request whose linked run already failed instead of running again", async () => {
    const user = await fx.createUser();
    const asked = await requestAgentRun(user.id, new Date("2026-12-10T13:00:00-03:00"));
    const [run] = await getDb()
      .db.insert(agentRuns)
      .values({
        agent: "meta_ads",
        status: "failed",
        startedAt: new Date("2026-12-10T13:00:01-03:00"),
        finishedAt: new Date("2026-12-10T13:30:01-03:00"),
        trigger: "manual",
        error: "Rodada travada há mais de 30 minutos.",
      })
      .returning();
    await getDb()
      .db.update(agentRunRequests)
      .set({ status: "running", runId: run.id })
      .where(eq(agentRunRequests.id, asked.id));

    await processAgentRunRequests(new Date("2026-12-10T14:00:00-03:00"), { buildClient: () => stubClient({}) });

    const latest = await getLatestAgentRunRequest("meta_ads");
    expect(latest).toMatchObject({ id: asked.id, status: "failed", runId: run.id });
    expect(latest?.run?.id).toBe(run.id);
    expect(await getDb().db.select().from(agentRuns)).toHaveLength(1);
  });
});

describe("agentBeat with a pending request", () => {
  it("runs the pending request as a manual round on the next beat", async () => {
    const user = await fx.createUser();
    const now = new Date("2026-12-10T14:00:00-03:00");
    await requestAgentRun(user.id, new Date("2026-12-10T13:50:00-03:00"));
    // The 8:30 slot already has its scheduled round, so the beat only has the request to answer.
    await getDb()
      .db.insert(agentRuns)
      .values({
        agent: "meta_ads",
        status: "ok",
        startedAt: new Date("2026-12-10T11:30:00.000Z"),
        finishedAt: new Date("2026-12-10T11:31:00.000Z"),
        trigger: "scheduled",
        accountsRead: 0,
      });
    vi.stubEnv("NEKT_API_KEY", KEY);

    await agentBeat(now, { buildClient: () => stubClient({}) });

    const runs = await getDb().db.select().from(agentRuns).orderBy(agentRuns.startedAt);
    expect(runs.map((entry) => [entry.trigger, entry.status])).toEqual([
      ["scheduled", "ok"],
      ["manual", "ok"],
    ]);
    const latest = await getLatestAgentRunRequest("meta_ads");
    expect(latest?.status).toBe("done");
    expect(latest?.run?.trigger).toBe("manual");
    expect(latest?.runId).toBe(runs[1].id);
  });
});
