import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getAuthConfig, parseAllowedDomains } from "@/auth/config";
import { buildAuthorizationUrl, validateIdToken } from "@/auth/google";
import { findSessionByToken, getCurrentSession, hashSessionToken } from "@/auth/session";
import { GET as callbackGET } from "@/app/api/auth/google/callback/route";
import { GET as loginGET } from "@/app/api/auth/google/login/route";
import { closeSharedDb, getDb } from "@/db/client";
import { sessions } from "@/db/schema";
import { claimsFor, configFor, mintIdToken, ownCounts, signIn } from "./auth-helpers";
import { createFixtures, stubTestAuthEnv, TEST_AUTH_ENV } from "./fixtures";

// GOOGLE_ALLOWED_DOMAIN holds one domain or an explicit comma-separated list of domains of the same Workspace.
// Every domain below is fictitious (.example.test).
const DOMAIN_A = "agencia.example.test";
const DOMAIN_B = "grupo.example.test";
const DOMAIN_C = "terceiro.example.test";

const fx = createFixtures();

// getCurrentSession reads the cookie through next/headers, which has no request scope in tests: the cookie
// store is stubbed with the token the test chooses (the same stand-in the other sign-in tests use)
const cookieJar = vi.hoisted(() => ({ sessionToken: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => {
    const { getAuthConfig } = await import("@/auth/config");
    const sessionCookieName = getAuthConfig()?.sessionCookieName;
    return {
      get: (name: string) =>
        name === sessionCookieName && cookieJar.sessionToken ? { name, value: cookieJar.sessionToken } : undefined,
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

/** A person of this run whose e-mail is on the given domain (the run prefix lets the cleanup find them). */
function person(label: string, domain: string) {
  return { sub: `sub-${label}-${fx.run}`, email: `${fx.run}-${label}@${domain}`, hd: domain };
}

async function recordedDomain(sessionToken: string): Promise<string | undefined> {
  const rows = await getDb().db.select().from(sessions).where(eq(sessions.tokenHash, hashSessionToken(sessionToken)));
  return rows[0]?.domain;
}

async function currentUserEmail(sessionToken: string): Promise<string | null> {
  cookieJar.sessionToken = sessionToken;
  return (await getCurrentSession())?.user.email ?? null;
}

describe("reading GOOGLE_ALLOWED_DOMAIN", () => {
  it.each([
    ["one domain, as before", DOMAIN_A, [DOMAIN_A]],
    ["one domain with spaces around it", `  ${DOMAIN_A}  `, [DOMAIN_A]],
    ["one domain in capitals", "Agencia.Example.Test", [DOMAIN_A]],
    ["two domains", `${DOMAIN_A},${DOMAIN_B}`, [DOMAIN_A, DOMAIN_B]],
    ["two domains with spaces and capitals", ` Agencia.Example.Test ,  GRUPO.example.test `, [DOMAIN_A, DOMAIN_B]],
    ["a domain written twice", `${DOMAIN_A},${DOMAIN_B},${DOMAIN_A}`, [DOMAIN_A, DOMAIN_B]],
    ["the same domain in two spellings", `${DOMAIN_A}, ${DOMAIN_A.toUpperCase()}`, [DOMAIN_A]],
    ["a name with several labels", "a.b.agencia.example.test", ["a.b.agencia.example.test"]],
    ["an international name in punycode", "xn--agncia-g6a.example.test", ["xn--agncia-g6a.example.test"]],
  ])("accepts %s", (_label, value, expected) => {
    expect(parseAllowedDomains(value)).toEqual(expected);
    expect(getAuthConfig({ ...TEST_AUTH_ENV, GOOGLE_ALLOWED_DOMAIN: value })?.allowedDomains).toEqual(expected);
  });

  it.each([
    ["an empty value", ""],
    ["a blank value", "   "],
    ["only a comma", ","],
    ["only commas and spaces", " , , "],
    ["a trailing comma", `${DOMAIN_A},`],
    ["a leading comma", `,${DOMAIN_A}`],
    ["an empty entry between two domains", `${DOMAIN_A},,${DOMAIN_B}`],
    ["a wildcard", "*"],
    ["a subdomain wildcard", `*.${DOMAIN_A}`],
    ["a wildcard next to a valid domain", `${DOMAIN_A},*.${DOMAIN_B}`],
    ["a wildcard inside a name", "agencia*.example.test"],
    ["a question mark", "agencia?.example.test"],
    ["a percent sign", "agencia%.example.test"],
    ["an at sign before the domain", `@${DOMAIN_A}`],
    ["an e-mail address", `pessoa@${DOMAIN_A}`],
    ["a URL", `https://${DOMAIN_A}`],
    ["a path", `${DOMAIN_A}/`],
    ["a port", `${DOMAIN_A}:443`],
    ["a leading dot", `.${DOMAIN_A}`],
    ["a trailing dot", `${DOMAIN_A}.`],
    ["an empty label", "agencia..example.test"],
    ["a label that starts with a hyphen", "-agencia.example.test"],
    ["a label that ends with a hyphen", "agencia-.example.test"],
    ["a name with a single label", "localhost"],
    ["an IP address", "192.0.2.10"],
    ["two domains separated by a space", `${DOMAIN_A} ${DOMAIN_B}`],
    ["two domains separated by a semicolon", `${DOMAIN_A};${DOMAIN_B}`],
    ["two domains separated by a pipe", `${DOMAIN_A}|${DOMAIN_B}`],
    ["a name with accents", "agência.example.test"],
    ["an underscore", "agencia_um.example.test"],
    ["a label of 64 characters", `${"a".repeat(64)}.example.test`],
    ["a name of more than 253 characters", `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.${"e".repeat(20)}.test`],
  ])("rejects %s, leaving sign-in off", (_label, value) => {
    expect(parseAllowedDomains(value)).toBeNull();
    expect(getAuthConfig({ ...TEST_AUTH_ENV, GOOGLE_ALLOWED_DOMAIN: value })).toBeNull();
  });

  it("rejects a list where one entry is invalid, even when the others are fine", () => {
    expect(parseAllowedDomains(`${DOMAIN_A},localhost,${DOMAIN_B}`)).toBeNull();
    expect(parseAllowedDomains(`${DOMAIN_A},${DOMAIN_B},*`)).toBeNull();
  });

  it("leaves the login routes failing closed when the setting is invalid", async () => {
    stubTestAuthEnv();
    for (const value of ["*", `${DOMAIN_A},`, `${DOMAIN_A},*.${DOMAIN_B}`, ""]) {
      vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", value);
      const login = await loginGET();
      expect(login.headers.get("location"), value).toBe("/login?error=config");
      const callback = await callbackGET(new NextRequest("http://localhost:3000/api/auth/google/callback?code=x&state=y"));
      expect(callback.headers.get("location"), value).toBe("/login?error=config");
    }
  });
});

describe("the Google redirect", () => {
  const oauth = { state: "test-state", nonce: "test-nonce", codeVerifier: "test-verifier-0123456789" };

  it("keeps the hd hint with a single domain", () => {
    const url = new URL(buildAuthorizationUrl(configFor(DOMAIN_A), oauth));
    expect(url.searchParams.get("hd")).toBe(DOMAIN_A);
  });

  it("keeps the hd hint when the list repeats the one domain", () => {
    const url = new URL(buildAuthorizationUrl(configFor(`${DOMAIN_A}, ${DOMAIN_A.toUpperCase()}`), oauth));
    expect(url.searchParams.get("hd")).toBe(DOMAIN_A);
  });

  it("leaves the hd hint out with several domains and changes nothing else", () => {
    const single = new URL(buildAuthorizationUrl(configFor(DOMAIN_A), oauth));
    const several = new URL(buildAuthorizationUrl(configFor(`${DOMAIN_A},${DOMAIN_B}`), oauth));
    expect(several.searchParams.has("hd")).toBe(false);
    single.searchParams.delete("hd");
    expect(several.toString()).toBe(single.toString());
  });

  it("does the same from the login route", async () => {
    stubTestAuthEnv();
    vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", DOMAIN_A);
    expect(new URL((await loginGET()).headers.get("location")!).searchParams.get("hd")).toBe(DOMAIN_A);
    vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", `${DOMAIN_A},${DOMAIN_B}`);
    expect(new URL((await loginGET()).headers.get("location")!).searchParams.has("hd")).toBe(false);
  });
});

describe("signing in with one allowed domain", () => {
  it("accepts an account of that domain and records the domain on the session", async () => {
    const config = configFor(DOMAIN_A);
    const result = await signIn(config, person("um", DOMAIN_A));
    if (!result.ok) throw new Error(`expected success, got ${JSON.stringify(result)}`);
    expect(await recordedDomain(result.sessionToken)).toBe(DOMAIN_A);
  });

  it("refuses an account of another domain without creating anything", async () => {
    const config = configFor(DOMAIN_A);
    const before = await ownCounts(fx.run);
    expect(await signIn(config, person("fora", DOMAIN_B))).toEqual({ ok: false, code: "domain" });
    expect(await ownCounts(fx.run)).toEqual(before);
  });

  it("keeps working with the value written the way it always was", async () => {
    const config = configFor(DOMAIN_A.toUpperCase());
    expect(config.allowedDomains).toEqual([DOMAIN_A]);
    expect((await signIn(config, person("antigo", DOMAIN_A))).ok).toBe(true);
  });
});

describe("signing in with two allowed domains", () => {
  it("accepts an account of each domain and keeps each session on its own domain", async () => {
    stubTestAuthEnv();
    vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", ` ${DOMAIN_A.toUpperCase()} , ${DOMAIN_B} `);
    const config = getAuthConfig()!;
    expect(config.allowedDomains).toEqual([DOMAIN_A, DOMAIN_B]);

    const one = person("um", DOMAIN_A);
    const two = person("dois", DOMAIN_B);
    const first = await signIn(config, one);
    const second = await signIn(config, two);
    if (!first.ok || !second.ok) throw new Error(`expected both to sign in, got ${JSON.stringify([first, second])}`);

    expect(await recordedDomain(first.sessionToken)).toBe(DOMAIN_A);
    expect(await recordedDomain(second.sessionToken)).toBe(DOMAIN_B);
    expect(await currentUserEmail(first.sessionToken)).toBe(one.email);
    expect(await currentUserEmail(second.sessionToken)).toBe(two.email);
    expect(await ownCounts(fx.run)).toEqual({ users: 2, sessions: 2 });
  });

  it("compares the hd claim in lowercase and stores it that way", async () => {
    const config = configFor(`${DOMAIN_A},${DOMAIN_B}`);
    const result = await signIn(config, { ...person("capitais", DOMAIN_B), hd: DOMAIN_B.toUpperCase() });
    if (!result.ok) throw new Error(`expected success, got ${JSON.stringify(result)}`);
    expect(await recordedDomain(result.sessionToken)).toBe(DOMAIN_B);
  });

  it("returns the domain Google confirmed in the profile, never the e-mail's", () => {
    const config = configFor(`${DOMAIN_A},${DOMAIN_B}`);
    // The account is a member of Workspace A whose address is on B (the domains belong to the same Workspace)
    const claims = claimsFor(config, "n", { sub: "s", email: `pessoa@${DOMAIN_B}`, hd: DOMAIN_A });
    const result = validateIdToken(mintIdToken(claims), { config, expectedNonce: "n" });
    expect(result.ok && result.profile.hd).toBe(DOMAIN_A);
  });
});

describe("a third domain", () => {
  it("is refused without creating a user or a session", async () => {
    const config = configFor(`${DOMAIN_A},${DOMAIN_B}`);
    const before = await ownCounts(fx.run);
    expect(await signIn(config, person("terceiro", DOMAIN_C))).toEqual({ ok: false, code: "domain" });
    expect(await ownCounts(fx.run)).toEqual(before);
  });

  it.each([
    ["a subdomain of an allowed domain", `sub.${DOMAIN_A}`],
    ["a name that ends with an allowed domain", `x${DOMAIN_A}`],
    ["a name that starts with an allowed domain", `${DOMAIN_A}.outro.example.test`],
    ["the parent of an allowed domain", "example.test"],
    ["an allowed domain with a trailing dot", `${DOMAIN_A}.`],
    ["an allowed domain with a leading space", ` ${DOMAIN_A}`],
    ["an allowed domain with a wildcard", `*.${DOMAIN_A}`],
    ["an empty claim", ""],
  ])("is refused as the hd claim: %s", async (_label, hd) => {
    const config = configFor(`${DOMAIN_A},${DOMAIN_B}`);
    const before = await ownCounts(fx.run);
    expect(await signIn(config, person("hd", DOMAIN_A), { hd })).toEqual({ ok: false, code: "domain" });
    expect(await ownCounts(fx.run)).toEqual(before);
  });

  it.each([
    ["no claim", undefined],
    ["a list holding an allowed domain", [DOMAIN_A]],
    ["a number", 42],
    ["true", true],
  ])("is refused when the hd claim is %s, even with an e-mail on an allowed domain", async (_label, hd) => {
    const config = configFor(`${DOMAIN_A},${DOMAIN_B}`);
    const before = await ownCounts(fx.run);
    expect(await signIn(config, person("sem-hd", DOMAIN_A), { hd })).toEqual({ ok: false, code: "domain" });
    expect(await ownCounts(fx.run)).toEqual(before);
  });

  it("is refused even when the e-mail is on an allowed domain (the e-mail is not the check)", async () => {
    const config = configFor(`${DOMAIN_A},${DOMAIN_B}`);
    const before = await ownCounts(fx.run);
    const result = await signIn(config, { ...person("disfarce", DOMAIN_A), hd: DOMAIN_C });
    expect(result).toEqual({ ok: false, code: "domain" });
    expect(await ownCounts(fx.run)).toEqual(before);
  });

  it("keeps the other checks: an unverified e-mail, a wrong nonce and an expired token fail on their own", async () => {
    const config = configFor(`${DOMAIN_A},${DOMAIN_B}`);
    expect(await signIn(config, { ...person("a", DOMAIN_B), emailVerified: false })).toEqual({ ok: false, code: "email" });
    expect(await signIn(config, person("b", DOMAIN_B), { nonce: "another-nonce" })).toEqual({ ok: false, code: "failed" });
    expect(await signIn(config, person("c", DOMAIN_B), { aud: "another-client" })).toEqual({ ok: false, code: "failed" });
    expect(await signIn(config, person("d", DOMAIN_B), { exp: Math.floor(Date.now() / 1000) - 60 })).toEqual({
      ok: false,
      code: "failed",
    });
    expect(await ownCounts(fx.run)).toEqual({ users: 0, sessions: 0 });
  });
});

describe("a domain taken off the list", () => {
  it("stops accepting its sessions and its logins, and gives the sessions back if it returns", async () => {
    stubTestAuthEnv();
    vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", `${DOMAIN_A},${DOMAIN_B}`);
    const one = person("um", DOMAIN_A);
    const two = person("dois", DOMAIN_B);
    const first = await signIn(getAuthConfig()!, one);
    const second = await signIn(getAuthConfig()!, two);
    if (!first.ok || !second.ok) throw new Error("expected both to sign in");
    expect(await currentUserEmail(first.sessionToken)).toBe(one.email);
    expect(await currentUserEmail(second.sessionToken)).toBe(two.email);

    // B leaves the list: its session stops working at once, A's keeps working
    vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", DOMAIN_A);
    expect(await currentUserEmail(second.sessionToken)).toBeNull();
    expect(await currentUserEmail(first.sessionToken)).toBe(one.email);
    // ...and nobody signs in with it any more
    const before = await ownCounts(fx.run);
    expect(await signIn(getAuthConfig()!, two)).toEqual({ ok: false, code: "domain" });
    expect(await ownCounts(fx.run)).toEqual(before);

    // The row was not deleted: the session is valid again as soon as B is back on the list
    vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", `${DOMAIN_A},${DOMAIN_B}`);
    expect(await currentUserEmail(second.sessionToken)).toBe(two.email);
  });

  it("keeps only the sessions of the domain that stayed when the first one leaves", async () => {
    stubTestAuthEnv();
    vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", `${DOMAIN_A},${DOMAIN_B}`);
    const first = await signIn(getAuthConfig()!, person("um", DOMAIN_A));
    const second = await signIn(getAuthConfig()!, person("dois", DOMAIN_B));
    if (!first.ok || !second.ok) throw new Error("expected both to sign in");

    vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", DOMAIN_B);
    expect(await currentUserEmail(first.sessionToken)).toBeNull();
    expect(await currentUserEmail(second.sessionToken)).not.toBeNull();
    // With one domain left the hint is back
    expect(new URL((await loginGET()).headers.get("location")!).searchParams.get("hd")).toBe(DOMAIN_B);
  });

  it("rejects every session when the setting turns invalid, instead of ignoring the domain", async () => {
    stubTestAuthEnv();
    vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", `${DOMAIN_A},${DOMAIN_B}`);
    const first = await signIn(getAuthConfig()!, person("um", DOMAIN_A));
    if (!first.ok) throw new Error("expected to sign in");
    vi.stubEnv("GOOGLE_ALLOWED_DOMAIN", `${DOMAIN_A},*`);
    expect(await currentUserEmail(first.sessionToken)).toBeNull();
  });
});

describe("the domain recorded on a session", () => {
  it("must be exactly one of the allowed domains", async () => {
    const user = await fx.createUser();
    const token = await fx.createSession(user.id, DOMAIN_B);
    expect(await findSessionByToken(token, new Date(), [DOMAIN_A, DOMAIN_B])).not.toBeNull();
    expect(await findSessionByToken(token, new Date(), [DOMAIN_B])).not.toBeNull();
    expect(await findSessionByToken(token, new Date(), [DOMAIN_A])).toBeNull();
    expect(await findSessionByToken(token, new Date(), [DOMAIN_C, `sub.${DOMAIN_B}`, "example.test"])).toBeNull();
  });

  it("never matches by case, suffix or prefix", async () => {
    const user = await fx.createUser();
    const token = await fx.createSession(user.id, DOMAIN_B);
    expect(await findSessionByToken(token, new Date(), [DOMAIN_B.toUpperCase()])).toBeNull();
    expect(await findSessionByToken(token, new Date(), [`x${DOMAIN_B}`])).toBeNull();
    expect(await findSessionByToken(token, new Date(), [DOMAIN_B.slice(0, -1)])).toBeNull();
  });

  it("is rejected by an empty list, and is not checked when no list is given", async () => {
    const user = await fx.createUser();
    const token = await fx.createSession(user.id, DOMAIN_A);
    expect(await findSessionByToken(token, new Date(), [])).toBeNull();
    expect(await findSessionByToken(token)).not.toBeNull();
  });

  it("still depends on the session being alive: an expired one fails on an allowed domain", async () => {
    const user = await fx.createUser();
    const token = await fx.createExpiredSession(user.id, DOMAIN_A);
    expect(await findSessionByToken(token, new Date(), [DOMAIN_A, DOMAIN_B])).toBeNull();
  });
});
