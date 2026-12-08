import { describe, expect, it } from "vitest";
import { openSubtaskRename, subtaskRenameChanged } from "@/app/_components/workspace/subtaskRename";

describe("subtask rename", () => {
  it("opens the field with the label the row shows right then", () => {
    // Another person renamed the subtask to "Novo nome" before this opening: the field shows the new label,
    // not a copy made when the row first appeared
    expect(openSubtaskRename("Novo nome")).toEqual({ base: "Novo nome", text: "Novo nome" });
  });

  it("sends nothing when the field was not changed since opening", () => {
    const draft = openSubtaskRename("Nome atual");
    expect(subtaskRenameChanged(draft)).toBe(false);
    // Added spaces alone are not a change either: Enter just closes the field
    expect(subtaskRenameChanged({ ...draft, text: "  Nome atual  " })).toBe(false);
  });

  it("sends when the text differs from the opening value", () => {
    const draft = openSubtaskRename("Nome atual");
    expect(subtaskRenameChanged({ ...draft, text: "Nome novo" })).toBe(true);
    expect(subtaskRenameChanged({ ...draft, text: "nome atual" })).toBe(true);
    expect(subtaskRenameChanged({ ...draft, text: "" })).toBe(true);
  });
});
