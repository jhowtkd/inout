// The lock of the screen check (docs/agents/verificacao.md). The sign-in script next to this file creates sessions
// without Google, so it may only ever touch the disposable database that same run created. Everything here fails
// closed: whatever is missing, empty, repeated or unexpected is a refusal, and there is no way to force it.
//
// The refusals name the variable and the rule, never the value, so a wrong environment never leaks into a log.
import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import type { Pool } from "pg";
import { getAuthConfig, type AuthConfig } from "@/auth/config";

/** The only place the script may write to: the values are the ones of the guide, compared exactly. */
export const EXPECTED = {
  PGHOST: "127.0.0.1",
  PGPORT: "55442",
  PGDATABASE: "inout_verif_tela",
  APP_URL: "http://127.0.0.1:53100",
  GOOGLE_ALLOWED_DOMAIN: "example.test",
  // An allow list on purpose: an absent NODE_ENV, "Production" or "production " would slip past a deny list
  NODE_ENV: "test",
} as const;

/** The switch: 32 hex digits drawn by this very run, which also marks the database it created. */
export const RUN_VARIABLE = "INOUT_VERIFICACAO";
const RUN_PATTERN = /^[0-9a-f]{32}$/;
const MARK_PREFIX = "inout-verificacao:";

const ALLOWED_PG_VARIABLES: readonly string[] = ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE"];
// A second address for the database, whatever it is called, even when it agrees with PG*
const CONNECTION_NAME = /(?:DATABASE|POSTGRES|PG|DB).*(?:URL|URI|DSN)|^POSTGRES/i;
const CONNECTION_VALUE = /postgres(?:ql)?:\/\//i;

export class RefusedError extends Error {
  override name = "RefusedError";
}

function refuse(reason: string): never {
  throw new RefusedError(reason);
}

export interface VerifiedEnvironment {
  config: AuthConfig;
  /** The mark the database must carry. */
  mark: string;
}

/** Judges the environment only: nothing is opened, read or written before it returns. */
export function checkEnvironment(env: Record<string, string | undefined>): VerifiedEnvironment {
  const run = env[RUN_VARIABLE];
  if (!run || !RUN_PATTERN.test(run)) refuse(`${RUN_VARIABLE} precisa ser o código de 32 dígitos hexadecimais desta verificação`);

  for (const [name, expected] of Object.entries(EXPECTED)) {
    const value = env[name];
    if (!value) refuse(`${name} está ausente ou vazia`);
    if (value !== expected) refuse(`${name} não é a do roteiro de verificação`);
  }
  for (const name of ["PGUSER", "PGPASSWORD"]) {
    if (!env[name]) refuse(`${name} está ausente ou vazia`);
  }

  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    // PGHOSTADDR, PGSERVICE, PGOPTIONS and company can move the connection somewhere else
    if (/^PG/i.test(name) && !ALLOWED_PG_VARIABLES.includes(name)) refuse(`${name} pode mudar a conexão e não faz parte do roteiro`);
    if (CONNECTION_NAME.test(name) || CONNECTION_VALUE.test(value)) refuse(`${name} é um segundo endereço de banco`);
  }

  const config = getAuthConfig(env);
  if (!config) refuse("a configuração de login do roteiro está incompleta");
  return { config, mark: `${MARK_PREFIX}${run}` };
}

/** Judges the database behind the connection: it must be the one this run created and marked. Only reads. */
export async function checkDatabase(pool: Pool, mark: string): Promise<void> {
  const { rows } = await pool.query<{ name: string; mark: string | null }>(
    "select datname as name, shobj_description(oid, 'pg_database') as mark from pg_database where datname = current_database()",
  );
  if (rows.length !== 1 || rows[0]!.name !== EXPECTED.PGDATABASE) refuse("o banco conectado não é o do roteiro");
  if (rows[0]!.mark !== mark) refuse("o banco não tem a marca de descartável desta verificação");
}

/** The folder that receives the cookies: absolute, private to this user and outside any git checkout. */
export async function checkOutputFolder(folder: string | undefined): Promise<string> {
  if (!folder || !isAbsolute(folder)) refuse("informe a pasta de saída com o caminho completo");
  const stat = await lstat(folder).catch(() => refuse("a pasta de saída não existe"));
  if (!stat.isDirectory()) refuse("a pasta de saída não é uma pasta");
  if (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) refuse("a pasta de saída precisa ser só sua (permissão 700)");
  const real = await realpath(folder);
  for (let current = real; ; current = dirname(current)) {
    const inCheckout = await lstat(join(current, ".git")).then(
      () => true,
      () => false,
    );
    if (inCheckout) refuse("a pasta de saída está dentro de um repositório git");
    if (dirname(current) === current) return real;
  }
}
