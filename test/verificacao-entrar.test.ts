import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { connect, createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Home from "@/app/page";
import { hashSessionToken } from "@/auth/session";
import { closeSharedDb } from "@/db/client";
import { checkDatabase, checkEnvironment, checkOutputFolder, EXPECTED, RefusedError } from "../scripts/verificacao/guard";
import { createScratchDatabase, type ScratchDatabase } from "./agent-test-db";

// The script runs for real, as the guide runs it: another process, with the exact port and database name of the
// guide. The port is a relay opened here in front of the test Postgres, so it also counts the connections.
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MIGRATIONS = join(ROOT, "drizzle");
const RUN = randomBytes(16).toString("hex");
const MARK = `inout-verificacao:${RUN}`;
// The port of the guide is in the range Linux hands out to outgoing connections, so any of them may be on it. One that
// was just closed still holds it for 60 s (TIME_WAIT): the wait has to outlast that.
const PORT_WAIT_MS = 90_000;

const cookieJar = vi.hoisted(() => ({ name: "", value: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (cookieJar.value && name === cookieJar.name ? { value: cookieJar.value } : undefined),
  }),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  redirect: (url: string): never => {
    throw new Error(`redirected to ${url}`);
  },
}));

const server = {
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
};

let admin: Pool;
let target: Pool;
let other: ScratchDatabase;
let relay: Server;
let connections = 0;
let created = false;
let base: string;
let folder: string;

function goodEnv(): Record<string, string | undefined> {
  return {
    ...EXPECTED,
    PGUSER: server.user,
    PGPASSWORD: server.password || "sem-senha",
    GOOGLE_CLIENT_ID: "verificacao-local",
    GOOGLE_CLIENT_SECRET: "verificacao-local",
    INOUT_VERIFICACAO: RUN,
  };
}

/** Runs the script with exactly this environment: nothing of the test process leaks into it. */
function run(env: Record<string, string | undefined>, out = folder): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(join(ROOT, "node_modules/.bin/tsx"), ["scripts/verificacao/entrar.ts", out], {
      cwd: ROOT,
      env: { PATH: process.env.PATH, HOME: base, ...env } as unknown as NodeJS.ProcessEnv,
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output }));
  });
}

async function rowsIn(pool: Pool): Promise<{ users: number; sessions: number }> {
  const { rows } = await pool.query("select (select count(*)::int from users) as users, (select count(*)::int from sessions) as sessions");
  return rows[0];
}

const setMark = (mark: string | null) =>
  admin.query(`COMMENT ON DATABASE ${EXPECTED.PGDATABASE} IS ${mark === null ? "NULL" : `'${mark}'`}`);

/** Opens the relay on the port of the guide, trying again only while someone else is on it. */
async function openRelay(): Promise<void> {
  const deadline = Date.now() + PORT_WAIT_MS;
  for (;;) {
    try {
      relay.listen(Number(EXPECTED.PGPORT), EXPECTED.PGHOST);
      await once(relay, "listening");
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
      if (Date.now() >= deadline) {
        throw new Error(
          `a porta ${EXPECTED.PGHOST}:${EXPECTED.PGPORT} continuou ocupada por ${PORT_WAIT_MS / 1000} s, e este teste só roda nela; ` +
            `veja quem a usa com: ss -tanp 'sport = :${EXPECTED.PGPORT}'`,
          { cause: error },
        );
      }
      await sleep(250);
    }
  }
}

async function expectNothingWritten(): Promise<void> {
  expect(await rowsIn(target)).toEqual({ users: 0, sessions: 0 });
  expect(await rowsIn(other.pool)).toEqual({ users: 0, sessions: 0 });
  expect(await readdir(folder)).toEqual([]);
}

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "inout-entrar-"));
  admin = new Pool({ ...server, database: "postgres" });
  // Never dropped first: a database with this name that this test did not create is someone else's
  await admin.query(`CREATE DATABASE ${EXPECTED.PGDATABASE}`);
  created = true;
  target = new Pool({ ...server, database: EXPECTED.PGDATABASE });
  other = await createScratchDatabase("entrar");
  await Promise.all([target, other.pool].map((pool) => migrate(drizzle(pool), { migrationsFolder: MIGRATIONS })));

  relay = createServer((client: Socket) => {
    connections += 1;
    const upstream = connect(server.port, server.host);
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    client.pipe(upstream).pipe(client);
  });
  await openRelay();
}, 60_000 + PORT_WAIT_MS);

beforeEach(async () => {
  folder = await mkdtemp(join(base, "saida-"));
  await setMark(MARK);
  connections = 0;
});

afterEach(async () => {
  cookieJar.value = "";
  await closeSharedDb();
  vi.unstubAllEnvs();
  await Promise.all([target, other.pool].map((pool) => pool.query("truncate users cascade")));
});

afterAll(async () => {
  if (relay?.listening) await new Promise((resolve) => relay.close(resolve));
  await target?.end();
  await other?.drop();
  if (created) await admin.query(`DROP DATABASE ${EXPECTED.PGDATABASE} WITH (FORCE)`);
  await admin?.end();
  await rm(base, { recursive: true, force: true });
}, 60_000);

type Change = Record<string, string | undefined>;

// Each one starts from the environment that works and changes only what the name says
const REFUSED: [string, () => Change, string][] = [
  ["verificação desligada", () => ({ INOUT_VERIFICACAO: undefined }), "INOUT_VERIFICACAO"],
  ["código da verificação vazio", () => ({ INOUT_VERIFICACAO: "" }), "INOUT_VERIFICACAO"],
  ["código da verificação que não é um código", () => ({ INOUT_VERIFICACAO: "true" }), "INOUT_VERIFICACAO"],
  ["produção", () => ({ NODE_ENV: "production" }), "NODE_ENV"],
  ["produção com maiúscula", () => ({ NODE_ENV: "Production" }), "NODE_ENV"],
  ["NODE_ENV ausente", () => ({ NODE_ENV: undefined }), "NODE_ENV"],
  ["outro nome de banco", () => ({ PGDATABASE: other.name }), "PGDATABASE"],
  ["nome de banco com o começo certo", () => ({ PGDATABASE: `${EXPECTED.PGDATABASE}_2` }), "PGDATABASE"],
  ["banco ausente", () => ({ PGDATABASE: undefined }), "PGDATABASE"],
  // 192.0.2.0/24 and .invalid are reserved: they never belong to anyone
  ["host remoto", () => ({ PGHOST: "192.0.2.10" }), "PGHOST"],
  ["host remoto que começa como loopback", () => ({ PGHOST: "127.0.0.1.banco.invalid" }), "PGHOST"],
  ["nome que depende do arquivo de hosts", () => ({ PGHOST: "localhost" }), "PGHOST"],
  ["lista de hosts", () => ({ PGHOST: "127.0.0.1,192.0.2.10" }), "PGHOST"],
  ["socket", () => ({ PGHOST: "/var/run/postgresql" }), "PGHOST"],
  ["parâmetro no host", () => ({ PGHOST: "127.0.0.1?host=192.0.2.10" }), "PGHOST"],
  ["host ausente", () => ({ PGHOST: undefined }), "PGHOST"],
  ["host vazio", () => ({ PGHOST: "" }), "PGHOST"],
  ["outra porta", () => ({ PGPORT: String(server.port) }), "PGPORT"],
  ["porta ausente", () => ({ PGPORT: undefined }), "PGPORT"],
  ["lista de portas", () => ({ PGPORT: "55442,5432" }), "PGPORT"],
  ["usuário ausente", () => ({ PGUSER: undefined }), "PGUSER"],
  ["senha ausente", () => ({ PGPASSWORD: undefined }), "PGPASSWORD"],
  ["DATABASE_URL de outro banco", () => ({ DATABASE_URL: "postgres://banco.invalid/inout" }), "DATABASE_URL"],
  ["DATABASE_URL que concorda com PG*", () => ({ DATABASE_URL: "postgres://127.0.0.1:55442/inout_verif_tela" }), "DATABASE_URL"],
  ["DATABASE_URL vazia", () => ({ DATABASE_URL: "" }), "DATABASE_URL"],
  ["endereço de banco com outro nome", () => ({ CONEXAO: "postgresql://banco.invalid/inout" }), "CONEXAO"],
  ["PGHOSTADDR", () => ({ PGHOSTADDR: "192.0.2.10" }), "PGHOSTADDR"],
  ["PGSERVICE", () => ({ PGSERVICE: "producao" }), "PGSERVICE"],
  ["PGOPTIONS", () => ({ PGOPTIONS: "-c search_path=outro" }), "PGOPTIONS"],
  ["APP_URL de outro lugar", () => ({ APP_URL: "https://inout.example.test" }), "APP_URL"],
  ["APP_URL ausente", () => ({ APP_URL: undefined }), "APP_URL"],
  ["domínio que não é o fictício", () => ({ GOOGLE_ALLOWED_DOMAIN: "example.test,example.org" }), "GOOGLE_ALLOWED_DOMAIN"],
  ["login do roteiro incompleto", () => ({ GOOGLE_CLIENT_ID: undefined }), "configuração de login"],
];

const THROUGH_THE_PROCESS = [
  "verificação desligada",
  "produção",
  "outro nome de banco",
  "host remoto",
  "outra porta",
  "host ausente",
  "lista de hosts",
  "DATABASE_URL de outro banco",
];

describe("trava do login de teste", () => {
  it("aceita só o ambiente do roteiro", () => {
    expect(checkEnvironment(goodEnv()).mark).toBe(MARK);
  });

  it.each(REFUSED)("recusa: %s", (_name, change, named) => {
    const env = { ...goodEnv(), ...change() };
    expect(() => checkEnvironment(env)).toThrow(RefusedError);
    expect(() => checkEnvironment(env)).toThrow(named);
  });

  // One refusal of each kind through the real process: no connection, no row and no file. Every case above already
  // proved that checkEnvironment throws; this proves that the script asks it first. A few at a time, each one is a Node.
  it("não abre conexão nem grava nada quando recusa", async () => {
    const queue = REFUSED.filter(([name]) => THROUGH_THE_PROCESS.includes(name));
    expect(queue).toHaveLength(THROUGH_THE_PROCESS.length);
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [name, change, named] = next;
        const { code, output } = await run({ ...goodEnv(), ...change() });
        expect(code, name).toBe(1);
        expect(output, name).toMatch(/^recusado: /);
        expect(output, name).toContain(named);
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    expect(connections).toBe(0);
    await expectNothingWritten();
  }, 90_000);

  it.each([
    ["sem marca", null],
    ["com a marca de outra verificação", `inout-verificacao:${"0".repeat(32)}`],
    ["com a marca e mais alguma coisa", `${MARK} `],
  ])("recusa o banco %s sem gravar nada", async (_name, mark) => {
    await setMark(mark);
    const { code, output } = await run(goodEnv());
    expect(code).toBe(1);
    expect(output).toBe("recusado: o banco não tem a marca de descartável desta verificação\n");
    // It did connect: the mark can only be read there
    expect(connections).toBeGreaterThan(0);
    await expectNothingWritten();
  }, 30_000);

  it("recusa a conexão que chega a outro banco, mesmo marcado", async () => {
    await admin.query(`COMMENT ON DATABASE ${other.name} IS '${MARK}'`);
    await expect(checkDatabase(other.pool, MARK)).rejects.toThrow("não é o do roteiro");
    await expect(checkDatabase(target, MARK)).resolves.toBeUndefined();
  });

  it("recusa a pasta de saída que não é particular ou fica num repositório", async () => {
    await expect(checkOutputFolder(folder)).resolves.toBeTruthy();
    await expect(checkOutputFolder(undefined)).rejects.toThrow("caminho completo");
    await expect(checkOutputFolder("saida")).rejects.toThrow("caminho completo");
    await expect(checkOutputFolder(join(folder, "nada"))).rejects.toThrow("não existe");
    const checkout = join(folder, "repo");
    await mkdir(join(checkout, ".git"), { recursive: true });
    await mkdir(join(checkout, "dentro"), { mode: 0o700 });
    await expect(checkOutputFolder(join(checkout, "dentro"))).rejects.toThrow("repositório git");
    await chmod(folder, 0o755);
    await expect(checkOutputFolder(folder)).rejects.toThrow("permissão 700");
    // And the script asks for it before connecting
    expect((await run(goodEnv(), folder)).output).toContain("permissão 700");
    expect(connections).toBe(0);
  }, 30_000);
});

describe("caminho certo", () => {
  it("cria as duas pessoas e a sessão de cada uma abre a tela logada", async () => {
    const { code, output } = await run(goodEnv());
    expect(output).toBe("sessões fictícias criadas: admin e membro\n");
    expect(code).toBe(0);

    const file = join(folder, "sessoes.json");
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const cookies = JSON.parse(await readFile(file, "utf8")) as Record<string, { name: string; value: string }>;
    expect(Object.keys(cookies)).toEqual(["admin", "membro"]);
    expect(cookies.admin!.value).not.toBe(cookies.membro!.value);

    const { rows } = await target.query(
      "select u.email, u.role, s.domain, s.token_hash from users u join sessions s on s.user_id = u.id order by u.email",
    );
    expect(rows).toEqual([
      { email: "admin@example.test", role: "admin", domain: "example.test", token_hash: hashSessionToken(cookies.admin!.value) },
      { email: "membro@example.test", role: "member", domain: "example.test", token_hash: hashSessionToken(cookies.membro!.value) },
    ]);
    expect(await rowsIn(other.pool)).toEqual({ users: 0, sessions: 0 });

    for (const [name, value] of Object.entries(goodEnv())) vi.stubEnv(name, value);
    for (const [key, role] of [["admin", "admin"], ["membro", "member"]] as const) {
      cookieJar.name = cookies[key]!.name;
      cookieJar.value = cookies[key]!.value;
      const page = await Home({ searchParams: Promise.resolve({ visao: "hoje" }) });
      expect(page.props.children.props.user).toMatchObject({ email: `${key}@example.test`, role });
    }
    cookieJar.value = "outro-token";
    await expect(Home({ searchParams: Promise.resolve({}) })).rejects.toThrow("redirected to /login");
  }, 30_000);
});
