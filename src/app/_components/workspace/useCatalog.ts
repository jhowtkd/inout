"use client";

import { useState } from "react";
import type { ActivityType, ClientSummary, Person, Workstream } from "@/data/types";
import type { TaskPanelData } from "./TaskPanel";

interface Catalog {
  clients: ClientSummary[];
  activityTypes: ActivityType[];
  workstreams: Workstream[];
}

/**
 * The clients, types and fronts of the page or, while they cannot be read again (#167), the last ones that came: an empty
 * list would tell the draft of a new task that its client is gone.
 */
export function useCatalog(landed: Catalog, hasFailed: boolean): Catalog {
  const [last, setLast] = useState(landed);
  if (hasFailed) return last;
  if (
    last.clients !== landed.clients ||
    last.activityTypes !== landed.activityTypes ||
    last.workstreams !== landed.workstreams
  ) {
    setLast(landed);
  }
  return landed;
}

/**
 * Who may be responsible for a task or, while they cannot be read again (#167), the last ones that came: the choice being
 * saved keeps its name. Never empty once read, because whoever is signed in is one of them.
 */
export function usePeople(landed: Person[]): Person[] {
  const [last, setLast] = useState(landed);
  if (landed.length === 0) return last;
  if (last !== landed) setLast(landed);
  return landed;
}

/**
 * The open task or, while it cannot be read again (#167), the last one that came: its editor stays on the screen, with
 * whatever is being typed, saved or in conflict (#174). `hasFailed` still says that the page could not read it.
 */
export function useOpenTask(landed: TaskPanelData | null): TaskPanelData | null {
  const [last, setLast] = useState(landed);
  if (landed?.hasFailed) {
    // What the agent said was about the task as it was.
    return last?.task && last.code === landed.code ? { ...last, notice: null, hasFailed: true } : landed;
  }
  if (last !== landed) setLast(landed);
  return landed;
}
