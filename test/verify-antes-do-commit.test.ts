import { execFile, spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { globSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { describe, expect, it, type TestContext } from "vitest";
import { PATHS } from "../scripts/verificacao/caminhos.mjs";

// The skill `verify` tests the app before a commit, and nobody watches the promises it stands on: it tests exactly what is
// staged, changes nothing in the repository, stops after three broken attempts and never says it verified when it did not.
// Here its command and the blocks of docs/agents/verificacao.md run for real in a throwaway repository, with stand-ins
// for podman, the build and the app: no container, port or network.

const SCRIPT = "scripts/verificacao/antes-do-commit.sh";
const GUIDE = "docs/agents/verificacao.md";
const SKILL = ".claude/skills/verify/SKILL.md";
const ALL_OK = "RESUMO=caminho 1 ok, caminho 2 ok, caminho 3 ok";
const BROKEN = "RESUMO=caminho 1 ok, caminho 2 QUEBRADO, caminho 3 ok";

/** A repository, a home and stand-ins of its own, so the tests can run side by side (hence the cleanup of the test's own context). */
async function sandbox({ onTestFinished }: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "verify-")));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const repo = join(root, "repo");
  const env = {
    PATH: `${join(root, "bin")}:${process.env.PATH}`, HOME: home, LANG: "C.UTF-8", NODE_ENV: "test", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.test", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.test",
  } as const;

  const run = (file: string, args: string[]) =>
    new Promise<{ code: number; out: string }>((resolve) => {
      execFile(file, args, { cwd: repo, env }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code) : 0, out: stdout + stderr }));
    });
  const git = async (...args: string[]) => {
    const { code, out } = await run("git", args);
    if (code !== 0) throw new Error(`git ${args.join(" ")}: ${out}`);
    return out.trim();
  };
  const verify = (...args: string[]) => run("bash", [SCRIPT, "--sem-tela", "teste", ...args]);
  const put = async (file: string, text: string) => {
    await mkdir(join(repo, file, ".."), { recursive: true });
    await writeFile(join(repo, file), text);
  };
  const stage = async (file: string, text: string) => {
    await put(file, text);
    await git("add", file);
  };
  /** What the stand-ins answer: exit codes and output, read from files of the fake home. */
  const answer = (name: string, text: string) => writeFile(join(home, name), text);
  const stub = (path: string, body: string) => writeFile(path, `#!/bin/bash\n${body}\n`, { mode: 0o755 });

  const tools = join(home, ".t3/projects/fabrica/scripts");
  const programs = join(home, "arvore/node_modules/.bin");
  for (const folder of [tools, programs, join(root, "bin"), join(repo, "docs/agents")]) await mkdir(folder, { recursive: true });
  await writeFile(join(tools, "build-verificacao.py"), [
    "import os, pathlib, sys",
    "home = pathlib.Path(os.environ['HOME'])",
    "(home / 'candidate').write_text(sys.argv[2])",
    "code = int((home / 'build-exit').read_text())",
    // The words of the real script: 1 is the build of the change failing, 3 is its time limit
    "print({0: f'ARVORE={home}/arvore', 1: 'build: 9 s', 3: 'TETO: a verificação passou de 20 min e parou.'}[code])",
    "sys.exit(code)",
  ].join("\n"));
  await stub(join(programs, "next"), `cat "${home}/server-log" && touch "${home}/ready-$PPID"\nexec sleep 60`);
  await stub(join(programs, "tsx"), "exit 0");
  await stub(join(root, "bin/podman"), `case "$1 $2 $3" in
    *Rootless*) echo "true v2" ;;
    *GraphRoot*) echo "$HOME" ;;
    "run -d"*) echo "id-$RANDOM" ;;
    wait*) eval "$(cat "$HOME/during")"; cat "$HOME/browser-exit" ;;
    logs*) cat "$HOME/browser-log" ;;
  esac`);
  // Report readiness only after this run's server wrote its log, just like the real HTTP probe.
  await stub(join(root, "bin/curl"), `for ((i=0; i<200; i++)); do
    [[ -f "${home}/ready-$PPID" ]] && exit 0
    sleep 0.01
  done
  exit 1`);
  for (const name of ["npm", "pnpm", "ss"]) await stub(join(root, "bin", name), "exit 0");
  await stub(join(root, "bin/df"), `printf 'cabecalho\\nx 1 1 99999999 1%% /\\n'`);
  await stub(join(root, "bin/awk"), `if [[ "\${!#}" == /proc/loadavg && ! -r /proc/loadavg ]]; then exec /usr/bin/awk "$1" <<< "${loadavg().join(" ")}"; fi
[[ "\${!#}" != /proc/meminfo ]] || exit "$(cat "$HOME/memory-exit")"\nexec /usr/bin/awk "$@"`);
  for (const [name, text] of Object.entries({
    "build-exit": "0", "memory-exit": "0", "browser-exit": "0", "browser-log": ALL_OK, "server-log": "Ready", during: "true",
  })) await answer(name, text);

  await cp("scripts/verificacao", join(repo, "scripts/verificacao"), { recursive: true });
  await cp(GUIDE, join(repo, GUIDE));
  await put("src/app/page.tsx", "antes\n");
  await git("init", "-q", "-b", "main");
  await git("add", "-A");
  await git("commit", "-q", "-m", "base");
  return { home, repo, env, run, git, verify, put, stage, answer };
}

describe.concurrent("o que a verify testa", { timeout: 60_000 }, () => {
  it("testa exatamente o que está preparado e não muda nada no repositório", async (context) => {
    const { home, repo, git, verify, put, stage } = await sandbox(context);
    await stage("src/app/page.tsx", "preparado\n");
    await put("src/app/page.tsx", "ainda não preparado\n");
    await put("rascunho.txt", "novo\n");
    const snapshot = async () => [
      await git("status", "--porcelain"), await git("write-tree"), await git("for-each-ref"), await git("reflog", "--all"),
      await git("stash", "list"), await readFile(join(repo, "src/app/page.tsx"), "utf8"),
    ];
    const before = await snapshot();

    const { code, out } = await verify();

    expect(code, out).toBe(0);
    expect(await snapshot()).toEqual(before);
    const candidate = await readFile(join(home, "candidate"), "utf8");
    const tree = await git("write-tree");
    expect(await git("rev-parse", `${candidate}^{tree}`)).toBe(tree);
    expect(await git("show", `${candidate}:src/app/page.tsx`)).toBe("preparado");
    expect(out).toContain("não está preparado:\nrascunho.txt\nsrc/app/page.tsx\n");
    expect(out.trim().split("\n").at(-1)).toMatch(new RegExp(
      `^verify: LIBERADO: caminho 1 ok, caminho 2 ok, caminho 3 ok, tela tocada não se aplica \\(teste\\) \\| consertos: nenhum \\| ` +
        `tentativa 1 de 3 \\| total \\d+s, espera da trava \\d+s \\| carga \\d+ → \\d+ em \\d+ CPUs \\| árvore ${tree.slice(0, 12)}$`,
    ));
    // The commit that follows has the tree of the line
    await git("commit", "-q", "-m", "mudança");
    expect(await git("rev-parse", "HEAD^{tree}")).toBe(tree);
  });

  it("recusa sem nada preparado, sem dizer a tela e com a conferência mexida só na pasta", async (context) => {
    const { run, verify, put, stage } = await sandbox(context);
    expect(await verify()).toMatchObject({ code: 2, out: expect.stringContaining("nada preparado") });
    await stage("src/app/page.tsx", "x\n");
    expect(await run("bash", [SCRIPT])).toMatchObject({ code: 2, out: expect.stringContaining("diga o que a mudança tocou") });
    expect((await run("bash", [SCRIPT, "--tela", "nao-existe.mjs"])).code).toBe(2);
    await put("scripts/verificacao/caminhos.mjs", "export const PATHS = [];\n");
    expect(await verify()).toMatchObject({ code: 2, out: expect.stringContaining("não preparada") });
  });

  it("pula só o que não chega à tela, dizendo que pulou e por quê", async (context) => {
    const { run, git, verify, stage } = await sandbox(context);
    for (const file of ["docs/x.md", "test/x.test.ts", ".github/workflows/ci.yml", "src/worker/x.ts", "src/import/x.ts"]) await stage(file, "x\n");
    const skipped = await verify();
    expect(skipped).toMatchObject({ code: 0, out: expect.stringMatching(/^verify: PULADA: nenhum dos 5 arquivos .+ \(.+\)\n$/) });

    for (const file of ["src/ads/x.ts", "package.json", "drizzle/x.sql", "scripts/verificacao/x.mjs", GUIDE]) {
      await git("reset", "-q", "--hard");
      await stage(file, "x\n");
      expect(await run("bash", [SCRIPT]), file).toMatchObject({ code: 2, out: expect.stringContaining("diga o que a mudança tocou") });
    }
  });

  it("nada do que pula em src é importado pela web, pela semente ou pelo login de teste", async () => {
    const skipped = /^ +(src\/\S+(?: \| src\/\S+)*)\) return 1/m.exec(await readFile(SCRIPT, "utf8"))![1]!.split(" | ").map((pattern) => pattern.replace("*", ""));
    expect(skipped).toContain("src/worker/");
    const entryPoints = [...globSync("src/app/**/{page,layout,route,error,not-found}.{ts,tsx}"), "src/db/migrate.ts", "src/db/seed.ts", "scripts/verificacao/entrar.ts"];
    const { metafile } = await build({
      entryPoints, outdir: "x", bundle: true, write: false, metafile: true, packages: "external", platform: "node", format: "esm", logLevel: "silent", loader: { ".css": "empty" },
    });
    const inputs = Object.keys(metafile.inputs);
    expect(inputs.length).toBeGreaterThan(100);
    expect(inputs.filter((input) => skipped.some((folder) => input.startsWith(folder)))).toEqual([]);
  });
});

describe.concurrent("o que a verify responde", { timeout: 60_000 }, () => {
  it("quebrou: conserta dizendo o quê, até três tentativas; um HEAD novo recomeça", async (context) => {
    const { git, verify, stage, answer } = await sandbox(context);
    await stage("src/app/page.tsx", "x\n");
    await answer("browser-exit", "1");
    await answer("browser-log", `caminho 2 QUEBRADO (1.0 s): Criar\n  - caminhos.mjs:9: não aconteceu\n${BROKEN}`);
    const first = await verify();
    expect(first).toMatchObject({ code: 1, out: expect.stringContaining("  - caminhos.mjs:9: não aconteceu\n") });
    expect(first.out).toContain("verify: QUEBRADO, sem commit: caminho 1 ok, caminho 2 QUEBRADO, caminho 3 ok");

    expect(await verify()).toMatchObject({ code: 2, out: expect.stringContaining("diga o que consertou") });
    expect(await verify("--conserto", "a consulta")).toMatchObject({ code: 1, out: expect.stringContaining("consertos: a consulta | tentativa 2 de 3") });
    expect(await verify("--conserto", "o botão")).toMatchObject({ code: 1, out: expect.stringContaining("consertos: a consulta; o botão | tentativa 3 de 3") });
    await answer("browser-exit", "0");
    await answer("browser-log", ALL_OK);
    expect(await verify("--conserto", "tudo")).toMatchObject({ code: 2, out: expect.stringContaining("já foram 3 tentativas quebradas: pare e relate") });

    await git("commit", "-q", "-m", "ordem da pessoa");
    await stage("src/app/page.tsx", "y\n");
    expect(await verify()).toMatchObject({ code: 0, out: expect.stringContaining("consertos: nenhum | tentativa 1 de 3") });
  });

  it("app que não sobe e erro no log do servidor também são quebra", async (context) => {
    const { verify, stage, answer } = await sandbox(context);
    await stage("src/app/page.tsx", "x\n");
    await answer("server-log", "⨯ Error: falhou");
    expect(await verify()).toMatchObject({ code: 1, out: expect.stringContaining("caminho 3 ok, erro no log do servidor") });
    await answer("build-exit", "1");
    expect(await verify("--conserto", "x")).toMatchObject({ code: 1, out: expect.stringContaining("sem commit: o app não subiu") });
  });

  // None of these may read as tested, nor cost an attempt
  const unverified = async ({ verify }: Awaited<ReturnType<typeof sandbox>>, reason: string, ...args: string[]) => {
    const { code, out } = await verify(...args);
    expect({ code, line: out.trim().split("\n").at(-1) }, out).toEqual({ code: 75, line: expect.stringContaining(`verify: NÃO VERIFICADO, sem commit (${reason}) | total `) });
    expect(out).not.toContain("LIBERADO");
    return out;
  };

  it("não verificado: a trava não veio no tempo", async (context) => {
    const box = await sandbox(context);
    await box.stage("src/app/page.tsx", "x\n");
    const holder = spawn("flock", [join(box.home, ".t3/fabrica-verificacao.lock"), "sh", "-c", "echo pronto; exec sleep 60"], { env: box.env, detached: true });
    await new Promise((resolve) => holder.stdout.once("data", resolve));
    expect(await unverified(box, "a trava da máquina não veio", "--espera", "1")).toMatch(/espera da trava [1-9]\d*s \| carga \d+ → \d+ em \d+ CPUs\n$/);
    process.kill(-holder.pid!);
    await new Promise((resolve) => holder.once("close", resolve));
    expect(await box.verify()).toMatchObject({ code: 0, out: expect.stringContaining("tentativa 1 de 3") });
  });

  it("não verificado: a máquina ou o navegador não deixaram", async (context) => {
    const box = await sandbox(context);
    await box.stage("src/app/page.tsx", "x\n");
    await box.answer("memory-exit", "1");
    await unverified(box, "o ambiente do roteiro não ficou pronto");
    await box.answer("memory-exit", "0");
    await box.answer("build-exit", "3");
    await unverified(box, "a máquina não deixou o app subir");
    await box.answer("build-exit", "0");
    await box.answer("browser-log", "não diz o que percorreu");
    await unverified(box, "o navegador não disse o que percorreu");
    await box.answer("browser-exit", "1");
    await unverified(box, "o navegador não chegou ao fim");
  });

  it("não verificado: o que está preparado ou a conferência mudou durante o teste", async (context) => {
    const box = await sandbox(context);
    await box.stage("src/app/page.tsx", "x\n");
    await box.answer("during", `echo >> ${join(box.repo, "scripts/verificacao/caminhos.mjs")}`);
    await unverified(box, "o que está preparado mudou durante o teste");
    await box.git("checkout", "-q", "scripts");
    await box.answer("during", `cd ${box.repo} && echo outro > src/app/page.tsx && git add -A`);
    await unverified(box, "o que está preparado mudou durante o teste");
    await box.answer("during", "true");
    expect(await box.verify()).toMatchObject({ code: 0, out: expect.stringContaining("tentativa 1 de 3") });
  });
});

describe("o navegador", () => {
  it("roteiro de tela que não carrega é quebra, e não cala o que os caminhos responderam", async ({ onTestFinished }) => {
    const folder = await realpath(await mkdtemp(join(tmpdir(), "percorrer-")));
    onTestFinished(() => rm(folder, { recursive: true, force: true }));
    const library = join(folder, "node_modules/playwright-core");
    await mkdir(library, { recursive: true });
    await writeFile(join(library, "package.json"), '{ "type": "module", "main": "index.js" }');
    // A browser that opens nothing: every path breaks at its first step
    await writeFile(join(library, "index.js"), 'export const chromium = { launch: async () => ({ newContext: async () => { throw new Error("sem navegador"); }, close: async () => {} }) };');
    await writeFile(join(folder, "sessoes.json"), "{}");
    await cp("scripts/verificacao/caminhos.mjs", join(folder, "caminhos.mjs"));
    const script = await readFile("scripts/verificacao/percorrer.mjs", "utf8");
    await writeFile(join(folder, "percorrer.mjs"), script.replace("/sessao/sessoes.json", join(folder, "sessoes.json")));
    await writeFile(join(folder, "tela.mjs"), "export default async ( => {};\n");

    const { code, out } = await new Promise<{ code: unknown; out: string }>((resolve) => {
      execFile(process.execPath, ["percorrer.mjs"], { cwd: folder }, (error, stdout, stderr) => resolve({ code: error?.code, out: stdout + stderr }));
    });

    expect(code, out).toBe(1);
    expect(out).toMatch(/\nRESUMO=caminho 1 QUEBRADO, caminho 2 QUEBRADO, caminho 3 QUEBRADO, tela tocada QUEBRADO\n$/);
  });
});

describe("a skill", () => {
  it("tem o que o Claude Code exige para rodá-la antes de cada commit", async () => {
    const [, frontmatter, body] = /^---\n([\s\S]+?)\n---\n([\s\S]+)$/.exec(await readFile(SKILL, "utf8"))!;
    const fields = Object.fromEntries(frontmatter!.split("\n").map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 2)]));
    // Any other field could stop Claude from calling it on its own, or move it to another context
    expect(Object.keys(fields)).toEqual(["name", "description"]);
    expect(fields.name).toBe("verify");
    expect(fields.description!.length).toBeLessThan(1536);
    expect(fields.description).not.toMatch(/: |[<>]/);
    expect(body).toContain(SCRIPT);
  });

  it("lista os mesmos caminhos que o navegador percorre, na mesma ordem", async () => {
    const listed = [...(await readFile(SKILL, "utf8")).split("Para trocar um")[0]!.matchAll(/^\d\. (.+)$/gm)].map(([, name]) => name);
    expect(listed).toEqual(PATHS.map((path) => path.name));
    expect(listed).toHaveLength(3);
  });
});
