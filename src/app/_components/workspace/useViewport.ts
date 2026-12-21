"use client";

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
