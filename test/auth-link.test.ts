import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { eq, like } from "drizzle-orm";
import { findOrCreateUserByGoogleLogin } from "@/auth/users";
import { closeSharedDb, getDb } from "@/db/client";
import { clients, tasks, users } from "@/db/schema";
import type { GoogleProfile } from "@/auth/google";
import { configFor, ownCounts, signIn } from "./auth-helpers";
import { createFixtures } from "./fixtures";

// The user the import creates for each person (only an e-mail and a name) is linked to the Google identity at
// the first sign-in, by the verified e-mail, so the tasks assigned to them are theirs from the first access.
// Every address, name and domain below is fictitious.
const DOMAIN_A = "agencia.example.test";
const DOMAIN_B = "grupo.example.test";
const DOMAIN_C = "terceiro.example.test";

const fx = createFixtures();

afterEach(async () => {
  await fx.cleanup();
  vi.unstubAllEnvs();
});
afterAll(() => closeSharedDb());

/** What the import writes for a person: an e-mail and a name, no Google identity. */
async function importedUser(label: string, domain = DOMAIN_A, extra: Partial<typeof users.$inferInsert> = {}) {
  const [row] = await getDb()
    .db.insert(users)
    .values({ email: `${fx.run}-${label}@${domain}`, name: "Pessoa Um", ...extra })
    .returning();
  return row!;
}

async function rowsWithPrefix() {
  return getDb().db.select().from(users).where(like(users.email, `${fx.run}-%`));
}

async function rowById(id: string) {
  const [row] = await getDb().db.select().from(users).where(eq(users.id, id));
  return row;
}

/** The same address in capitals, keeping the run prefix as it is: the cleanup finds this run's rows by it. */
function shouted(email: string): string {
  return fx.run + email.slice(fx.run.length).toUpperCase();
}

/** The Google identity of a person whose address is exactly the imported row's. */
function googleAs(row: { email: string }, sub: string, domain = DOMAIN_A) {
  return { sub, email: row.email, hd: domain, name: "Pessoa Um (Google)" };
}

describe("the first sign-in of an imported user", () => {
  it("links the imported row to the Google identity and keeps its id, its role and its tasks", async () => {
    const config = configFor(DOMAIN_A);
    const imported = await importedUser("um");
    const [client] = await getDb().db.insert(clients).values({ name: "Cliente Alfa", slug: fx.slug() }).returning();
    const [task] = await getDb()
      .db.insert(tasks)
      .values({ clientId: client!.id, title: "Tarefa de exemplo", assigneeId: imported.id })
      .returning();

    const result = await signIn(config, googleAs(imported, `sub-um-${fx.run}`));
    if (!result.ok) throw new Error(`expected success, got ${JSON.stringify(result)}`);

    const rows = await rowsWithPrefix();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: imported.id,
      googleSub: `sub-um-${fx.run}`,
      email: imported.email,
      name: "Pessoa Um (Google)",
      role: "member",
    });
    expect(await ownCounts(fx.run)).toEqual({ users: 1, sessions: 1 });
    // The task is still assigned to the same person
    const [stored] = await getDb().db.select().from(tasks).where(eq(tasks.id, task!.id));
    expect(stored!.assigneeId).toBe(imported.id);
  });

  it("keeps the name from the import when Google sends none, and the role the row already had", async () => {
    const config = configFor(DOMAIN_A);
    const imported = await importedUser("sem-nome", DOMAIN_A, { role: "manager" });
    const result = await signIn(config, googleAs(imported, `sub-sem-nome-${fx.run}`), { name: undefined });
    expect(result.ok).toBe(true);
    expect(await rowById(imported.id)).toMatchObject({ name: "Pessoa Um", role: "manager", googleSub: `sub-sem-nome-${fx.run}` });
  });

  it("recognizes the same address in another letter case, and stores the address as Google wrote it", async () => {
    const config = configFor(DOMAIN_A);
    const imported = await importedUser("capitais");
    const result = await signIn(config, { ...googleAs(imported, `sub-cap-${fx.run}`), email: shouted(imported.email) });
    expect(result.ok).toBe(true);
    const rows = await rowsWithPrefix();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: imported.id, googleSub: `sub-cap-${fx.run}`, email: shouted(imported.email) });
  });

  it("signs the same person in again on the same row, without a second link", async () => {
    const config = configFor(DOMAIN_A);
    const imported = await importedUser("duas-vezes");
    const identity = googleAs(imported, `sub-duas-${fx.run}`);
    expect((await signIn(config, identity)).ok).toBe(true);
    expect((await signIn(config, identity)).ok).toBe(true);
    const rows = await rowsWithPrefix();
    expect(rows.map((row) => row.id)).toEqual([imported.id]);
    expect(await ownCounts(fx.run)).toEqual({ users: 1, sessions: 2 });
  });

  it("links an address on the second allowed domain, whichever domain Google confirms as the Workspace's", async () => {
    const config = configFor(`${DOMAIN_A},${DOMAIN_B}`);
    const onB = await importedUser("na-b", DOMAIN_B);
    const onA = await importedUser("na-a", DOMAIN_A);
    // The Workspace's own domain is A for both accounts; only the address tells them apart
    expect((await signIn(config, googleAs(onB, `sub-b-${fx.run}`, DOMAIN_A))).ok).toBe(true);
    expect((await signIn(config, googleAs(onA, `sub-a-${fx.run}`, DOMAIN_B))).ok).toBe(true);
    expect((await rowById(onB.id))!.googleSub).toBe(`sub-b-${fx.run}`);
    expect((await rowById(onA.id))!.googleSub).toBe(`sub-a-${fx.run}`);
    expect(await rowsWithPrefix()).toHaveLength(2);
  });
});

describe("what never links an imported user", () => {
  async function expectNotLinked(imported: { id: string }, identity: Parameters<typeof signIn>[1], config = configFor(`${DOMAIN_A},${DOMAIN_B}`)) {
    const result = await signIn(config, identity);
    if (!result.ok) throw new Error(`expected the sign-in itself to succeed, got ${JSON.stringify(result)}`);
    // The imported row is exactly as the import left it...
    expect(await rowById(imported.id)).toMatchObject({ googleSub: null, name: "Pessoa Um", role: "member" });
    // ...and the person got a row of their own
    const own = (await rowsWithPrefix()).filter((row) => row.googleSub === identity.sub);
    expect(own).toHaveLength(1);
    expect(own[0]!.id).not.toBe(imported.id);
  }

  it("the same name before the @ on the other allowed domain", async () => {
    const imported = await importedUser("ana", DOMAIN_A);
    await expectNotLinked(imported, { sub: `sub-x-${fx.run}`, email: `${fx.run}-ana@${DOMAIN_B}`, hd: DOMAIN_B });
  });

  it("an alias with +tag", async () => {
    const imported = await importedUser("ana", DOMAIN_A);
    await expectNotLinked(imported, { sub: `sub-x-${fx.run}`, email: `${fx.run}-ana+projetos@${DOMAIN_A}` });
  });

  it("a different use of dots", async () => {
    const imported = await importedUser("ana.silva", DOMAIN_A);
    await expectNotLinked(imported, { sub: `sub-x-${fx.run}`, email: `${fx.run}-anasilva@${DOMAIN_A}` });
  });

  it("an address that only starts like the imported one, or that the imported one starts", async () => {
    const imported = await importedUser("ana", DOMAIN_A);
    await expectNotLinked(imported, { sub: `sub-x-${fx.run}`, email: `${fx.run}-ana.silva@${DOMAIN_A}` });
    await expectNotLinked(imported, { sub: `sub-y-${fx.run}`, email: `${fx.run}-an@${DOMAIN_A}` });
  });

  it("the same display name with another address", async () => {
    const imported = await importedUser("ana", DOMAIN_A);
    await expectNotLinked(imported, { sub: `sub-x-${fx.run}`, email: `${fx.run}-outra@${DOMAIN_A}`, name: "Pessoa Um" });
  });

  it("an address on a domain that is not allowed, even though Google confirms an allowed Workspace", async () => {
    const imported = await importedUser("ana", DOMAIN_C);
    await expectNotLinked(imported, { sub: `sub-x-${fx.run}`, email: imported.email, hd: DOMAIN_A });
  });

  it("an address on a domain that was taken off the list", async () => {
    const imported = await importedUser("ana", DOMAIN_B);
    // B is not on the list any more: the same person signs in with the Workspace domain A
    await expectNotLinked(imported, { sub: `sub-x-${fx.run}`, email: imported.email, hd: DOMAIN_A }, configFor(DOMAIN_A));
  });

  it("a subdomain or a look-alike of an allowed domain", async () => {
    const sub = await importedUser("ana", `sub.${DOMAIN_A}`);
    await expectNotLinked(sub, { sub: `sub-x-${fx.run}`, email: sub.email, hd: DOMAIN_A });
    const lookalike = await importedUser("bia", `x${DOMAIN_A}`);
    await expectNotLinked(lookalike, { sub: `sub-y-${fx.run}`, email: lookalike.email, hd: DOMAIN_A });
  });

  it("an e-mail Google did not verify (the sign-in itself is refused and nothing changes)", async () => {
    const config = configFor(DOMAIN_A);
    const imported = await importedUser("ana");
    const before = await ownCounts(fx.run);
    expect(await signIn(config, { ...googleAs(imported, `sub-x-${fx.run}`), emailVerified: false })).toEqual({
      ok: false,
      code: "email",
    });
    expect(await rowById(imported.id)).toMatchObject({ googleSub: null });
    expect(await ownCounts(fx.run)).toEqual(before);
  });

  it("a profile that does not carry the verified e-mail, even if a caller hands it over", async () => {
    const imported = await importedUser("ana");
    const profile = {
      sub: `sub-x-${fx.run}`,
      email: imported.email,
      emailVerified: false,
      name: "Pessoa Um",
      avatarUrl: null,
      hd: DOMAIN_A,
    } as unknown as GoogleProfile;
    const user = await findOrCreateUserByGoogleLogin(profile, { allowedDomains: [DOMAIN_A] });
    expect(user.id).not.toBe(imported.id);
    expect(await rowById(imported.id)).toMatchObject({ googleSub: null });
  });

  it("any address when the lookup is given no allowed domain", async () => {
    const imported = await importedUser("ana");
    const profile: GoogleProfile = {
      sub: `sub-x-${fx.run}`,
      email: imported.email,
      emailVerified: true,
      name: "Pessoa Um",
      avatarUrl: null,
      hd: DOMAIN_A,
    };
    const user = await findOrCreateUserByGoogleLogin(profile, { allowedDomains: [] });
    expect(user.id).not.toBe(imported.id);
    expect(await rowById(imported.id)).toMatchObject({ googleSub: null });
  });

  it("an address with two imported rows, which is ambiguous", async () => {
    const first = await importedUser("ana", DOMAIN_A);
    const [second] = await getDb()
      .db.insert(users)
      .values({ email: shouted(first.email), name: "Pessoa Um" })
      .returning();
    const config = configFor(DOMAIN_A);
    const result = await signIn(config, googleAs(first, `sub-x-${fx.run}`));
    expect(result.ok).toBe(true);
    expect(await rowById(first.id)).toMatchObject({ googleSub: null });
    expect(await rowById(second!.id)).toMatchObject({ googleSub: null });
    expect((await rowsWithPrefix()).filter((row) => row.googleSub === `sub-x-${fx.run}`)).toHaveLength(1);
  });
});

describe("users that already have a Google identity", () => {
  it("are never relinked: a new identity on the same address gets its own row and the old role stays", async () => {
    const config = configFor(DOMAIN_A);
    const owner = await importedUser("dona", DOMAIN_A, { googleSub: `sub-antigo-${fx.run}`, role: "admin" });
    const result = await signIn(config, { sub: `sub-novo-${fx.run}`, email: owner.email, hd: DOMAIN_A });
    expect(result.ok).toBe(true);
    expect(await rowById(owner.id)).toMatchObject({ googleSub: `sub-antigo-${fx.run}`, role: "admin" });
    const rows = (await rowsWithPrefix()).sort((a, b) => (a.googleSub ?? "").localeCompare(b.googleSub ?? ""));
    expect(rows.map((row) => [row.googleSub, row.role])).toEqual([
      [`sub-antigo-${fx.run}`, "admin"],
      [`sub-novo-${fx.run}`, "member"],
    ]);
  });

  it("keep their role and their id when they sign in again", async () => {
    const config = configFor(`${DOMAIN_A},${DOMAIN_B}`);
    const manager = await importedUser("gerente", DOMAIN_B, { googleSub: `sub-gerente-${fx.run}`, role: "manager" });
    const result = await signIn(config, { sub: `sub-gerente-${fx.run}`, email: manager.email, hd: DOMAIN_A, name: "Gerente Fictícia" });
    expect(result.ok).toBe(true);
    expect(await rowById(manager.id)).toMatchObject({ role: "manager", name: "Gerente Fictícia", googleSub: `sub-gerente-${fx.run}` });
    expect(await rowsWithPrefix()).toHaveLength(1);
  });
});

describe("two first sign-ins of the same person at once", () => {
  it("link the imported row once and end on the same user", async () => {
    const config = configFor(DOMAIN_A);
    const imported = await importedUser("corrida");
    const identity = googleAs(imported, `sub-corrida-${fx.run}`);
    const [first, second] = await Promise.all([signIn(config, identity), signIn(config, identity)]);
    expect(first.ok && second.ok).toBe(true);
    const rows = await rowsWithPrefix();
    expect(rows.map((row) => row.id)).toEqual([imported.id]);
    expect(rows[0]!.googleSub).toBe(`sub-corrida-${fx.run}`);
    expect(await ownCounts(fx.run)).toEqual({ users: 1, sessions: 2 });
  });
});
