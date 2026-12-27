// Login failure reasons shared by the OAuth callback (which redirects with ?error=<code>) and the login
// screen (which shows the message). Each message tells the user what to do next without leaking token,
// claim or configuration detail. The domain case names the Workspace mismatch because that is what the
// visitor can fix by choosing another account.

export const LOGIN_ERROR_CODES = ["config", "expired", "denied", "failed", "domain", "email", "limit"] as const;
export type LoginErrorCode = (typeof LOGIN_ERROR_CODES)[number];

export const LOGIN_ERROR_MESSAGES: Record<LoginErrorCode, string> = {
  config: "O login com Google não está configurado. Fale com a equipe técnica.",
  expired: "Sua tentativa de login expirou. Tente entrar de novo.",
  denied: "O login foi cancelado no Google. Tente de novo para entrar.",
  failed: "Não foi possível concluir o login. Tente de novo.",
  domain: "A conta escolhida não é do Google Workspace da agência. Entre de novo com o e-mail corporativo.",
  email: "Sua conta Google não tem um e-mail verificado. Verifique o e-mail e tente de novo.",
  limit: "Muitas tentativas de login. Espere 10 minutos e tente de novo.",
};

/** Parses the ?error= query value; unknown values show no message instead of reflected text. */
export function parseLoginErrorCode(value: unknown): LoginErrorCode | null {
  return typeof value === "string" && (LOGIN_ERROR_CODES as readonly string[]).includes(value)
    ? (value as LoginErrorCode)
    : null;
}
