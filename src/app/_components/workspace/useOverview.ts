"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { overviewAction } from "@/app/assistant-actions";
import type { Overview } from "@/assistant/overview";
import { COMPACT_QUERY } from "./useViewport";

export function useOverview(today: string, compact: boolean, sheetOpen: boolean) {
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
      const result = await overviewAction(refresh);
      if (sequence.current !== request) return;
      if ("error" in result) setError(result.error);
      else setSnapshot(result.overview);
    } catch {
      if (sequence.current === request) setError("Não consegui carregar o resumo. Tente de novo.");
    } finally {
      if (sequence.current === request) setBusy(false);
    }
  }, []);

  useEffect(() => {
    // The first hydrated layout is wide even on a phone. Wait for a real opening.
    if (!sheetOpen && (compact || window.matchMedia(COMPACT_QUERY).matches)) return;
    const timer = setTimeout(() => void load(false), 0);
    return () => clearTimeout(timer);
  }, [compact, sheetOpen, today, load]);

  return { snapshot, busy, error, refresh: () => load(true) };
}
