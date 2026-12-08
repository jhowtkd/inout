import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";
import { createDb, getDb } from "@/db/client";

// A role name cannot be a query parameter, so it comes from crypto and is checked before it reaches raw SQL
const ROLE_NAME = /^inout_health_[0-9a-f]{32}$/;

function uniqueRoleName() {
  return `inout_health_${randomUUID().replaceAll("-", "")}`;
}

// Drops the role only when this call created it and always closes the connection, even when the drop fails
async function withTemporaryRole<T>(role: string, password: string, run: () => Promise<T>) {
  if (!ROLE_NAME.test(role)) throw new Error(`unexpected role name: ${role}`);
  const admin = createDb();
  let created = false;
  try {
    await admin.db.execute(sql.raw(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`));
    created = true;
    return await run();
  } finally {
    try {
      if (created) await admin.db.execute(sql.raw(`DROP ROLE ${role}`));
    } finally {
      await admin.pool.end();
    }
  }
}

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

  it("reuses one shared pool across requests instead of opening one per call", async () => {
    const first = getDb();
    expect((await GET()).status).toBe(200);
    expect((await GET()).status).toBe(200);
    expect(getDb().pool).toBe(first.pool);
    expect(first.pool.totalCount).toBeLessThanOrEqual(1);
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
    const role = uniqueRoleName();
    const password = "a/b@c:d";
    const response = await withTemporaryRole(role, password, async () => {
      vi.stubEnv("PGUSER", role);
      vi.stubEnv("PGPASSWORD", password);
      return GET();
    });
    expect(response.status).toBe(200);
  });

  it("does not drop a role it did not create", async () => {
    const role = uniqueRoleName();
    const admin = createDb();
    let fixtureCreated = false;
    try {
      await admin.db.execute(sql.raw(`CREATE ROLE ${role} LOGIN`));
      fixtureCreated = true;
      await expect(withTemporaryRole(role, "a/b@c:d", async () => undefined)).rejects.toThrow();
      const { rows } = await admin.db.execute(sql`SELECT rolname FROM pg_roles WHERE rolname = ${role}`);
      expect(rows).toEqual([{ rolname: role }]);
    } finally {
      try {
        // Only a role this test created is dropped; IF EXISTS keeps a regression in the helper from masking the assertion
        if (fixtureCreated) await admin.db.execute(sql.raw(`DROP ROLE IF EXISTS ${role}`));
      } finally {
        await admin.pool.end();
      }
    }
  });
});
