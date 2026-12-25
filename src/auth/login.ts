// The Google callback as a testable function: the route handler only builds the HTTP response around it.
// The token exchange is an injected dependency so tests replace the Google endpoint with a double; there is
// deliberately no environment variable for it, so production can never point anywhere but Google.

import { getAuthConfig, type AuthConfig } from "./config";
import { timingSafeEqualString } from "./crypto";
import { decodeOAuthState, exchangeCodeForTokens, validateIdToken } from "./google";
import type { LoginErrorCode } from "./login-errors";
import { loginClient, loginLimit, type LoginLimit } from "./login-limit";
import { createSession, deleteExpiredSessionsForUser } from "./session";
import { findOrCreateUserByGoogleLogin } from "./users";

export type ExchangeCode = (args: { config: AuthConfig; code: string; codeVerifier: string }) => Promise<string>;

async function defaultExchangeCode({ config, code, codeVerifier }: Parameters<ExchangeCode>[0]): Promise<string> {
  const { idToken } = await exchangeCodeForTokens({ config, code, codeVerifier });
  return idToken;
}

export type GoogleLoginResult =
  | { ok: true; sessionToken: string; expiresAt: Date }
  | { ok: false; code: LoginErrorCode };

export async function completeGoogleLogin({
  callbackUrl,
  oauthCookie,
  config = getAuthConfig(),
  exchangeCode = defaultExchangeCode,
  forwardedFor,
  limit = loginLimit,
  now,
}: {
  /** The full callback URL the user landed on, carrying Google's code and state. */
  callbackUrl: URL | string;
  /** The raw value of the OAuth cookie set by the login route. */
  oauthCookie: string | undefined;
  config?: AuthConfig | null;
  exchangeCode?: ExchangeCode;
  /** The X-Forwarded-For header of the callback; it only decides which address the attempt counts for. */
  forwardedFor?: string | null;
  limit?: LoginLimit;
  /** Fixed clock for tests; production reads the clock after the token exchange below. */
  now?: Date;
}): Promise<GoogleLoginResult> {
  if (!config) return { ok: false, code: "config" };
  const url = typeof callbackUrl === "string" ? new URL(callbackUrl) : callbackUrl;
  if (url.searchParams.get("error")) return { ok: false, code: "denied" };

  const stored = oauthCookie ? decodeOAuthState(oauthCookie) : null;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!stored || !code || !state || !timingSafeEqualString(state, stored.state)) {
    return { ok: false, code: "expired" };
  }

  // Taken before calling Google and given back once the code is accepted, so only failures add up and a whole
  // team behind one address signs in freely
  const giveBack = limit.reserve(loginClient(forwardedFor), (now ?? new Date()).getTime());
  if (!giveBack) return { ok: false, code: "limit" };

  let idToken: string;
  try {
    idToken = await exchangeCode({ config, code, codeVerifier: stored.codeVerifier });
    giveBack();
  } catch {
    return { ok: false, code: "failed" };
  }

  // The clock is read after the exchange: expiry is judged at validation time, not when the callback arrived
  const validatedAt = now ?? new Date();
  const validated = validateIdToken(idToken, { config, expectedNonce: stored.nonce, now: validatedAt });
  if (!validated.ok) return { ok: false, code: validated.code };

  try {
    const user = await findOrCreateUserByGoogleLogin(validated.profile, { allowedDomains: config.allowedDomains });
    await deleteExpiredSessionsForUser(user.id, validatedAt);
    const session = await createSession(user.id, validated.profile.hd, validatedAt);
    return { ok: true, sessionToken: session.token, expiresAt: session.expiresAt };
  } catch {
    // Only the operation: user rows and tokens never belong in the logs
    console.error("google sign-in failed while creating the session");
    return { ok: false, code: "failed" };
  }
}
