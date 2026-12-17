import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The decision is that every read goes through Nekt: no call to Meta, no Meta token or API version anywhere
// the code, the configuration or the documentation could bring them back.

async function filesUnder(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await filesUnder(path)));
    else if (/\.(ts|tsx|mjs|css|md)$/.test(entry.name)) found.push(path);
  }
  return found;
}

const ROOT_FILES = [".env.example", "docker-compose.yml", "Dockerfile", "package.json", "AGENTS.md", "README.md", "drizzle.config.ts"];

describe("no direct call to Meta", () => {
  it("leaves no Meta host, token or API version in the source, the scripts, the configuration or the docs", async () => {
    const files = [...(await filesUnder("src")), ...(await filesUnder("scripts")), ...ROOT_FILES];
    const pattern = /graph\.facebook\.com|facebook\.com\/v\d|META_ACCESS_TOKEN|META_API_VERSION|MetaAdsClient|readMetaConfig|metaConfig/;
    const offenders: string[] = [];
    for (const file of files) {
      const text = await readFile(file, "utf8");
      if (pattern.test(text)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it("hands the Nekt variables to the worker only, never to the web or the migration", async () => {
    const compose = await readFile("docker-compose.yml", "utf8");
    const serviceOf = (name: string): string => {
      const start = compose.indexOf(`\n  ${name}:`);
      expect(start, name).toBeGreaterThan(-1);
      const rest = compose.slice(start + 1);
      const next = rest.slice(1).search(/\n  [a-z-]+:\n/);
      return next === -1 ? rest : rest.slice(0, next + 1);
    };
    expect(serviceOf("worker")).toContain("NEKT_API_KEY: ${NEKT_API_KEY}");
    expect(serviceOf("worker")).toContain("NEKT_MAX_SCAN_BYTES: ${NEKT_MAX_SCAN_BYTES}");
    for (const other of ["web", "migrate", "db"]) {
      expect(serviceOf(other), other).not.toContain("NEKT");
    }
  });

  it("keeps the key out of the example environment, empty and explained", async () => {
    const example = await readFile(".env.example", "utf8");
    expect(example).toMatch(/^NEKT_API_KEY=$/m);
    expect(example).toMatch(/^NEKT_MAX_SCAN_BYTES=$/m);
    expect(example).toContain("conta de serviço só com leitura");
  });

  it("reads the key only in the worker, never in the web or the shared layers", async () => {
    // A read of the variable (env.NEKT_API_KEY or env["NEKT_API_KEY"]); a comment that names it is not one.
    const read = /env(?:\.|\[["'])NEKT_API_KEY/;
    const readers: string[] = [];
    for (const file of await filesUnder("src")) {
      if (read.test(await readFile(file, "utf8"))) readers.push(file);
    }
    expect(readers.sort()).toEqual(["src/worker/nektConfig.ts"]);
  });
});
