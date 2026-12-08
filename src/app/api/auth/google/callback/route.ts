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
  });
  if (!result.ok) {
    const failure = internalRedirect(`/login?error=${result.code}`);
    failure.cookies.set(config.oauthCookieName, "", expiredCookieAttributes(config));
    return failure;
  }

  const success = internalRedirect("/");
  success.cookies.set(config.sessionCookieName, result.sessionToken, sessionCookieAttributes(config, result.expiresAt));
  success.cookies.set(config.oauthCookieName, "", expiredCookieAttributes(config));
  return success;
}
