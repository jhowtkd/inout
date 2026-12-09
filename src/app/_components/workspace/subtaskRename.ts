// The rename field of a subtask row: what it opens with and when "Salvar" sends anything. The row prop
// updates when another person renames the same subtask, so the field must open with the label the row shows
// right then, and an unchanged field must send nothing instead of writing a stale copy over their save.

/** A rename session: the label at opening (the comparison baseline) and the current field text. */
export interface SubtaskRenameDraft {
  base: string;
  text: string;
}

/** Opens the rename field filled with the label the row shows right now. */
export function openSubtaskRename(currentLabel: string): SubtaskRenameDraft {
  return { base: currentLabel, text: currentLabel };
}

/** Whether the draft differs from the opening value: unchanged text sends nothing. */
export function subtaskRenameChanged(draft: SubtaskRenameDraft): boolean {
  return draft.text.trim() !== draft.base;
}
