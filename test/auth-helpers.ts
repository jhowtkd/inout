import { inArray, like } from "drizzle-orm";
import { getAuthConfig, type AuthConfig } from "@/auth/config";
import { randomToken } from "@/auth/crypto";
import { encodeOAuthState } from "@/auth/google";
import { completeGoogleLogin, type GoogleLoginResult } from "@/auth/login";
import { getDb } from "@/db/client";
import { sessions, users } from "@/db/schema";
import { TEST_AUTH_ENV } from "./fixtures";

// Shared by the sign-in tests that need a custom list of allowed domains or an invented profile. Every name
// is fictitious: the domains end in .example.test and the people are "Colaboradora", "Colaborador".

/** An allowed-domain list as the operator would write it in GOOGLE_ALLOWED_DOMAIN. */
export function configFor(domains: string, overrides: Record<string, string | undefined> = {}): AuthConfig {
  const config = getAuthConfig({ ...TEST_AUTH_ENV, GOOGLE_ALLOWED_DOMAIN: domains, ...overrides });
  if (!config) throw new Error(`expected a configuration for ${JSON.stringify(domains)}`);
  return config;
}

/** An unsigned ID token carrying the given claims; the claims are what validateIdToken judges. */
export function mintIdToken(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test", typ: "JWT" }), "utf8").toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  return `${header}.${payload}.fake-signature`;
}

export interface Person {
  /** Google identity (`sub`). */
  sub: string;
  email: string;
  name?: string;
  /** The Workspace domain Google confirms (`hd`); the first allowed domain when omitted. */
  hd?: string;
  emailVerified?: boolean;
}

/** The claims of a well-formed ID token for this person, so a test only varies what it is about. */
export function claimsFor(config: AuthConfig, nonce: string, person: Person): Record<string, unknown> {
  return {
    iss: "https://accounts.google.com",
    aud: config.clientId,
    exp: Math.floor(Date.now() / 1000) + 3600,
    nonce,
    email_verified: person.emailVerified ?? true,
    hd: person.hd ?? config.allowedDomains[0],
    sub: person.sub,
    email: person.email,
    name: person.name ?? "Colaboradora Fictícia",
    picture: "https://example.test/avatar.png",
  };
}

/**
 * Runs the whole callback for this person: a fresh OAuth attempt, the token Google would return, the login.
 * `tokenOverrides` replaces claims of the token; a value of `undefined` removes the claim (no `hd`, say).
 */
export async function signIn(
  config: AuthConfig,
  person: Person,
  tokenOverrides: Record<string, unknown> = {},
): Promise<GoogleLoginResult> {
  const oauth = { state: `state-${randomToken(8)}`, nonce: `nonce-${randomToken(8)}`, codeVerifier: randomToken(64) };
  const callbackUrl = new URL(config.callbackUrl);
  callbackUrl.searchParams.set("code", "test-authorization-code");
  callbackUrl.searchParams.set("state", oauth.state);
  const claims = { ...claimsFor(config, oauth.nonce, person), ...tokenOverrides };
  for (const [key, value] of Object.entries(claims)) if (value === undefined) delete claims[key];
  return completeGoogleLogin({
    callbackUrl,
    oauthCookie: encodeOAuthState(oauth),
    config,
    exchangeCode: async () => mintIdToken(claims),
  });
}

/** Counts of the users and sessions this run created (its e-mails carry the run prefix), so parallel files never race. */
export async function ownCounts(run: string): Promise<{ users: number; sessions: number }> {
  const { db } = getDb();
  const own = await db.select({ id: users.id }).from(users).where(like(users.email, `${run}-%`));
  if (own.length === 0) return { users: 0, sessions: 0 };
  const ownSessions = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(
      inArray(
        sessions.userId,
        own.map((user) => user.id),
      ),
    );
  return { users: own.length, sessions: ownSessions.length };
}
