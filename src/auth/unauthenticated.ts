// The unauthenticated signal shared by the server (which throws/returns it) and the client (which
// recognizes it): deliberately free of server imports, so client components can use it.
export const UNAUTHENTICATED_MESSAGE = "Não autenticado. Entre de novo para continuar.";

/** Thrown by requireAuth(); server actions translate it into an unauthenticated result, never a throw. */
export class UnauthenticatedError extends Error {
  constructor() {
    super(UNAUTHENTICATED_MESSAGE);
    this.name = "UnauthenticatedError";
  }
}
