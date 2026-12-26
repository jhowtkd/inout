"use client";

import { createContext, use, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { useMediaQuery } from "@astryxdesign/core/hooks";

// Responsive contract of the work area (WorkspaceFrame):
//   >= 1280  menu | content | agent
//   <  1280  one column of at most 680 px and the dock; the conversation opens in a BottomSheet
//   <  768   form dialogs rise as BottomSheets
// useMediaQuery is false on the server and on the first client render, so the wide layout renders first. The frame
// itself comes in both shapes until then (useIsWindowRead), and frame.css shows the one of the window.
export const COMPACT_QUERY = "(max-width: 1279px)";

/** Says to a part of the frame which of the two shapes it is in: while both are there, the window does not. */
export const IsCompactShape = createContext<boolean | null>(null);

export function useIsCompact(): boolean {
  const isCompactWindow = useMediaQuery(COMPACT_QUERY);
  return use(IsCompactShape) ?? isCompactWindow;
}

const neverChanges = () => () => undefined;

/** False on the server and in the render that takes over its HTML; true from then on, and in any other render. */
export function useIsWindowRead(): boolean {
  return useSyncExternalStore(neverChanges, () => true, () => false);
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
