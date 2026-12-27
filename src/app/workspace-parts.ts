import { pgErrorCode } from "@/data";

/** What the page reads apart from the rest, so that a failure stays in its own place on the screen (#167). */
export type WorkspacePart =
  /** Clients, activity types and fronts: what creating and editing a task takes. */
  | "catalog"
  | "tasks"
  /** How many open tasks there are, for the line under the title of the list by stage. */
  | "summary"
  | "task"
  /** The alert behind the open task. */
  | "taskAlert"
  /** Who may be responsible for the open task. */
  | "people"
  | "today"
  /** The alert the agent talks about in "Hoje". */
  | "todayNotice"
  | "clients"
  | "client"
  | "topics"
  | "topicChases"
  | "taskChase"
  /** The open alerts. */
  | "alerts"
  | "resolvedAlerts"
  /** The last round, the last request for one and the last sync. */
  | "agent"
  /** Accounts, spend and budgets of the month. */
  | "director"
  /** Late work by age, holder and client. */
  | "overdue"
  /** The conversation with the agent and what is left of the quota. */
  | "assistant"
  /** The catalogue of the settings screen, archived types included. */
  | "activityTypes";

/**
 * What the server log gets: the part and the Postgres code or, without one, the kind of error and where it came from.
 * Never the message, which carries the query parameters (names, titles, searches).
 */
function logFailure(part: WorkspacePart, error: unknown): void {
  const { code } = pgErrorCode(error);
  if (code || !(error instanceof Error)) {
    console.error("page read failed:", part, code ?? "unknown");
    return;
  }
  const frames = (error.stack ?? "").split("\n").filter((line) => /^\s+at .*:\d+:\d+\)?$/.test(line));
  console.error("page read failed:", part, error.name, ["", ...frames.slice(0, 5)].join("\n"));
}

/** Reads the parts of a page. One that fails goes to the log and to `failed`, and comes back as null; the others go on. */
export function partReader() {
  const failed = new Set<WorkspacePart>();
  const read = async <T>(part: WorkspacePart, answer: Promise<T>): Promise<T | null> => {
    try {
      return await answer;
    } catch (error) {
      logFailure(part, error);
      failed.add(part);
      return null;
    }
  };
  return { read, failed };
}
