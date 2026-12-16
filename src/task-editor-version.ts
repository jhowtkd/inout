import type { ActivityType } from "./data/types";

/** The saved editor state, independent of the order in which children were read. */
export function taskEditorVersion(
  updatedAt: Date,
  type: Pick<ActivityType, "isUmbrella" | "skipsInternalReview"> | null,
  archived: boolean,
  childIds: readonly string[],
): string {
  return JSON.stringify([
    updatedAt,
    type?.isUmbrella,
    type?.skipsInternalReview,
    archived,
    [...childIds].sort(),
  ]);
}
