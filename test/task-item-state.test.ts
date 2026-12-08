import { describe, expect, it } from "vitest";
import { rowToggleDisabled } from "@/app/_components/workspace/taskItemState";

describe("rowToggleDisabled", () => {
  it("locks the row checkbox while the editor of that task is open", () => {
    // With the editor open, the status changes through its Status field and Salvar, which save the draft together
    expect(rowToggleDisabled(true)).toBe(true);
    expect(rowToggleDisabled(false)).toBe(false);
  });
});
