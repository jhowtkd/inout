export type DataErrorCode = "invalid_input" | "not_found" | "conflict" | "forbidden";

/**
 * The only error the data layer throws on purpose. Messages are in Portuguese because the interface shows them;
 * fieldErrors maps an input field to its message for inline form feedback.
 */
export class DataError extends Error {
  readonly code: DataErrorCode;
  readonly fieldErrors: Readonly<Record<string, string>>;

  constructor(code: DataErrorCode, message: string, fieldErrors: Record<string, string> = {}) {
    super(message);
    this.name = "DataError";
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export function isDataError(error: unknown): error is DataError {
  return error instanceof DataError;
}

/** Postgres error code of a failed query; drizzle wraps the pg error in `cause`. */
export function pgErrorCode(error: unknown): { code?: string; constraint?: string } {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current && typeof current === "object"; depth += 1) {
    const candidate = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof candidate.code === "string" && /^[0-9A-Z]{5}$/.test(candidate.code)) {
      return {
        code: candidate.code,
        constraint: typeof candidate.constraint === "string" ? candidate.constraint : undefined,
      };
    }
    current = candidate.cause;
  }
  return {};
}
