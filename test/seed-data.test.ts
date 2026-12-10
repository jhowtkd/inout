import { describe, expect, it } from "vitest";
import { SEED, assignStatusPositions, type SeedStatus, type SeedTask } from "@/db/seed-data";

describe("assignStatusPositions", () => {
  it("numbers each status group 0, 1, 2... in creation order", () => {
    expect(assignStatusPositions(["todo", "in_progress", "todo", "done", "todo"])).toEqual([0, 0, 1, 0, 2]);
    expect(assignStatusPositions([])).toEqual([]);
  });

  it("numbers the seed tasks per status group, not per client", () => {
    const flatten = (tasks: SeedTask[]): SeedStatus[] =>
      tasks.flatMap((task) => [task.status, ...flatten(task.children ?? [])]);
    const statuses = SEED.flatMap((client) => flatten(client.tasks));
    // Creation order, parents before children: the umbrella campaign first, then its deliveries and steps
    expect(statuses).toEqual([
      "not_started",
      "in_progress",
      "client_review",
      "internal_review",
      "todo",
      "not_started",
      "awaiting_client",
      "briefing",
      "done",
      "internal_review",
      "todo",
      "not_started",
      "in_progress",
      "client_review",
      "briefing",
    ]);
    expect(assignStatusPositions(statuses)).toEqual([0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 2, 1, 1, 1]);
  });
});
