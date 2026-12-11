// Google OpenID Connect, server-side Authorization Code flow with PKCE. Endpoints follow Google's
// Discovery document (https://accounts.google.com/.well-known/openid-configuration).

import { pkceChallenge } from "./crypto";
import type { AuthConfig } from "./config";
import type { LoginErrorCode } from "./login-errors";

export const GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

/** Short-lived values kept in the HttpOnly OAuth cookie between the login redirect and the callback. */
export interface OAuthState {
  state: string;
  nonce: string;
  codeVerifier: string;
}

export function encodeOAuthState(oauth: OAuthState): string {
  return Buffer.from(JSON.stringify(oauth), "utf8").toString("base64url");
}

/** Decodes the OAuth cookie; anything malformed is rejected as an expired attempt, never trusted. */
export function decodeOAuthState(value: string): OAuthState | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    const { state, nonce, codeVerifier } = parsed as Record<string, unknown>;
    for (const field of [state, nonce, codeVerifier]) {
      if (typeof field !== "string" || field.length === 0 || field.length > 256) return null;
    }
    return { state: state as string, nonce: nonce as string, codeVerifier: codeVerifier as string };
  } catch {
    return null;
  }
}

export function buildAuthorizationUrl(config: AuthConfig, oauth: OAuthState): string {
  const url = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.callbackUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", oauth.state);
  url.searchParams.set("nonce", oauth.nonce);
  url.searchParams.set("code_challenge", pkceChallenge(oauth.codeVerifier));
  url.searchParams.set("code_challenge_method", "S256");
  // A hint so Google preselects the agency Workspace; the callback still verifies the `hd` claim itself.
  // The parameter takes one domain (or `*`, any Workspace, which is never wanted here), so with several
  // allowed domains it is left out and Google offers every account; the claim check below is the same
  if (config.allowedDomains.length === 1) url.searchParams.set("hd", config.allowedDomains[0]!);
  return url.toString();
}

export class TokenExchangeError extends Error {}

/** Exchanges the authorization code for tokens. Failures carry only the status, never secrets. */
export async function exchangeCodeForTokens({
  config,
  code,
  codeVerifier,
}: {
  config: AuthConfig;
  code: string;
  codeVerifier: string;
}): Promise<{ idToken: string }> {
  let response: Response;
  try {
    response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST",
      // The token is only accepted straight from the Google endpoint: a redirect is rejected instead
      // of followed, keeping the direct-response condition the ID token validation relies on
      redirect: "error",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: config.callbackUrl,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code_verifier: codeVerifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new TokenExchangeError("token request failed");
  }
  if (!response.ok) throw new TokenExchangeError(`token endpoint responded ${response.status}`);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new TokenExchangeError("token endpoint returned an invalid response");
  }
  const idToken = (payload as { id_token?: unknown } | null)?.id_token;
  if (typeof idToken !== "string" || !idToken) throw new TokenExchangeError("token endpoint returned no ID token");
  return { idToken };
}

export interface GoogleProfile {
  sub: string;
  email: string;
  /** Always true: validateIdToken refuses a token whose e-mail Google did not verify, so no profile exists without it. */
  emailVerified: true;
  name: string | null;
  avatarUrl: string | null;
  /** Workspace domain confirmed by Google (`hd`), lowercased, exactly equal to one of the allowed domains. */
  hd: string;
}

function decodeIdToken(idToken: string): Record<string, unknown> | null {
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as unknown;
    return typeof claims === "object" && claims !== null ? (claims as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Validates the claims of an ID token received directly from the token endpoint over TLS. The signature
 * itself is not rechecked: per Google's OpenID Connect documentation ("You need to validate all ID tokens
 * on your server unless you know that they came directly from Google"), a token that arrives in the
 * authenticated server-to-server token response is already authentic — the TLS channel plus the client
 * secret bind it to Google. Every claim the login decision depends on is still verified below.
 */
export function validateIdToken(
  idToken: string,
  { config, expectedNonce, now = new Date() }: { config: AuthConfig; expectedNonce: string; now?: Date },
): { ok: true; profile: GoogleProfile } | { ok: false; code: LoginErrorCode } {
  const claims = decodeIdToken(idToken);
  if (!claims) return { ok: false, code: "failed" };
  if (!GOOGLE_ISSUERS.includes(claims.iss as string)) return { ok: false, code: "failed" };
  if (claims.aud !== config.clientId) return { ok: false, code: "failed" };
  // No clock-skew leeway: an expired token is rejected without opening a session
  if (typeof claims.exp !== "number" || claims.exp * 1000 <= now.getTime()) {
    return { ok: false, code: "failed" };
  }
  if (typeof claims.nonce !== "string" || claims.nonce !== expectedNonce) return { ok: false, code: "failed" };
  if (claims.email_verified !== true) return { ok: false, code: "email" };
  // Exact equality with one of the allowed Workspace domains (a subdomain or a suffix is another domain):
  // neither the e-mail suffix nor the `hd` request parameter is trusted for this decision
  const hd = typeof claims.hd === "string" ? claims.hd.toLowerCase() : null;
  if (hd === null || !config.allowedDomains.includes(hd)) {
    return { ok: false, code: "domain" };
  }
  const sub = claims.sub;
  const email = claims.email;
  if (typeof sub !== "string" || !sub || typeof email !== "string" || !email) return { ok: false, code: "failed" };
  const name = typeof claims.name === "string" && claims.name ? claims.name : null;
  const picture = claims.picture;
  const avatarUrl = typeof picture === "string" && picture.startsWith("https://") ? picture : null;
  // The `hd` check above already required exact equality with an allowed domain
  return { ok: true, profile: { sub, email, emailVerified: true, name, avatarUrl, hd } };
}
