import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inArray, like } from "drizzle-orm";
import { getWorkspaceProps } from "@/app/workspace-props";
import { applyDraft } from "@/agent/notify";
import { acknowledgeAlert, createAdAccount, createClient, getLastAgentSync } from "@/data";
import { closeSharedDb, getDb } from "@/db/client";
import { adAccounts, agentAlerts, clients } from "@/db/schema";
import { createFixtures, stubTestAuthEnv } from "./fixtures";

// Same session cookie jar as the action tests: workspaceProps reads the session through next/headers.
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
  const user = await fx.createUser();
  cookieJar.sessionToken = await fx.createSession(user.id);
});

afterEach(async () => {
  const { db } = getDb();
  const ownClients = db.select({ id: clients.id }).from(clients).where(like(clients.slug, `${fx.run}-%`));
  await db.delete(agentAlerts).where(inArray(agentAlerts.clientId, ownClients));
  await db.delete(adAccounts).where(inArray(adAccounts.clientId, ownClients));
  cookieJar.sessionToken = undefined;
  await fx.cleanup();
});

afterAll(() => closeSharedDb());

describe("workspaceProps alerts", () => {
  it("loads open alerts only: history stays in the database until the view asks for it", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const account = await createAdAccount({
      clientId: client.id,
      platform: "meta",
      externalAccountId: "530000000000001",
      name: "Conta Principal",
    });
    const now = new Date("2026-12-10T12:00:00-03:00");
    for (const kind of ["overspend_month", "pace_below"] as const) {
      await applyDraft(
        {
          kind,
          severity: kind === "overspend_month" ? "critical" : "info",
          title: `Aviso ${kind}`,
          detail: "Detalhe com números e fonte.",
          metrics: {},
          dataAsOf: "2026-12-09",
          dedupeKey: `${fx.run}:${kind}:2026-12`,
        },
        { agent: "meta_ads", clientId: client.id, adAccountId: account.id },
        now,
      );
    }
    const viewer = await fx.createUser();
    const [seen] = (await getDb().db.select().from(agentAlerts)).filter(
      (alert) => alert.dedupeKey === `${fx.run}:pace_below:2026-12`,
    );
    await acknowledgeAlert(seen.id, viewer.id);

    const props = await getWorkspaceProps({});
    const ours = props.alerts.filter((alert) => alert.dedupeKey.startsWith(fx.run));
    expect(ours).toHaveLength(1);
    expect(ours[0].state).toBe("open");
    expect(props.alerts.every((alert) => alert.state === "open")).toBe(true);
  });

  it("exposes the newest sync instant recorded by the agent for the source line", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const syncedAt = new Date("2099-01-02T09:05:00.000Z");
    await getDb()
      .db.insert(agentAlerts)
      .values({
        agent: "meta_ads",
        clientId: client.id,
        adAccountId: null,
        kind: "collection_failed",
        severity: "warning",
        state: "resolved",
        title: "Aviso com sincronização",
        detail: "Detalhe.",
        metrics: { syncedAt: syncedAt.toISOString() },
        dataAsOf: null,
        dedupeKey: `${fx.run}:sync`,
        lastNotifiedAt: new Date("2099-01-02T12:00:00.000Z"),
      });
    expect((await getLastAgentSync("meta_ads"))?.toISOString()).toBe(syncedAt.toISOString());
    const props = await getWorkspaceProps({});
    expect(props.agentSyncedAt?.toISOString()).toBe(syncedAt.toISOString());
  });
});
