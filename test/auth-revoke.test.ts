import { spawnSync } from "node:child_process";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { findSessionByToken, getCurrentSession } from "@/auth/session";
import { revokeSessions, revokeSessionsByEmail, revokeSessionsByGoogleSub } from "@/auth/revoke";
import { closeSharedDb, getDb } from "@/db/client";
import { clients, sessions, tasks, users } from "@/db/schema";
import { createFixtures, stubTestAuthEnv } from "./fixtures";

const fx = createFixtures();

// Same session cookie jar as the other auth tests: getCurrentSession reads the session through
// next/headers, which has no request scope in tests, so the cookie store is stubbed with the token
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

afterEach(async () => {
  await fx.cleanup();
  cookieJar.sessionToken = undefined;
  vi.unstubAllEnvs();
});
afterAll(() => closeSharedDb());

async function setGoogleSub(userId: string, googleSub: string) {
  await getDb().db.update(users).set({ googleSub }).where(eq(users.id, userId));
}

async function sessionCountFor(userIds: string[]): Promise<number> {
  if (userIds.length === 0) return 0;
  const rows = await getDb().db.select({ id: sessions.id }).from(sessions).where(inArray(sessions.userId, userIds));
  return rows.length;
}

// Runs the real operator CLI in a child process against the same database the tests use.
// spawnSync reports the exit code without throwing, so asserting a non-zero status stays direct.
function runRevokeCli(args: string[], extraEnv: Record<string, string | undefined> = {}) {
  const child = spawnSync(process.execPath, ["--import", "tsx/esm", "src/auth/revoke-cli.ts", ...args], {
    encoding: "utf8",
    env: { ...process.env, ...extraEnv },
  });
  return { status: child.status, stdout: child.stdout, stderr: child.stderr };
}

describe("revokeSessions", () => {
  it("cuts access behind a google_sub: the same cookie stops authenticating", async () => {
    stubTestAuthEnv();
    const user = await fx.createUser();
    const googleSub = `revogar-${fx.run}`;
    await setGoogleSub(user.id, googleSub);
    const token = await fx.createSession(user.id);
    cookieJar.sessionToken = token;
    expect(await getCurrentSession()).toEqual({
      user: { id: user.id, email: user.email, name: null, avatarUrl: null },
    });

    const result = await revokeSessions(googleSub);

    expect(result).toEqual({ usersFound: 1, sessionsDeleted: 1 });
    expect(await findSessionByToken(token)).toBeNull();
    expect(await getCurrentSession()).toBeNull();
  });

  it("keeps another account's sessions valid", async () => {
    stubTestAuthEnv();
    const leaving = await fx.createUser();
    const staying = await fx.createUser();
    await setGoogleSub(leaving.id, `saindo-${fx.run}`);
    await setGoogleSub(staying.id, `ficando-${fx.run}`);
    const leavingToken = await fx.createSession(leaving.id);
    const stayingToken = await fx.createSession(staying.id);

    const result = await revokeSessionsByGoogleSub(`saindo-${fx.run}`);

    expect(result).toEqual({ usersFound: 1, sessionsDeleted: 1 });
    expect(await findSessionByToken(leavingToken)).toBeNull();
    expect(await findSessionByToken(stayingToken)).not.toBeNull();
    cookieJar.sessionToken = stayingToken;
    expect(await getCurrentSession()).not.toBeNull();
  });

  it("keeps the user row and their assigned task", async () => {
    const user = await fx.createUser();
    const googleSub = `preservar-${fx.run}`;
    await setGoogleSub(user.id, googleSub);
    await fx.createSession(user.id);
    const [client] = await getDb().db.insert(clients).values({ name: fx.name(), slug: fx.slug() }).returning();
    const [task] = await getDb()
      .db.insert(tasks)
      .values({ clientId: client.id, assigneeId: user.id, title: "Tarefa fictícia preservada" })
      .returning();

    const result = await revokeSessions(googleSub);

    expect(result).toEqual({ usersFound: 1, sessionsDeleted: 1 });
    expect(await sessionCountFor([user.id])).toBe(0);
    const storedUsers = await getDb().db.select().from(users).where(eq(users.id, user.id));
    expect(storedUsers).toHaveLength(1);
    expect(storedUsers[0].email).toBe(user.email);
    const storedTasks = await getDb().db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(storedTasks).toHaveLength(1);
    expect(storedTasks[0].assigneeId).toBe(user.id);
  });

  it("revokes by e-mail every account sharing it, ignoring case", async () => {
    const email = `${fx.run}-compartilhado@example.test`;
    const first = await fx.createUser();
    const second = await fx.createUser();
    await getDb().db.update(users).set({ email }).where(inArray(users.id, [first.id, second.id]));
    await setGoogleSub(first.id, `primeiro-${fx.run}`);
    await setGoogleSub(second.id, `segundo-${fx.run}`);
    const firstToken = await fx.createSession(first.id);
    const secondToken = await fx.createSession(second.id);
    const secondSpare = await fx.createSession(second.id);

    const result = await revokeSessions(email.toUpperCase());

    expect(result).toEqual({ usersFound: 2, sessionsDeleted: 3 });
    expect(await findSessionByToken(firstToken)).toBeNull();
    expect(await findSessionByToken(secondToken)).toBeNull();
    expect(await findSessionByToken(secondSpare)).toBeNull();
    expect(await sessionCountFor([first.id, second.id])).toBe(0);
  });

  it("revokes by e-mail through the direct function as well", async () => {
    const email = `${fx.run}-direto@example.test`;
    const user = await fx.createUser();
    await getDb().db.update(users).set({ email }).where(eq(users.id, user.id));
    const token = await fx.createSession(user.id);

    const result = await revokeSessionsByEmail(email);

    expect(result).toEqual({ usersFound: 1, sessionsDeleted: 1 });
    expect(await findSessionByToken(token)).toBeNull();
  });

  it("routes an identifier with @ to the e-mail path and one without to the google_sub path", async () => {
    const bySub = await fx.createUser();
    const byEmail = await fx.createUser();
    const googleSub = `rotear-${fx.run}`;
    const email = `${fx.run}-rotear@example.test`;
    await setGoogleSub(bySub.id, googleSub);
    await getDb().db.update(users).set({ email }).where(eq(users.id, byEmail.id));

    expect(await revokeSessions(googleSub)).toEqual({ usersFound: 1, sessionsDeleted: 0 });
    expect(await revokeSessions(email)).toEqual({ usersFound: 1, sessionsDeleted: 0 });
  });

  it("reports an unknown account without deleting anything", async () => {
    const other = await fx.createUser();
    const otherToken = await fx.createSession(other.id);

    expect(await revokeSessions(`desconhecido-${fx.run}`)).toEqual({ usersFound: 0, sessionsDeleted: 0 });
    expect(await revokeSessions(`${fx.run}-desconhecido@example.test`)).toEqual({
      usersFound: 0,
      sessionsDeleted: 0,
    });

    expect(await sessionCountFor([other.id])).toBe(1);
    expect(await findSessionByToken(otherToken)).not.toBeNull();
  });

  it("succeeds with zero deleted for an existing account without sessions", async () => {
    const user = await fx.createUser();
    const googleSub = `sem-sessao-${fx.run}`;
    await setGoogleSub(user.id, googleSub);

    expect(await revokeSessions(googleSub)).toEqual({ usersFound: 1, sessionsDeleted: 0 });
  });
});

describe("auth:revoke command", () => {
  it(
    "exits 1 for an unknown account without deleting anything",
    { timeout: 30_000 },
    async () => {
      const other = await fx.createUser();
      const otherToken = await fx.createSession(other.id);

      const bySub = runRevokeCli([`desconhecido-${fx.run}`]);
      expect(bySub.status).toBe(1);
      expect(bySub.stdout).toBe("");
      expect(bySub.stderr).toContain(`no account found with google_sub desconhecido-${fx.run}`);

      const byEmail = runRevokeCli([`${fx.run}-desconhecido@example.test`]);
      expect(byEmail.status).toBe(1);
      expect(byEmail.stdout).toBe("");
      expect(byEmail.stderr).toContain(`no account found with e-mail ${fx.run}-desconhecido@example.test`);

      expect(await sessionCountFor([other.id])).toBe(1);
      expect(await findSessionByToken(otherToken)).not.toBeNull();
    },
  );

  it(
    "exits 2 without an argument and deletes nothing",
    { timeout: 30_000 },
    async () => {
      const other = await fx.createUser();
      const otherToken = await fx.createSession(other.id);

      const child = runRevokeCli([]);

      expect(child.status).toBe(2);
      expect(child.stdout).toBe("");
      expect(child.stderr).toContain("usage: pnpm auth:revoke <google_sub|email>");
      expect(await sessionCountFor([other.id])).toBe(1);
      expect(await findSessionByToken(otherToken)).not.toBeNull();
    },
  );

  it(
    "prints a fixed message when the database refuses the delete",
    { timeout: 30_000 },
    async () => {
      const user = await fx.createUser();
      const googleSub = `somente-leitura-${fx.run}`;
      await setGoogleSub(user.id, googleSub);
      const token = await fx.createSession(user.id);

      // Read-only connection: the account lookup succeeds and the session delete fails
      const child = runRevokeCli([googleSub], { PGOPTIONS: "-c default_transaction_read_only=on" });

      expect(child.status).toBe(1);
      expect(child.stdout).toBe("");
      expect(child.stderr).toContain(
        "auth:revoke failed: could not revoke sessions; check the database connection and write permission",
      );
      expect(child.stderr).not.toContain("delete from");
      expect(child.stderr).not.toContain("DELETE");
      expect(child.stderr).not.toContain("params:");
      expect(child.stderr).not.toContain(user.id);
      expect(await sessionCountFor([user.id])).toBe(1);
      expect(await findSessionByToken(token)).not.toBeNull();
    },
  );
});
