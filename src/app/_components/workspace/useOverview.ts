"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Overview } from "@/assistant/overview";
import { COMPACT_QUERY } from "./useViewport";

type OverviewResponse = { overview: { answer: string; generatedAt: string } | null } | { error?: unknown };

export function useOverview(today: string, compact: boolean, sheetOpen: boolean, panelOpen = true) {
  const [snapshot, setSnapshot] = useState<Overview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const loadedToday = useRef<string | null>(null);

  const load = useCallback(async (refresh: boolean, day: string) => {
    if (!refresh && loadedToday.current === day) return;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const request = ++sequence.current;
    setBusy(true);
    setError(null);
    if (!refresh) setSnapshot(null);
    try {
      // A server action would queue task edits behind the model's response.
      const response = await fetch("/api/assistant/overview" + (refresh ? "?refresh=1" : ""), {
        method: "POST", cache: "no-store", signal: abort.signal,
      });
      if (!response.ok) {
        let message = "Não consegui carregar o resumo. Tente de novo.";
        try {
          const body = (await response.json()) as { error?: unknown };
          if (typeof body?.error === "string") message = body.error;
        } catch {
          if (abort.signal.aborted) return;
        }
        if (sequence.current !== request) return;
        setError(message);
        return;
      }
      const result = (await response.json()) as OverviewResponse;
      if (sequence.current !== request) return;
      if ("error" in result && typeof result.error === "string") {
        setError(result.error);
      } else {
        const overview = "overview" in result ? result.overview : null;
        loadedToday.current = day;
        setSnapshot(overview && { ...overview, generatedAt: new Date(overview.generatedAt) });
      }
    } catch {
      if (abort.signal.aborted || sequence.current !== request) return;
      setError("Não consegui carregar o resumo. Tente de novo.");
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
        void load(false, today);
      }, 0);
    }
    schedule();
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
      controller.current?.abort();
    };
  }, [compact, sheetOpen, panelOpen, today, load]);

  const refresh = useCallback(() => load(true, today), [load, today]);

  return { snapshot, busy, error, refresh };
}
