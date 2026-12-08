import { NextResponse, type NextRequest } from "next/server";
import { getAuthConfig } from "@/auth/config";
import { randomToken } from "@/auth/crypto";
import { buildAuthorizationUrl, encodeOAuthState } from "@/auth/google";
import { oauthCookieAttributes } from "@/auth/session";

// Starts the Google sign-in: keeps state, nonce and the PKCE verifier in a short-lived HttpOnly cookie and
// redirects to Google. The callback verifies all three before any session exists.
export async function GET(request: NextRequest) {
  const config = getAuthConfig();
  if (!config) return NextResponse.redirect(new URL("/login?error=config", request.url));

  const oauth = { state: randomToken(32), nonce: randomToken(32), codeVerifier: randomToken(64) };
  const response = NextResponse.redirect(buildAuthorizationUrl(config, oauth));
  response.cookies.set(config.oauthCookieName, encodeOAuthState(oauth), oauthCookieAttributes(config));
  return response;
}
