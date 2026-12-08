// The done checkbox of a task row locks while that row's editor is open: flipping the status there would move
// the task to another group and reopen the editor, discarding the draft. Status changes go through the editor's
// Status field and Salvar instead, which save every edited field together.

/** Whether the row checkbox is disabled: locked while the editor of that task is open. */
export function rowToggleDisabled(isEditorOpen: boolean): boolean {
  return isEditorOpen;
}
