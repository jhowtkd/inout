// Which client the quick create bar targets. On a client page the page client wins; otherwise the bar keeps
// the person's choice, or the first client shown while they never chose. The initial client is captured once,
// so a reorder of the list (another person renaming a client) never moves the target. When the current target
// disappears from the list (archived or deleted elsewhere), the selection goes blank instead of silently
// switching to another client, whichever path provided it: the chosen client, the initial client, or the page
// client. The bar clears any previous choice when it first notices the page client is gone, and the loss sticks:
// clearing the filter does not give the draft a destination back, so a lost destination only accepts creation
// again after an explicit choice.

/**
 * The next lost-destination flag. Once the open page names a client that left the list, the draft stays
 * without a destination even when the filter is cleared; only an explicit pick (which the resolver honors
 * through hasChosen) gives it one back.
 */
export function nextDestinationLost(wasLost: boolean, pageClientMissing: boolean): boolean {
  return wasLost || pageClientMissing;
}

export function resolveQuickCreateClient(args: {
  /** The client of the open page, when the selector is hidden. */
  pageClientId: string | null;
  /** Whether the draft lost its destination; sticky once the page client leaves the list. */
  destinationLost: boolean;
  /** The person's choice, null when they never chose. */
  chosenClientId: string | null;
  /** The first client shown in this bar, captured once; null when the bar never showed one. */
  initialClientId: string | null;
  /** The clients currently in the list, in display order. */
  availableClientIds: readonly string[];
  /** Whether the person already picked a client in this bar. */
  hasChosen: boolean;
}): string | null {
  if (args.pageClientId) return args.pageClientId;
  if (!args.hasChosen) {
    // The draft lost its destination: neither the initial client nor any other silently takes it, even after
    // the filter is cleared
    if (args.destinationLost) return null;
    if (!args.initialClientId) return null;
    return args.availableClientIds.includes(args.initialClientId) ? args.initialClientId : null;
  }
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
