// Creates two fictitious people (an administrator and a member) and one session for each, so the screen check can
// open the signed-in screens. It is not a way into the app: it only writes to the disposable database of
// docs/agents/verificacao.md, and guard.ts refuses anything else before a connection is opened.
//
//   tsx scripts/verificacao/entrar.ts <private folder outside the repository>
//
// The cookies go to <folder>/sessoes.json (mode 600) and nowhere else: the output never carries a token.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setUserRole } from "@/auth/role";
import { createSession, sessionCookieAttributes } from "@/auth/session";
import { findOrCreateUserByGoogleLogin } from "@/auth/users";
import { closeSharedDb, getDb } from "@/db/client";
import { checkDatabase, checkEnvironment, checkOutputFolder, EXPECTED, RefusedError } from "./guard";

const PEOPLE = [
  { key: "admin", role: "admin", name: "Administradora Fictícia" },
  { key: "membro", role: "member", name: "Membro Fictício" },
] as const;

async function main(): Promise<void> {
  const { config, mark } = checkEnvironment(process.env);
  const folder = await checkOutputFolder(process.argv[2]);
  await checkDatabase(getDb().pool, mark);

  const domain = EXPECTED.GOOGLE_ALLOWED_DOMAIN;
  const cookies: Record<string, unknown> = {};
  for (const { key, role, name } of PEOPLE) {
    const sub = `verificacao-${key}`;
    const email = `${key}@${domain}`;
    const user = await findOrCreateUserByGoogleLogin(
      { sub, email, name, avatarUrl: null, emailVerified: true, hd: domain },
      { allowedDomains: config.allowedDomains },
    );
    await setUserRole(email, role, { sub });
    const { token, expiresAt } = await createSession(user.id, domain);
    const { httpOnly, secure } = sessionCookieAttributes(config, expiresAt);
    // The shape Playwright's addCookies takes
    cookies[key] = {
      name: config.sessionCookieName,
      value: token,
      url: config.appUrl,
      httpOnly,
      secure,
      sameSite: "Lax",
      expires: Math.floor(expiresAt.getTime() / 1000),
    };
  }
  // "wx": never follows or replaces something already there
  await writeFile(join(folder, "sessoes.json"), JSON.stringify(cookies), { mode: 0o600, flag: "wx" });
  console.log("sessões fictícias criadas: admin e membro");
}

try {
  await main();
} catch (error) {
  // Only our own refusals are printed: a database error may quote the statement and its values
  const code = error instanceof Error && "code" in error ? ` (${String(error.code)})` : "";
  console.error(error instanceof RefusedError ? `recusado: ${error.message}` : `falha ao criar as sessões fictícias${code}`);
  process.exitCode = 1;
} finally {
  await closeSharedDb();
}
