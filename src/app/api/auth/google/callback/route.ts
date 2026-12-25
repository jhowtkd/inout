import { type NextRequest } from "next/server";
import { getAuthConfig } from "@/auth/config";
import { completeGoogleLogin } from "@/auth/login";
import { internalRedirect } from "@/auth/redirect";
import { expiredCookieAttributes, sessionCookieAttributes } from "@/auth/session";

// Ends the Google sign-in: validates the callback, creates the user and the session, and redirects home.
// Every failure lands on the login screen with a generic message and never creates a session.
export async function GET(request: NextRequest) {
  const config = getAuthConfig();
  if (!config) return internalRedirect("/login?error=config");

  const result = await completeGoogleLogin({
    callbackUrl: new URL(request.url),
    oauthCookie: request.cookies.get(config.oauthCookieName)?.value,
    config,
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
  if (!result.ok) {
    // The attempt cookie is left alone: a stale return must not kill the attempt in progress. It
    // expires on its own in ten minutes, a new start replaces it, and success still clears it below.
    return internalRedirect(`/login?error=${result.code}`);
  }

  const success = internalRedirect("/");
  success.cookies.set(config.sessionCookieName, result.sessionToken, sessionCookieAttributes(config, result.expiresAt));
  success.cookies.set(config.oauthCookieName, "", expiredCookieAttributes(config));
  return success;
}
