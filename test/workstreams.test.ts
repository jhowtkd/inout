import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { closeSharedDb } from "@/db/client";
import {
  createClient,
  createTask,
  createWorkstream,
  getTask,
  getWorkstream,
  listWorkstreams,
  updateClient,
  updateWorkstream,
} from "@/data";
import { createFixtures } from "./fixtures";

const fx = createFixtures();

afterEach(() => fx.cleanup());
afterAll(() => closeSharedDb());

function newClient() {
  return createClient({ name: fx.name(), slug: fx.slug() });
}

describe("createWorkstream", () => {
  it("creates a front at the end of its client's order", async () => {
    const client = await newClient();
    const first = await createWorkstream({ clientId: client.id, name: "  Graduação  " });
    const second = await createWorkstream({ clientId: client.id, name: "Pós-graduação" });
    expect(first).toMatchObject({ clientId: client.id, name: "Graduação", archivedAt: null });
    expect(second.position).toBeGreaterThan(first.position);
  });

  it("rejects a duplicate name in the same client but allows it in another", async () => {
    const a = await newClient();
    const b = await newClient();
    await createWorkstream({ clientId: a.id, name: "Varejo" });
    await expect(createWorkstream({ clientId: a.id, name: "Varejo" })).rejects.toMatchObject({
      code: "conflict",
      fieldErrors: { name: expect.any(String) },
    });
    await expect(createWorkstream({ clientId: b.id, name: "Varejo" })).resolves.toMatchObject({ name: "Varejo" });
  });

  it("reuses the name of an archived front", async () => {
    const client = await newClient();
    const old = await createWorkstream({ clientId: client.id, name: "Varejo" });
    await updateWorkstream(old.id, { archived: true });
    await expect(createWorkstream({ clientId: client.id, name: "Varejo" })).resolves.toMatchObject({ name: "Varejo" });
  });

  it("rejects a missing, malformed or archived client", async () => {
    await expect(createWorkstream({ clientId: randomUUID(), name: "Frente" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { clientId: expect.any(String) },
    });
    await expect(createWorkstream({ clientId: "x", name: "Frente" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { clientId: expect.any(String) },
    });
    const client = await newClient();
    await updateClient(client.id, { archived: true });
    await expect(createWorkstream({ clientId: client.id, name: "Frente" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { clientId: expect.any(String) },
    });
  });

  it.each([
    ["an empty name", { name: "  " }, "name"],
    ["a missing name", { name: undefined }, "name"],
    ["an unknown key", { nome: "x" }, "nome"],
  ])("rejects %s with a field error", async (_case, override, field) => {
    const client = await newClient();
    await expect(createWorkstream({ clientId: client.id, name: "Frente", ...override })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { [field]: expect.any(String) },
    });
  });
});

describe("reading workstreams", () => {
  it("lists the fronts of one client in position order", async () => {
    const a = await newClient();
    const b = await newClient();
    const second = await createWorkstream({ clientId: a.id, name: "B frente" });
    const first = await createWorkstream({ clientId: a.id, name: "A frente" });
    await createWorkstream({ clientId: b.id, name: "Outro cliente" });

    // Position order, not name order: B was created first
    expect((await listWorkstreams(a.id)).map((front) => front.id)).toEqual([second.id, first.id]);
  });

  it("hides archived fronts unless asked for them", async () => {
    const client = await newClient();
    const active = await createWorkstream({ clientId: client.id, name: "Ativa" });
    const archived = await createWorkstream({ clientId: client.id, name: "Arquivada" });
    await updateWorkstream(archived.id, { archived: true });

    expect((await listWorkstreams(client.id)).map((front) => front.id)).toEqual([active.id]);
    expect((await listWorkstreams(client.id, { includeArchived: true })).map((front) => front.id).sort()).toEqual(
      [active.id, archived.id].sort(),
    );
  });

  it("finds a front by id and reports the rest", async () => {
    const client = await newClient();
    const front = await createWorkstream({ clientId: client.id, name: "Varejo" });
    await expect(getWorkstream(front.id)).resolves.toEqual(front);
    await expect(getWorkstream(randomUUID())).rejects.toMatchObject({ code: "not_found" });
    await expect(getWorkstream("x")).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { id: expect.any(String) },
    });
    await expect(listWorkstreams("x")).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("updateWorkstream", () => {
  it("renames a front", async () => {
    const client = await newClient();
    const front = await createWorkstream({ clientId: client.id, name: "Antiga" });
    await expect(updateWorkstream(front.id, { name: "  Nova  " })).resolves.toMatchObject({ name: "Nova" });
  });

  it("archives once, keeps the first archivedAt, and unarchives", async () => {
    const client = await newClient();
    const front = await createWorkstream({ clientId: client.id, name: "Varejo" });
    const archived = await updateWorkstream(front.id, { archived: true });
    expect(archived.archivedAt).toBeInstanceOf(Date);
    const again = await updateWorkstream(front.id, { archived: true });
    expect(again.archivedAt).toEqual(archived.archivedAt);
    await expect(updateWorkstream(front.id, { archived: false })).resolves.toMatchObject({ archivedAt: null });
  });

  it("keeps the front on tasks that already use it when it is archived", async () => {
    const client = await newClient();
    const front = await createWorkstream({ clientId: client.id, name: "Varejo" });
    const task = await createTask({ clientId: client.id, title: "Na frente", workstreamId: front.id });
    await updateWorkstream(front.id, { archived: true });
    await expect(getTask(task.id)).resolves.toMatchObject({ workstreamId: front.id });
  });

  it("rejects an archived front on new tasks", async () => {
    const client = await newClient();
    const front = await createWorkstream({ clientId: client.id, name: "Varejo" });
    await updateWorkstream(front.id, { archived: true });
    await expect(createTask({ clientId: client.id, title: "Tarefa", workstreamId: front.id })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { workstreamId: expect.any(String) },
    });
  });

  it("rejects a rename to a name another active front of the client uses", async () => {
    const client = await newClient();
    const taken = await createWorkstream({ clientId: client.id, name: "Varejo" });
    const other = await createWorkstream({ clientId: client.id, name: "Atacado" });
    await expect(updateWorkstream(other.id, { name: taken.name })).rejects.toMatchObject({
      code: "conflict",
      fieldErrors: { name: expect.any(String) },
    });
  });

  it("returns the front unchanged for an empty update", async () => {
    const client = await newClient();
    const front = await createWorkstream({ clientId: client.id, name: "Varejo" });
    await expect(updateWorkstream(front.id, {})).resolves.toEqual(front);
  });

  it("reports a missing id as not_found", async () => {
    await expect(updateWorkstream(randomUUID(), { name: "Nova" })).rejects.toMatchObject({ code: "not_found" });
  });
});
