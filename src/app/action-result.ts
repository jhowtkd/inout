/** What every server action returns: the interface never receives a thrown error from a mutation. */
export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; fieldErrors: Record<string, string> };
