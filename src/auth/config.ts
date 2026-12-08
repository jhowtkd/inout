// Google sign-in configuration, read from the environment. Anything missing or malformed disables
// sign-in entirely: the app fails closed (nobody signs in) instead of guessing defaults.

export interface AuthConfig {
  clientId: string;
  clientSecret: string;
  /** Workspace domain allowed to sign in, lowercased for an exact comparison against the `hd` claim. */
  allowedDomain: string;
  /** APP_URL without a trailing slash. */
  appUrl: string;
  isHttps: boolean;
  /** Exactly ${APP_URL}/api/auth/google/callback: registered in Google Cloud, never changed. */
  callbackUrl: string;
  sessionCookieName: string;
  oauthCookieName: string;
}

const SESSION_COOKIE_BASE = "inout-session";
const OAUTH_COOKIE_BASE = "inout-oauth";

function readVariable(env: Record<string, string | undefined>, name: string): string | null {
  const value = env[name]?.trim();
  return value ? value : null;
}

export function getAuthConfig(env: Record<string, string | undefined> = process.env): AuthConfig | null {
  const clientId = readVariable(env, "GOOGLE_CLIENT_ID");
  const clientSecret = readVariable(env, "GOOGLE_CLIENT_SECRET");
  const allowedDomain = readVariable(env, "GOOGLE_ALLOWED_DOMAIN");
  const rawAppUrl = readVariable(env, "APP_URL");
  if (!clientId || !clientSecret || !allowedDomain || !rawAppUrl) return null;

  let appUrl: URL;
  try {
    appUrl = new URL(rawAppUrl);
  } catch {
    return null;
  }
  if (appUrl.protocol !== "http:" && appUrl.protocol !== "https:") return null;
  const normalizedAppUrl = `${appUrl.origin}${appUrl.pathname.replace(/\/+$/, "")}`;

  const isHttps = appUrl.protocol === "https:";
  return {
    clientId,
    clientSecret,
    allowedDomain: allowedDomain.toLowerCase(),
    appUrl: normalizedAppUrl,
    isHttps,
    callbackUrl: `${normalizedAppUrl}/api/auth/google/callback`,
    // __Host- cookies are locked to this host (no Domain allowed), Path=/ and Secure: the prefix is only
    // usable over https, so plain names are kept for http (local development)
    sessionCookieName: isHttps ? `__Host-${SESSION_COOKIE_BASE}` : SESSION_COOKIE_BASE,
    oauthCookieName: isHttps ? `__Host-${OAUTH_COOKIE_BASE}` : OAUTH_COOKIE_BASE,
  };
}
