import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { like } from "drizzle-orm";
import { NextRequest } from "next/server";
import { GET as callbackGET } from "@/app/api/auth/google/callback/route";
import { getAuthConfig } from "@/auth/config";
import { randomToken } from "@/auth/crypto";
import { encodeOAuthState } from "@/auth/google";
import { completeGoogleLogin } from "@/auth/login";
import { createLoginLimit, loginClient } from "@/auth/login-limit";
import { closeSharedDb, getDb } from "@/db/client";
import { users } from "@/db/schema";
import { claimsFor, configFor, mintIdToken } from "./auth-helpers";
import { createFixtures, stubTestAuthEnv } from "./fixtures";

// Google is always a double here. Addresses come from the documentation ranges (RFC 5737 and RFC 3849).

const fx = createFixtures();
const config = configFor("agencia.example.test");
const START = new Date("2026-12-18T12:00:00Z").getTime();
const MINUTE = 60_000;
const OFFICE = "192.0.2.10";
const HOME = "198.51.100.20";

let limit = createLoginLimit();
beforeEach(() => {
  limit = createLoginLimit();
});
afterEach(async () => {
  await getDb().db.delete(users).where(like(users.email, `${fx.run}-%`));
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(() => closeSharedDb());

const refuse = async (): Promise<string> => Promise.reject(new Error("code refused"));

function oauthAttempt() {
  const oauth = { state: `state-${randomToken(8)}`, nonce: `nonce-${randomToken(8)}`, codeVerifier: randomToken(64) };
  const callbackUrl = new URL(config.callbackUrl);
  callbackUrl.searchParams.set("code", "test-authorization-code");
  callbackUrl.searchParams.set("state", oauth.state);
  return { oauth, callbackUrl, oauthCookie: encodeOAuthState(oauth) };
}

function failedLogin(forwardedFor: string, exchangeCode = refuse, now = new Date(START)) {
  const { callbackUrl, oauthCookie } = oauthAttempt();
  return completeGoogleLogin({ callbackUrl, oauthCookie, config, exchangeCode, forwardedFor, limit, now });
}

function validLogin(forwardedFor: string, now?: Date) {
  const { oauth, callbackUrl, oauthCookie } = oauthAttempt();
  const person = { sub: `google-sub-${fx.run}`, email: `${fx.run}-colaboradora@agencia.example.test` };
  const exchangeCode = async () => mintIdToken(claimsFor(config, oauth.nonce, person));
  return completeGoogleLogin({ callbackUrl, oauthCookie, config, exchangeCode, forwardedFor, limit, now });
}

describe("sign-in attempt limit", () => {
  it("stops calling Google on the 31st failure of one address while another address still signs in", async () => {
    const exchangeCode = vi.fn(refuse);
    for (let i = 0; i < 30; i += 1) {
      expect(await failedLogin(OFFICE, exchangeCode)).toEqual({ ok: false, code: "failed" });
    }
    expect(await failedLogin(OFFICE, exchangeCode)).toEqual({ ok: false, code: "limit" });
    expect(exchangeCode).toHaveBeenCalledTimes(30);
    expect(await validLogin(HOME, new Date(START))).toMatchObject({ ok: true });
  });

  it("stops at 600 failures in total, whatever the addresses", async () => {
    const exchangeCode = vi.fn(refuse);
    for (let i = 0; i < 600; i += 1) await failedLogin(`203.0.113.${i % 200}`, exchangeCode);
    expect(exchangeCode).toHaveBeenCalledTimes(600);
    expect(await failedLogin(HOME, exchangeCode)).toEqual({ ok: false, code: "limit" });
    expect(exchangeCode).toHaveBeenCalledTimes(600);
  });

  it("lets 50 valid sign-ins in a row through from one address", async () => {
    for (let i = 0; i < 50; i += 1) expect(await validLogin(OFFICE)).toMatchObject({ ok: true });
  });

  it("gives the attempt back once Google accepts the code, even if the account is then refused", async () => {
    for (let i = 0; i < 31; i += 1) {
      expect(await failedLogin(OFFICE, async () => "not-a-token")).toEqual({ ok: false, code: "failed" });
    }
  });

  it("counts attempts that are still waiting for Google", async () => {
    const waiting: Array<() => void> = [];
    const exchangeCode = vi.fn(
      () => new Promise<string>((_, reject) => waiting.push(() => reject(new Error("code refused")))),
    );
    const logins = Array.from({ length: 40 }, () => failedLogin(OFFICE, exchangeCode));
    expect(exchangeCode).toHaveBeenCalledTimes(30);
    for (const answer of waiting) answer();
    const results = await Promise.all(logins);
    expect(results.filter((result) => !result.ok && result.code === "limit")).toHaveLength(10);
  });

  it("frees each attempt 10 minutes after it was made", async () => {
    const at = (elapsed: number) => new Date(START + elapsed);
    for (let i = 0; i < 29; i += 1) await failedLogin(OFFICE, refuse, at(0));
    await failedLogin(OFFICE, refuse, at(5 * MINUTE));
    expect(await failedLogin(OFFICE, refuse, at(10 * MINUTE - 1))).toEqual({ ok: false, code: "limit" });
    // The 29 oldest are out, the one made at 5 minutes still counts: exactly 29 fit
    for (let i = 0; i < 29; i += 1) {
      expect(await failedLogin(OFFICE, refuse, at(10 * MINUTE))).toEqual({ ok: false, code: "failed" });
    }
    expect(await failedLogin(OFFICE, refuse, at(10 * MINUTE))).toEqual({ ok: false, code: "limit" });
  });

  it("does not count returns refused before Google is called", async () => {
    const changes: Array<[string, (url: URL) => void]> = [
      ["expired", (url) => url.searchParams.set("state", "another-state")],
      ["denied", (url) => url.searchParams.set("error", "access_denied")],
      ["expired", (url) => url.searchParams.delete("code")],
    ];
    const exchangeCode = vi.fn(refuse);
    for (const [code, change] of changes) {
      for (let i = 0; i < 31; i += 1) {
        const { callbackUrl, oauthCookie } = oauthAttempt();
        change(callbackUrl);
        const result = await completeGoogleLogin({
          callbackUrl, oauthCookie, config, exchangeCode, forwardedFor: OFFICE, limit, now: new Date(START),
        });
        expect(result).toEqual({ ok: false, code });
      }
    }
    expect(exchangeCode).not.toHaveBeenCalled();
    expect(await failedLogin(OFFICE, exchangeCode)).toEqual({ ok: false, code: "failed" });
  });

  it("gives back only its own attempt, and only once", () => {
    const releases = Array.from({ length: 30 }, () => limit.reserve(OFFICE, START));
    expect(limit.reserve(OFFICE, START)).toBeNull();
    releases[0]?.();
    releases[0]?.();
    expect(limit.reserve(OFFICE, START)).not.toBeNull();
    expect(limit.reserve(OFFICE, START)).toBeNull();
  });
});

describe("address an attempt counts for", () => {
  it("uses the last X-Forwarded-For value", () => {
    expect(loginClient(`${HOME}, 203.0.113.9,  ${OFFICE} `)).toBe(loginClient(OFFICE));
    expect(loginClient(`${HOME}, ${OFFICE}`)).not.toBe(loginClient(HOME));
  });

  it("groups IPv6 by /64", () => {
    expect(loginClient("2001:db8:1:2::1")).toBe(loginClient("2001:0DB8:1:2:aaaa:bbbb:cccc:dddd"));
    expect(loginClient("2001:db8:1:2::1")).not.toBe(loginClient("2001:db8:1:3::1"));
    expect(loginClient("::1")).not.toBe(loginClient("2001:db8::1"));
  });

  it("treats an IPv4-mapped IPv6 address as the IPv4 one", () => {
    expect(loginClient(`::ffff:${OFFICE}`)).toBe(loginClient(OFFICE));
    expect(loginClient("::ffff:c000:20a")).toBe(loginClient(OFFICE));
    expect(loginClient(`::ffff:${HOME}`)).not.toBe(loginClient(OFFICE));
  });

  it("puts everything without a valid address in one group", () => {
    const shared = loginClient(null);
    for (const value of ["", "unknown", "192.0.2.999", `${OFFICE}, `, `${OFFICE}, x`, "1:2", "[::1]"]) {
      expect(loginClient(value)).toBe(shared);
    }
    expect(loginClient(OFFICE)).not.toBe(shared);
  });
});

describe("GET /api/auth/google/callback at the limit", () => {
  it("counts by the last X-Forwarded-For value and sends the visitor back with the limit code", async () => {
    stubTestAuthEnv();
    const cookieName = getAuthConfig()?.oauthCookieName;
    const google = vi.fn(async () => new Response("{}", { status: 400 }));
    vi.stubGlobal("fetch", google);
    const callback = (forwardedFor: string) => {
      const { callbackUrl, oauthCookie } = oauthAttempt();
      const headers = { cookie: `${cookieName}=${oauthCookie}`, "x-forwarded-for": forwardedFor };
      return callbackGET(new NextRequest(callbackUrl, { headers }));
    };
    for (let i = 0; i < 30; i += 1) {
      expect((await callback(`203.0.113.${i}, 2001:db8:5:5::${i + 1}`)).headers.get("location")).toBe("/login?error=failed");
    }
    const limited = await callback("2001:db8:5:5::ffff");
    expect(limited.status).toBe(307);
    expect(limited.headers.get("location")).toBe("/login?error=limit");
    expect(google).toHaveBeenCalledTimes(30);
    expect((await callback("2001:db8:5:6::1")).headers.get("location")).toBe("/login?error=failed");
  });
});
