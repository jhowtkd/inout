/** Status prop for an Astryx field from a server field error. */
export function errorStatus(message: string | undefined) {
  return message ? { type: "error" as const, message } : undefined;
}

/** The field errors without the one for a field the user just changed. */
export function withoutError(errors: Record<string, string>, field: string): Record<string, string> {
  if (!(field in errors)) return errors;
  const next = { ...errors };
  delete next[field];
  return next;
}
