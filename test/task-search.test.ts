import { afterAll, afterEach, describe, expect, it } from "vitest";
import { closeSharedDb } from "@/db/client";
import {
  PALETTE_TASK_LIMIT,
  createClient,
  searchTasksForPalette,
  updateClient,
} from "@/data";
import { createFixtures, insertTaskRow } from "./fixtures";

const fx = createFixtures();

afterEach(async () => {
  await fx.cleanup();
});
afterAll(() => closeSharedDb());

async function newClient(label = "Cliente") {
  return createClient({ name: fx.name(label), slug: fx.slug() });
}

describe("searchTasksForPalette", () => {
  it("finds tasks by code and title, including child tasks the list search does not see", async () => {
    const client = await newClient();
    const parent = await insertTaskRow({ clientId: client.id, title: `Campanha ${fx.run}` });
    const child = await insertTaskRow({
      clientId: client.id,
      parentId: parent.id,
      title: `Criativo filho ${fx.run}`,
      status: "in_progress",
    });

    const byChildTitle = await searchTasksForPalette(`criativo filho ${fx.run}`);
    expect(byChildTitle).toMatchObject([
      {
        id: child.id,
        code: child.code,
        title: `Criativo filho ${fx.run}`,
        clientName: client.name,
        status: "in_progress",
      },
    ]);

    const byCode = await searchTasksForPalette(` ${child.code.toLowerCase()} `);
    expect(byCode[0]).toMatchObject({ id: child.id, code: child.code });

    const byParentTitle = await searchTasksForPalette(`campanha ${fx.run}`);
    expect(byParentTitle.map((task) => task.id)).toEqual([parent.id]);
  });

  it("returns at most 8 results and puts prefix title matches before inner matches", async () => {
    const client = await newClient();
    const inside = await insertTaskRow({ clientId: client.id, title: `Outro marcador-${fx.run}` });
    for (let index = 0; index < 10; index += 1) {
      await insertTaskRow({ clientId: client.id, title: `marcador-${fx.run} ${index}` });
    }

    const results = await searchTasksForPalette(`marcador-${fx.run}`);
    expect(results).toHaveLength(PALETTE_TASK_LIMIT);
    expect(results.some((task) => task.id === inside.id)).toBe(false);
    for (const result of results) expect(result.title.startsWith(`marcador-${fx.run}`)).toBe(true);
  });

  it("ignores accents and upper case in the query", async () => {
    const client = await newClient();
    const task = await insertTaskRow({ clientId: client.id, title: `Relatório quinzenal ${fx.run}` });
    const results = await searchTasksForPalette(`RELATORIO QUINZENAL ${fx.run.toUpperCase()}`);
    expect(results.map((result) => result.code)).toEqual([task.code]);
  });

  it("keeps the list visibility: tasks of archived clients stay out", async () => {
    const archived = await newClient("Arquivado");
    await insertTaskRow({ clientId: archived.id, title: `Paleta oculta ${fx.run}` });
    await updateClient(archived.id, { archived: true });
    await expect(searchTasksForPalette(`Paleta oculta ${fx.run}`)).resolves.toEqual([]);
  });

  it("returns no tasks for an empty query and validates untrusted input", async () => {
    await expect(searchTasksForPalette("")).resolves.toEqual([]);
    await expect(searchTasksForPalette("   ")).resolves.toEqual([]);
    await expect(searchTasksForPalette(42)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(searchTasksForPalette("x".repeat(201))).rejects.toMatchObject({ code: "invalid_input" });
  });
});
