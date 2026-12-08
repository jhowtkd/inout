// Server-side sessions in Postgres. The cookie holds a high-entropy random token; the database keeps only
// its SHA-256 hash, so a database read alone never yields a usable session. An expired, unknown or deleted
// session is the same as no session: every check below fails closed.

import { and, eq, lt } from "drizzle-orm";
import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { sessions, users } from "@/db/schema";
import { getAuthConfig, type AuthConfig } from "./config";
import { randomToken, sha256Hex } from "./crypto";
import type { AuthUser } from "./users";

export const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_DURATION_SECONDS = SESSION_DURATION_MS / 1000;
const OAUTH_COOKIE_MAX_AGE_SECONDS = 10 * 60;

export const UNAUTHENTICATED_MESSAGE = "Não autenticado. Entre de novo para continuar.";

/** Thrown by requireAuth(); server actions translate it into an unauthenticated result, never a throw. */
export class UnauthenticatedError extends Error {
  constructor() {
    super(UNAUTHENTICATED_MESSAGE);
    this.name = "UnauthenticatedError";
  }
}

/** One-way hash stored in the database; the raw token only ever travels in the cookie. */
export function hashSessionToken(token: string): string {
  return sha256Hex(token);
}

export async function createSession(
  userId: string,
  domain: string,
  now: Date = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken(32);
  const expiresAt = new Date(now.getTime() + SESSION_DURATION_MS);
  await getDb().db.insert(sessions).values({ userId, tokenHash: hashSessionToken(token), domain, expiresAt });
  return { token, expiresAt };
}

export interface CurrentSession {
  user: AuthUser;
}

/**
 * Resolves a raw cookie token to the session behind it, or null when it is unknown, expired or orphaned.
 * When the expected domain is given, a session created for another domain is also rejected.
 */
export async function findSessionByToken(
  token: string,
  now: Date = new Date(),
  allowedDomain?: string,
): Promise<CurrentSession | null> {
  if (!token) return null;
  const { db } = getDb();
  const rows = await db
    .select({
      domain: sessions.domain,
      expiresAt: sessions.expiresAt,
      user: { id: users.id, email: users.email, name: users.name, avatarUrl: users.avatarUrl },
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(eq(sessions.tokenHash, hashSessionToken(token)));
  const row = rows[0];
  if (!row || row.expiresAt.getTime() <= now.getTime()) return null;
  if (allowedDomain !== undefined && row.domain !== allowedDomain) return null;
  return { user: row.user };
}

export async function deleteSessionByToken(token: string): Promise<void> {
  if (!token) return;
  await getDb().db.delete(sessions).where(eq(sessions.tokenHash, hashSessionToken(token)));
}

/** Housekeeping on sign-in: expired sessions of this user are removed; there is no background job. */
export async function deleteExpiredSessionsForUser(userId: string, now: Date = new Date()): Promise<void> {
  await getDb().db.delete(sessions).where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, now)));
}

/** The session behind the request cookie, or null when sign-in is unconfigured or the session is invalid. */
export async function getCurrentSession(now: Date = new Date()): Promise<CurrentSession | null> {
  const config = getAuthConfig();
  if (!config) return null;
  const token = (await cookies()).get(config.sessionCookieName)?.value;
  if (!token) return null;
  // The session is only valid for the currently allowed domain: cookies issued before a domain change stop
  // working as soon as the configuration moves, without waiting for their expiry
  return findSessionByToken(token, now, config.allowedDomain);
}

/** Same, throwing UnauthenticatedError instead of returning null. Every server action starts with this. */
export async function requireAuth(now: Date = new Date()): Promise<CurrentSession> {
  const session = await getCurrentSession(now);
  if (!session) throw new UnauthenticatedError();
  return session;
}

/** Signs out the current request: deletes its session in the database and expires its cookie. */
export async function signOutCurrentSession(): Promise<void> {
  const config = getAuthConfig();
  if (!config) return;
  const store = await cookies();
  const token = store.get(config.sessionCookieName)?.value;
  if (token) await deleteSessionByToken(token);
  store.set(config.sessionCookieName, "", expiredCookieAttributes(config));
}

interface CookieAttributes {
  httpOnly: boolean;
  secure: boolean;
  sameSite: "lax";
  path: string;
  expires?: Date;
  maxAge?: number;
}

export function sessionCookieAttributes(config: AuthConfig, expiresAt: Date): CookieAttributes {
  return {
    httpOnly: true,
    secure: config.isHttps,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
    maxAge: SESSION_DURATION_SECONDS,
  };
}

export function oauthCookieAttributes(config: AuthConfig): CookieAttributes {
  return { httpOnly: true, secure: config.isHttps, sameSite: "lax", path: "/", maxAge: OAUTH_COOKIE_MAX_AGE_SECONDS };
}

/** Expires a cookie with the same attributes it was set with, so __Host- cookies are really removed. */
export function expiredCookieAttributes(config: AuthConfig): CookieAttributes {
  return { httpOnly: true, secure: config.isHttps, sameSite: "lax", path: "/", maxAge: 0 };
}
