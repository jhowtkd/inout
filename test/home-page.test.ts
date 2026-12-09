import { afterEach, describe, expect, it, vi } from "vitest";
import Home from "@/app/page";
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
vi.mock("@/auth/session", () => ({ getCurrentSession: async () => null }));

afterEach(() => {
  redirectMock.calls.length = 0;
  vi.unstubAllEnvs();
});

describe("work area", () => {
  it("sends visitors without a session to the login screen", async () => {
    stubTestAuthEnv();
    await expect(Home({ searchParams: Promise.resolve({}) })).rejects.toThrow("redirected to /login");
    expect(redirectMock.calls).toEqual(["/login"]);
  });
});
