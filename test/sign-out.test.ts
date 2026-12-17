import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { logoutAction } from "@/app/actions";
import { handleSignOutClick, shouldShowLoginAfterLogout } from "@/app/_components/workspace/signOut";
import { getAuthConfig } from "@/auth/config";
import { UNAUTHENTICATED_MESSAGE, findSessionByToken } from "@/auth/session";
import { closeSharedDb } from "@/db/client";
import { createFixtures, stubTestAuthEnv } from "./fixtures";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));

// Session cookie jar with recorded writes: logout both deletes the session and expires its cookie
const cookieJar = vi.hoisted(() => ({
  sessionToken: undefined as string | undefined,
  writes: [] as Array<{ name: string; value: string; options: unknown }>,
}));
vi.mock("next/headers", () => ({
  cookies: async () => {
    const { getAuthConfig } = await import("@/auth/config");
    const sessionCookieName = getAuthConfig()?.sessionCookieName;
    return {
      get: (name: string) =>
        name === sessionCookieName && cookieJar.sessionToken
          ? { name, value: cookieJar.sessionToken }
          : undefined,
      set: (name: string, value: string, options?: unknown) => {
        cookieJar.writes.push({ name, value, options });
      },
      delete: () => undefined,
    };
  },
}));

const fx = createFixtures();

afterEach(async () => {
  await fx.cleanup();
  cookieJar.sessionToken = undefined;
  cookieJar.writes.length = 0;
  vi.unstubAllEnvs();
});
afterAll(() => closeSharedDb());

describe("shouldShowLoginAfterLogout", () => {
  it("shows the login screen after a successful sign-out", () => {
    expect(shouldShowLoginAfterLogout({ ok: true, data: null })).toBe(true);
  });

  it("shows the login screen when the server confirms there is no session left", () => {
    expect(
      shouldShowLoginAfterLogout({ ok: false, error: UNAUTHENTICATED_MESSAGE, fieldErrors: {} }),
    ).toBe(true);
  });

  it("stays put on any other failure, so a still-valid session is never mistaken for signed out", () => {
    // The database refused the delete: the session is still valid, so navigating to /login would bounce
    // straight back to the work area without a word
    expect(
      shouldShowLoginAfterLogout({
        ok: false,
        error: "Não foi possível salvar agora. Tente de novo.",
        fieldErrors: {},
      }),
    ).toBe(false);
    // The request never reached the server: same, the session may well still be valid
    expect(
      shouldShowLoginAfterLogout({
        ok: false,
        error: "Não foi possível falar com o servidor. Tente de novo.",
        fieldErrors: {},
      }),
    ).toBe(false);
  });
});

describe("handleSignOutClick", () => {
  it("warns and stays put when signing out fails", async () => {
    const showLogin = vi.fn();
    const notifyError = vi.fn();
    await handleSignOutClick({
      signOut: async () => ({ ok: false, error: "Não foi possível salvar agora. Tente de novo.", fieldErrors: {} }),
      showLogin,
      notifyError,
    });
    expect(notifyError).toHaveBeenCalledTimes(1);
    expect(notifyError).toHaveBeenCalledWith("Não foi possível salvar agora. Tente de novo.");
    expect(showLogin).not.toHaveBeenCalled();
  });

  it("warns and stays put when the request never reaches the server", async () => {
    const showLogin = vi.fn();
    const notifyError = vi.fn();
    await handleSignOutClick({
      signOut: async () => Promise.reject(new Error("network down")),
      showLogin,
      notifyError,
    });
    expect(notifyError).toHaveBeenCalledWith("Não foi possível falar com o servidor. Tente de novo.");
    expect(showLogin).not.toHaveBeenCalled();
  });

  it("shows the login screen after a successful sign-out, without warning", async () => {
    const showLogin = vi.fn();
    const notifyError = vi.fn();
    await handleSignOutClick({
      signOut: async () => ({ ok: true, data: null }),
      showLogin,
      notifyError,
    });
    expect(showLogin).toHaveBeenCalledTimes(1);
    expect(notifyError).not.toHaveBeenCalled();
  });

  it("shows the login screen when the server confirms there is no session left", async () => {
    const showLogin = vi.fn();
    const notifyError = vi.fn();
    await handleSignOutClick({
      signOut: async () => ({ ok: false, error: UNAUTHENTICATED_MESSAGE, fieldErrors: {} }),
      showLogin,
      notifyError,
    });
    // Same as before the extraction: every failure warns, and this one also navigates
    expect(notifyError).toHaveBeenCalledTimes(1);
    expect(showLogin).toHaveBeenCalledTimes(1);
  });
});

describe("logoutAction", () => {
  it("deletes the session in the database and expires its cookie", async () => {
    stubTestAuthEnv();
    const config = getAuthConfig();
    if (!config) throw new Error("expected a test configuration");
    const user = await fx.createUser();
    const token = await fx.createSession(user.id);
    cookieJar.sessionToken = token;

    const result = await logoutAction();

    expect(result).toEqual({ ok: true, data: null });
    expect(await findSessionByToken(token)).toBeNull();
    const expired = cookieJar.writes.filter((write) => write.name === config.sessionCookieName);
    expect(expired).toHaveLength(1);
    expect(expired[0].value).toBe("");
    expect(expired[0].options).toMatchObject({ path: "/", maxAge: 0 });
  });
});
