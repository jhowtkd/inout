import { describe, expect, it } from "vitest";
import { SEED, assignStatusPositions } from "@/db/seed-data";

describe("assignStatusPositions", () => {
  it("numbers each status group 0, 1, 2... in creation order", () => {
    expect(assignStatusPositions(["todo", "in_progress", "todo", "done", "todo"])).toEqual([0, 0, 1, 0, 2]);
    expect(assignStatusPositions([])).toEqual([]);
  });

  it("numbers the seed tasks per status group, not per client", () => {
    const statuses = SEED.flatMap((client) => client.tasks.map((task) => task.status));
    // Creation order: in_progress, todo, done, review, todo, todo, todo, in_progress
    expect(statuses).toEqual(["in_progress", "todo", "done", "review", "todo", "todo", "todo", "in_progress"]);
    // Per-client numbering would give [0,1,2, 0,1, 0,1,2]; per-status gives:
    expect(assignStatusPositions(statuses)).toEqual([0, 0, 0, 0, 1, 2, 3, 1]);
  });
});
