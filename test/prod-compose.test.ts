import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The production Compose overlay is what keeps the database off the network and the web behind a proxy, so its
// promises are checked on the rendered configuration (`docker compose config`, which needs no daemon). Skipped
// when Compose is older than 2.24.4: without the !reset and !override tags (2.24.0) the overlay cannot drop the dev
// ports, and 2.24.0 itself has the tags but lists the web port twice (3 of these tests fail on it; 2.24.4 passes).

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** The oldest Docker Compose the production overlay is supported on. Also written in docs/deploy.md, docker-compose.prod.yml and AGENTS.md. */
const MINIMUM_COMPOSE = [2, 24, 4] as const;
const EXAMPLE_ENV = join(ROOT, ".env.production.example");
const PROD_FILES = ["docker-compose.yml", "docker-compose.prod.yml"];
const REQUIRED = [
  "PGUSER",
  "PGPASSWORD",
  "PGDATABASE",
  "APP_DOMAIN",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_ALLOWED_DOMAIN",
  "BACKUP_DIR",
] as const;

interface PublishedPort {
  host_ip?: string;
  target: number;
  published: string;
  protocol: string;
}
interface RenderedService {
  image?: string;
  build?: { args?: Record<string, string | null> };
  restart?: string;
  user?: string;
  read_only?: boolean;
  cap_drop?: string[];
  ports?: PublishedPort[];
  environment?: Record<string, string>;
  networks?: Record<string, unknown>;
  volumes?: { type: string; source: string; target: string; read_only?: boolean; bind?: { create_host_path?: boolean } }[];
  healthcheck?: { test?: string[] };
  depends_on?: Record<string, { condition: string; required: boolean }>;
  logging?: { driver?: string; options?: Record<string, string> };
}
interface RenderedConfig {
  services: Record<string, RenderedService>;
}

function composeVersion(): string | null {
  try {
    return execFileSync("docker", ["compose", "version", "--short"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .trim()
      .replace(/^v/, "");
  } catch {
    return null;
  }
}

/** major.minor.patch against the minimum; a suffix such as "-desktop.1" is ignored. An unreadable version is not supported. */
function atLeast(version: string, minimum: readonly number[]): boolean {
  const found = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!found) return false;
  const parts = found.slice(1).map(Number);
  for (const [index, wanted] of minimum.entries()) {
    const have = parts[index] ?? 0;
    if (have !== wanted) return have > wanted;
  }
  return true;
}

const version = composeVersion();
const composeSupported = version !== null && atLeast(version, MINIMUM_COMPOSE);
const describeIfCompose = composeSupported ? describe : describe.skip;

// Vitest still runs the body of a skipped describe to collect its tests, so nothing below may call docker outside a
// hook or a test: beforeAll does not run in a skipped suite. And a skipped suite must not pass for green where
// Compose is part of the runner (GitHub Actions sets CI)
if (!composeSupported && process.env.CI) {
  it(`finds Docker Compose ${MINIMUM_COMPOSE.join(".")} or newer`, () => {
    throw new Error(`docker compose ${version ?? "not found"}: the production overlay checks cannot run`);
  });
}

// The minimum is a promise made to whoever sets up the server, so it is the same in every place that states it. This
// reads text only and runs with or without Compose
describe("minimum Docker Compose version", () => {
  it("is written the same in the guide, the overlay and AGENTS.md as in this test, with no older minimum left", () => {
    const wanted = MINIMUM_COMPOSE.join(".");
    for (const file of ["docs/deploy.md", "docker-compose.prod.yml", "AGENTS.md"]) {
      const text = readFileSync(join(ROOT, file), "utf8");
      expect(text, `${file} states ${wanted}`).toContain(wanted);
      // "2.24" with no patch is the old minimum (2.24.0, the version with the duplicated web port, may still be named)
      expect(text, `${file} still states the old minimum`).not.toMatch(/\b2\.24(?!\.\d)/);
    }
  });

  it("reads versions the way Docker Desktop and the plugin print them", () => {
    expect(atLeast("2.24.4", MINIMUM_COMPOSE)).toBe(true);
    expect(atLeast("v2.24.4", MINIMUM_COMPOSE)).toBe(true);
    expect(atLeast("2.24.3", MINIMUM_COMPOSE)).toBe(false);
    expect(atLeast("2.24.0", MINIMUM_COMPOSE)).toBe(false);
    expect(atLeast("2.9.9", MINIMUM_COMPOSE)).toBe(false);
    expect(atLeast("2.25.0", MINIMUM_COMPOSE)).toBe(true);
    expect(atLeast("2.40.3", MINIMUM_COMPOSE)).toBe(true);
    expect(atLeast("2.29.7-desktop.1", MINIMUM_COMPOSE)).toBe(true);
    expect(atLeast("5.3.1", MINIMUM_COMPOSE)).toBe(true);
    expect(atLeast("1.29.2", MINIMUM_COMPOSE)).toBe(false);
    expect(atLeast("", MINIMUM_COMPOSE)).toBe(false);
  });
});

// Compose reads the shell before the env file, so the shell is cut down to what the docker CLI needs: a PGPASSWORD
// exported for the database tests must not mask a missing variable here
// (NODE_ENV only satisfies the Next typing that makes it required; docker ignores it)
const cleanEnv: NodeJS.ProcessEnv = { NODE_ENV: "test" };
for (const name of ["PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"]) {
  const value = process.env[name];
  if (value !== undefined) cleanEnv[name] = value;
}

const scratch = mkdtempSync(join(tmpdir(), "hub-compose-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let counter = 0;
/** The example env with some variables replaced (a null value removes the line). */
function writeEnv(overrides: Record<string, string | null> = {}): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const line of readFileSync(EXAMPLE_ENV, "utf8").split("\n")) {
    const name = /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1];
    if (name && name in overrides) {
      seen.add(name);
      if (overrides[name] !== null) lines.push(`${name}=${overrides[name]}`);
    } else {
      lines.push(line);
    }
  }
  for (const [name, value] of Object.entries(overrides)) {
    if (value !== null && !seen.has(name)) lines.push(`${name}=${value}`);
  }
  const file = join(scratch, `env-${counter++}`);
  writeFileSync(file, lines.join("\n"));
  return file;
}

function render(envFile: string, profile?: string, composeFiles = PROD_FILES): RenderedConfig {
  const files = composeFiles.flatMap((file) => ["-f", file]);
  const args = ["compose", "--env-file", envFile, ...files, ...(profile ? ["--profile", profile] : []), "config", "--format", "json"];
  // stderr stays piped: it carries the "required variable" message that renderError reads (and Compose warnings)
  const output = execFileSync("docker", args, { cwd: ROOT, env: cleanEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const config = JSON.parse(output) as RenderedConfig;
  // Compose 2.x (checked on 2.40.3) omits false from long binds; 5.3.1 prints false but omits true.
  // Normalize omission only on 2.x, so neither explicit true nor its 5.x form can pass the assertions.
  for (const service of Object.values(config.services)) {
    for (const volume of service.volumes ?? []) {
      if (version?.startsWith("2.") && volume.type === "bind" && volume.bind && !("create_host_path" in volume.bind)) {
        volume.bind.create_host_path = false;
      }
    }
  }
  return config;
}

function renderError(envFile: string, profile?: string): string {
  try {
    render(envFile, profile);
  } catch (error) {
    const { stderr } = error as { stderr?: Buffer | string };
    return String(stderr ?? error);
  }
  throw new Error("expected docker compose config to fail");
}

/** Ports a service publishes on something other than the host's loopback. */
function exposedPorts(config: RenderedConfig): { service: string; port: PublishedPort }[] {
  return Object.entries(config.services).flatMap(([service, { ports = [] }]) =>
    ports.filter((port) => port.host_ip !== "127.0.0.1").map((port) => ({ service, port })),
  );
}

/**
 * The services that set a NODE_IMAGE build argument, which would replace the Node image pinned in the Dockerfile without
 * touching it. Read on the rendered configuration, not on the text: Compose resolves the quotes, the comments, the
 * anchors and the overlays, where a search of the text takes a # inside quotes for the start of a comment. The
 * environment defines NODE_IMAGE because Compose leaves out an argument with no value of its own (`args: [NODE_IMAGE]`)
 * while the variable is unset: with it set, a developer's .env or shell would turn that argument into the image.
 */
function replacingNodeImage(files = PROD_FILES): string[] {
  const envFile = writeEnv({ NODE_IMAGE: "node:24-alpine" });
  // An overlay can reset build.args, hiding a replacement that still affects development.
  return [
    render(envFile, undefined, files.slice(0, 1)),
    render(envFile, "proxy", files),
  ].flatMap(nodeImageOverrides);
}

function nodeImageOverrides({ services }: RenderedConfig): string[] {
  return Object.entries(services)
    .filter(([, { build }]) => build?.args !== undefined && "NODE_IMAGE" in build.args)
    .map(([name]) => name);
}

describeIfCompose("production Compose overlay", { timeout: 30_000 }, () => {
  describe("mode (a): behind a proxy that already exists", () => {
    let config: RenderedConfig;
    beforeAll(() => {
      config = render(writeEnv({ WEB_PORT: "3100", APP_DOMAIN: "hub.example.com" }));
    });

    it("starts no proxy", () => {
      expect(Object.keys(config.services)).not.toContain("proxy");
    });

    it("only gives OpenAI configuration to the web", () => {
      for (const [name, service] of Object.entries(config.services)) {
        const keys = Object.keys(service.environment ?? {}).filter(k => k.startsWith("OPENAI_"));
        expect(keys.sort()).toEqual(name === "web" ? ["OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_REASONING_EFFORT"] : []);
      }
    });

    it("publishes only the web, on the loopback, on the port of WEB_PORT", () => {
      expect(config.services.web?.ports).toEqual([
        { mode: "ingress", host_ip: "127.0.0.1", target: 3000, published: "3100", protocol: "tcp" },
      ]);
      expect(exposedPorts(config)).toEqual([]);
    });

    it("follows WEB_PORT and falls back to 3100, never to the 3000 of the dev file", () => {
      expect(render(writeEnv({ WEB_PORT: "3200" })).services.web?.ports?.map((port) => port.published)).toEqual(["3200"]);
      expect(render(writeEnv({ WEB_PORT: null })).services.web?.ports?.map((port) => port.published)).toEqual(["3100"]);
    });

    it("leaves the database without any published port", () => {
      expect(config.services.db?.ports ?? []).toEqual([]);
      for (const name of Object.keys(config.services)) {
        if (name !== "web") expect(config.services[name]?.ports ?? [], name).toEqual([]);
      }
    });

    it("builds APP_URL from APP_DOMAIN, so the callback and the cookie prefix follow the public https address", () => {
      expect(config.services.web?.environment?.APP_URL).toBe("https://hub.example.com");
    });

    it("hands the Nekt key only to the worker", () => {
      for (const [name, service] of Object.entries(config.services)) {
        const hasNekt = Object.keys(service.environment ?? {}).some((variable) => variable.startsWith("NEKT_"));
        expect(hasNekt, name).toBe(name === "worker");
      }
    });
  });

  describe("mode (b): own proxy (--profile proxy)", () => {
    let config: RenderedConfig;
    beforeAll(() => {
      config = render(writeEnv({ APP_DOMAIN: "hub.example.com", ACME_EMAIL: "ops@example.com" }), "proxy");
    });

    it("is the only service publishing on the network: 80, 443 and 443/udp for HTTP/3", () => {
      const exposed = exposedPorts(config);
      expect(new Set(exposed.map(({ service }) => service))).toEqual(new Set(["proxy"]));
      expect(exposed.map(({ port }) => `${port.published}/${port.protocol}`).sort()).toEqual(["443/tcp", "443/udp", "80/tcp"]);
    });

    it("keeps the database unpublished and the web on the loopback", () => {
      expect(config.services.db?.ports ?? []).toEqual([]);
      expect(config.services.web?.ports?.map((port) => port.host_ip)).toEqual(["127.0.0.1"]);
    });

    it("puts the proxy only on the edge network, away from the database", () => {
      expect(Object.keys(config.services.proxy?.networks ?? {})).toEqual(["edge"]);
      expect(Object.keys(config.services.web?.networks ?? {}).sort()).toEqual(["default", "edge"]);
      expect(Object.keys(config.services.db?.networks ?? {})).toEqual(["default"]);
    });

    it("gives the proxy the domain and the ACME e-mail, and no database credential", () => {
      const environment = config.services.proxy?.environment ?? {};
      expect(environment.APP_DOMAIN).toBe("hub.example.com");
      expect(environment.CADDY_TLS).toBe("ops@example.com");
      expect(Object.keys(environment).filter((name) => name.startsWith("PG") || name.startsWith("GOOGLE"))).toEqual([]);
    });

    it("lets CADDY_TLS=internal swap in the Caddy internal certificate for a local rehearsal", () => {
      const rehearsal = render(writeEnv({ CADDY_TLS: "internal" }), "proxy");
      expect(rehearsal.services.proxy?.environment?.CADDY_TLS).toBe("internal");
    });
  });

  describe("required variables fail early", () => {
    it.each(REQUIRED)("names %s when it is missing or empty", (name) => {
      expect(renderError(writeEnv({ [name]: null }))).toContain(name);
      expect(renderError(writeEnv({ [name]: "" }))).toContain(name);
    });

    it("does not ask for ACME_EMAIL in mode (a), where nothing uses it", () => {
      expect(() => render(writeEnv({ ACME_EMAIL: null }))).not.toThrow();
    });
  });

  describe("backup service", () => {
    let backup: RenderedService | undefined;
    beforeAll(() => {
      backup = render(writeEnv({ BACKUP_DIR: "/srv/hub-backups", BACKUP_UID: "1001", BACKUP_GID: "1002" })).services.backup;
    });

    it("runs in both modes and publishes nothing", () => {
      expect(backup).toBeDefined();
      expect(render(writeEnv(), "proxy").services.backup).toBeDefined();
      expect(backup?.ports ?? []).toEqual([]);
    });

    it("runs as the owner of the backup directory, never as root, so the dumps are the deploy user's (mode 600)", () => {
      expect(backup?.user).toBe("1001:1002");
      expect(render(writeEnv({ BACKUP_UID: null, BACKUP_GID: null })).services.backup?.user).toBe("1000:1000");
    });

    it("writes only to the backup directory, which Compose must not create as root when it is missing", () => {
      const writable = backup?.volumes?.filter((volume) => !volume.read_only);
      expect(writable).toEqual([
        { type: "bind", source: "/srv/hub-backups", target: "/backups", bind: { create_host_path: false } },
      ]);
      expect(backup?.read_only).toBe(true);
      expect(backup?.cap_drop).toEqual(["ALL"]);
    });

    it("keeps the off-site copy off by default, mounting nothing real for it", () => {
      expect(backup?.environment?.BACKUP_OFFSITE_REMOTE).toBe("");
      expect(backup?.environment?.BACKUP_AGE_RECIPIENT).toBe("");
      expect(backup?.environment?.BACKUP_OFFSITE_RETENTION_DAYS).toBe("30");
      const rclone = backup?.volumes?.find((volume) => volume.target === "/run/secrets/rclone.conf");
      expect(rclone).toEqual({
        type: "bind",
        source: "/dev/null",
        target: "/run/secrets/rclone.conf",
        read_only: true,
        bind: { create_host_path: false },
      });
    });

    it("mounts the rclone config of the server read-only and passes only the public age key", () => {
      const configured = render(
        writeEnv({
          BACKUP_OFFSITE_REMOTE: "gdrive:hub-backups",
          BACKUP_AGE_RECIPIENT: "age1exemplodechavepublicaexemplodechavepublicaexemplo00",
          BACKUP_RCLONE_CONFIG: "/srv/hub-secrets/rclone.conf",
          BACKUP_OFFSITE_RETENTION_DAYS: "45",
        }),
      ).services.backup;
      expect(configured?.environment?.BACKUP_OFFSITE_REMOTE).toBe("gdrive:hub-backups");
      expect(configured?.environment?.BACKUP_AGE_RECIPIENT).toMatch(/^age1/);
      expect(configured?.environment?.BACKUP_OFFSITE_RETENTION_DAYS).toBe("45");
      expect(configured?.volumes?.find((volume) => volume.target === "/run/secrets/rclone.conf")).toEqual({
        type: "bind",
        source: "/srv/hub-secrets/rclone.conf",
        target: "/run/secrets/rclone.conf",
        read_only: true,
        bind: { create_host_path: false },
      });
    });

    it("never ships a private age key in the example env", () => {
      expect(readFileSync(EXAMPLE_ENV, "utf8")).not.toContain("AGE-SECRET-KEY");
    });

    it("starts after the migration, so the first backup already holds the schema", () => {
      expect(backup?.depends_on).toEqual({
        db: { condition: "service_healthy", required: true },
        migrate: { condition: "service_completed_successfully", required: true },
      });
    });

    it("works in São Paulo time and reports its health from the last good backup", () => {
      expect(backup?.environment?.TZ).toBe("America/Sao_Paulo");
      expect(backup?.environment?.BACKUP_TIME).toBe("03:00");
      expect(backup?.environment?.BACKUP_RETENTION_DAYS).toBe("14");
      expect(backup?.healthcheck?.test).toEqual(["CMD", "healthcheck.sh"]);
    });

    it("gets the database connection and no other secret", () => {
      const names = Object.keys(backup?.environment ?? {});
      expect(names).toEqual(expect.arrayContaining(["PGHOST", "PGUSER", "PGPASSWORD", "PGDATABASE"]));
      expect(names.filter((name) => name.startsWith("NEKT_") || name.startsWith("GOOGLE_"))).toEqual([]);
    });

    it("builds from a Dockerfile whose base image has an exact version", () => {
      const dockerfile = readFileSync(join(ROOT, "scripts/backup/Dockerfile"), "utf8");
      expect(dockerfile).toMatch(/^FROM alpine:\d+\.\d+\.\d+$/m);
      // The pg_dump has to be of the series of the server (Postgres 17)
      expect(dockerfile).toContain("postgresql17-client");
    });
  });

  describe("operation", () => {
    let withProxy: RenderedConfig;
    beforeAll(() => {
      withProxy = render(writeEnv(), "proxy");
    });

    it("pins the version of every pulled image", () => {
      for (const name of ["db", "proxy"]) {
        expect(withProxy.services[name]?.image, name).toMatch(/:\d+\.\d+(\.\d+)?-/);
      }
    });

    it("leaves the Node image to the Dockerfile: no service sets a NODE_IMAGE build argument", () => {
      expect(replacingNodeImage()).toEqual([]);
    });

    it("sees a NODE_IMAGE build argument in development even when production resets it", () => {
      const base = join(scratch, "base.yml");
      const prod = join(scratch, "prod.yml");
      writeFileSync(base, "services:\n  web:\n    build:\n      context: .\n      args: [NODE_IMAGE]\n");
      writeFileSync(prod, "services:\n  web:\n    build:\n      args: !reset {}\n");
      expect(replacingNodeImage([base, prod])).toEqual(["web"]);
    });

    // Each one is an overlay on the real files that sets the argument on the web where a plain reading misses it: a # inside
    // quotes hides it from a search of the text, and having no value of its own hides it from a render with NODE_IMAGE unset
    it.each([
      ["written among others after a # inside quotes", '{BUILD_NOTE: "teste #1", NODE_IMAGE: "node:24-alpine"}'],
      ["passed through from the environment, with no value of its own", "[NODE_IMAGE]"],
    ])("sees a NODE_IMAGE build argument %s", (_how, args) => {
      const overlay = join(scratch, `overlay-${counter++}.yml`);
      writeFileSync(overlay, ["services:", "  web:", "    build:", `      args: ${args}`, ""].join("\n"));
      expect(replacingNodeImage([...PROD_FILES, overlay])).toContain("web");
    });

    it("restarts what is long-lived and runs the migration once", () => {
      for (const name of Object.keys(withProxy.services)) {
        expect(withProxy.services[name]?.restart, name).toBe(name === "migrate" ? "no" : "unless-stopped");
      }
    });

    it("rotates the log of every service", () => {
      for (const [name, service] of Object.entries(withProxy.services)) {
        expect(service.logging?.driver, name).toBe("json-file");
        expect(service.logging?.options?.["max-size"], name).toBeTruthy();
        expect(service.logging?.options?.["max-file"], name).toBeTruthy();
      }
    });
  });

  describe(".env.production.example", () => {
    it("lists every variable the Compose files read, so a new one is never forgotten", () => {
      const example = readFileSync(EXAMPLE_ENV, "utf8");
      const documented = new Set([...example.matchAll(/^#?([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]));
      for (const file of ["docker-compose.yml", "docker-compose.prod.yml"]) {
        // Comments mention ${VAR:?} as prose and $$ is an escaped dollar for the container: neither is an interpolation
        const text = readFileSync(join(ROOT, file), "utf8").replaceAll("$$", "").replace(/(^|\s)#.*$/gm, "");
        const used = [...text.matchAll(/\$\{([A-Z][A-Z0-9_]*)/g)].map((match) => match[1]);
        for (const name of used) {
          // The overlay builds APP_URL from APP_DOMAIN, so production never sets it; every other variable is listed
          if (name === "APP_URL") continue;
          expect(documented.has(name), `${name} (${file})`).toBe(true);
        }
      }
    });
  });
});
