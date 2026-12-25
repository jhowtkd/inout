import type { AgentAlertListItem } from "@/data/types";
import { isFailure } from "./alertPhrases";

/**
 * What an alert is about, as a drawing: resolved, no spend, a reading that failed or anything else to check. Only the
 * failure takes the color of an error. The words beside it already say all of this, so it is hidden from screen readers.
 */
export function AlertMark({ alert }: { alert: AgentAlertListItem }) {
  const isResolved = alert.state === "resolved";
  const failed = !isResolved && isFailure(alert);
  return (
    <svg
      className="inout-alert-mark"
      data-failure={failed || undefined}
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {failed ? <path d="M12 4 2.8 20h18.4L12 4Z" /> : <circle cx="12" cy="12" r="9" />}
      {isResolved ? (
        <path d="m8 12.3 2.7 2.7L16 9.6" />
      ) : failed ? (
        <path d="M12 10v4.5M12 17.2v.1" />
      ) : alert.kind === "no_spend_active" ? (
        <path d="M9.8 9v6M14.2 9v6" />
      ) : (
        <path d="M12 7.5v5.2M12 16.2v.1" />
      )}
    </svg>
  );
}
