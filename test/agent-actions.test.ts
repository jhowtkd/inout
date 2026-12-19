import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, inArray, like } from "drizzle-orm";
import { refresh } from "next/cache";
import {
  acknowledgeAlertAction,
  createAdAccountAction,
  createClientAction,
  createCorrectiveTaskAction,
  getAgentRunRequestAction,
  listAdAccountsAction,
  listAgentAlertsAction,
  requestAgentRunAction,
  updateAdAccountAction,
} from "@/app/actions";
import { applyDraft } from "@/agent/notify";
import { closeSharedDb, getDb } from "@/db/client";
import { adAccountBalance, adAccountDaily, adAccounts, agentAlerts, clients, users } from "@/db/schema";
import { getAgentAlert, getTask } from "@/data";
import { createFixtures, stubTestAuthEnv } from "./fixtures";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));

// Same session cookie jar as the other action tests: server actions read the session through
// next/headers, which has no request scope in tests.
const cookieJar = vi.hoisted(() => ({ sessionToken: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => {
    const { getAuthConfig } = await import("@/auth/config");
    const sessionCookieName = getAuthConfig()?.sessionCookieName;
    return {
      get: (name: string) =>
        name === sessionCookieName && cookieJar.sessionToken
          ? { name, value: cookieJar.sessionToken }
          : undefined,
      set: () => undefined,
      delete: () => undefined,
    };
  },
}));

const fx = createFixtures();

beforeEach(async () => {
  stubTestAuthEnv();
  vi.mocked(refresh).mockClear();
  const user = await fx.createUser();
  cookieJar.sessionToken = await fx.createSession(user.id);
});

afterEach(async () => {
  const { db } = getDb();
  const ownClients = db.select({ id: clients.id }).from(clients).where(like(clients.slug, `${fx.run}-%`));
  const ownAccounts = db.select({ id: adAccounts.id }).from(adAccounts).where(inArray(adAccounts.clientId, ownClients));
  await db.delete(agentAlerts).where(inArray(agentAlerts.clientId, ownClients));
  await db.delete(adAccountDaily).where(inArray(adAccountDaily.adAccountId, ownAccounts));
  await db.delete(adAccountBalance).where(inArray(adAccountBalance.adAccountId, ownAccounts));
  await db.delete(adAccounts).where(inArray(adAccounts.id, ownAccounts));
  await fx.cleanup();
  cookieJar.sessionToken = undefined;
  vi.unstubAllEnvs();
});
afterAll(() => closeSharedDb());

function expectOk<T>(result: { ok: true; data: T } | { ok: false }): T {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`);
  return result.data;
}

let externalSeq = 0;

async function newAlert() {
  const client = expectOk(await createClientAction({ name: fx.name(), slug: fx.slug() }));
  const account = expectOk(
    await createAdAccountAction({
      clientId: client.id,
      platform: "meta",
      externalAccountId: String(510000000000001 + externalSeq++),
      name: "Conta Principal",
      monthlyBudgetCents: 100000,
    }),
  );
  await applyDraft(
    {
      kind: "overspend_month",
      severity: "critical",
      title: "Gasto acima da verba",
      detail: "Detalhe com números e fonte.",
      metrics: { monthTotalCents: 150000 },
      dataAsOf: "2026-12-09",
      dedupeKey: `${account.id}:overspend_month:2026-12`,
    },
    { agent: "meta_ads", clientId: client.id, adAccountId: account.id },
    new Date("2026-12-10T12:00:00-03:00"),
  );
  return { client, account };
}

describe("agent server actions", () => {
  it("acknowledgeAlertAction marks the alert as seen and refreshes", async () => {
    const { account } = await newAlert();
    // Scoped by kind: a parallel round may raise a collection failure on this same account.
    const alerts = await getDb()
      .db.select()
      .from(agentAlerts)
      .where(and(inArray(agentAlerts.adAccountId, [account.id]), eq(agentAlerts.kind, "overspend_month")));
    expect(alerts).toHaveLength(1);

    const seen = expectOk(await acknowledgeAlertAction(alerts[0].id));
    expect(seen).toMatchObject({ state: "acknowledged" });
    expect(seen.acknowledgedBy).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("createCorrectiveTaskAction links the alert and the task, and refreshes", async () => {
    const { client, account } = await newAlert();
    const alerts = await getDb()
      .db.select()
      .from(agentAlerts)
      .where(and(inArray(agentAlerts.adAccountId, [account.id]), eq(agentAlerts.kind, "overspend_month")));

    const { alert, task } = expectOk(await createCorrectiveTaskAction(alerts[0].id));
    expect(task).toMatchObject({ clientId: client.id, status: "not_started", source: "agent" });
    expect(task.title).toContain("Gasto acima da verba");
    expect(alert).toMatchObject({ state: "acknowledged", createdTaskId: task.id });
    expect((await getAgentAlert(alert.id)).createdTaskId).toBe(task.id);
    expect((await getTask(task.id)).clientId).toBe(client.id);
    expect(refresh).toHaveBeenCalled();
  });

  it("updateAdAccountAction edits the budget and limits with server validation", async () => {
    const { account } = await newAlert();
    const updated = expectOk(
      await updateAdAccountAction(account.id, { monthlyBudgetCents: 200000, paceTolerancePct: 15, isPrepaid: true }),
    );
    expect(updated).toMatchObject({ monthlyBudgetCents: 200000, paceTolerancePct: 15, isPrepaid: true });

    const invalid = await updateAdAccountAction(account.id, { paceTolerancePct: 150 });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.fieldErrors.paceTolerancePct).toContain("entre 0 e 100");
  });

  it("lists one page of alerts in the requested state", async () => {
    const { client } = await newAlert();
    await applyDraft(
      {
        kind: "pace_below",
        severity: "info",
        title: "Ritmo abaixo do planejado",
        detail: "Detalhe com números e fonte.",
        metrics: {},
        dataAsOf: "2026-12-09",
        dedupeKey: `${fx.run}:acao:pagina:2026-12`,
      },
      { agent: "meta_ads", clientId: client.id, adAccountId: null },
      new Date("2026-12-10T12:00:00-03:00"),
    );
    const page = await listAgentAlertsAction({ state: "open", limit: 100, offset: 0 });
    expect(page.ok).toBe(true);
    if (!page.ok) return;
    expect(page.data.every((alert) => alert.state === "open")).toBe(true);
    expect(page.data.map((alert) => alert.dedupeKey)).toContain(`${fx.run}:acao:pagina:2026-12`);

    const empty = await listAgentAlertsAction({ state: "resolved", limit: 1, offset: 100000 });
    expect(empty).toMatchObject({ ok: true, data: [] });
  });

  it("caps the alert page at 100 and never refreshes on a read", async () => {
    await newAlert();
    vi.mocked(refresh).mockClear();
    const capped = await listAgentAlertsAction({ state: "all", limit: 500, offset: 0 });
    expect(capped.ok).toBe(true);
    if (capped.ok) expect(capped.data.length).toBeLessThanOrEqual(100);
    expect(refresh).not.toHaveBeenCalled();

    const defaults = await listAgentAlertsAction(undefined as never);
    expect(defaults.ok).toBe(true);
    expect(refresh).not.toHaveBeenCalled();

    expect((await listAgentAlertsAction({ limit: 0 })).ok).toBe(false);
  });

  it("lists only the accounts of the requested client and refuses a missing client", async () => {
    const { client: first, account: firstAccount } = await newAlert();
    const second = expectOk(await createClientAction({ name: fx.name(), slug: fx.slug() }));
    expectOk(await createAdAccountAction({
      clientId: second.id, platform: "meta", externalAccountId: String(530000000000001 + externalSeq++), name: "Conta do segundo",
    }));

    vi.mocked(refresh).mockClear();
    const listed = expectOk(await listAdAccountsAction(first.id));
    expect(listed.map((account) => account.id)).toEqual([firstAccount.id]);
    expect(refresh).not.toHaveBeenCalled();

    for (const missing of [undefined, "", "   "]) {
      const result = await listAdAccountsAction(missing as never);
      expect(result).toMatchObject({ ok: false, fieldErrors: { clientId: "Cliente: obrigatório." } });
    }
    expect((await listAdAccountsAction("nao-e-uuid")).ok).toBe(false);
  });

  it("refuses Google accounts while only Meta is supported", async () => {
    const client = expectOk(await createClientAction({ name: fx.name(), slug: fx.slug() }));
    const refused = await createAdAccountAction({
      clientId: client.id,
      platform: "google",
      externalAccountId: String(520000000000001 + externalSeq++),
      name: "Conta Google",
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toContain("Meta");
  });

  it("requests a manual round only for admins and refuses a second while one is pending", async () => {
    const member = await requestAgentRunAction();
    expect(member).toMatchObject({ ok: false, error: "Apenas administradores podem fazer isso." });
    expect(refresh).not.toHaveBeenCalled();

    const admin = await fx.createUser();
    await getDb().db.update(users).set({ role: "admin" }).where(eq(users.id, admin.id));
    cookieJar.sessionToken = await fx.createSession(admin.id);
    vi.mocked(refresh).mockClear();

    const requested = await requestAgentRunAction();
    if (!requested.ok) throw new Error(`expected ok, got ${JSON.stringify(requested)}`);
    expect(requested.data).toMatchObject({
      agent: "meta_ads",
      requestedBy: admin.id,
      status: "pending",
      runId: null,
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    const duplicate = await requestAgentRunAction();
    expect(duplicate).toMatchObject({
      ok: false,
      error: "Já existe um pedido de rodada aguardando o worker.",
      fieldErrors: {},
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    const latest = await getAgentRunRequestAction();
    if (!latest.ok) throw new Error(`expected ok, got ${JSON.stringify(latest)}`);
    expect(latest.data).toMatchObject({ id: requested.data.id, status: "pending", run: null });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refuses every agent action without a session", async () => {
    cookieJar.sessionToken = undefined;
    const { account } = await newAlert().catch(() => ({ account: null }));
    expect(account).toBeNull();
    await expect(acknowledgeAlertAction("00000000-0000-4000-8000-000000000000")).resolves.toMatchObject({ ok: false });
  });
});
