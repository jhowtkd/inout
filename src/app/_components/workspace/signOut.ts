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
