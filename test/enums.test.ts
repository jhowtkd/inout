import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  CLIENT_CHANNELS,
  CLIENT_HEALTH_STATUSES,
  SUBTASK_SOURCES,
  TASK_PRIORITIES,
  TASK_STATUSES,
} from "@/data/enums";

describe("shared enum lists", () => {
  it("exports the canonical client, task and subtask values", () => {
    expect(CLIENT_CHANNELS).toEqual(["meta_ads", "google_ads", "both", "other"]);
    expect(CLIENT_HEALTH_STATUSES).toEqual(["ok", "warning", "critical"]);
    expect(TASK_STATUSES).toEqual(["todo", "in_progress", "review", "done"]);
    expect(TASK_PRIORITIES).toEqual(["low", "normal", "high", "urgent"]);
    expect(SUBTASK_SOURCES).toEqual(["manual", "agent"]);
  });

  it("keeps the interface-shared modules free of runtime database imports", async () => {
    // The interface imports the lists through src/data/types.ts; a runtime import of the database there (or in
    // the lists module) would bundle the Drizzle table definitions into the page JavaScript. Type-only imports
    // are erased at compile time and stay allowed.
    for (const file of ["src/data/enums.ts", "src/data/types.ts"]) {
      const source = await readFile(file, "utf8");
      const runtimeDbImports = source
        .split("\n")
        .filter((line) => !line.trimStart().startsWith("import type") && !line.trimStart().startsWith("//"))
        .filter((line) => /\bfrom\s+["'](.*\/db\/|@\/db\/)/.test(line));
      expect(runtimeDbImports, `${file} must not import the database at runtime`).toEqual([]);
    }
  });
});
