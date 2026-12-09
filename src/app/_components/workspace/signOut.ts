import type { ActionResult } from "@/app/action-result";
import { UNAUTHENTICATED_MESSAGE } from "@/auth/unauthenticated";

/**
 * Whether the sign-out button may show the login screen after a logout attempt: only when the server really
 * signed out, or when it confirms there is no session left. Any other failure keeps the user where they are
 * with the error shown, so a still-valid session is never mistaken for a signed-out one.
 */
export function shouldShowLoginAfterLogout(result: ActionResult<null>): boolean {
  return result.ok || result.error === UNAUTHENTICATED_MESSAGE;
}

/**
 * Runs the sign-out click: warns on every failure and shows the login screen only once the session
 * is really gone (or confirmed gone). The button passes its three effects in and decides nothing
 * itself, so it cannot drift back to ignoring the server answer.
 */
export async function handleSignOutClick({
  signOut,
  showLogin,
  notifyError,
}: {
  /** Runs the logout request; resolves with the server's answer. */
  signOut: () => Promise<ActionResult<null>>;
  /** Shows the login screen once the session is really gone. */
  showLogin: () => void;
  /** Warns about a failure. */
  notifyError: (message: string) => void;
}): Promise<void> {
  let result: ActionResult<null>;
  try {
    result = await signOut();
  } catch {
    result = { ok: false, error: "Não foi possível falar com o servidor. Tente de novo.", fieldErrors: {} };
  }
  if (!result.ok) notifyError(result.error);
  if (shouldShowLoginAfterLogout(result)) showLogin();
}
