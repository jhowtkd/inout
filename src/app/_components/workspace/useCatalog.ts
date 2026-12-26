"use client";

import { useState } from "react";
import type { ActivityType, ClientSummary, Workstream } from "@/data/types";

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
