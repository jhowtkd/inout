// The search field is the source of truth for what the person typed; the URL is the source of truth for the
// applied filter. Our own debounced navigations land late, so a landing must never overwrite text typed after
// it left. Only a change that came from outside (clearing the filters, browser back/forward) syncs the field
// from the URL.

export interface SearchSyncState {
  /** The last search from the URL this component accounted for. */
  syncedSearch: string;
  /** Searches our own navigations sent that have not landed in the URL yet, oldest first. */
  submitted: readonly string[];
}

export function initialSearchSync(search: string): SearchSyncState {
  return { syncedSearch: search, submitted: [] };
}

/** Records a search at the moment our own debounced navigation sends it to the URL. */
export function markSearchSubmitted(state: SearchSyncState, search: string): SearchSyncState {
  if (state.submitted.includes(search)) return state;
  return { ...state, submitted: [...state.submitted, search] };
}

export interface SearchSyncResult {
  state: SearchSyncState;
  /** New field text when the URL change came from outside; null when the field keeps what was typed. */
  fieldText: string | null;
}

/** Reconciles a new search from the URL with the text the person already typed after it. */
export function resolveSearchSync(state: SearchSyncState, filterSearch: string): SearchSyncResult {
  if (filterSearch === state.syncedSearch) return { state, fieldText: null };
  const landed = state.submitted.indexOf(filterSearch);
  if (landed >= 0) {
    // Our own navigation landing, possibly late and possibly skipping an intermediate one: drop it and
    // everything it superseded, and keep the typed text (the debounce resends it when it still differs)
    return {
      state: { syncedSearch: filterSearch, submitted: state.submitted.slice(landed + 1) },
      fieldText: null,
    };
  }
  // Clearing the filters or browser back/forward: the URL wins
  return { state: { syncedSearch: filterSearch, submitted: state.submitted }, fieldText: filterSearch };
}
