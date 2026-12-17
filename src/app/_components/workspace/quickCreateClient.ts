// Destination of the quick create bar as an explicit state machine.
//
// A task may only be created for a client that is in the active list at send time and that the person saw
// and accepted for this draft: an explicit pick in the selector, or the automatic destination (the page
// client, or the initial client when there is no page client) that was already in effect before typing
// started and never left the list. While a draft exists (non-empty title), the destination is pinned: list
// updates, filter clears, page navigations and reorderings never retarget it. If the pinned destination
// leaves the list, the draft becomes "lost" (no destination) and only an explicit pick gives it one back,
// however many times that happens. Ending the draft (successful send or clearing the title) returns the
// bar to the automatic behaviour. Without a draft, the bar follows the page client or the initial client.
//
// The reducer is the only place that decides the destination. Every render syncs the latest list and page
// client in one atomic event, so the order in which address and list arrive cannot resurrect a lost draft:
// the loss is checked against the previous destination before any new page client is adopted, and a lost
// draft never adopts one.

export type QuickCreateDestinationKind = "auto" | "chosen" | "lost";

export interface QuickCreateState {
  kind: QuickCreateDestinationKind;
  /**
   * Effective destination; null when there is none (lost draft, or no automatic client available).
   * While a draft exists this also holds the previous page client: the destination it provided stays
   * pinned here, so checking it against the new list covers the case where the address already arrives
   * without a client in the same sync as the list update.
   */
  clientId: string | null;
  /** Whether a draft exists (non-empty title). */
  hasDraft: boolean;
  /** First client ever shown in this bar, captured once so a reorder never moves the automatic target. */
  initialClientId: string | null;
  /** Page client from the latest sync; null when the address names no listed client. */
  pageClientId: string | null;
  /** Slug from the address from the latest sync, kept even when that client left the list. */
  pageClientSlug: string | null;
  /** Active client ids from the latest sync, in display order. */
  availableClientIds: readonly string[];
}

export type QuickCreateEvent =
  | {
      type: "sync";
      availableClientIds: readonly string[];
      pageClientId: string | null;
      pageClientSlug: string | null;
    }
  | { type: "titleChanged"; title: string }
  | { type: "clientChosen"; clientId: string | null }
  | { type: "submitSucceeded" };

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function automaticClientId(
  pageClientId: string | null,
  pageClientSlug: string | null,
  initialClientId: string | null,
  availableClientIds: readonly string[],
): string | null {
  if (pageClientId !== null) return availableClientIds.includes(pageClientId) ? pageClientId : null;
  if (pageClientSlug !== null) return null;
  if (initialClientId !== null) return availableClientIds.includes(initialClientId) ? initialClientId : null;
  return null;
}

/** Initial state for the props the bar is first rendered with; no draft exists yet. */
export function createQuickCreateState(args: {
  availableClientIds: readonly string[];
  pageClientId: string | null;
  pageClientSlug: string | null;
}): QuickCreateState {
  const availableClientIds = [...args.availableClientIds];
  const initialClientId = availableClientIds[0] ?? null;
  return {
    kind: "auto",
    clientId: automaticClientId(args.pageClientId, args.pageClientSlug, initialClientId, availableClientIds),
    hasDraft: false,
    initialClientId,
    pageClientId: args.pageClientId,
    pageClientSlug: args.pageClientSlug,
    availableClientIds,
  };
}

/** The client a send would target right now; null blocks the send. */
export function quickCreateDestinationId(state: QuickCreateState): string | null {
  return state.kind === "lost" ? null : state.clientId;
}

export function quickCreateReducer(state: QuickCreateState, event: QuickCreateEvent): QuickCreateState {
  switch (event.type) {
    case "sync": {
      if (
        state.pageClientId === event.pageClientId &&
        state.pageClientSlug === event.pageClientSlug &&
        sameIds(state.availableClientIds, event.availableClientIds)
      ) {
        return state;
      }
      const availableClientIds = [...event.availableClientIds];
      const initialClientId = state.initialClientId ?? availableClientIds[0] ?? null;
      const base: QuickCreateState = {
        ...state,
        initialClientId,
        pageClientId: event.pageClientId,
        pageClientSlug: event.pageClientSlug,
        availableClientIds,
      };

      if (!state.hasDraft) {
        const pageChanged =
          event.pageClientId !== state.pageClientId || event.pageClientSlug !== state.pageClientSlug;
        if (event.pageClientId !== null) {
          return {
            ...base,
            kind: "auto",
            clientId: availableClientIds.includes(event.pageClientId) ? event.pageClientId : null,
          };
        }
        if (event.pageClientSlug !== null) {
          // Address names a client outside the list. A pick made on this same address stays when it is
          // still listed: only a fresh arrival at this address clears the selector.
          if (
            !pageChanged &&
            state.kind === "chosen" &&
            state.clientId !== null &&
            availableClientIds.includes(state.clientId)
          ) {
            return { ...base, kind: "chosen", clientId: state.clientId };
          }
          return { ...base, kind: "auto", clientId: null };
        }
        // Address names no client (home view).
        if (!pageChanged && state.kind === "chosen") {
          if (state.clientId !== null && availableClientIds.includes(state.clientId)) {
            return { ...base, kind: "chosen", clientId: state.clientId };
          }
          return { ...base, kind: "lost", clientId: null };
        }
        if (!pageChanged && state.kind === "lost") {
          return { ...base, kind: "lost", clientId: null };
        }
        return {
          ...base,
          kind: "auto",
          clientId: automaticClientId(null, null, initialClientId, availableClientIds),
        };
      }

      // A draft exists: the destination is pinned and only its loss changes it.
      if (state.kind === "lost") {
        return { ...base, kind: "lost", clientId: null };
      }
      if (state.clientId === null || !availableClientIds.includes(state.clientId)) {
        return { ...base, kind: "lost", clientId: null };
      }
      // The previous page client stays in clientId while it is the draft destination (see the state
      // field), so the check above already covers the address arriving without a client in the same
      // sync as the list update: no second copy of that client is kept.
      return { ...base, kind: state.kind, clientId: state.clientId };
    }
    case "titleChanged": {
      const hasDraft = event.title.length > 0;
      if (hasDraft === state.hasDraft) return state;
      if (hasDraft) {
        if (state.kind === "lost" || state.clientId === null || !state.availableClientIds.includes(state.clientId)) {
          return { ...state, hasDraft: true, kind: "lost", clientId: null };
        }
        return { ...state, hasDraft: true };
      }
      return {
        ...state,
        hasDraft: false,
        kind: "auto",
        clientId: automaticClientId(
          state.pageClientId,
          state.pageClientSlug,
          state.initialClientId,
          state.availableClientIds,
        ),
      };
    }
    case "clientChosen": {
      if (event.clientId === null) {
        if (state.kind === "lost" && state.clientId === null) return state;
        return { ...state, kind: "lost", clientId: null };
      }
      if (!state.availableClientIds.includes(event.clientId)) {
        if (state.kind === "lost" && state.clientId === null) return state;
        return { ...state, kind: "lost", clientId: null };
      }
      if (state.kind === "chosen" && state.clientId === event.clientId) return state;
      return { ...state, kind: "chosen", clientId: event.clientId };
    }
    case "submitSucceeded": {
      const clientId = automaticClientId(
        state.pageClientId,
        state.pageClientSlug,
        state.initialClientId,
        state.availableClientIds,
      );
      if (!state.hasDraft && state.kind === "auto" && state.clientId === clientId) return state;
      return { ...state, hasDraft: false, kind: "auto", clientId };
    }
  }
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
