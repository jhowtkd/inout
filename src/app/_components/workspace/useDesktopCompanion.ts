"use client";

import { useSyncExternalStore } from "react";

export const DESKTOP_COMPANION_WIDTH = 408;
export const DESKTOP_COMPANION_STORAGE_KEY = "inout:desktop-companion-open";

const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

function getSnapshot(): boolean {
  try {
    return window.localStorage.getItem(DESKTOP_COMPANION_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

function getServerSnapshot(): boolean {
  return true;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === DESKTOP_COMPANION_STORAGE_KEY) {
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Updates whether the desktop Companion panel is open and persists the preference in localStorage.
 */
export function setDesktopCompanionOpen(isOpen: boolean): void {
  try {
    window.localStorage.setItem(DESKTOP_COMPANION_STORAGE_KEY, isOpen ? "1" : "0");
  } catch {
    /* ignore storage errors */
  }
  notify();
}

/**
 * Synchronizes the desktop Companion panel open state with localStorage without hydration mismatches.
 */
export function useDesktopCompanionOpen(): [boolean, (isOpen: boolean) => void] {
  const isOpen = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return [isOpen, setDesktopCompanionOpen];
}
