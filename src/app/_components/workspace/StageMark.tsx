import { TASK_STATUSES, type TaskStatus } from "@/data/types";
import { STATUS_LABELS } from "./labels";

/**
 * The stage of a task as a circle filled by eighths, from the approved prototype: dashed before it starts, full with
 * a check when done. It says the name of the stage, so the drawing is never the only sign.
 */
export function StageMark({ status, isHighlighted = false }: { status: TaskStatus; isHighlighted?: boolean }) {
  const step = TASK_STATUSES.indexOf(status);
  const turn = 2 * Math.PI * 3;
  const name = STATUS_LABELS[status];
  return (
    <span className="inout-stage-wrap" title={name}>
    <svg
      className="inout-stage"
      data-highlighted={isHighlighted || undefined}
      width={20}
      height={20}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      role="img"
      aria-label={name}
    >
      {step === 0 ? (
        <circle cx="10" cy="10" r="8" strokeDasharray="3.1 3.18" />
      ) : status === "done" ? (
        <>
          <circle cx="10" cy="10" r="9" fill="currentColor" stroke="none" />
          <path d="m6.3 10.3 2.5 2.5 4.9-5.2" stroke="var(--color-background-surface)" />
        </>
      ) : (
        <>
          <circle cx="10" cy="10" r="8" />
          <circle
            cx="10"
            cy="10"
            r="3"
            strokeWidth={6}
            strokeDasharray={`${((turn * step) / 8).toFixed(2)} ${turn.toFixed(2)}`}
            transform="rotate(-90 10 10)"
          />
        </>
      )}
    </svg>
    </span>
  );
}
