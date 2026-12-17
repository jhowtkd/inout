"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Overview } from "@/assistant/overview";
import { COMPACT_QUERY } from "./useViewport";

export function useOverview(today: string, compact: boolean, sheetOpen: boolean, panelOpen = true) {
  const [snapshot, setSnapshot] = useState<Overview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);

  const load = useCallback(async (refresh: boolean) => {
    const request = ++sequence.current;
    setBusy(true);
    setError(null);
    if (!refresh) setSnapshot(null);
    try {
      // A server action would queue task edits behind the model's response.
      const response = await fetch("/api/assistant/overview" + (refresh ? "?refresh=1" : ""), {
        method: "POST", cache: "no-store",
      });
      const result: { overview: { answer: string; generatedAt: string } | null } | { error: string } =
        await response.json();
      if (sequence.current !== request) return;
      if ("error" in result) setError(result.error);
      else setSnapshot(result.overview && { ...result.overview, generatedAt: new Date(result.overview.generatedAt) });
    } catch {
      if (sequence.current === request) setError("Não consegui carregar o resumo. Tente de novo.");
    } finally {
      if (sequence.current === request) setBusy(false);
    }
  }, []);

  useEffect(() => {
    // The first hydrated layout is wide even on a phone. Wait for a real opening.
    if (!panelOpen || (!sheetOpen && (compact || window.matchMedia(COMPACT_QUERY).matches))) return;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      timer = setTimeout(() => {
        if (document.hidden) {
          document.addEventListener("visibilitychange", schedule, { once: true });
          return;
        }
        void load(false);
      }, 0);
    }
    schedule();
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [compact, sheetOpen, panelOpen, today, load]);

  return { snapshot, busy, error, refresh: () => load(true) };
}
