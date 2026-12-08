import { randomUUID } from "node:crypto";
import { inArray, like } from "drizzle-orm";
import { getDb } from "@/db/client";
import { clients, tasks, users } from "@/db/schema";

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

    /** Tasks first (tasks.client_id is RESTRICT), subtasks go with them in cascade, then clients and users. */
    async cleanup() {
      const { db } = getDb();
      const ownClients = db.select({ id: clients.id }).from(clients).where(like(clients.slug, `${run}-%`));
      await db.delete(tasks).where(inArray(tasks.clientId, ownClients));
      await db.delete(clients).where(like(clients.slug, `${run}-%`));
      await db.delete(users).where(like(users.email, `${run}-%`));
    },
  };
}
