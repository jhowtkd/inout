import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

// scripts/verificacao creates sessions without Google. It stays in the repository for the screen check and must never
// be reachable from what production runs: the web, the worker, the commands and the two final Docker images.

const read = (file: string) => readFile(file, "utf8");
const TRACE = /verificacao\/|INOUT_VERIFICACAO|inout-verificacao/;

async function sourceFiles(): Promise<string[]> {
  const entries = await readdir("src", { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile() && /\.(?:[cm]?[jt]sx?|json|css)$/.test(entry.name)).map((entry) => join(entry.parentPath, entry.name));
}

describe("login de teste fora do pacote de produção", () => {
  it("nada em src importa algo de fora de src nem cita o script", async () => {
    const offenders: string[] = [];
    const files = await sourceFiles();
    expect(files.length).toBeGreaterThan(100);
    for (const file of files) {
      const text = await read(file);
      if (TRACE.test(text)) offenders.push(file);
      for (const [, specifier] of text.matchAll(/(?:from|import|require|URL)\s*\(?\s*["'`]((?:\.{1,2}|@)\/[^"'`]*)["'`]/g)) {
        const path = specifier!.startsWith("@/") ? resolve("src", specifier!.slice(2)) : resolve(dirname(file), specifier!);
        if (relative(resolve("src"), path).startsWith("..")) offenders.push(`${file} -> ${specifier}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("a configuração do build, os comandos e o Compose não o citam", async () => {
    for (const file of ["next.config.ts", "package.json", "scripts/build-node.mjs", "Dockerfile", "docker-compose.yml", "docker-compose.prod.yml"]) {
      expect(await read(file), file).not.toMatch(TRACE);
    }
    // The standalone output only carries what the web imports, unless this option adds files by hand
    expect(await read("next.config.ts")).not.toContain("outputFileTracingIncludes");
  });

  it("os programas de dist não o carregam", async () => {
    const entries = /entryPoints: (\[[^\]]+\])/.exec(await read("scripts/build-node.mjs"));
    const entryPoints = JSON.parse(entries![1]!) as string[];
    expect(entryPoints.length).toBeGreaterThan(0);
    const { metafile } = await build({
      entryPoints,
      outdir: "dist",
      bundle: true,
      platform: "node",
      format: "esm",
      external: ["pg-native"],
      write: false,
      metafile: true,
      logLevel: "silent",
    });
    expect(Object.keys(metafile.inputs).filter((input) => input.startsWith("scripts/"))).toEqual([]);
  });

  it("as imagens finais só recebem a saída do build", async () => {
    // The build stage does copy the whole context; what ships is what these lines take from it
    const stages = (await read("Dockerfile")).split(/^FROM /m).slice(1);
    const copies = stages.filter((stage) => !/ AS build\s/.test(stage)).map((stage) => stage.match(/^(?:COPY|ADD) .*$/gm));
    expect(copies).toEqual([
      ["COPY --from=build --chown=node:node /app/.next/standalone ./", "COPY --from=build --chown=node:node /app/.next/static ./.next/static"],
      ["COPY --from=build --chown=node:node /app/dist ./dist", "COPY --from=build --chown=node:node /app/drizzle ./drizzle"],
    ]);
  });
});
