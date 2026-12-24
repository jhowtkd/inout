import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  ACTIVITY_AREAS,
  CLIENT_CHANNELS,
  CLIENT_HEALTH_STATUSES,
  TASK_EVENT_ACTORS,
  TASK_EVENT_KINDS,
  TASK_PRIORITIES,
  TASK_SOURCES,
  TASK_STATUSES,
  USER_ROLES,
} from "@/data/enums";

describe("shared enum lists", () => {
  it("exports the canonical client, task and catalogue values", () => {
    expect(CLIENT_CHANNELS).toEqual(["meta_ads", "google_ads", "both", "other"]);
    expect(CLIENT_HEALTH_STATUSES).toEqual(["ok", "warning", "critical"]);
    expect(TASK_STATUSES).toEqual([
      "not_started",
      "briefing",
      "todo",
      "in_progress",
      "internal_review",
      "client_review",
      "awaiting_client",
      "done",
    ]);
    expect(TASK_PRIORITIES).toEqual(["low", "normal", "high", "urgent"]);
    expect(TASK_SOURCES).toEqual(["manual", "agent"]);
    expect(USER_ROLES).toEqual(["admin", "manager", "member"]);
    expect(ACTIVITY_AREAS).toEqual(["service", "creative", "traffic", "automation", "management"]);
    expect(TASK_EVENT_ACTORS).toEqual(["user", "system", "agent"]);
    expect(TASK_EVENT_KINDS).toEqual([
      "created",
      "status_changed",
      "assignee_changed",
      "due_changed",
      "moved",
      "field_changed",
      "archived",
      "status_reverted",
      "client_chased",
      "client_chase_reverted",
    ]);
  });

  it("keeps the interface-shared modules free of runtime database imports", async () => {
    // The interface imports the lists through src/data/types.ts; a runtime import of the database there (or in
    // the lists module) would bundle the Drizzle table definitions into the page JavaScript. Type-only imports
    // are erased at compile time and stay allowed.
    for (const file of ["src/data/enums.ts", "src/data/types.ts", "src/data/transitions.ts"]) {
      const source = await readFile(file, "utf8");
      const runtimeDbImports = source
        .split("\n")
        .filter((line) => !line.trimStart().startsWith("import type") && !line.trimStart().startsWith("//"))
        .filter((line) => /\bfrom\s+["'](.*\/db\/|@\/db\/)/.test(line));
      expect(runtimeDbImports, `${file} must not import the database at runtime`).toEqual([]);
    }
  });
});
