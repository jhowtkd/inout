// Navigations of client, status, front and search base on the last filter asked for, not on the last one
// that landed: a filter click or a debounced search sent while another navigation is still in flight must build
// on the newest request, or a late response overwrites it and the view ends on a stale filter. Only a URL change
// that matches no request (browser back/forward) adopts the URL.

import { normalizeSearch, type WorkspaceFilter } from "@/app/workspace-filter";
import type { TaskListSlice } from "@/data/types";

export interface FilterSyncState {
  /** The last filter from the URL this component accounted for. */
  syncedFilter: WorkspaceFilter;
  /** Filters our own navigations sent that have not landed in the URL yet, oldest first. */
  requested: readonly WorkspaceFilter[];
}

const sameSlice = (a: TaskListSlice = {}, b: TaskListSlice = {}) =>
  a.group === b.group && a.day === b.day && String(a.except ?? "") === String(b.except ?? "");

/** Whether two filters ask for the same view. */
export function sameWorkspaceFilter(a: WorkspaceFilter, b: WorkspaceFilter): boolean {
  return (
    a.clientSlug === b.clientSlug &&
    a.status === b.status &&
    a.workstreamId === b.workstreamId &&
    a.search === b.search &&
    a.taskCode === b.taskCode &&
    a.overdue === b.overdue &&
    Boolean(a.otherClients) === Boolean(b.otherClients) &&
    a.holder === b.holder &&
    sameSlice(a.behind, b.behind) &&
    a.origin === b.origin &&
    a.topicCode === b.topicCode &&
    a.group === b.group &&
    a.late === b.late &&
    Boolean(a.byStage) === Boolean(b.byStage)
  );
}

export function initialFilterSync(filter: WorkspaceFilter): FilterSyncState {
  return { syncedFilter: filter, requested: [] };
}

/** Records a filter at the moment our own navigation sends it to the URL. */
export function markFilterRequested(state: FilterSyncState, filter: WorkspaceFilter): FilterSyncState {
  const last = state.requested[state.requested.length - 1];
  if (last && sameWorkspaceFilter(last, filter)) return state;
  return { ...state, requested: [...state.requested, filter] };
}

/** The filter a navigation bases on: the last one asked for, or the landed one when nothing is in flight. */
export function navigationBase(state: FilterSyncState, landed: WorkspaceFilter): WorkspaceFilter {
  return state.requested.length > 0 ? state.requested[state.requested.length - 1] : landed;
}

/** Reconciles a landed filter: consumes our own landing (and whatever it superseded) or adopts an outside one. */
export function resolveFilterLanding(state: FilterSyncState, landed: WorkspaceFilter): FilterSyncState {
  if (sameWorkspaceFilter(landed, state.syncedFilter)) return state;
  const index = state.requested.findIndex((filter) => sameWorkspaceFilter(filter, landed));
  if (index >= 0) {
    return { syncedFilter: landed, requested: state.requested.slice(index + 1) };
  }
  return { syncedFilter: landed, requested: [] };
}

/** A filter click carries the current search text, so the click never drops what was typed. */
export function filterClickNavigation(
  base: WorkspaceFilter,
  patch: Partial<WorkspaceFilter>,
  searchText: string,
): WorkspaceFilter {
  return { ...base, ...patch, search: normalizeSearch(searchText) };
}

export interface FilterClickRequest {
  /** The navigation the click sends. */
  next: WorkspaceFilter;
  /** The search that navigation carries: record it as submitted, like the debounced send. */
  submittedSearch: string;
}

/**
 * A filter click sends its navigation and submits the search it carries. Recording the search matters because
 * the click response lands late: without it the landing looks like an outside change and rewrites text typed
 * after the click.
 */
export function filterClickRequest(
  base: WorkspaceFilter,
  patch: Partial<WorkspaceFilter>,
  searchText: string,
): FilterClickRequest {
  const next = filterClickNavigation(base, patch, searchText);
  return { next, submittedSearch: next.search };
}
