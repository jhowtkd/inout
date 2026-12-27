import { Icon } from "@astryxdesign/core/Icon";
import { ChevronRightIcon } from "./FrameMarks";

/** Subtle cue that a secondary row in a priority list is clickable. */
export function RowOpenHint() {
  return <Icon className="inout-row-open" icon={ChevronRightIcon} color="secondary" size="sm" />;
}
