"use client";

import { useEffect, useState } from "react";
import { msUntilNextMidnight, todayKey } from "./dates";

/**
 * Today's day key, kept fresh while the tab stays open: rescheduled at every São Paulo midnight (an early
 * timer just reschedules the few milliseconds left) and recomputed when the tab comes back to the foreground.
 */
export function useToday(): string {
  const [today, setToday] = useState(() => todayKey());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      timer = setTimeout(() => {
        setToday(todayKey());
        schedule();
      }, msUntilNextMidnight(new Date()));
    };
    const refresh = () => {
      if (!document.hidden) setToday(todayKey());
    };
    schedule();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return today;
}
