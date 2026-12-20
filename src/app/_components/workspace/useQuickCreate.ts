"use client";

import { useLayoutEffect, useRef, useState } from "react";
import {
  createQuickCreateState,
  quickCreateReducer,
  type QuickCreateEvent,
} from "./quickCreateClient";
import type { ClientSummary } from "@/data/types";

/**
 * Screen state of the quick create bar, kept in memory only. The workspace holds it so drafts, a send on
 * the way and its field errors outlive the bar, which leaves the screen on "Hoje", "Alertas" and the other
 * views.
 */
export function useQuickCreate({
  clients,
  selectedClient,
  pageClientSlug,
}: {
  clients: ClientSummary[];
  selectedClient: ClientSummary | null;
  /** The client slug from the address, even when that client is no longer listed. */
  pageClientSlug: string | null;
}) {
  const inputs = {
    availableClientIds: clients.map((client) => client.id),
    pageClientId: selectedClient?.id ?? null,
    pageClientSlug,
  };
  const [state, setState] = useState(() => createQuickCreateState(inputs));

  // Latest list and page client arrive as one sync, so the reducer checks the loss against the previous
  // destination before adopting anything new; adjusting state during render keeps the committed bar on
  // the synced destination.
  const synced = quickCreateReducer(state, { type: "sync", ...inputs });
  if (synced !== state) {
    setState(synced);
  }

  // For a server answer, which arrives long after the render that sent it: the state as it is by then,
  // and the draft on screen (null while the form is not).
  const latestRef = useRef(synced);
  useLayoutEffect(() => {
    latestRef.current = synced;
  });
  const shownKeyRef = useRef<string | null>(null);

  return {
    state: synced,
    dispatch: (event: QuickCreateEvent) => setState((current) => quickCreateReducer(current, event)),
    latestRef,
    shownKeyRef,
  };
}

export type QuickCreate = ReturnType<typeof useQuickCreate>;
