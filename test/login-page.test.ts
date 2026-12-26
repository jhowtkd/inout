import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LinkProvider } from "@astryxdesign/core/Link";
import Login from "@/app/login/page";
import { LOGIN_ERROR_MESSAGES } from "@/auth/login-errors";
import type { CurrentSession } from "@/auth/session";
import { stubTestAuthEnv } from "./fixtures";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));
const redirectMock = vi.hoisted(() => {
  const calls: string[] = [];
  const redirect = (url: string): never => {
    calls.push(url);
    throw new Error(`redirected to ${url}`);
  };
  return Object.assign(redirect, { calls });
});
vi.mock("next/navigation", () => ({ redirect: redirectMock }));
// The visitor starts signed out; the redirect case signs them in through the jar
const sessionJar = vi.hoisted(() => ({ session: null as CurrentSession | null }));
vi.mock("@/auth/session", () => ({ getCurrentSession: async () => sessionJar.session }));

afterEach(() => {
  sessionJar.session = null;
  redirectMock.calls.length = 0;
  vi.unstubAllEnvs();
});

/** Stands in for the Next.js Link wired in Providers: any use of the router link leaves this marker. */
function FakeRouterLink({ children, href }: { children?: ReactNode; href?: string }) {
  return createElement("a", { href, "data-router-link": "true" }, children);
}

async function renderLogin(params: Record<string, string | string[]> = {}) {
  const page = await Login({ searchParams: Promise.resolve(params) });
  // children in props: LinkProviderProps requires it and the createElement children argument does not satisfy the type
  // eslint-disable-next-line react/no-children-prop
  return renderToStaticMarkup(createElement(LinkProvider, { component: FakeRouterLink, children: page }));
}

describe("login screen", () => {
  it("links to the Google login route with a plain anchor, never the router link", async () => {
    stubTestAuthEnv();
    const html = await renderLogin();
    // A plain anchor only runs the route on navigation; the router link would prefetch it on sight,
    // replacing the attempt cookie of a sign-in already in progress in another tab
    expect(html).toMatch(/<a[^>]*href="\/api\/auth\/google\/login"/);
    expect(html).not.toContain("data-router-link");
  });

  it("shows a disabled button with no link when sign-in is not configured", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    const html = await renderLogin();
    expect(html).not.toContain("/api/auth/google/login");
    expect(html).toContain("Entrar com Google");
    expect(html).toContain("inout-login-cta");
  });

  it("announces a domain error as an alert that does not repeat the helper", async () => {
    stubTestAuthEnv();
    const html = await renderLogin({ error: "domain" });
    expect(html).toContain('role="alert"');
    expect(html).toContain(LOGIN_ERROR_MESSAGES.domain);
    expect(LOGIN_ERROR_MESSAGES.domain).not.toContain("Use sua conta Google do Workspace da agência");
    expect(html).toContain("Use sua conta Google do Workspace da agência.");
    expect(html).toMatch(/inout-login-cta/);
  });

  it("sends signed-in visitors straight to the work area", async () => {
    stubTestAuthEnv();
    sessionJar.session = {
      user: { id: "user-1", email: "colaboradora@example.test", name: null, avatarUrl: null, role: "member" },
    };
    await expect(renderLogin()).rejects.toThrow("redirected to /");
    expect(redirectMock.calls).toEqual(["/"]);
  });

  it.each(Object.entries(LOGIN_ERROR_MESSAGES).filter(([code]) => code !== "config"))(
    "shows the failure message for ?error=%s",
    async (code, message) => {
      stubTestAuthEnv();
      expect(await renderLogin({ error: code })).toContain(message);
    },
  );

  it("tells the visitor how long to wait at the attempt limit", async () => {
    stubTestAuthEnv();
    expect(await renderLogin({ error: "limit" })).toContain(
      "Muitas tentativas de login. Espere 10 minutos e tente de novo.",
    );
  });

  it("shows no message for an unknown error code", async () => {
    stubTestAuthEnv();
    const html = await renderLogin({ error: "bogus" });
    for (const message of Object.values(LOGIN_ERROR_MESSAGES)) expect(html).not.toContain(message);
  });

  it("reads the first code when the error repeats", async () => {
    stubTestAuthEnv();
    const html = await renderLogin({ error: ["expired", "denied"] });
    expect(html).toContain(LOGIN_ERROR_MESSAGES.expired);
    expect(html).not.toContain(LOGIN_ERROR_MESSAGES.denied);
  });

  it("shows the unconfigured message instead of the error code when sign-in is not configured", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    const html = await renderLogin({ error: "expired" });
    expect(html).toContain(LOGIN_ERROR_MESSAGES.config);
    expect(html).not.toContain(LOGIN_ERROR_MESSAGES.expired);
  });
});
