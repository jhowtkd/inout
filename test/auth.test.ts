import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { eq, inArray, like } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getAuthConfig, type AuthConfig } from "@/auth/config";
import { pkceChallenge, randomToken } from "@/auth/crypto";
import {
  TokenExchangeError,
  buildAuthorizationUrl,
  decodeOAuthState,
  encodeOAuthState,
  exchangeCodeForTokens,
  validateIdToken,
} from "@/auth/google";
import { completeGoogleLogin } from "@/auth/login";
import {
  createSession,
  deleteExpiredSessionsForUser,
  deleteSessionByToken,
  findSessionByToken,
  getCurrentSession,
  hashSessionToken,
} from "@/auth/session";
import { GET as callbackGET } from "@/app/api/auth/google/callback/route";
import { GET as loginGET } from "@/app/api/auth/google/login/route";
import { closeSharedDb, getDb } from "@/db/client";
import { sessions, users } from "@/db/schema";
import { createFixtures, stubTestAuthEnv, TEST_AUTH_ENV } from "./fixtures";

const fx = createFixtures();

// Same session cookie jar as the action tests: getCurrentSession reads the session through next/headers,
// which has no request scope in tests, so the cookie store is stubbed with the token the test chooses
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
  vi.unstubAllGlobals();
});
afterAll(() => closeSharedDb());

function testConfig(overrides: Record<string, string | undefined> = {}): AuthConfig {
  const config = getAuthConfig({ ...TEST_AUTH_ENV, ...overrides });
  if (!config) throw new Error("expected a test configuration");
  return config;
}

/** An unsigned ID token carrying the given claims; signature checks are out of scope (see validateIdToken). */
function mintIdToken(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test", typ: "JWT" }), "utf8").toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  return `${header}.${payload}.fake-signature`;
}

function validClaims(config: AuthConfig, nonce: string): Record<string, unknown> {
  return {
    iss: "https://accounts.google.com",
    aud: config.clientId,
    exp: Math.floor(Date.now() / 1000) + 3600,
    nonce,
    email_verified: true,
    hd: TEST_AUTH_ENV.GOOGLE_ALLOWED_DOMAIN,
    sub: `google-sub-${fx.run}`,
    email: `${fx.run}-colaboradora@example.test`,
    name: "Colaboradora Fictícia",
    picture: "https://example.test/avatar.png",
  };
}

// Scoped to this run's prefix: test files run in parallel against the same database, so global counts race
async function userAndSessionCounts() {
  const { db } = getDb();
  const ownUsers = await db.select({ id: users.id }).from(users).where(like(users.email, `${fx.run}-%`));
  const ownSessions =
    ownUsers.length === 0
      ? []
      : await db
          .select({ id: sessions.id })
          .from(sessions)
          .where(
            inArray(
              sessions.userId,
              ownUsers.map((user) => user.id),
            ),
          );
  return { users: ownUsers.length, sessions: ownSessions.length };
}

describe("getAuthConfig", () => {
  it("builds the configuration from the environment", () => {
    const config = testConfig();
    expect(config.clientId).toBe(TEST_AUTH_ENV.GOOGLE_CLIENT_ID);
    expect(config.appUrl).toBe("http://localhost:3000");
    expect(config.callbackUrl).toBe("http://localhost:3000/api/auth/google/callback");
    expect(config.isHttps).toBe(false);
    expect(config.sessionCookieName).toBe("inout-session");
    expect(config.oauthCookieName).toBe("inout-oauth");
  });

  it.each(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ALLOWED_DOMAIN", "APP_URL"] as const)(
    "fails closed when %s is missing",
    (name) => {
      expect(getAuthConfig({ ...TEST_AUTH_ENV, [name]: undefined })).toBeNull();
      expect(getAuthConfig({ ...TEST_AUTH_ENV, [name]: "   " })).toBeNull();
    },
  );

  it.each(["notaurl", "ftp://example.test/app", ""])("fails closed when APP_URL is %p", (appUrl) => {
    expect(getAuthConfig({ ...TEST_AUTH_ENV, APP_URL: appUrl })).toBeNull();
  });

  it("strips a trailing slash so the callback URL never has a double slash", () => {
    const config = testConfig({ APP_URL: "http://localhost:3000/" });
    expect(config.appUrl).toBe("http://localhost:3000");
    expect(config.callbackUrl).toBe("http://localhost:3000/api/auth/google/callback");
  });

  it("uses __Host- cookie names over https", () => {
    const config = testConfig({ APP_URL: "https://app.example.test" });
    expect(config.isHttps).toBe(true);
    expect(config.sessionCookieName).toBe("__Host-inout-session");
    expect(config.oauthCookieName).toBe("__Host-inout-oauth");
  });

  it("lowercases the allowed domain for the exact hd comparison", () => {
    expect(testConfig({ GOOGLE_ALLOWED_DOMAIN: "Agencia.Example.Test" }).allowedDomains).toEqual([
      "agencia.example.test",
    ]);
  });
});

describe("OAuth state cookie", () => {
  it("round-trips through encode and decode", () => {
    const oauth = { state: randomToken(32), nonce: randomToken(32), codeVerifier: randomToken(64) };
    expect(decodeOAuthState(encodeOAuthState(oauth))).toEqual(oauth);
  });

  it.each(["", "not-base64!!!", Buffer.from("[]", "utf8").toString("base64url")])(
    "rejects malformed values (%p)",
    (value) => {
      expect(decodeOAuthState(value)).toBeNull();
    },
  );

  it("rejects values with missing or oversized fields", () => {
    const partial = Buffer.from(JSON.stringify({ state: "x" }), "utf8").toString("base64url");
    expect(decodeOAuthState(partial)).toBeNull();
    const oversized = Buffer.from(
      JSON.stringify({ state: "x".repeat(257), nonce: "y", codeVerifier: "z" }),
      "utf8",
    ).toString("base64url");
    expect(decodeOAuthState(oversized)).toBeNull();
  });
});

describe("buildAuthorizationUrl", () => {
  it("points to Google with the code flow, PKCE S256 and the Workspace hint", () => {
    const config = testConfig();
    const oauth = { state: "test-state", nonce: "test-nonce", codeVerifier: randomToken(64) };
    const url = new URL(buildAuthorizationUrl(config, oauth));
    expect(`${url.origin}${url.pathname}`).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("client_id")).toBe(config.clientId);
    expect(url.searchParams.get("redirect_uri")).toBe(config.callbackUrl);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("openid email profile");
    expect(url.searchParams.get("state")).toBe("test-state");
    expect(url.searchParams.get("nonce")).toBe("test-nonce");
    expect(url.searchParams.get("code_challenge")).toBe(pkceChallenge(oauth.codeVerifier));
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("hd")).toBe(config.allowedDomains[0]);
  });
});

describe("exchangeCodeForTokens", () => {
  it("accepts the token only straight from the Google endpoint, refusing redirects", async () => {
    const config = testConfig();
    const calls: { url: unknown; init: RequestInit | undefined }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        calls.push({ url, init });
        return new Response(JSON.stringify({ id_token: "test-id-token" }), { status: 200 });
      }),
    );
    await expect(
      exchangeCodeForTokens({ config, code: "test-code", codeVerifier: "test-verifier" }),
    ).resolves.toEqual({ idToken: "test-id-token" });
    expect(calls).toHaveLength(1);
    expect(String(calls[0].url)).toBe("https://oauth2.googleapis.com/token");
    expect(calls[0].init?.redirect).toBe("error");
  });

  it("fails the exchange when the token request is rejected", async () => {
    const config = testConfig();
    // What fetch with redirect: "error" does on a redirect, or the network on a failure: reject
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("fetch failed"))),
    );
    await expect(exchangeCodeForTokens({ config, code: "test-code", codeVerifier: "test-verifier" })).rejects.toThrow(
      TokenExchangeError,
    );
  });
});

describe("validateIdToken", () => {
  it("accepts a valid token and extracts the profile", () => {
    const config = testConfig();
    const result = validateIdToken(mintIdToken(validClaims(config, "test-nonce")), {
      config,
      expectedNonce: "test-nonce",
    });
    expect(result).toEqual({
      ok: true,
      profile: {
        sub: expect.stringContaining("google-sub-"),
        email: expect.stringContaining("@example.test"),
        emailVerified: true,
        name: "Colaboradora Fictícia",
        avatarUrl: "https://example.test/avatar.png",
        hd: TEST_AUTH_ENV.GOOGLE_ALLOWED_DOMAIN,
      },
    });
  });

  it("accepts the short issuer form", () => {
    const config = testConfig();
    const shortIssuer = validateIdToken(
      mintIdToken({ ...validClaims(config, "n"), iss: "accounts.google.com" }),
      { config, expectedNonce: "n" },
    );
    expect(shortIssuer.ok).toBe(true);
  });

  it("rejects an expired token with no clock-skew leeway, even at the exact expiry second", () => {
    const config = testConfig();
    const justExpired = validateIdToken(
      mintIdToken({ ...validClaims(config, "n"), exp: Math.floor(Date.now() / 1000) - 30 }),
      { config, expectedNonce: "n" },
    );
    expect(justExpired).toEqual({ ok: false, code: "failed" });

    const now = new Date();
    const expiringNow = validateIdToken(
      mintIdToken({ ...validClaims(config, "n"), exp: Math.floor(now.getTime() / 1000) }),
      { config, expectedNonce: "n", now },
    );
    expect(expiringNow).toEqual({ ok: false, code: "failed" });
  });

  it("drops a non-https avatar instead of trusting it", () => {
    const config = testConfig();
    const result = validateIdToken(mintIdToken({ ...validClaims(config, "n"), picture: "javascript:alert(1)" }), {
      config,
      expectedNonce: "n",
    });
    expect(result).toEqual({ ok: true, profile: expect.objectContaining({ avatarUrl: null }) });
  });

  it.each([
    ["malformed", "not.a.token"],
    ["two parts", "abc.def"],
    ["non-JSON payload", `x.${Buffer.from("nope", "utf8").toString("base64url")}.y`],
    ["wrong issuer", null],
    ["wrong audience", null],
    ["expired", null],
    ["wrong nonce", null],
    ["missing subject", null],
    ["missing e-mail", null],
  ])("rejects a token with %s", (_label, idToken) => {
    const config = testConfig();
    const claims = validClaims(config, "expected-nonce");
    let token = idToken;
    if (token === null) {
      if (_label === "wrong issuer") claims.iss = "https://evil.example.test";
      if (_label === "wrong audience") claims.aud = "another-client";
      if (_label === "expired") claims.exp = Math.floor(Date.now() / 1000) - 3600;
      if (_label === "wrong nonce") claims.nonce = "another-nonce";
      if (_label === "missing subject") delete claims.sub;
      if (_label === "missing e-mail") delete claims.email;
      token = mintIdToken(claims);
    }
    expect(validateIdToken(token, { config, expectedNonce: "expected-nonce" })).toEqual({
      ok: false,
      code: "failed",
    });
  });

  it("rejects a false or missing email_verified claim", () => {
    const config = testConfig();
    const unverified = { ...validClaims(config, "n"), email_verified: false };
    expect(validateIdToken(mintIdToken(unverified), { config, expectedNonce: "n" })).toEqual({
      ok: false,
      code: "email",
    });
    const missing = { ...validClaims(config, "n") };
    delete missing.email_verified;
    expect(validateIdToken(mintIdToken(missing), { config, expectedNonce: "n" })).toEqual({
      ok: false,
      code: "email",
    });
  });

  it("rejects a missing or foreign hd claim without trusting the e-mail suffix", () => {
    const config = testConfig();
    const missing = { ...validClaims(config, "n") };
    delete missing.hd;
    expect(validateIdToken(mintIdToken(missing), { config, expectedNonce: "n" })).toEqual({
      ok: false,
      code: "domain",
    });
    const foreign = { ...validClaims(config, "n"), hd: "other.example.test" };
    expect(validateIdToken(mintIdToken(foreign), { config, expectedNonce: "n" })).toEqual({
      ok: false,
      code: "domain",
    });
    // A lookalike domain (suffix attack) is not the agency Workspace
    const lookalike = { ...validClaims(config, "n"), hd: "evilagencia.example.test" };
    expect(validateIdToken(mintIdToken(lookalike), { config, expectedNonce: "n" })).toEqual({
      ok: false,
      code: "domain",
    });
  });
});

describe("sessions", () => {
  it("creates a token that authenticates until it is deleted", async () => {
    const user = await fx.createUser();
    const token = await fx.createSession(user.id);
    expect(await findSessionByToken(token)).toEqual({
      user: { id: user.id, email: user.email, name: null, avatarUrl: null, role: "member" },
    });
    await deleteSessionByToken(token);
    expect(await findSessionByToken(token)).toBeNull();
  });

  it("rejects expired, tampered and unknown tokens", async () => {
    const user = await fx.createUser();
    const expired = await fx.createExpiredSession(user.id);
    expect(await findSessionByToken(expired)).toBeNull();

    const token = await fx.createSession(user.id);
    const tampered = `${token.slice(0, -2)}${token.endsWith("AA") ? "BB" : "AA"}`;
    expect(tampered).not.toBe(token);
    expect(await findSessionByToken(tampered)).toBeNull();
    expect(await findSessionByToken(randomToken(32))).toBeNull();
    expect(await findSessionByToken("")).toBeNull();
  });

  it("stores only the hash of the token, never the token itself", async () => {
    const user = await fx.createUser();
    const token = await fx.createSession(user.id);
    const rows = await getDb().db.select().from(sessions).where(eq(sessions.userId, user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(hashSessionToken(token));
    expect(JSON.stringify(rows[0])).not.toContain(token);
  });

  it("deletes only the expired sessions of the signing-in user", async () => {
    const user = await fx.createUser();
    const other = await fx.createUser();
    const valid = await fx.createSession(user.id);
    const expiredOwn = await fx.createExpiredSession(user.id);
    const expiredOther = await fx.createExpiredSession(other.id);
    await deleteExpiredSessionsForUser(user.id);
    expect(await findSessionByToken(valid)).not.toBeNull();
    expect(await findSessionByToken(expiredOwn)).toBeNull();
    // Untouched: another user's expired sessions are cleaned when that user signs in
    expect(await findSessionByToken(expiredOther)).toBeNull();
    const remaining = await getDb().db.select().from(sessions);
    expect(remaining.map((row) => row.tokenHash)).toContain(hashSessionToken(expiredOther));
    expect(remaining.map((row) => row.tokenHash)).not.toContain(hashSessionToken(expiredOwn));
  });

  it("creates sessions that expire in 7 days", async () => {
    const user = await fx.createUser();
    const before = Date.now();
    const { expiresAt } = await createSession(user.id, TEST_AUTH_ENV.GOOGLE_ALLOWED_DOMAIN);
    expect(expiresAt.getTime() - before).toBeGreaterThanOrEqual(7 * 24 * 60 * 60 * 1000);
    expect(expiresAt.getTime() - before).toBeLessThanOrEqual(7 * 24 * 60 * 60 * 1000 + 5_000);
  });
});

describe("session domain check", () => {
  it("stops accepting a cookie issued for domain A once the configuration moves to B", async () => {
    stubTestAuthEnv();
    vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", "a.example.test");
    const user = await fx.createUser();
    cookieJar.sessionToken = await fx.createSession(user.id, "a.example.test");

    expect(await getCurrentSession()).toEqual({
      user: { id: user.id, email: user.email, name: null, avatarUrl: null, role: "member" },
    });

    vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", "b.example.test");
    expect(await getCurrentSession()).toBeNull();

    // Moving the configuration back restores the cookie: the row itself was never deleted
    vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", "a.example.test");
    expect(await getCurrentSession()).not.toBeNull();
  });

  it("rejects the token directly when the expected domain differs", async () => {
    const user = await fx.createUser();
    const token = await fx.createSession(user.id, "a.example.test");
    expect(await findSessionByToken(token, new Date(), ["a.example.test"])).not.toBeNull();
    expect(await findSessionByToken(token, new Date(), ["b.example.test"])).toBeNull();
  });
});

interface FailureCase {
  label: string;
  code: string;
  url?: { state?: string; code?: string | null; error?: string };
  cookie?: string | null;
  claims?: Record<string, unknown>;
  exchangeThrows?: boolean;
}

describe("completeGoogleLogin", () => {
  const CODE = "test-authorization-code";

  function attempt(config: AuthConfig, nonce = `nonce-${randomToken(8)}`) {
    const oauth = { state: `state-${randomToken(8)}`, nonce, codeVerifier: randomToken(64) };
    const callbackUrl = new URL(config.callbackUrl);
    callbackUrl.searchParams.set("code", CODE);
    callbackUrl.searchParams.set("state", oauth.state);
    return { oauth, callbackUrl, oauthCookie: encodeOAuthState(oauth) };
  }

  it("creates the user and the session on success, passing the verifier to the token endpoint", async () => {
    const config = testConfig();
    const { callbackUrl, oauthCookie, oauth } = attempt(config);
    const exchangeCode = vi.fn(async () => mintIdToken(validClaims(config, oauth.nonce)));
    const before = await userAndSessionCounts();

    const result = await completeGoogleLogin({ callbackUrl, oauthCookie, config, exchangeCode });

    expect(exchangeCode).toHaveBeenCalledTimes(1);
    expect(exchangeCode).toHaveBeenCalledWith({ config, code: CODE, codeVerifier: oauth.codeVerifier });
    if (!result.ok) throw new Error(`expected success, got ${JSON.stringify(result)}`);
    expect(await findSessionByToken(result.sessionToken)).toEqual({
      user: {
        id: expect.any(String),
        email: expect.stringContaining("@example.test"),
        name: "Colaboradora Fictícia",
        avatarUrl: "https://example.test/avatar.png",
        role: "member",
      },
    });
    const stored = await getDb().db.select().from(users).where(eq(users.email, `${fx.run}-colaboradora@example.test`));
    expect(stored).toHaveLength(1);
    expect(stored[0].googleSub).toContain("google-sub-");
    expect(await userAndSessionCounts()).toEqual({ users: before.users + 1, sessions: before.sessions + 1 });
  });

  it("records the Google-confirmed domain on the created session", async () => {
    const config = testConfig();
    const { callbackUrl, oauthCookie, oauth } = attempt(config);
    const result = await completeGoogleLogin({
      callbackUrl,
      oauthCookie,
      config,
      exchangeCode: async () => mintIdToken(validClaims(config, oauth.nonce)),
    });
    if (!result.ok) throw new Error(`expected success, got ${JSON.stringify(result)}`);
    const rows = await getDb().db.select().from(sessions).where(eq(sessions.tokenHash, hashSessionToken(result.sessionToken)));
    expect(rows).toHaveLength(1);
    expect(rows[0].domain).toBe(config.allowedDomains[0]);
  });

  it("signs an existing user in again, refreshing the profile and clearing their expired sessions", async () => {
    const config = testConfig();
    const first = attempt(config);
    const exchangeCode = vi.fn(async () => mintIdToken(validClaims(config, first.oauth.nonce)));
    const firstLogin = await completeGoogleLogin({
      callbackUrl: first.callbackUrl,
      oauthCookie: first.oauthCookie,
      config,
      exchangeCode,
    });
    if (!firstLogin.ok) throw new Error("expected the first login to succeed");
    const { user } = (await findSessionByToken(firstLogin.sessionToken))!;
    await fx.createExpiredSession(user.id);
    const before = await userAndSessionCounts();

    const second = attempt(config);
    const renamed = { ...validClaims(config, second.oauth.nonce), name: "Novo Nome Fictício" };
    const secondLogin = await completeGoogleLogin({
      callbackUrl: second.callbackUrl,
      oauthCookie: second.oauthCookie,
      config,
      exchangeCode: async () => mintIdToken(renamed),
    });
    if (!secondLogin.ok) throw new Error("expected the second login to succeed");

    const stored = await getDb().db.select().from(users).where(eq(users.id, user.id));
    expect(stored).toHaveLength(1);
    expect(stored[0].name).toBe("Novo Nome Fictício");
    // Same user, a new session, and the expired one gone: +0 users, +1 session, -1 expired
    expect(await userAndSessionCounts()).toEqual({ users: before.users, sessions: before.sessions });
    expect(await findSessionByToken(secondLogin.sessionToken)).toEqual({
      user: expect.objectContaining({ id: user.id, name: "Novo Nome Fictício" }),
    });
  });

  it("leaves a pre-sign-in row untouched when its e-mail is not on an allowed domain (linking: auth-link.test.ts)", async () => {
    const config = testConfig();
    const { callbackUrl, oauthCookie, oauth } = attempt(config);
    const email = `${fx.run}-antiga@example.test`;
    const [legacy] = await getDb().db.insert(users).values({ email }).returning();
    const result = await completeGoogleLogin({
      callbackUrl,
      oauthCookie,
      config,
      exchangeCode: async () => mintIdToken({ ...validClaims(config, oauth.nonce), email }),
    });
    if (!result.ok) throw new Error(`expected success, got ${JSON.stringify(result)}`);
    // The address is on example.test, not on the allowed domain, so the row is not claimed: it keeps no
    // Google identity and its task links, and the login created its own row
    const stored = await getDb().db.select().from(users).where(eq(users.id, legacy.id));
    expect(stored[0].googleSub).toBeNull();
    expect(await userAndSessionCounts()).toEqual({ users: 2, sessions: 1 });
  });

  it("signs a recycled e-mail in under its new Google identity", async () => {
    const config = testConfig();
    const email = `${fx.run}-reciclado@example.test`;

    const first = attempt(config);
    const firstLogin = await completeGoogleLogin({
      callbackUrl: first.callbackUrl,
      oauthCookie: first.oauthCookie,
      config,
      exchangeCode: async () =>
        mintIdToken({ ...validClaims(config, first.oauth.nonce), sub: `sub-antigo-${fx.run}`, email }),
    });
    if (!firstLogin.ok) throw new Error(`expected the first login to succeed, got ${JSON.stringify(firstLogin)}`);

    // The agency reassigned the address to a new Google account: same verified e-mail, another sub
    const second = attempt(config);
    const secondLogin = await completeGoogleLogin({
      callbackUrl: second.callbackUrl,
      oauthCookie: second.oauthCookie,
      config,
      exchangeCode: async () =>
        mintIdToken({ ...validClaims(config, second.oauth.nonce), sub: `sub-novo-${fx.run}`, email }),
    });
    if (!secondLogin.ok) throw new Error(`expected success, got ${JSON.stringify(secondLogin)}`);

    const rows = await getDb().db.select().from(users).where(eq(users.email, email));
    expect(rows.map((row) => row.googleSub).sort()).toEqual([`sub-antigo-${fx.run}`, `sub-novo-${fx.run}`]);
    expect(await userAndSessionCounts()).toEqual({ users: 2, sessions: 2 });
  });

  it.each<FailureCase>([
    { label: "wrong state", code: "expired", url: { state: "another-state" } },
    { label: "missing cookie", code: "expired", cookie: null },
    { label: "malformed cookie", code: "expired", cookie: "not-a-cookie" },
    { label: "missing code", code: "expired", url: { code: null } },
    { label: "Google error", code: "denied", url: { error: "access_denied" } },
    { label: "exchange failure", code: "failed", exchangeThrows: true },
    { label: "wrong nonce", code: "failed", claims: { nonce: "another-nonce" } },
    { label: "wrong audience", code: "failed", claims: { aud: "another-client" } },
    { label: "expired token", code: "failed", claims: { exp: Math.floor(Date.now() / 1000) - 3600 } },
    { label: "unverified e-mail", code: "email", claims: { email_verified: false } },
    { label: "missing hd", code: "domain", claims: { hd: undefined } },
    { label: "foreign hd", code: "domain", claims: { hd: "other.example.test" } },
  ])(
    "rejects the login without creating a session ($label)",
    async ({ code, url, cookie, claims: claimsOverride, exchangeThrows }) => {
      const config = testConfig();
      const { callbackUrl, oauthCookie, oauth } = attempt(config);
      if (url?.state !== undefined) callbackUrl.searchParams.set("state", url.state);
      if (url?.code !== undefined) {
        if (url.code === null) callbackUrl.searchParams.delete("code");
        else callbackUrl.searchParams.set("code", url.code);
      }
      if (url?.error !== undefined) callbackUrl.searchParams.set("error", url.error);
      const effectiveCookie = cookie === null ? undefined : (cookie ?? oauthCookie);

      const claims = validClaims(config, oauth.nonce);
      if (claimsOverride) {
        for (const [key, value] of Object.entries(claimsOverride)) {
          if (value === undefined) delete claims[key];
          else claims[key] = value;
        }
      }
      const before = await userAndSessionCounts();
      const result = await completeGoogleLogin({
        callbackUrl,
        oauthCookie: effectiveCookie,
        config,
        exchangeCode: exchangeThrows
          ? async () => Promise.reject(new Error("token endpoint down"))
          : async () => mintIdToken(claims),
      });
      expect(result).toEqual({ ok: false, code });
      expect(await userAndSessionCounts()).toEqual(before);
    },
  );

  it("fails closed when the configuration is missing", async () => {
    const before = await userAndSessionCounts();
    const result = await completeGoogleLogin({
      callbackUrl: "http://localhost:3000/api/auth/google/callback?code=x&state=y",
      oauthCookie: "whatever",
      config: null,
      exchangeCode: async () => "unused",
    });
    expect(result).toEqual({ ok: false, code: "config" });
    expect(await userAndSessionCounts()).toEqual(before);
  });

  it("rejects a login whose token expires exactly now, without creating a session", async () => {
    const config = testConfig();
    const { callbackUrl, oauthCookie, oauth } = attempt(config);
    const before = await userAndSessionCounts();
    const now = new Date();
    const result = await completeGoogleLogin({
      callbackUrl,
      oauthCookie,
      config,
      now,
      exchangeCode: async () =>
        mintIdToken({ ...validClaims(config, oauth.nonce), exp: Math.floor(now.getTime() / 1000) }),
    });
    expect(result).toEqual({ ok: false, code: "failed" });
    expect(await userAndSessionCounts()).toEqual(before);
  });

  it("rejects a login whose token expires while the exchange is in flight, without creating a session", async () => {
    const config = testConfig();
    const { callbackUrl, oauthCookie, oauth } = attempt(config);
    const before = await userAndSessionCounts();
    // Only the clock is fake: faking timers could stall the database driver, Date alone is enough
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const issuedAt = Date.now();
      const result = await completeGoogleLogin({
        callbackUrl,
        oauthCookie,
        config,
        exchangeCode: async () => {
          // The token is still valid when the exchange starts, but expires before the answer arrives
          vi.setSystemTime(new Date(issuedAt + 61_000));
          return mintIdToken({ ...validClaims(config, oauth.nonce), exp: Math.floor(issuedAt / 1000) + 30 });
        },
      });
      expect(result).toEqual({ ok: false, code: "failed" });
      expect(await userAndSessionCounts()).toEqual(before);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("GET /api/auth/google/login", () => {
  it("redirects to Google with the flow parameters and sets the OAuth cookie", async () => {
    stubTestAuthEnv();
    const config = getAuthConfig();
    if (!config) throw new Error("expected a test configuration");
    const response = await loginGET();
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(`${location.origin}${location.pathname}`).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(location.searchParams.get("client_id")).toBe(config.clientId);
    expect(location.searchParams.get("redirect_uri")).toBe(config.callbackUrl);
    expect(location.searchParams.get("response_type")).toBe("code");
    expect(location.searchParams.get("scope")).toBe("openid email profile");
    expect(location.searchParams.get("hd")).toBe(config.allowedDomains[0]);
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    const setCookie = response.headers.getSetCookie().join("; ");
    expect(setCookie).toContain(`${config.oauthCookieName}=`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=lax");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("Max-Age=600");
    // The stored verifier behind the challenge never leaves the server in clear
    const stored = response.cookies.get(config.oauthCookieName)?.value;
    const decoded = stored ? decodeOAuthState(stored) : null;
    expect(decoded).not.toBeNull();
    expect(location.searchParams.get("code_challenge")).toBe(pkceChallenge(decoded!.codeVerifier));
  });

  it("redirects to the login screen when sign-in is not configured", async () => {
    // Blanked explicitly so a configured process environment cannot mask the fail-closed behavior
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    const response = await loginGET();
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/login?error=config");
  });

  // The production deploy puts a TLS proxy in front of the standalone server, which listens on an internal address.
  // The route never reads the request, so what Google gets back and what the browser stores come from APP_URL only
  it("starts the sign-in behind an https proxy: public callback, and a Secure __Host- cookie the browser accepts", async () => {
    stubTestAuthEnv();
    vi.stubEnv("APP_URL", "https://hub.example.com");
    const response = await loginGET();
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.searchParams.get("redirect_uri")).toBe("https://hub.example.com/api/auth/google/callback");
    const cookie = response.headers.getSetCookie().find((entry) => entry.startsWith("__Host-inout-oauth="));
    expect(cookie).toBeDefined();
    // A __Host- cookie is only stored with Secure, Path=/ and no Domain: any of them missing and the login never completes
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Path=/");
    expect(cookie).not.toMatch(/domain=/i);
  });
});

describe("GET /api/auth/google/callback", () => {
  it("keeps the current attempt cookie when an older attempt returns", async () => {
    stubTestAuthEnv();
    const config = getAuthConfig();
    if (!config) throw new Error("expected a test configuration");
    const current = {
      state: `state-${randomToken(8)}`,
      nonce: `nonce-${randomToken(8)}`,
      codeVerifier: randomToken(64),
    };
    const response = await callbackGET(
      new NextRequest(`https://0.0.0.0:3301/api/auth/google/callback?code=x&state=state-${randomToken(8)}`, {
        headers: { cookie: `${config.oauthCookieName}=${encodeOAuthState(current)}` },
      }),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/login?error=expired");
    // A stale return must not kill the attempt in progress: nothing emitted may clear its cookie
    expect(
      response.headers.getSetCookie().filter((cookie) => cookie.startsWith(`${config.oauthCookieName}=`)),
    ).toHaveLength(0);
  });

  it("redirects to the login screen when the OAuth cookie is missing", async () => {
    stubTestAuthEnv();
    const response = await callbackGET(
      new NextRequest("http://localhost:3000/api/auth/google/callback?code=x&state=y"),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/login?error=expired");
  });

  it("redirects to the login screen when sign-in is not configured", async () => {
    // Blanked explicitly so a configured process environment cannot mask the fail-closed behavior
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    const response = await callbackGET(
      new NextRequest("http://localhost:3000/api/auth/google/callback?code=x&state=y"),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/login?error=config");
  });

  it("signs in on success with a relative Location and a session cookie", async () => {
    stubTestAuthEnv();
    const config = getAuthConfig();
    if (!config) throw new Error("expected a test configuration");
    const oauth = {
      state: `state-${randomToken(8)}`,
      nonce: `nonce-${randomToken(8)}`,
      codeVerifier: randomToken(64),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ id_token: mintIdToken(validClaims(config, oauth.nonce)) }), { status: 200 })),
    );
    const before = await userAndSessionCounts();
    // Behind a reverse proxy the standalone server sees its internal listen address in request.url;
    // the success redirect must never leak it into Location, or the browser lands on an unreachable host
    const response = await callbackGET(
      new NextRequest(`https://0.0.0.0:3301/api/auth/google/callback?code=test-code&state=${oauth.state}`, {
        headers: { cookie: `${config.oauthCookieName}=${encodeOAuthState(oauth)}` },
      }),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/");
    const sessionToken = response.cookies.get(config.sessionCookieName)?.value;
    expect(sessionToken).toBeTruthy();
    expect(await findSessionByToken(sessionToken!)).toEqual({
      user: {
        id: expect.any(String),
        email: expect.stringContaining("@example.test"),
        name: "Colaboradora Fictícia",
        avatarUrl: "https://example.test/avatar.png",
        role: "member",
      },
    });
    // The used attempt is cleared while the session cookie is set
    const cleared = response.headers.getSetCookie().filter((cookie) => cookie.startsWith(`${config.oauthCookieName}=`));
    expect(cleared).toHaveLength(1);
    expect(cleared[0]).toMatch(/max-age=0/i);
    expect(await userAndSessionCounts()).toEqual({ users: before.users + 1, sessions: before.sessions + 1 });
  });

  it("sets Secure __Host- cookies over https on success", async () => {
    stubTestAuthEnv();
    vi.stubEnv("APP_URL", "https://app.example.test");
    const config = getAuthConfig();
    if (!config) throw new Error("expected a test configuration");
    expect(config.sessionCookieName).toBe("__Host-inout-session");
    expect(config.oauthCookieName).toBe("__Host-inout-oauth");
    const oauth = {
      state: `state-${randomToken(8)}`,
      nonce: `nonce-${randomToken(8)}`,
      codeVerifier: randomToken(64),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ id_token: mintIdToken(validClaims(config, oauth.nonce)) }), { status: 200 })),
    );
    const response = await callbackGET(
      new NextRequest(`https://0.0.0.0:3301/api/auth/google/callback?code=test-code&state=${oauth.state}`, {
        headers: { cookie: `${config.oauthCookieName}=${encodeOAuthState(oauth)}` },
      }),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/");
    const setCookies = response.headers.getSetCookie();
    const session = setCookies.filter((cookie) => cookie.startsWith(`${config.sessionCookieName}=`));
    expect(session).toHaveLength(1);
    expect(session[0]).toContain("Secure");
    expect(session[0]).toContain("HttpOnly");
    const cleared = setCookies.filter((cookie) => cookie.startsWith(`${config.oauthCookieName}=`));
    expect(cleared).toHaveLength(1);
    expect(cleared[0]).toContain("Secure");
    expect(cleared[0]).toMatch(/max-age=0/i);
    // The session cookie authenticates through the configured name
    expect(await findSessionByToken(response.cookies.get(config.sessionCookieName)?.value ?? "")).not.toBeNull();
  });

  // Behind a reverse proxy the standalone server sees its internal listen address in request.url; internal
  // redirects must never leak it into Location, or the browser lands on an unreachable host
  it("keeps a relative Location behind a proxy, on error and when unconfigured", async () => {
    stubTestAuthEnv();
    const expired = await callbackGET(
      new NextRequest("https://0.0.0.0:3301/api/auth/google/callback?code=x&state=y"),
    );
    expect(expired.status).toBe(307);
    expect(expired.headers.get("location")).toBe("/login?error=expired");
    expect(expired.headers.get("location")).not.toContain("0.0.0.0");

    // Blanked explicitly so a configured process environment cannot mask the fail-closed behavior
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    const unconfigured = await callbackGET(
      new NextRequest("https://0.0.0.0:3301/api/auth/google/callback?code=x&state=y"),
    );
    expect(unconfigured.status).toBe(307);
    expect(unconfigured.headers.get("location")).toBe("/login?error=config");
    expect(unconfigured.headers.get("location")).not.toContain("0.0.0.0");
  });
});

describe("internalRedirect", () => {
  it("returns status 307 with the fixed relative Location untouched", async () => {
    const { internalRedirect } = await import("@/auth/redirect");
    for (const location of ["/", "/login?error=config", "/login?error=expired"] as const) {
      const response = internalRedirect(location);
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(location);
    }
  });
});
