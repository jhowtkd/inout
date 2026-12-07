import { sql } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";
import { createDb } from "@/db/client";

beforeAll(() => {
  if (!process.env.PGHOST) {
    throw new Error("PGHOST is not set: copy .env.example to .env and start the database with docker compose up -d db");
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
    vi.stubEnv("PGHOST", "127.0.0.1");
    vi.stubEnv("PGPORT", "1");
    const response = await GET();
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ status: "error", database: "down" });
  });

  it("responds with an error when the database configuration is missing", async () => {
    vi.stubEnv("PGHOST", "");
    const response = await GET();
    expect(response.status).toBe(503);
  });

  it("responds ok when the password contains characters reserved in URLs", async () => {
    const role = "inout_url_reserved_password";
    const password = "a/b@c:d";
    const admin = createDb();
    try {
      await admin.db.execute(sql.raw(`DROP ROLE IF EXISTS ${role}`));
      await admin.db.execute(sql.raw(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`));
      vi.stubEnv("PGUSER", role);
      vi.stubEnv("PGPASSWORD", password);
      const response = await GET();
      expect(response.status).toBe(200);
    } finally {
      await admin.db.execute(sql.raw(`DROP ROLE IF EXISTS ${role}`));
      await admin.pool.end();
    }
  });
});
