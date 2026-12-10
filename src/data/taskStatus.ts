import type { TaskStatus } from "./types";

/**
 * Whether a task status counts as open (not finished). The only finished status today is `done`;
 * every current and future unfinished status is open. New code asks here instead of comparing
 * status names, so a status rename touches one place.
 */
export function isOpenStatus(status: TaskStatus): boolean {
  return status !== "done";
}
