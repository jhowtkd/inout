import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb, type Database } from "@/db/client";
import { users } from "@/db/schema";
import { pgErrorCode } from "@/data/errors";
import type { UserRole } from "@/data/types";
import type { GoogleProfile } from "./google";

/** The user data the interface is allowed to see: identity, profile and role, nothing else. */
export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  role: UserRole;
}

const PROFILE_COLUMNS = {
  id: users.id,
  email: users.email,
  name: users.name,
  avatarUrl: users.avatarUrl,
  role: users.role,
} as const;

export interface FindOrCreateUserOptions {
  /**
   * The domains the Hub accepts (AuthConfig.allowedDomains). Required, with no default, so a caller cannot
   * forget it: the link to a user created before the first sign-in only happens for an e-mail on one of them.
   */
  allowedDomains: readonly string[];
}

/** The domain of an address with exactly one `@` and something on both sides of it, lowercased; null otherwise. */
function emailDomain(email: string): string | null {
  const at = email.indexOf("@");
  if (at <= 0 || at !== email.lastIndexOf("@") || at === email.length - 1) return null;
  return email.slice(at + 1).toLowerCase();
}

/**
 * The first sign-in of someone whose user row already exists, created before they ever signed in (the
 * ClickUp import creates one per person, with only an e-mail and a name, so the tasks assigned to them have
 * an owner). The row is linked to the Google identity, keeping its id, so everything already pointing at it
 * (the tasks they own) stays theirs. All of this must hold, or nothing is linked and null comes back:
 *
 * - the e-mail was verified by Google;
 * - the e-mail is on one of the allowed domains, the whole domain equal to an allowed one;
 * - exactly one row has no Google identity yet and has this very address (letter case aside). No alias is
 *   inferred: not `+tag`, not dots, not the same name before the `@` on another domain, not the same display
 *   name, not a prefix. Two such rows are ambiguous, and nothing is linked.
 *
 * A row that already has a Google identity is never a candidate, so it is never relinked and its role, like
 * the role of the row being linked, is left exactly as it is.
 */
async function linkPreCreatedUser(
  db: Database,
  profile: GoogleProfile,
  allowedDomains: readonly string[],
): Promise<AuthUser | null> {
  // Checked again here although validateIdToken only builds a profile for a verified e-mail: the rule must
  // not depend on every future caller building the profile the same way
  if (profile.emailVerified !== true) return null;
  const domain = emailDomain(profile.email);
  if (domain === null || !allowedDomains.includes(domain)) return null;
  const address = profile.email.toLowerCase();

  return db.transaction(async (tx) => {
    // Locked until the end of the transaction: a concurrent first sign-in of the same person waits here and,
    // when it resumes, no longer sees a row without a Google identity
    const candidates = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(isNull(users.googleSub), eq(sql<string>`lower(${users.email})`, address)))
      .for("update");
    if (candidates.length !== 1) return null;
    const [linked] = await tx
      .update(users)
      .set({
        googleSub: profile.sub,
        email: profile.email,
        // The name the person has in Google wins; the one from the import stays when Google sends none
        name: profile.name ?? candidates[0]!.name,
        avatarUrl: profile.avatarUrl,
      })
      .where(and(eq(users.id, candidates[0]!.id), isNull(users.googleSub)))
      .returning(PROFILE_COLUMNS);
    return linked ?? null;
  });
}

/**
 * Finds the user behind a validated Google identity or creates them, refreshing the profile on every
 * sign-in. The stable Google identifier (`sub`) decides who someone is: e-mails are recycled by Workspace
 * administrators, so a row that already belongs to another Google identity is never taken over, and the same
 * address may legitimately appear under a new identity (that becomes a new row). The one exception is a row
 * with no Google identity at all, created before the first sign-in: see linkPreCreatedUser for when the
 * first sign-in claims it.
 */
export async function findOrCreateUserByGoogleLogin(
  profile: GoogleProfile,
  { allowedDomains }: FindOrCreateUserOptions,
): Promise<AuthUser> {
  const { db } = getDb();
  const bySub = await db.select(PROFILE_COLUMNS).from(users).where(eq(users.googleSub, profile.sub));
  if (bySub[0]) {
    const [updated] = await db
      .update(users)
      .set({ email: profile.email, name: profile.name, avatarUrl: profile.avatarUrl })
      .where(eq(users.id, bySub[0].id))
      .returning(PROFILE_COLUMNS);
    return updated;
  }

  try {
    const linked = await linkPreCreatedUser(db, profile, allowedDomains);
    if (linked) return linked;
    const [created] = await db
      .insert(users)
      .values({ email: profile.email, googleSub: profile.sub, name: profile.name, avatarUrl: profile.avatarUrl })
      .returning(PROFILE_COLUMNS);
    return created;
  } catch (error) {
    // Two concurrent sign-ins for the same new user raced the insert (or the link): re-read whatever won
    if (pgErrorCode(error).code === "23505") {
      const retry = await db.select(PROFILE_COLUMNS).from(users).where(eq(users.googleSub, profile.sub));
      if (retry[0]) return retry[0];
    }
    throw error;
  }
}
