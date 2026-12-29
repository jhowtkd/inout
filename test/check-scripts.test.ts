import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const readScript = (file: string) => readFileSync(new URL(`../scripts/${file}`, import.meta.url), "utf8");

function joinLines(script: string) {
  return script
    .replace(/^[ \t]*#.*$/gm, "")
    .replace(/\\\r?\n/g, "")
    .replace(/(?<!\|)\|(&?)[ \t]*(?:#.*)?\r?\n\s*/g, "|$1 ");
}

// With pipefail, even a successful match can fail if the reader closes the pipe early.
// Guard the producers, not a list of grep flags. This is a text check, not a shell parser.
function unsafePipes(script: string, allowed: string[] = []) {
  let code = joinLines(script);
  for (const pipe of allowed) {
    expect(code, `Unused pipe exception: ${pipe}`).toContain(pipe);
    code = code.replace(pipe, "");
  }
  // In check-docs.sh, |head inside a single-quoted grep pattern is alternation, not a pipe.
  code = code.replace(/\bgrep -Eq '[^'\n]*'/g, "grep -Eq ''");
  const intoHead = /(?<!\|)\|&?\s*head\b/;
  const fromProducer = /\b(?:docker\s+(?:logs|port)|pg_restore\s+--list)\b.*(?<!\|)\|(?!\|)/;
  return code.split("\n").filter((line) => intoHead.test(line) || fromProducer.test(line));
}

it.each([
  { file: "backup/check-backup.sh" },
  { file: "backup/check-restore.sh" },
  {
    file: "backup/check-lib.sh",
    // sed prints the first port but keeps reading to EOF (no q).
    allowed: [`docker port "$DB_CONTAINER" 5432/tcp | sed -n '1s/.*://p')`],
  },
  {
    file: "deploy/check-caddy.sh",
    allowed: [
      // Both port lookups use the same non-quitting sed.
      `docker port "$proxy" 443/tcp | sed -n '1s/.*://p')`,
      `docker port "$proxy" 80/tcp | sed -n '1s/.*://p')`,
      // The timeout diagnostic needs EOF to know the last 15 lines.
      'docker logs "$WIRE_ID-proxy" 2>&1 | tail -15 >&2;',
    ],
  },
  { file: "deploy/check-docs.sh" },
])("$file avoids pipes that can cause SIGPIPE", ({ file, allowed }) => {
  expect(unsafePipes(readScript(file), allowed)).toEqual([]);
});

it.each([
  "docker logs svc |\n  grep -q x",
  "docker logs svc | grep --quiet x",
  "docker logs svc | grep -E -q x",
  "docker logs svc | grep -m1 x",
  "docker port svc 80 \\\n  | grep x",
  "pg_restore --list dump | sed 1q",
  "sort names|head -1",
  "sort names |\n  head -1",
  "sort names | # first result\n  head -1",
  "sort names |& head -1",
  "bash -c 'sort names | head -1'",
  "echo \"it's here\" | head -1 # it's the first",
  "bash -c 'docker logs svc | grep -q x'",
])("rejects %s", (script) => {
  expect(unsafePipes(script)).toHaveLength(1);
});

it.each([
  "grep -Eq 'ls|head -n 1' file",
  "  # docker logs svc | grep -q x",
  "docker logs svc || grep -q x file",
  "docker logs svc >file\ngrep -q x file",
  'log=$(docker logs svc)\ngrep -q x <<<"$log"',
])("allows %s", (script) => {
  expect(unsafePipes(script)).toEqual([]);
});

it("keeps local Docker rotation settings from shifting the stop cutoff", () => {
  const daemon = joinLines(readScript("backup/check-backup.sh"))
    .split("\n")
    .find((line) => line.startsWith('docker run -d --name "$daemon"'));
  expect(daemon).toContain("--log-driver json-file --log-opt max-size=10m");
});

const stop = "backup: parada solicitada, encerrando\n";
it.for([
  { name: "only the restart at the cutoff", log: stop, found: false },
  { name: "a new stop right after the cutoff", log: stop + stop, found: true },
  { name: "no stop", log: "starting\nrunning\n", found: false },
  { name: "missing file", log: null, found: false },
  { name: "literal backslash", log: stop + "backup: \\t\n", message: "\\t", found: true },
  { name: "not a tab", log: stop + "backup: \t\n", message: "\\t", found: false },
])("log_contains_after: $name", ({ log, found, message = "parada solicitada" }, { onTestFinished }) => {
  const work = mkdtempSync(join(tmpdir(), "hub-log-"));
  onTestFinished(() => rmSync(work, { recursive: true, force: true }));
  if (log !== null) writeFileSync(join(work, "last.log"), log);

  const lib = fileURLToPath(new URL("../scripts/backup/check-lib.sh", import.meta.url));
  const result = spawnSync("bash", ["-ec", 'source "$1"; log_contains_after 1 "$2"', "bash", lib, message], {
    env: { ...process.env, WORK: work },
    encoding: "utf8",
  });
  expect(result.error).toBeUndefined();
  if (log === null) expect(result.status).toBeGreaterThan(0);
  else expect(result.status, result.stderr).toBe(found ? 0 : 1);
});
