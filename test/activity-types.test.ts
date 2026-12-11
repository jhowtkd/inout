import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { closeSharedDb } from "@/db/client";
import {
  createActivityType,
  createClient,
  createTask,
  getActivityType,
  isDataError,
  listActivityTypes,
  reorderActivityTypes,
  updateActivityType,
} from "@/data";
import { createFixtures, restoreCatalogueOrder } from "./fixtures";

const fx = createFixtures();

afterEach(() => fx.cleanup());
afterAll(() => closeSharedDb());

function newType(name = fx.name("Tipo")) {
  return createActivityType({ name, area: "creative" });
}

describe("createActivityType", () => {
  it("creates an active type with the flags off", async () => {
    const type = await createActivityType({ name: `  ${fx.name("Tipo")}  `, area: "traffic" });
    expect(type).toMatchObject({
      name: type.name.trim(),
      area: "traffic",
      skipsInternalReview: false,
      isUmbrella: false,
      archivedAt: null,
    });
    expect(type.name).not.toMatch(/^\s|\s$/);
  });

  it("accepts both flags", async () => {
    const type = await createActivityType({
      name: fx.name("Tipo"),
      area: "service",
      skipsInternalReview: true,
      isUmbrella: true,
    });
    expect(type).toMatchObject({ skipsInternalReview: true, isUmbrella: true });
  });

  it("appends to the end of the order", async () => {
    const first = await newType();
    const second = await newType();
    expect(second.position).toBeGreaterThan(first.position);
  });

  it("rejects a duplicate name among the active types", async () => {
    const name = fx.name("Tipo");
    await createActivityType({ name, area: "creative" });
    await expect(createActivityType({ name, area: "traffic" })).rejects.toMatchObject({
      code: "conflict",
      fieldErrors: { name: expect.any(String) },
    });
  });

  it("reuses the name of an archived type", async () => {
    const name = fx.name("Tipo");
    const old = await createActivityType({ name, area: "creative" });
    await updateActivityType(old.id, { archived: true });
    await expect(createActivityType({ name, area: "traffic" })).resolves.toMatchObject({ name });
  });

  it.each([
    ["an empty name", { name: "  " }, "name"],
    ["a missing name", { name: undefined }, "name"],
    ["a missing area", { area: undefined }, "area"],
    ["an area outside the enum", { area: "finance" }, "area"],
    ["a non-boolean flag", { skipsInternalReview: "sim" }, "skipsInternalReview"],
    ["an unknown key", { nome: "x" }, "nome"],
  ])("rejects %s with a field error", async (_case, override, field) => {
    await expect(createActivityType({ name: fx.name("Tipo"), area: "creative", ...override })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { [field]: expect.any(String) },
    });
  });
});

describe("reading activity types", () => {
  it("lists the active types in position order, and the archived ones on request", async () => {
    const first = await newType();
    const second = await newType();
    await updateActivityType(second.id, { archived: true });

    const active = await listActivityTypes();
    expect(active.map((type) => type.id)).toContain(first.id);
    expect(active.map((type) => type.id)).not.toContain(second.id);
    const positions = active.map((type) => type.position);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);

    const all = await listActivityTypes({ includeArchived: true });
    expect(all.map((type) => type.id)).toContain(second.id);
  });

  it("finds a type by id and reports the rest", async () => {
    const type = await newType();
    await expect(getActivityType(type.id)).resolves.toEqual(type);
    await expect(getActivityType(randomUUID())).rejects.toMatchObject({ code: "not_found" });
    await expect(getActivityType("x")).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { id: expect.any(String) },
    });
  });

  it("ships the catalogue from the migration", async () => {
    const names = (await listActivityTypes()).map((type) => type.name);
    for (const expected of ["Briefing", "Design", "Copy", "Tráfego pago", "Tarefa Guarda-chuva", "Trackeamento"]) {
      expect(names).toContain(expected);
    }
  });
});

describe("updateActivityType", () => {
  it("renames, moves area and flips the flags", async () => {
    const type = await newType();
    const renamed = fx.name("Renomeado");
    const updated = await updateActivityType(type.id, {
      name: renamed,
      area: "automation",
      skipsInternalReview: true,
      isUmbrella: true,
    });
    expect(updated).toMatchObject({
      name: renamed,
      area: "automation",
      skipsInternalReview: true,
      isUmbrella: true,
    });
  });

  it("archives once, keeps the first archivedAt, and unarchives", async () => {
    const type = await newType();
    const archived = await updateActivityType(type.id, { archived: true });
    expect(archived.archivedAt).toBeInstanceOf(Date);
    const again = await updateActivityType(type.id, { archived: true });
    expect(again.archivedAt).toEqual(archived.archivedAt);
    await expect(updateActivityType(type.id, { archived: false })).resolves.toMatchObject({ archivedAt: null });
  });

  it("keeps the type on tasks that already use it when it is archived", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const type = await newType();
    const task = await createTask({ clientId: client.id, title: "Com tipo", activityTypeId: type.id });
    await updateActivityType(type.id, { archived: true });
    await expect(updateActivityType(type.id, { name: fx.name("Outro") })).resolves.toBeDefined();
    const reread = await getActivityType(type.id);
    expect(reread.archivedAt).toBeInstanceOf(Date);
    // The task keeps pointing at the archived type as history
    const { getTask } = await import("@/data");
    await expect(getTask(task.id)).resolves.toMatchObject({ activityTypeId: type.id });
  });

  it("rejects using an archived type on new tasks", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const type = await newType();
    await updateActivityType(type.id, { archived: true });
    await expect(createTask({ clientId: client.id, title: "Tarefa", activityTypeId: type.id })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { activityTypeId: expect.any(String) },
    });
  });

  it("rejects a rename to a name another active type uses", async () => {
    const taken = await newType();
    const other = await newType();
    await expect(updateActivityType(other.id, { name: taken.name })).rejects.toMatchObject({
      code: "conflict",
      fieldErrors: { name: expect.any(String) },
    });
  });

  it("returns the type unchanged for an empty update", async () => {
    const type = await newType();
    await expect(updateActivityType(type.id, {})).resolves.toEqual(type);
  });

  it("reports a missing id as not_found", async () => {
    await expect(updateActivityType(randomUUID(), { name: fx.name("Tipo") })).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("reorderActivityTypes", () => {
  it("renumbers every active type in the given order", async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const before = (await listActivityTypes()).map((type) => type.id);
      try {
        const reversed = [...before].reverse();
        const reordered = await reorderActivityTypes(reversed);
        expect(reordered.map((type) => type.id)).toEqual(reversed);
        expect(reordered.map((type) => type.position)).toEqual(before.map((_, index) => index));
        await restoreCatalogueOrder(before);
        return;
      } catch (error) {
        // A parallel suite changed the catalogue mid-flight; the rejection below covers wrong lists
        if (!isDataError(error)) throw error;
      }
    }
    throw new Error("reorder never saw a quiet catalogue");
  });

  it("rejects a partial, repeated or unknown list", async () => {
    const before = (await listActivityTypes()).map((type) => type.id);
    await expect(reorderActivityTypes(before.slice(1))).rejects.toMatchObject({ code: "invalid_input" });
    await expect(reorderActivityTypes([before[0]!, ...before])).rejects.toMatchObject({ code: "invalid_input" });
    await expect(reorderActivityTypes([...before.slice(1), randomUUID()])).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(reorderActivityTypes([])).rejects.toMatchObject({ code: "invalid_input" });
    // Nothing lost: every id is still listed (a parallel suite may have added its own meanwhile)
    const after = new Set((await listActivityTypes()).map((type) => type.id));
    for (const id of before) expect(after.has(id)).toBe(true);
  });
});
