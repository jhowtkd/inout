import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LinkProvider } from "@astryxdesign/core/Link";
import Login from "@/app/login/page";
import { stubTestAuthEnv } from "./fixtures";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirected to ${url}`);
  },
}));
// The page redirects signed-in visitors away; these cases cover visitors with no session
vi.mock("@/auth/session", () => ({ getCurrentSession: async () => null }));

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Stands in for the Next.js Link wired in Providers: any use of the router link leaves this marker. */
function FakeRouterLink({ children, href }: { children?: ReactNode; href?: string }) {
  return createElement("a", { href, "data-router-link": "true" }, children);
}

async function renderLogin() {
  const page = await Login({ searchParams: Promise.resolve({}) });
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
  });
});
