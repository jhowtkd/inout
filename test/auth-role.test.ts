import { afterAll, afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeSharedDb, getDb } from "@/db/client";
import { users } from "@/db/schema";
import { parseUserRole, setUserRole } from "@/auth/role";
import { createFixtures } from "./fixtures";

const fx = createFixtures();

afterEach(() => fx.cleanup());
afterAll(() => closeSharedDb());

async function roleOf(userId: string) {
  const [row] = await getDb().db.select({ role: users.role }).from(users).where(eq(users.id, userId));
  return row?.role;
}

describe("parseUserRole", () => {
  it("accepts the three roles", () => {
    expect(parseUserRole("admin")).toBe("admin");
    expect(parseUserRole("manager")).toBe("manager");
    expect(parseUserRole("member")).toBe("member");
  });

  it("rejects anything else on the role field", () => {
    expect(() => parseUserRole("root")).toThrowError(expect.objectContaining({ code: "invalid_input" }));
    try {
      parseUserRole("root");
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({ code: "invalid_input", fieldErrors: { role: expect.any(String) } });
    }
  });
});

describe("setUserRole", () => {
  it("sets the role of the account with the e-mail", async () => {
    const user = await fx.createUser();
    expect(await roleOf(user.id)).toBe("member");
    await expect(setUserRole(user.email, "admin")).resolves.toEqual({ usersFound: 1, role: "admin" });
    expect(await roleOf(user.id)).toBe("admin");
    await expect(setUserRole(user.email, "manager")).resolves.toEqual({ usersFound: 1, role: "manager" });
    expect(await roleOf(user.id)).toBe("manager");
  });

  it("matches the e-mail case-insensitively", async () => {
    const user = await fx.createUser();
    await expect(setUserRole(user.email.toUpperCase(), "admin")).resolves.toMatchObject({ usersFound: 1 });
    expect(await roleOf(user.id)).toBe("admin");
  });

  it("matches nothing for an unknown e-mail", async () => {
    await expect(setUserRole(`ninguem-${fx.run}@example.test`, "admin")).resolves.toEqual({
      usersFound: 0,
      role: "admin",
    });
  });

  it("rejects a value without an @ as an e-mail", async () => {
    await expect(setUserRole("nao-e-email", "admin")).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { email: expect.any(String) },
    });
  });
});
