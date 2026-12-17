import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// With pipefail a match can fail the check (or pass a negated check) if the reader
// closes the pipe while Docker is still writing. Guard the forms used by the CI scripts.
it.each(["backup/check-backup.sh", "backup/check-lib.sh", "deploy/check-caddy.sh", "deploy/check-docs.sh"])(
  "%s does not pipe into head or search live Docker output with grep -q",
  (file) => {
    const script = readFileSync(new URL(`../scripts/${file}`, import.meta.url), "utf8").replace(/\\\r?\n/g, " ");
    expect(script).not.toMatch(/\s\|[ \t]*head\b/);
    expect(script).not.toMatch(/\b(?:docker (?:logs|port)|pg_restore --list).*\|[ \t]*grep\s+-\w*q/);
  },
);

const stop = "backup: parada solicitada, encerrando\n";
it.for([
  { name: "only the restart at the cutoff", log: stop, found: false },
  { name: "a new stop right after the cutoff", log: stop + stop, found: true },
  { name: "no stop", log: "starting\nrunning\n", found: false },
  { name: "missing file", log: null, found: false },
])("log_contains_after: $name", ({ log, found }, { onTestFinished }) => {
  const work = mkdtempSync(join(tmpdir(), "hub-log-"));
  onTestFinished(() => rmSync(work, { recursive: true, force: true }));
  if (log !== null) writeFileSync(join(work, "last.log"), log);

  const lib = fileURLToPath(new URL("../scripts/backup/check-lib.sh", import.meta.url));
  const result = spawnSync("bash", ["-ec", 'source "$1"; log_contains_after 1 "parada solicitada"', "bash", lib], {
    env: { ...process.env, WORK: work },
    encoding: "utf8",
  });
  expect(result.error).toBeUndefined();
  if (log === null) expect(result.status).toBeGreaterThan(0);
  else expect(result.status, result.stderr).toBe(found ? 0 : 1);
});
