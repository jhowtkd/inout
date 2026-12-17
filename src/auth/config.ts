// Google sign-in configuration, read from the environment. Anything missing or malformed disables
// sign-in entirely: the app fails closed (nobody signs in) instead of guessing defaults.

export interface AuthConfig {
  clientId: string;
  clientSecret: string;
  /**
   * Workspace domains allowed to sign in: lowercased, without repeats and never empty. Each one is compared
   * exactly (a subdomain, a suffix or a wildcard never matches), against the `hd` claim and against the
   * recorded domain of a session. One entry is the usual case; more only for a Workspace with several domains.
   */
  allowedDomains: readonly string[];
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

// One DNS name in its ASCII form: labels of letters, digits and inner hyphens, at least two of them. Wildcards
// (`*`), an `@`, a leading or trailing dot, spaces and any other character fail to match, so the list can only
// hold a name that Google may return in the `hd` claim, never a pattern.
const DOMAIN_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const DOMAIN_PATTERN = new RegExp(`^(?:${DOMAIN_LABEL}\\.)+${DOMAIN_LABEL}$`);
const DOMAIN_MAX_LENGTH = 253;

function isValidDomain(domain: string): boolean {
  if (domain.length > DOMAIN_MAX_LENGTH || !DOMAIN_PATTERN.test(domain)) return false;
  // A top-level label made only of digits is an IP address, not a Workspace domain
  return !/^\d+$/.test(domain.slice(domain.lastIndexOf(".") + 1));
}

/**
 * Reads GOOGLE_ALLOWED_DOMAIN: one domain, or an explicit comma-separated list of domains of the same
 * Workspace. Spaces around each entry and letter case are normalized and repeats are dropped. Returns null
 * (so sign-in stays off) for anything else: an empty value, an empty entry (`a.test,,b.test`, a trailing
 * comma), a wildcard (`*`, `*.a.test`), or an entry that is not a plain domain name.
 */
export function parseAllowedDomains(raw: string | null | undefined): readonly string[] | null {
  const value = raw?.trim();
  if (!value) return null;
  const domains: string[] = [];
  for (const entry of value.split(",")) {
    const domain = entry.trim().toLowerCase();
    if (!isValidDomain(domain)) return null;
    if (!domains.includes(domain)) domains.push(domain);
  }
  return domains;
}

export function getAuthConfig(env: Record<string, string | undefined> = process.env): AuthConfig | null {
  const clientId = readVariable(env, "GOOGLE_CLIENT_ID");
  const clientSecret = readVariable(env, "GOOGLE_CLIENT_SECRET");
  const allowedDomains = parseAllowedDomains(readVariable(env, "GOOGLE_ALLOWED_DOMAIN"));
  const rawAppUrl = readVariable(env, "APP_URL");
  if (!clientId || !clientSecret || !allowedDomains || !rawAppUrl) return null;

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
    allowedDomains,
    appUrl: normalizedAppUrl,
    isHttps,
    callbackUrl: `${normalizedAppUrl}/api/auth/google/callback`,
    // __Host- cookies are locked to this host (no Domain allowed), Path=/ and Secure: the prefix is only
    // usable over https, so plain names are kept for http (local development)
    sessionCookieName: isHttps ? `__Host-${SESSION_COOKIE_BASE}` : SESSION_COOKIE_BASE,
    oauthCookieName: isHttps ? `__Host-${OAUTH_COOKIE_BASE}` : OAUTH_COOKIE_BASE,
  };
}
