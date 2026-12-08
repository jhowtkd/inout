import { randomUUID } from "node:crypto";
import { inArray, like } from "drizzle-orm";
import { vi } from "vitest";
import { randomToken } from "@/auth/crypto";
import { createSession, hashSessionToken } from "@/auth/session";
import { getDb } from "@/db/client";
import { clients, sessions, tasks, users } from "@/db/schema";

/** Obviously fake sign-in configuration for tests; never real credentials or a real domain. */
export const TEST_AUTH_ENV = {
  APP_URL: "http://localhost:3000",
  GOOGLE_CLIENT_ID: "fake-client-id-for-tests",
  GOOGLE_CLIENT_SECRET: "fake-client-secret-for-tests",
  GOOGLE_ALLOWED_DOMAIN: "agencia.example.test",
} as const;

export function stubTestAuthEnv() {
  for (const [name, value] of Object.entries(TEST_AUTH_ENV)) vi.stubEnv(name, value);
}

/**
 * Every record a test file creates carries this run prefix (client slugs and user e-mails), so the cleanup
 * removes exactly what this run created, even a record from an assertion that failed halfway, and never
 * touches seed data or what someone else is creating through the interface at the same time.
 */
export function createFixtures() {
  const run = `teste-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  let sequence = 0;
  const next = () => (sequence += 1);

  return {
    run,
    /** A unique slug under this run, e.g. teste-1a2b3c4d5e6f-cliente-3. */
    slug: (label = "cliente") => `${run}-${label}-${next()}`,
    /** A clearly invented client name whose derived slug starts with the run prefix. */
    name: (label = "Cliente Fictício") => `${run} ${label} ${next()}`,

    async createUser() {
      const [user] = await getDb().db.insert(users).values({ email: `${run}-${next()}@example.test` }).returning();
      return user;
    },

    /** A valid session token for the user, created directly in the database like the callback does. */
    async createSession(userId: string, domain: string = TEST_AUTH_ENV.GOOGLE_ALLOWED_DOMAIN): Promise<string> {
      const session = await createSession(userId, domain);
      return session.token;
    },

    /** An already expired session token: it must never authenticate. */
    async createExpiredSession(userId: string, domain: string = TEST_AUTH_ENV.GOOGLE_ALLOWED_DOMAIN): Promise<string> {
      const token = randomToken(32);
      await getDb()
        .db.insert(sessions)
        .values({
          userId,
          tokenHash: hashSessionToken(token),
          domain,
          expiresAt: new Date(Date.now() - 1000),
        });
      return token;
    },

    /** Tasks first (tasks.client_id is RESTRICT), subtasks go with them in cascade, then clients and users. */
    async cleanup() {
      const { db } = getDb();
      const ownClients = db.select({ id: clients.id }).from(clients).where(like(clients.slug, `${run}-%`));
      await db.delete(tasks).where(inArray(tasks.clientId, ownClients));
      await db.delete(clients).where(like(clients.slug, `${run}-%`));
      // Sessions follow their users (ON DELETE CASCADE)
      await db.delete(users).where(like(users.email, `${run}-%`));
    },
  };
}
