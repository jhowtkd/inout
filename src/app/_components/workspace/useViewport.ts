"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { useMediaQuery } from "@astryxdesign/core/hooks";

// Responsive contract of the work area:
//   >= 1280  SideNav | content | Companion LayoutPanel (prototype)
//   <  1280  Companion leaves the layout and opens in a BottomSheet from the header button, so intermediate
//            widths keep the task list readable; the stored desktop preference is not touched by this
//   <  768   SideNav becomes AppShell's mobile drawer (mobileNav breakpoint "md"), form dialogs rise as BottomSheets
// useMediaQuery is false on the server and on the first client render, so the wide layout renders first.
export const COMPACT_QUERY = "(max-width: 1279px)";

export function useIsCompact(): boolean {
  return useMediaQuery(COMPACT_QUERY);
}

export function useIsPhone(): boolean {
  return useMediaQuery("(max-width: 767px)");
}

/**
 * Live width of the element the ref is attached to, or null before the first measure
 * (server, first render, environments without ResizeObserver): callers treat null as
 * "wide", so the desktop rendering stays the default and matches the server markup.
 * Panels can squeeze the content far below the viewport width, so tables that only
 * switch on the phone breakpoint overflow there; the container width is what matters.
 */
export function useElementWidth<T extends HTMLElement>(): [RefObject<T | null>, number | null] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}
