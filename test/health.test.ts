import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";

beforeAll(() => {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set: copy .env.example to .env and start the database with docker compose up -d db");
  }
});

afterEach(() => vi.unstubAllEnvs());

describe("GET /api/health", () => {
  it("responds ok when the database is up", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "ok", database: "up" });
  });

  it("responds with an error when the database is down", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://inout@127.0.0.1:1/inout");
    const response = await GET();
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ status: "error", database: "down" });
  });

  it("responds with an error when DATABASE_URL is missing", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const response = await GET();
    expect(response.status).toBe(503);
  });
});
