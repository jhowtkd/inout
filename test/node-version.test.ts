import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The Node version is pinned in two places that have to stay the same: the base image of the Dockerfile (an exact version
// plus the digest of the multi-arch index, so a build never picks another Node unseen) and the version the CI installs
// (.node-version, read by actions/setup-node). Text only: no Docker, no network, no database.
//
// What text cannot prove is that the tag and the digest of the image are the same release, because Docker ignores the tag
// when a digest is present. docs/deploy.md says to take both from one `docker buildx imagetools inspect` and to check
// `node --version` in the built image.
//
// A Compose build argument named NODE_IMAGE would also replace the image without touching the Dockerfile. That is checked
// in prod-compose.test.ts, on the configuration `docker compose config` renders: a search of the Compose text takes a #
// inside quotes for a comment and misses the argument.
//
// The Dockerfile and the workflows are read by lines: the project has no YAML parser, and one is not worth a dependency
// here. So a form these readers do not understand counts as a failure, never as a file with nothing to check.

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
/** A line of YAML without its comment: a `#` opens one at the start of the line or after a space. */
const withoutComment = (line: string) => line.replace(/(^|\s)#.*$/, "");
/** A value without its quotes, single or double. */
const unquote = (value: string) => value.replace(/^(["'])(.*)\1$/, "$2");

/** node:<major>.<minor>.<patch>[-variant]@sha256:<digest>: the one shape that cannot move. */
const PINNED_NODE_IMAGE = /^node:(\d+\.\d+\.\d+)(?:-[a-z0-9.]+)?@sha256:[0-9a-f]{64}$/;
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
/** How a FROM reads the argument that holds the pin: ${NODE_IMAGE} or $NODE_IMAGE. */
const READS_PIN = /^\$(\{NODE_IMAGE\}|NODE_IMAGE)$/;

// ---- Dockerfile ---------------------------------------------------------------------------------------------------------

interface Instruction {
  line: number;
  text: string;
}

/** One entry per instruction, continued lines joined; `line` is where it starts. Blank and comment lines are skipped, as Docker does. */
function instructions(dockerfile: string): Instruction[] {
  const found: Instruction[] = [];
  let open: Instruction | null = null; // the instruction whose last line ended in a backslash
  dockerfile.split(/\r?\n/).forEach((raw, index) => {
    if (/^\s*(#.*)?$/.test(raw)) return;
    const current = open ?? { line: index + 1, text: "" };
    if (!open) found.push(current);
    current.text += raw.replace(/\\\s*$/, " ");
    open = /\\\s*$/.test(raw) ? current : null;
  });
  return found;
}

/** The image with its $VAR and ${VAR} filled in; null when a `$` is left: a variable with no value, or a form not read (${VAR:-fallback}). */
function expand(image: string, args: Map<string, string | null>): string | null {
  const text = image.replace(/\$\{(\w+)\}|\$(\w+)/g, (match, braced?: string, bare?: string) => args.get(braced ?? bare ?? "") ?? match);
  return text.includes("$") ? null : text;
}

/** Whether the repository of an image reference is `node`, on any registry and however it is spelled (the digest and the tag do not count). */
const isNodeImage = (image: string) => image.replace(/@.*$/, "").replace(/:[^/:]*$/, "").split("/").at(-1) === "node";

interface NodeStage {
  line: number;
  /** The image as the FROM writes it. */
  written: string;
  /** With the ARGs filled in; null when it cannot be (such a FROM could hide a Node image, so it is kept). */
  resolved: string | null;
}

/**
 * The FROM lines that run a Node image. A FROM can read only the ARGs declared before the first FROM; a FROM of an earlier
 * stage (`FROM build`) is not an image, and a stage may be named node.
 */
function nodeStages(dockerfile: string): NodeStage[] {
  const args = new Map<string, string | null>(); // a name with no default maps to null
  const names = new Set<string>(); // the stages named so far
  const found: NodeStage[] = [];
  let started = false; // the first FROM has been seen
  for (const { line, text } of instructions(dockerfile)) {
    const [keyword = "", ...tokens] = text.trim().split(/\s+/);
    const instruction = keyword.toUpperCase();
    if (instruction === "ARG" && !started) {
      for (const token of tokens) {
        const [name = "", ...value] = token.split("=");
        args.set(name, value.length > 0 ? unquote(value.join("=")) : null);
      }
    }
    if (instruction !== "FROM") continue;
    started = true;
    const [written = "", as, name] = tokens.filter((token) => !token.startsWith("--")); // a flag such as --platform comes first
    if (!names.has(written.toLowerCase())) {
      const resolved = expand(written, args);
      if (resolved === null || isNodeImage(resolved)) found.push({ line, written, resolved });
    }
    if (as?.toUpperCase() === "AS" && name) names.add(name.toLowerCase());
  }
  return found;
}

/**
 * What is wrong with the Node images: each one is an exact version with a digest, and the pin is written once, in the
 * NODE_IMAGE argument that every stage reads (so they all end up on the same image).
 */
function imageProblems(stages: NodeStage[]): string[] {
  return stages.flatMap(({ line, written, resolved }) => {
    const stage = `Dockerfile:${line}: FROM ${written}`;
    if (resolved === null) return [`${stage} uses an ARG with no value before the first FROM, or an expansion this check does not read`];
    if (!PINNED_NODE_IMAGE.test(resolved)) return [`${stage} is ${resolved}, not an exact version with a digest`];
    if (!READS_PIN.test(written)) return [`${stage} does not read the NODE_IMAGE argument`];
    return [];
  });
}

// ---- Workflows (YAML) ---------------------------------------------------------------------------------------------------

interface SetupNodeStep {
  line: number;
  /** The `with:` inputs; null for a line that names setup-node in a form this reading does not understand. */
  inputs: Record<string, string> | null;
}

/** Whether a line has `uses` as a key, quoted or not: first on the line (`uses:`, `- uses:`) or inside braces (`{ uses: … }`). */
function hasUsesKey(text: string): boolean {
  const uses = /^\s*["']?uses["']?\s*:/;
  if (uses.test(text.replace(/^\s*-\s+/, ""))) return true;

  // Consume quoted values and Actions expressions whole: their punctuation is not YAML.
  // A flow map can still be open at the end of the line.
  let depth = 0;
  for (const token of text.matchAll(/"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|\$\{\{.*?\}\}|[{},]/g)) {
    const mark = token[0];
    if (mark === "{") depth++;
    if (mark === "}") depth--;
    if (depth > 0 && (mark === "{" || mark === ",") && uses.test(text.slice(token.index + 1))) return true;
  }
  return false;
}

/**
 * The `with:` inputs of every actions/setup-node step. A reading by lines of the shape these workflows use: `uses:` and
 * `with:` are keys of the same step, in the same column, `with:` comes after `uses:`, and the value of `uses:` may be
 * quoted or on the next indented line. A line with the key `uses` that names setup-node in any other form gets null inputs;
 * workflowProblems reports it: a step this reading cannot see must not pass for a step that is fine. A line that names
 * setup-node without that key (the title of a step, a `run:`) calls nothing, so it is not a step.
 */
function setupNodeSteps(workflow: string): SetupNodeStep[] {
  const lines = workflow.split(/\r?\n/).map(withoutComment);
  const steps: SetupNodeStep[] = [];
  let stepColumn: number | undefined;
  lines.forEach((text, index) => {
    const indent = text.search(/\S/);
    if (indent < 0) return;
    // A dash inside a run script is not a new step. Check the current step's indentation first.
    if (stepColumn !== undefined && indent > stepColumn) return;
    if (stepColumn === undefined || indent < stepColumn) stepColumn = /^\s*-\s+(?!\s|\{)/.exec(text)?.[0].length;
    if (/^\s*(?:-\s+)?["']?with["']?\s*:/.test(text)) return; // action inputs, even in a flow map

    // Keep a block marker in the joined text so the unsupported form is reported, not silently skipped.
    const continuedUses = /^\s*(?:-\s+)?["']?uses["']?\s*:\s*(?:[|>]-?)?\s*$/.test(text);
    if (continuedUses && stepColumn !== undefined) {
      const next = lines.slice(index + 1).find((line) => /\S/.test(line)) ?? "";
      if (next.search(/\S/) > stepColumn) text += " " + next.trim();
    }
    if (!/setup-node/i.test(text) || !hasUsesKey(text)) return;
    const uses = /^(\s*)(- )?uses:\s*(.*?)\s*$/.exec(text);
    if (!uses || !/^actions\/setup-node@/i.test(unquote(uses[3] ?? ""))) {
      steps.push({ line: index + 1, inputs: null });
      return;
    }
    const column = (uses[1]?.length ?? 0) + (uses[2] ? 2 : 0); // where the keys of this step start
    const inputs: Record<string, string> = {};
    let inWith = false;
    for (const next of lines.slice(index + 1)) {
      if (/^\s*$/.test(next)) continue; // a blank line, or a comment line: its comment is already gone
      const indent = next.length - next.trimStart().length;
      if (indent < column) break; // the next step, or the end of the list
      if (indent === column) {
        inWith = /^with:\s*$/.test(next.trim());
        continue;
      }
      const input = inWith ? /^([\w-]+):\s*(.*?)\s*$/.exec(next.trim()) : null;
      if (input?.[1]) inputs[input[1]] = unquote(input[2] ?? "");
    }
    steps.push({ line: index + 1, inputs });
  });
  return steps;
}

/**
 * What is wrong with the Node a workflow installs, set against the version the Dockerfile pins. A job that reads
 * .node-version installs what that file says, and the repository test holds the file equal to the Dockerfile.
 */
function workflowProblems(file: string, workflow: string, wanted: string | null): string[] {
  return setupNodeSteps(workflow).flatMap(({ line, inputs }) => {
    const where = `${file}:${line}`;
    if (inputs === null) return [`${where}: setup-node in a form this check cannot read; write it as a "uses: actions/setup-node@…" step`];
    const inline = inputs["node-version"];
    const versionFile = inputs["node-version-file"];
    if (inline !== undefined && versionFile !== undefined) return [`${where}: setup-node has node-version and node-version-file; keep one`];
    if (inline === undefined) {
      if (versionFile === undefined) return [`${where}: setup-node has no node-version or node-version-file`];
      return versionFile === ".node-version" ? [] : [`${where}: node-version-file is ${versionFile}; use .node-version`];
    }
    if (!EXACT_VERSION.test(inline)) return [`${where}: Node ${inline} is not an exact version (major.minor.patch)`];
    if (inline !== wanted) return [`${where}: installs Node ${inline}, and the Dockerfile pins ${wanted ?? "no exact version"}`];
    return [];
  });
}

// ---- The repository -----------------------------------------------------------------------------------------------------

describe("pinned Node version", () => {
  const stages = nodeStages(read("Dockerfile")); // the Dockerfile is read once, and every check below gets these stages
  const version = PINNED_NODE_IMAGE.exec(stages[0]?.resolved ?? "")?.[1] ?? null; // every stage reads one argument, so the first speaks for all

  it("pins every Node image of the Dockerfile: an exact version and the digest of the index, written once in the NODE_IMAGE argument", () => {
    expect(stages.length, "FROM lines with a Node image").toBeGreaterThan(0);
    expect(imageProblems(stages)).toEqual([]);
  });

  it("has the same version in .node-version, which local tools read, as in the Dockerfile", () => {
    expect(version, "an exact Node version in the Dockerfile").not.toBeNull();
    expect(read(".node-version").trim()).toBe(version);
  });

  it("installs that same version in every job of the CI", () => {
    const directory = join(ROOT, ".github/workflows");
    const files = readdirSync(directory).filter((name) => /\.ya?ml$/.test(name));
    const workflows = files.map((name) => ({ name, text: readFileSync(join(directory, name), "utf8") }));
    expect(workflows.flatMap(({ text }) => setupNodeSteps(text)).length, "actions/setup-node steps").toBeGreaterThan(0);
    for (const { name, text } of workflows) {
      expect(workflowProblems(name, text, version)).toEqual([]);
    }
  });
});

// ---- The checks know how to fail ----------------------------------------------------------------------------------------
// A guard that never fails proves nothing: each way of letting the pin slip is fed to the checks above. A rejection names
// its reason, so a case cannot pass by failing for another one, and an acceptance counts what it read, so it cannot pass
// by having read nothing.

const DIGEST = `sha256:${"0123456789abcdef".repeat(4)}`; // 64 hex characters
const PINNED = `node:24.24.0-alpine3.25@${DIGEST}`;
const PIN_ARG = "${NODE_IMAGE}";
const lines = (...parts: string[]) => parts.join("\n");
const withArg = (...parts: string[]) => lines(`ARG NODE_IMAGE=${PINNED}`, ...parts); // a Dockerfile whose argument is pinned

describe("the Node image checks on a Dockerfile", () => {
  const NOT_PINNED = "not an exact version with a digest";

  it.each([
    ["a floating tag", "FROM node:24-alpine", NOT_PINNED],
    ["an exact version without the digest", "FROM node:24.24.0-alpine3.25", NOT_PINNED],
    ["a floating tag with the digest", `FROM node:24-alpine@${DIGEST}`, NOT_PINNED],
    ["a FROM written the long way: lowercase, platform flag, registry, no tag", "from --platform=linux/amd64 docker.io/library/node", NOT_PINNED],
    ["a stage that writes the pinned image instead of reading the ARG", withArg(`FROM ${PIN_ARG} AS build`, `FROM ${PINNED} AS web`), "does not read the NODE_IMAGE"],
    ["an expansion with a fallback", withArg("FROM ${NODE_IMAGE:-node:24-alpine}"), "an expansion this check does not read"],
  ])("flags %s", (_what, dockerfile, reason) => {
    expect(imageProblems(nodeStages(dockerfile))).toEqual([expect.stringContaining(reason)]);
  });

  it.each([
    ["the ARG read in both spellings, with a quoted default", lines(`ARG NODE_IMAGE="${PINNED}"`, `FROM ${PIN_ARG} AS build`, "FROM $NODE_IMAGE AS web"), 2],
    [
      "a FROM split over lines, with a blank and a comment line in the middle, a stage called node, and an image that is not Node",
      withArg("FROM \\", "", "# a comment", `  ${PIN_ARG} AS node`, "FROM node AS worker", "FROM alpine:3.25.0"),
      1,
    ],
  ])("accepts %s", (_what, dockerfile, count) => {
    const stages = nodeStages(dockerfile);
    expect(stages, "Node stages read").toHaveLength(count);
    expect(imageProblems(stages)).toEqual([]);
  });
});

describe("the Node version checks on a workflow", () => {
  const wanted = "24.24.0";
  const job = (name: string, ...inputs: string[]) =>
    lines(`  ${name}:`, "    steps:", "      - uses: actions/setup-node@v7", "        with:", ...inputs.map((input) => `          ${input}`), "      - run: pnpm install");
  const workflow = (...jobs: string[]) => lines("jobs:", ...jobs);
  const quoted = (text: string, quote: string) => text.replace("uses: actions/setup-node@v7", `uses: ${quote}actions/setup-node@v7${quote}`);
  const named = (text: string) => text.replace("      - uses:", "      - name: Instalar Node com actions/setup-node\n        uses:"); // `uses` is not the first key, and the title names the action
  const check = (text: string) => workflowProblems("ci.yml", text, wanted);

  it.each([
    ["a major version", workflow(job("verify", "node-version: 24", "cache: pnpm")), "not an exact version"],
    ["an exact version that differs from the Dockerfile", workflow(job("verify", "node-version: 24.23.0")), "installs Node 24.23.0"],
    ["another version file", workflow(job("verify", "node-version-file: .nvmrc")), "use .node-version"],
    ["both inputs at once", workflow(job("verify", "node-version: 24.24.0", "node-version-file: .node-version")), "keep one"],
    ["a uses value on the next indented line without a version", lines("- uses:", "    actions/setup-node@v5"), "has no node-version"],
    [
      "a different version after a comment and a blank line under uses",
      lines("- name: Setup Node", "  uses:", "    # action", "", "    actions/setup-node@v7", "  with:", "    node-version: 22.14.0"),
      "installs Node 22.14.0",
    ],
    ["a literal block under uses", lines("- uses: |-", "    actions/setup-node@v7"), "cannot read"],
    ["a folded block under uses", lines("- uses: >-", "    actions/setup-node@v7"), "cannot read"],
    ["no version at all", workflow(job("verify", "cache: pnpm")), "has no node-version"],
    ["a uses key after a comma in a flow map", "- { name: x, uses: actions/setup-node@v5 }", "cannot read"],
    ["a flow map closed on the next line", lines("- { name: Setup Node, uses: actions/setup-node@v7,", '    with: { node-version: "22.14.0" } }'), "cannot read"],
    ["a step in flow style, which this reading does not understand", workflow("  verify: { steps: [{ uses: actions/setup-node@v7 }] }"), "cannot read"],
    ["a step whose key uses is quoted, which it does not understand either", workflow(job("verify", "node-version: 24.24.0")).replace("- uses:", '- "uses":'), "cannot read"],
  ])("flags %s", (_what, text, reason) => {
    expect(check(text)).toEqual([expect.stringContaining(reason)]);
  });

  it("does not read uses in a quoted title with a matrix expression", () => {
    expect(hasUsesKey('- name: "Setup ${{ matrix.node }}, uses: x"')).toBe(false);
  });

  const quotings = [["not quoted", ""], ["in double quotes", '"'], ["in single quotes", "'"]];
  it.each(quotings)("flags the second job, which installs another Node, when its uses is %s", (_how, quote) => {
    const text = workflow(job("verify", "node-version: 24.24.0"), quoted(job("backup", "node-version: 24.23.0"), quote));
    const second = text.split("\n").flatMap((line, index) => (line.includes("setup-node") ? [index + 1] : []))[1];
    expect(check(text)).toEqual([`ci.yml:${second}: installs Node 24.23.0, and the Dockerfile pins ${wanted}`]);
  });

  it.each([
    ["an exact version, quoted, with a comment", workflow(job("verify", 'node-version: "24.24.0" # igual ao Dockerfile', "cache: pnpm")), 1],
    ["the .node-version file in every job", workflow(job("verify", "node-version-file: .node-version"), job("backup", "node-version-file: .node-version")), 2],
    ["a uses quoted with single quotes, in a step whose title names the action", quoted(named(workflow(job("verify", "node-version: 24.24.0"))), "'"), 1],
    ["a uses value on the next indented line with a version file", lines("- uses:", "    actions/setup-node@v5", "  with:", "    node-version-file: .node-version"), 1],
    ["a title mentioning setup-node and a comma before uses", '- name: "Instala actions/setup-node, uses: cache"', 0],
    ["a quoted title with a brace and comma", '- name: "Setup { actions/setup-node, uses: x"', 0],
    ["a title with punctuation inside an Actions expression", "- name: ${{ format('actions/setup-node {0}, uses: x', matrix.node) }}", 0],
    ["a sibling key after an empty uses", lines("- uses:", "  name: actions/setup-node"), 0],
    ["a sibling key after a comment under uses", lines("- uses:", "    # action", "", "  name: actions/setup-node"), 0],
    ["a YAML example in a run script", lines("- run: |", "    - uses:", "        actions/setup-node@v7"), 0],
    ["a multiline uses input of another action", lines("- uses: example/action@v1", "  with:", "    uses:", "      actions/setup-node@v7"), 0],
    ["a uses input in a flow map of another action", lines("- uses: example/action@v1", "  with: { uses: actions/setup-node@v7 }"), 0],
    ["a workflow that installs no Node", lines("jobs:", "  lint:", "    steps:", "      - run: echo oi"), 0],
  ])("accepts %s", (_what, text, steps) => {
    expect(setupNodeSteps(text), "setup-node steps read").toHaveLength(steps);
    expect(check(text)).toEqual([]);
  });
});
