import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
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

/**
 * Finds the user behind a validated Google identity or creates them, refreshing the profile on every
 * sign-in. Only the stable Google identifier (`sub`) decides: e-mails are recycled by Workspace
 * administrators, so the same address may legitimately belong to a new identity, and rows created before
 * sign-in existed are left untouched instead of being linked.
 */
export async function findOrCreateUserByGoogleLogin(profile: GoogleProfile): Promise<AuthUser> {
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
    const [created] = await db
      .insert(users)
      .values({ email: profile.email, googleSub: profile.sub, name: profile.name, avatarUrl: profile.avatarUrl })
      .returning(PROFILE_COLUMNS);
    return created;
  } catch (error) {
    // Two concurrent sign-ins for the same new user raced the insert: re-read whatever won
    if (pgErrorCode(error).code === "23505") {
      const retry = await db.select(PROFILE_COLUMNS).from(users).where(eq(users.googleSub, profile.sub));
      if (retry[0]) return retry[0];
    }
    throw error;
  }
}
