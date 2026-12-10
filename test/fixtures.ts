import { randomUUID } from "node:crypto";
import { eq, inArray, like, max } from "drizzle-orm";
import { vi } from "vitest";
import { randomToken } from "@/auth/crypto";
import { createSession, hashSessionToken } from "@/auth/session";
import { getDb } from "@/db/client";
import { activityTypes, clients, sessions, taskEvents, tasks, users } from "@/db/schema";
import { isDataError, listActivityTypes, reorderActivityTypes } from "@/data";
import type { TaskPriority, TaskStatus } from "@/data";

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

export interface InsertTaskRowValues {
  clientId: string;
  title: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  activityTypeId?: string | null;
  workstreamId?: string | null;
  parentId?: string | null;
  dueAt?: Date | string | null;
  /** Appended at the end of the status group when omitted. */
  position?: number;
}

/**
 * Inserts a task row directly, like the seed and the migration do, with its created event. For setups
 * that need a status other than not_started: the common creation always stores not_started. Sequential
 * setups only (the end-of-group position is read without a lock). Children inherit nothing here: pass
 * their client (and front) explicitly, as the migration does.
 */
export async function insertTaskRow(values: InsertTaskRowValues) {
  const { db } = getDb();
  const status = values.status ?? "not_started";
  let position = values.position;
  if (position === undefined) {
    const [row] = await db.select({ value: max(tasks.position) }).from(tasks).where(eq(tasks.status, status));
    position = (row?.value ?? -1) + 1;
  }
  const [inserted] = await db
    .insert(tasks)
    .values({
      clientId: values.clientId,
      title: values.title,
      description: values.description ?? null,
      status,
      priority: values.priority ?? "normal",
      activityTypeId: values.activityTypeId ?? null,
      workstreamId: values.workstreamId ?? null,
      parentId: values.parentId ?? null,
      dueAt:
        values.dueAt === undefined || values.dueAt === null
          ? null
          : values.dueAt instanceof Date
            ? values.dueAt
            : new Date(values.dueAt),
      position,
    })
    .returning();
  await db
    .insert(taskEvents)
    .values({ taskId: inserted.id, actorType: "system", actorLabel: "test", kind: "created" });
  return inserted;
}

/** Puts the catalogue back in a previous relative order, retrying while parallel suites change it. */
export async function restoreCatalogueOrder(before: string[]): Promise<void> {
  const rank = new Map(before.map((id, index) => [id, index]));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const current = (await listActivityTypes()).map((type) => type.id);
    // Stable sort: known ids return to their slots, newcomers keep their relative tail
    const target = [...current].sort((a, b) => (rank.get(a) ?? 1_000_000) - (rank.get(b) ?? 1_000_000));
    try {
      await reorderActivityTypes(target);
      return;
    } catch (error) {
      if (!isDataError(error)) throw error;
    }
  }
  throw new Error("catalogue restore never saw a quiet catalogue");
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

    /**
     * Reverses the whole catalogue order and asserts the reversal, retrying while parallel suites create or
     * archive types mid-flight (reorder rightly rejects a stale list). Restores the previous relative order
     * afterwards, newcomers appended, so no suite depends on the global order it found.
     */
    async reverseCatalogueOrder(): Promise<void> {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const before = (await listActivityTypes()).map((type) => type.id);
        try {
          const reversed = [...before].reverse();
          const reordered = await reorderActivityTypes(reversed);
          if (reordered.map((type) => type.id).join() !== reversed.join()) {
            throw new Error("catalogue reversal did not stick");
          }
          await restoreCatalogueOrder(before);
          return;
        } catch (error) {
          if (!isDataError(error)) throw error;
        }
      }
      throw new Error("catalogue reversal never saw a quiet catalogue");
    },

    /** Tasks first (tasks.client_id is RESTRICT), children and events go with them in cascade,
     * then clients, catalogue types and users. */
    async cleanup() {
      const { db } = getDb();
      const ownClients = db.select({ id: clients.id }).from(clients).where(like(clients.slug, `${run}-%`));
      await db.delete(tasks).where(inArray(tasks.clientId, ownClients));
      await db.delete(clients).where(like(clients.slug, `${run}-%`));
      // Workstreams follow their clients (ON DELETE CASCADE); types are removed by their run-prefixed name
      await db.delete(activityTypes).where(like(activityTypes.name, `${run}%`));
      // Sessions follow their users (ON DELETE CASCADE)
      await db.delete(users).where(like(users.email, `${run}-%`));
    },
  };
}
