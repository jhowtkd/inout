import { randomInt, randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeSharedDb, getDb } from "@/db/client";
import { adAccounts } from "@/db/schema";
import {
  createClient,
  createTask,
  deleteClient,
  getClient,
  getClientBySlug,
  listClients,
  updateClient,
  type ClientSummary,
} from "@/data";
import { createFixtures, insertTaskRow } from "./fixtures";

const fx = createFixtures();

afterEach(() => fx.cleanup());
afterAll(() => closeSharedDb());

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function only(list: ClientSummary[], ids: string[]) {
  return list.filter((client) => ids.includes(client.id));
}

describe("createClient", () => {
  it("derives the slug from a name with accents and applies the defaults", async () => {
    const client = await createClient({ name: `  ${fx.run} Padaria São João Ação!  ` });
    expect(client).toMatchObject({
      name: `${fx.run} Padaria São João Ação!`,
      slug: `${fx.run}-padaria-sao-joao-acao`,
      channel: "other",
      healthStatus: "ok",
      slaTargetMinutes: null,
      archivedAt: null,
    });
    expect(client.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(client.createdAt).toBeInstanceOf(Date);
  });

  it("keeps an explicit slug and every optional field", async () => {
    const slug = fx.slug();
    const client = await createClient({
      name: fx.name(),
      slug,
      channel: "meta_ads",
      healthStatus: "critical",
      slaTargetMinutes: 90,
    });
    expect(client).toMatchObject({ slug, channel: "meta_ads", healthStatus: "critical", slaTargetMinutes: 90 });
  });

  it.each([
    ["an empty name", { name: "" }, "name"],
    ["a whitespace-only name", { name: "   " }, "name"],
    ["a missing name", { name: undefined }, "name"],
    ["an unknown key", { nome: "x" }, "nome"],
    ["a channel outside the enum", { channel: "tiktok" }, "channel"],
    ["a health status outside the enum", { healthStatus: "great" }, "healthStatus"],
    ["a slug with capitals", { slug: "Cliente-Teste" }, "slug"],
    ["a slug with spaces", { slug: "cliente teste" }, "slug"],
    ["a negative SLA", { slaTargetMinutes: -5 }, "slaTargetMinutes"],
    ["a zero SLA", { slaTargetMinutes: 0 }, "slaTargetMinutes"],
    ["a fractional SLA", { slaTargetMinutes: 1.5 }, "slaTargetMinutes"],
    ["an SLA given as text", { slaTargetMinutes: "60" }, "slaTargetMinutes"],
  ])("rejects %s with a field error", async (_case, override, field) => {
    const input = { name: fx.name(), ...override };
    await expect(createClient(input)).rejects.toMatchObject({
      name: "DataError",
      code: "invalid_input",
      fieldErrors: { [field]: expect.any(String) },
    });
  });

  it("reports every invalid field at once", async () => {
    await expect(createClient({ name: "", channel: "x", slaTargetMinutes: -1 })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { name: expect.any(String), channel: expect.any(String), slaTargetMinutes: expect.any(String) },
    });
  });

  it("uses the labels shown on the form in validation messages", async () => {
    await expect(
      createClient({ name: "", slug: "Texto com espaços!", slaTargetMinutes: -3 }),
    ).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: {
        name: "Nome: obrigatório.",
        slug: "Identificador na URL: use letras minúsculas, números e hífens (ex.: cliente-exemplo).",
        slaTargetMinutes: "Meta de SLA: entre 1 e 43200.",
      },
    });
    await expect(createClient({ name: "!!! ???" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { slug: "Identificador na URL: não foi possível gerar a partir do nome; informe um." },
    });
  });

  it.each([null, undefined, "cliente", 42, ["name"]])("rejects a non-object input (%j)", async (input) => {
    await expect(createClient(input)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("rejects a name from which no slug can be derived", async () => {
    await expect(createClient({ name: "!!! ???" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { slug: expect.any(String) },
    });
  });

  it("rejects a duplicate slug as a conflict on the slug field", async () => {
    const slug = fx.slug();
    await createClient({ name: fx.name(), slug });
    await expect(createClient({ name: fx.name(), slug })).rejects.toMatchObject({
      code: "conflict",
      fieldErrors: { slug: "Identificador na URL: já existe um cliente com esse identificador." },
    });
  });
});

describe("reading clients", () => {
  it("finds a client by id and by slug", async () => {
    const created = await createClient({ name: fx.name(), slug: fx.slug() });
    await expect(getClient(created.id)).resolves.toEqual(created);
    await expect(getClient(created.id.toUpperCase())).resolves.toEqual(created);
    await expect(getClientBySlug(created.slug)).resolves.toEqual(created);
  });

  it("returns not_found for a missing id and null for a missing or malformed slug", async () => {
    await expect(getClient(randomUUID())).rejects.toMatchObject({ code: "not_found" });
    await expect(getClientBySlug(fx.slug("inexistente"))).resolves.toBeNull();
    await expect(getClientBySlug("Slug Inválido")).resolves.toBeNull();
    await expect(getClientBySlug(42)).resolves.toBeNull();
  });

  it.each(["nao-e-uuid", "", 123, null])("rejects an id that is not a uuid (%j)", async (id) => {
    await expect(getClient(id)).rejects.toMatchObject({ code: "invalid_input", fieldErrors: { id: expect.any(String) } });
  });
});

describe("listClients", () => {
  it("counts open and total tasks per client", async () => {
    const busy = await createClient({ name: fx.name(), slug: fx.slug() });
    const idle = await createClient({ name: fx.name(), slug: fx.slug() });
    for (const status of [
      "not_started",
      "briefing",
      "todo",
      "in_progress",
      "internal_review",
      "done",
      "done",
    ] as const) {
      await insertTaskRow({ clientId: busy.id, title: `Tarefa ${status}`, status });
    }

    const mine = only(await listClients(), [busy.id, idle.id]);
    expect(mine).toHaveLength(2);
    expect(mine.find((client) => client.id === busy.id)).toMatchObject({ openTaskCount: 5, totalTaskCount: 7 });
    expect(mine.find((client) => client.id === idle.id)).toMatchObject({ openTaskCount: 0, totalTaskCount: 0 });
  });

  it("counts only connected accounts per client without multiplying tasks", async () => {
    const busy = await createClient({ name: fx.name(), slug: fx.slug() });
    const idle = await createClient({ name: fx.name(), slug: fx.slug() });
    await insertTaskRow({ clientId: busy.id, title: "Aberta" });
    await insertTaskRow({ clientId: busy.id, title: "Em andamento", status: "in_progress" });
    await insertTaskRow({ clientId: busy.id, title: "Concluída", status: "done" });

    const { db } = getDb();
    const account = (
      nektSourceSlug: string | null,
      active = true,
      platform: "meta" | "google" = "meta",
    ) => ({
      clientId: busy.id,
      platform,
      externalAccountId: String(randomInt(1e12, 1e13)),
      name: fx.name(),
      nektSourceSlug,
      active,
    });
    await db.insert(adAccounts).values([
      account("demo"),
      account("demo"),
      account("demo", false),
      account(null),
      account(""),
      account("   "),
      account("demo", true, "google"),
    ]);
    try {
      const clients = await listClients();
      expect(clients.find((c) => c.id === busy.id)).toMatchObject({
        connectedAdAccountCount: 2,
        openTaskCount: 2,
        totalTaskCount: 3,
      });
      expect(clients.find((c) => c.id === idle.id)?.connectedAdAccountCount).toBe(0);
    } finally {
      await db.delete(adAccounts).where(eq(adAccounts.clientId, busy.id));
    }
  });

  it("orders clients by name", async () => {
    const second = await createClient({ name: `${fx.run} B cliente`, slug: fx.slug() });
    const first = await createClient({ name: `${fx.run} A cliente`, slug: fx.slug() });
    const ids = only(await listClients(), [first.id, second.id]).map((client) => client.id);
    expect(ids).toEqual([first.id, second.id]);
  });

  it("hides archived clients unless includeArchived is set", async () => {
    const active = await createClient({ name: fx.name(), slug: fx.slug() });
    const archived = await createClient({ name: fx.name(), slug: fx.slug() });
    await updateClient(archived.id, { archived: true });

    const ids = [active.id, archived.id];
    expect(only(await listClients(), ids).map((client) => client.id)).toEqual([active.id]);
    expect(only(await listClients({ includeArchived: true }), ids).map((client) => client.id).sort()).toEqual(
      [...ids].sort(),
    );
  });
});

describe("updateClient", () => {
  it("changes only the given fields and advances updatedAt", async () => {
    const created = await createClient({ name: fx.name(), slug: fx.slug(), channel: "google_ads", slaTargetMinutes: 60 });
    await sleep(15);
    const updated = await updateClient(created.id, { name: `  ${fx.run} Nome Novo  `, healthStatus: "warning" });
    expect(updated).toMatchObject({
      id: created.id,
      name: `${fx.run} Nome Novo`,
      slug: created.slug,
      channel: "google_ads",
      healthStatus: "warning",
      slaTargetMinutes: 60,
    });
    expect(updated.createdAt).toEqual(created.createdAt);
    expect(updated.updatedAt.getTime()).toBeGreaterThan(created.updatedAt.getTime());
  });

  it("clears the SLA with null and changes the slug", async () => {
    const created = await createClient({ name: fx.name(), slug: fx.slug(), slaTargetMinutes: 30 });
    const slug = fx.slug("renomeado");
    const updated = await updateClient(created.id, { slaTargetMinutes: null, slug });
    expect(updated).toMatchObject({ slaTargetMinutes: null, slug });
    await expect(getClientBySlug(slug)).resolves.toMatchObject({ id: created.id });
  });

  it("returns the client unchanged for an empty update", async () => {
    const created = await createClient({ name: fx.name(), slug: fx.slug() });
    await expect(updateClient(created.id, {})).resolves.toEqual(created);
  });

  it("archives once, keeps the first archivedAt when archived again, and unarchives", async () => {
    const created = await createClient({ name: fx.name(), slug: fx.slug() });
    const archived = await updateClient(created.id, { archived: true });
    expect(archived.archivedAt).toBeInstanceOf(Date);

    await sleep(15);
    const again = await updateClient(created.id, { archived: true });
    expect(again.archivedAt).toEqual(archived.archivedAt);

    const restored = await updateClient(created.id, { archived: false });
    expect(restored.archivedAt).toBeNull();
    expect(only(await listClients(), [created.id])).toHaveLength(1);
  });

  it("rejects a slug that another client already uses", async () => {
    const taken = await createClient({ name: fx.name(), slug: fx.slug() });
    const other = await createClient({ name: fx.name(), slug: fx.slug() });
    await expect(updateClient(other.id, { slug: taken.slug })).rejects.toMatchObject({
      code: "conflict",
      fieldErrors: { slug: expect.any(String) },
    });
    await expect(getClient(other.id)).resolves.toMatchObject({ slug: other.slug });
  });

  it.each([
    ["an empty name", { name: " " }, "name"],
    ["an unknown key", { archivedAt: null }, "archivedAt"],
    ["a channel outside the enum", { channel: "radio" }, "channel"],
    ["a slug with capitals", { slug: "ABC" }, "slug"],
    ["a non-boolean archived", { archived: "sim" }, "archived"],
    ["a fractional SLA", { slaTargetMinutes: 2.5 }, "slaTargetMinutes"],
  ])("rejects %s with a field error", async (_case, input, field) => {
    const created = await createClient({ name: fx.name(), slug: fx.slug() });
    await expect(updateClient(created.id, input)).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { [field]: expect.any(String) },
    });
    await expect(getClient(created.id)).resolves.toEqual(created);
  });

  it("rejects an invalid id and reports a missing one as not_found", async () => {
    await expect(updateClient("nao-e-uuid", { name: "x" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { id: expect.any(String) },
    });
    await expect(updateClient(randomUUID(), { name: fx.name() })).rejects.toMatchObject({ code: "not_found" });
    await expect(updateClient(randomUUID(), {})).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("deleteClient", () => {
  it("deletes a client without tasks", async () => {
    const created = await createClient({ name: fx.name(), slug: fx.slug() });
    await deleteClient(created.id);
    await expect(getClient(created.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(deleteClient(created.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses to delete a client with tasks", async () => {
    const created = await createClient({ name: fx.name(), slug: fx.slug() });
    await createTask({ clientId: created.id, title: "Tarefa que impede a exclusão" });
    await expect(deleteClient(created.id)).rejects.toMatchObject({ name: "DataError", code: "conflict" });
    await expect(getClient(created.id)).resolves.toMatchObject({ id: created.id });
  });

  it("reports a missing id as not_found and a malformed one as invalid_input", async () => {
    await expect(deleteClient(randomUUID())).rejects.toMatchObject({ code: "not_found" });
    await expect(deleteClient("123")).rejects.toMatchObject({ code: "invalid_input" });
  });
});
