import { readFileSync } from "node:fs";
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
