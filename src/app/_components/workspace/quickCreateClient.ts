// Which client the quick create bar targets. On a client page the page client wins; otherwise the bar keeps
// the person's choice, or the first client while they never chose. When the chosen client disappears from the
// list (archived or deleted elsewhere), the selection goes blank instead of silently switching to another client.

export function resolveQuickCreateClient(args: {
  /** The client of the open page, when the selector is hidden. */
  pageClientId: string | null;
  /** The person's choice, null when they never chose. */
  chosenClientId: string | null;
  /** The clients currently in the list, in display order. */
  availableClientIds: readonly string[];
  /** Whether the person already picked a client in this bar. */
  hasChosen: boolean;
}): string | null {
  if (args.pageClientId) return args.pageClientId;
  if (!args.hasChosen) return args.availableClientIds[0] ?? null;
  if (args.chosenClientId && args.availableClientIds.includes(args.chosenClientId)) return args.chosenClientId;
  return null;
}

/**
 * The client field error that has no field to sit under: on a client page the selector is hidden, so a
 * "Cliente arquivado" failure surfaces as a general notice instead of an invisible inline error.
 */
export function hiddenClientErrorNotice(
  selectorVisible: boolean,
  fieldErrors: Record<string, string>,
): string | null {
  if (selectorVisible) return null;
  return fieldErrors.clientId ?? null;
}
