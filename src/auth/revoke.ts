// Session revocation for offboarding: deletes every session of an account while keeping the user row
// and everything the person created (clients, tasks, subtasks, task assignees). Run it together with
// the Workspace suspension; without it, an issued session stays valid until it expires (7 days).

import { eq, inArray, sql } from "drizzle-orm";
import { getDb, type DbHandle } from "@/db/client";
import { sessions, users } from "@/db/schema";

export interface RevocationResult {
  /** How many user rows matched the identifier (one e-mail may belong to several accounts). */
  usersFound: number;
  /** How many session rows were deleted. */
  sessionsDeleted: number;
}

type Db = DbHandle["db"];

async function userIdsForGoogleSub(db: Db, googleSub: string): Promise<string[]> {
  const rows = await db.select({ id: users.id }).from(users).where(eq(users.googleSub, googleSub));
  return rows.map((row) => row.id);
}

async function userIdsForEmail(db: Db, email: string): Promise<string[]> {
  // lower() on both sides: case-insensitive without LIKE wildcards in the address
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(sql<string>`lower(${users.email})`, email.toLowerCase()));
  return rows.map((row) => row.id);
}

async function deleteSessionsForUserIds(db: Db, userIds: string[]): Promise<number> {
  if (userIds.length === 0) return 0;
  const deleted = await db
    .delete(sessions)
    .where(inArray(sessions.userId, userIds))
    .returning({ id: sessions.id });
  return deleted.length;
}

/** Deletes every session of the account behind a stable Google identifier. Unknown subs delete nothing. */
export async function revokeSessionsByGoogleSub(
  googleSub: string,
  db: Db = getDb().db,
): Promise<RevocationResult> {
  const userIds = await userIdsForGoogleSub(db, googleSub);
  return { usersFound: userIds.length, sessionsDeleted: await deleteSessionsForUserIds(db, userIds) };
}

/**
 * Deletes every session of every account with this e-mail. E-mails are recycled by Workspace
 * administrators, so one address may match several accounts; all of them are revoked at once.
 */
export async function revokeSessionsByEmail(email: string, db: Db = getDb().db): Promise<RevocationResult> {
  const userIds = await userIdsForEmail(db, email);
  return { usersFound: userIds.length, sessionsDeleted: await deleteSessionsForUserIds(db, userIds) };
}

/** One identifier from the operator: anything with an @ is an e-mail, otherwise a google_sub. */
export function isEmailIdentifier(identifier: string): boolean {
  return identifier.includes("@");
}

/** Revokes by google_sub or by e-mail, dispatching on the shape of the identifier. */
export async function revokeSessions(identifier: string, db: Db = getDb().db): Promise<RevocationResult> {
  if (isEmailIdentifier(identifier)) return revokeSessionsByEmail(identifier, db);
  return revokeSessionsByGoogleSub(identifier, db);
}
