"use client";

import { createContext, useCallback, useState } from "react";
import type { WorkspaceFilter } from "@/app/workspace-filter";
import type { WorkspaceTask } from "@/data/types";

/** The task itself matched the list search (the server only says so while a search is on). */
export function isSearchMatch(task: WorkspaceTask): boolean {
  return "isSearchMatch" in task && task.isSearchMatch === true;
}

/** Something below the task matched: the path to it has to be open. */
export function hasSearchMatchBelow(task: WorkspaceTask): boolean {
  return task.children.some((child) => isSearchMatch(child) || hasSearchMatchBelow(child));
}

/**
 * Matched tasks under one list row, with the date of the save that matched. The editors load their own copy of
 * the children, without the search mark, so the child rows ask here and only mark a copy of that same save.
 */
export const SearchMatchContext = createContext<ReadonlyMap<string, number>>(new Map());

export function searchMatchesBelow(task: WorkspaceTask, matches = new Map<string, number>()) {
  for (const child of task.children) {
    if (isSearchMatch(child)) matches.set(child.id, child.updatedAt.getTime());
    searchMatchesBelow(child, matches);
  }
  return matches;
}

type Choices = Readonly<Record<string, boolean>>;

interface ExpansionState {
  /** Client, status and front: a change there drops the group choices, as before. */
  browseScope: string;
  /** Choices made outside a search; a search never writes here, so clearing it brings them back. */
  groups: Choices;
  rows: Choices;
  /** Choices made during one search, dropped as soon as anything in the filter changes. */
  searchScope: string;
  searchGroups: Choices;
  searchRows: Choices;
}

/**
 * Which groups and child lists of the task list are open. While searching, everything that leads to a result
 * starts open. Owned above the lists when they can be unmounted (a search with no result at all).
 */
export function useListExpansion(filter: WorkspaceFilter | undefined, selectedClientId: string | null | undefined) {
  const browseScope = JSON.stringify([selectedClientId ?? null, filter?.status ?? null, filter?.workstreamId ?? null]);
  const searchScope = filter?.search ? JSON.stringify([browseScope, filter.search]) : "";
  const searching = searchScope !== "";
  const [state, setState] = useState<ExpansionState>(() => ({
    browseScope,
    groups: {},
    rows: {},
    searchScope,
    searchGroups: {},
    searchRows: {},
  }));

  if (state.browseScope !== browseScope || state.searchScope !== searchScope) {
    setState({
      browseScope,
      groups: state.browseScope === browseScope ? state.groups : {},
      rows: state.rows,
      searchScope,
      searchGroups: {},
      searchRows: {},
    });
  }

  const setGroupOpen = useCallback(
    (group: string, open: boolean) => {
      const key = searching ? "searchGroups" : "groups";
      setState((current) => ({ ...current, [key]: { ...current[key], [group]: open } }));
    },
    [searching],
  );
  const setRowOpen = useCallback(
    (taskId: string, open: boolean) => {
      const key = searching ? "searchRows" : "rows";
      setState((current) => ({ ...current, [key]: { ...current[key], [taskId]: open } }));
    },
    [searching],
  );

  return {
    isGroupOpen: (group: string, openByDefault: boolean): boolean =>
      searching ? (state.searchGroups[group] ?? true) : (state.groups[group] ?? openByDefault),
    setGroupOpen,
    isRowOpen: (task: WorkspaceTask): boolean =>
      searching
        ? (state.searchRows[task.id] ?? (hasSearchMatchBelow(task) || (state.rows[task.id] ?? false)))
        : (state.rows[task.id] ?? false),
    setRowOpen,
  };
}

export type ListExpansion = ReturnType<typeof useListExpansion>;
