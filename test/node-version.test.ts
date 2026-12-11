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

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

/** node:<major>.<minor>.<patch>[-variant]@sha256:<digest>: the one shape that cannot move. */
const PINNED_NODE_IMAGE = /^node:(\d+\.\d+\.\d+)(?:-[a-z0-9.]+)?@sha256:[0-9a-f]{64}$/;
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
/** How a FROM reads the argument that holds the pin: ${NODE_IMAGE} or $NODE_IMAGE. */
const READS_PIN = /^\$(\{NODE_IMAGE\}|NODE_IMAGE)$/;

// ---- Dockerfile ---------------------------------------------------------------------------------------------------------

interface Instruction {
  line: number;
  keyword: string;
  text: string;
}

/** One entry per instruction: comments dropped, continued lines joined, `line` is where the instruction starts. */
function instructions(dockerfile: string): Instruction[] {
  const lines = dockerfile.split(/\r?\n/);
  const found: Instruction[] = [];
  for (let index = 0; index < lines.length; index++) {
    if (/^\s*(#.*)?$/.test(lines[index] ?? "")) continue;
    const line = index + 1;
    let joined = "";
    for (; index < lines.length; index++) {
      const current = lines[index] ?? "";
      if (/^\s*#/.test(current)) continue; // Docker skips a comment line in the middle of a continued instruction
      joined += current.replace(/\\\s*$/, " ");
      if (!/\\\s*$/.test(current)) break;
    }
    const [, keyword = "", text = ""] = /^\s*(\S+)\s*(.*?)\s*$/.exec(joined) ?? [];
    found.push({ line, keyword: keyword.toUpperCase(), text });
  }
  return found;
}

/** The ARGs declared before the first FROM, the only ones a FROM line can read. A name with no default maps to null. */
function globalArgs(items: Instruction[]): Map<string, string | null> {
  const args = new Map<string, string | null>();
  for (const { keyword, text } of items) {
    if (keyword === "FROM") break;
    if (keyword !== "ARG") continue;
    for (const token of text.split(/\s+/)) {
      const [name = "", ...value] = token.split("=");
      args.set(name, value.length > 0 ? value.join("=").replace(/^(["'])(.*)\1$/, "$2") : null);
    }
  }
  return args;
}

/** The image with its $VAR and ${VAR} filled in; null when one has no value or the form is not read (${VAR:-fallback}). */
function expand(image: string, args: Map<string, string | null>): string | null {
  let missing = false;
  const text = image.replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (_match, braced?: string, bare?: string) => {
    const value = args.get(braced ?? bare ?? "") ?? null;
    if (value === null) missing = true;
    return value ?? "";
  });
  return missing || text.includes("$") ? null : text;
}

/** Whether the repository of an image reference is `node`, on any registry and however it is spelled. */
function isNodeImage(image: string): boolean {
  const named = image.split("@")[0] ?? "";
  const colon = named.lastIndexOf(":");
  const repository = colon > named.lastIndexOf("/") ? named.slice(0, colon) : named;
  return repository.split("/").at(-1) === "node";
}

interface NodeStage {
  line: number;
  /** The image as the FROM writes it. */
  written: string;
  /** With the ARGs filled in; null when it cannot be (such a FROM could hide a Node image, so it is kept). */
  resolved: string | null;
}

/** The FROM lines that run a Node image. A FROM of an earlier stage (`FROM build`) is not an image, and a stage may be named node. */
function nodeStages(dockerfile: string): NodeStage[] {
  const items = instructions(dockerfile);
  const args = globalArgs(items);
  const stages = new Set<string>();
  const found: NodeStage[] = [];
  for (const { line, keyword, text } of items) {
    if (keyword !== "FROM") continue;
    const tokens = text.split(/\s+/).filter((token) => !token.startsWith("--")); // --platform=...
    const written = tokens[0] ?? "";
    if (!stages.has(written.toLowerCase())) {
      const resolved = expand(written, args);
      if (resolved === null || isNodeImage(resolved)) found.push({ line, written, resolved });
    }
    if (tokens[1]?.toUpperCase() === "AS" && tokens[2]) stages.add(tokens[2].toLowerCase());
  }
  return found;
}

/** The Node images that are not an exact version with a digest. */
function unpinnedNodeImages(dockerfile: string): string[] {
  return nodeStages(dockerfile).flatMap(({ line, written, resolved }) => {
    if (resolved === null) return [`Dockerfile:${line}: FROM ${written} uses an ARG with no value before the first FROM`];
    if (!PINNED_NODE_IMAGE.test(resolved)) return [`Dockerfile:${line}: FROM ${written} is ${resolved}, not an exact version with a digest`];
    return [];
  });
}

/** The pin is written once: every Node stage reads the NODE_IMAGE argument, and all of them end up on the same image. */
function pinProblems(dockerfile: string): string[] {
  const stages = nodeStages(dockerfile);
  const problems = stages
    .filter(({ written }) => !READS_PIN.test(written))
    .map(({ line, written }) => `Dockerfile:${line}: FROM ${written} does not read the NODE_IMAGE argument`);
  const images = new Set(stages.map(({ resolved }) => resolved));
  if (images.size > 1) problems.push(`the stages use ${images.size} different Node images: ${[...images].join(", ")}`);
  return problems;
}

/** The Node version of the Dockerfile, or null when its Node images are not all pinned to one version. */
function dockerfileNodeVersion(dockerfile: string): string | null {
  const versions = new Set(nodeStages(dockerfile).map(({ resolved }) => PINNED_NODE_IMAGE.exec(resolved ?? "")?.[1] ?? null));
  return versions.size === 1 ? ([...versions][0] ?? null) : null;
}

// ---- Workflows ----------------------------------------------------------------------------------------------------------

/** A line of YAML without its comment: a `#` opens one at the start of the line or after a space. */
const withoutComment = (line: string) => line.replace(/(^|\s)#.*$/, "");
/** A YAML scalar without its quotes, single or double. */
const unquote = (value: string) => value.replace(/^(["'])(.*)\1$/, "$2");

interface SetupNodeStep {
  line: number;
  /** The `with:` inputs; null for a line that names setup-node in a form this reading does not understand. */
  inputs: Record<string, string> | null;
}

/**
 * The `with:` inputs of every actions/setup-node step. A reading by lines of the shape these workflows use: `uses:` and
 * `with:` are keys of the same step, in the same column, `with:` comes after `uses:`, and the value of `uses:` may be
 * quoted. The project has no YAML parser, so a line that names setup-node without being such a `uses:` is kept with null
 * inputs and workflowProblems reports it: a step this reading cannot see must not pass for a step that is fine.
 */
function setupNodeSteps(workflow: string): SetupNodeStep[] {
  const lines = workflow.split(/\r?\n/).map(withoutComment);
  const steps: SetupNodeStep[] = [];
  lines.forEach((text, index) => {
    if (!/setup-node/i.test(text)) return;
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

/** What is wrong with the Node a workflow installs, set against the version the Dockerfile pins. */
function workflowProblems(file: string, workflow: string, wanted: string | null, readVersionFile: () => string): string[] {
  return setupNodeSteps(workflow).flatMap(({ line, inputs }) => {
    const where = `${file}:${line}`;
    if (inputs === null) return [`${where}: setup-node in a form this check cannot read; write it as a "uses: actions/setup-node@…" step`];
    const inline = inputs["node-version"];
    const versionFile = inputs["node-version-file"];
    if (inline !== undefined && versionFile !== undefined) return [`${where}: setup-node has node-version and node-version-file; keep one`];
    if (inline === undefined && versionFile === undefined) return [`${where}: setup-node has no node-version or node-version-file`];
    if (versionFile !== undefined && versionFile !== ".node-version") return [`${where}: node-version-file is ${versionFile}; use .node-version`];
    const version = (inline ?? readVersionFile()).trim();
    if (!EXACT_VERSION.test(version)) return [`${where}: Node ${version} is not an exact version (major.minor.patch)`];
    if (version !== wanted) return [`${where}: installs Node ${version}, and the Dockerfile pins ${wanted ?? "no exact version"}`];
    return [];
  });
}

// ---- Compose ------------------------------------------------------------------------------------------------------------

/** Whether a Compose file names NODE_IMAGE outside its comments: a build argument by that name would replace the pin without touching the Dockerfile. */
const namesNodeImage = (compose: string) => compose.split(/\r?\n/).some((line) => withoutComment(line).includes("NODE_IMAGE"));

// ---- The repository -----------------------------------------------------------------------------------------------------

describe("pinned Node version", () => {
  const dockerfile = read("Dockerfile");
  const version = dockerfileNodeVersion(dockerfile);

  it("gives every Node image of the Dockerfile an exact version and the digest of the index", () => {
    expect(nodeStages(dockerfile).length, "FROM lines with a Node image").toBeGreaterThan(0);
    expect(unpinnedNodeImages(dockerfile)).toEqual([]);
  });

  it("writes that image once, in the NODE_IMAGE argument that every stage reads", () => {
    expect(pinProblems(dockerfile)).toEqual([]);
    for (const file of ["docker-compose.yml", "docker-compose.prod.yml"]) {
      expect(namesNodeImage(read(file)), `${file} must not set NODE_IMAGE`).toBe(false);
    }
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
      expect(workflowProblems(name, text, version, () => read(".node-version"))).toEqual([]);
    }
  });
});

// ---- The checks know how to fail ----------------------------------------------------------------------------------------
// A guard that never fails proves nothing: each way of letting the pin slip is fed to the checks above.

const DIGEST = `sha256:${"0123456789abcdef".repeat(4)}`; // 64 hex characters
const PINNED = `node:24.24.0-alpine3.25@${DIGEST}`;
const PIN_ARG = "${NODE_IMAGE}";
const lines = (...parts: string[]) => parts.join("\n");

describe("the Node image checks on a Dockerfile", () => {
  it.each([
    ["a floating tag", "FROM node:24-alpine AS build"],
    ["the bare name, which is latest", "FROM node AS build"],
    ["an exact version without the digest", "FROM node:24.24.0-alpine3.25 AS build"],
    ["a digest without a version", `FROM node@${DIGEST} AS build`],
    ["a major tag with the digest", `FROM node:24-alpine@${DIGEST} AS build`],
    ["latest with the digest", `FROM node:latest@${DIGEST} AS build`],
    ["a digest cut short", "FROM node:24.24.0-alpine3.25@sha256:0b0195 AS build"],
    ["another spelling of the repository", "FROM docker.io/library/node:24-alpine AS build"],
    ["a platform flag in front", "FROM --platform=$BUILDPLATFORM node:24-alpine AS build"],
    ["a lowercase instruction", "from node:24-alpine as build"],
    ["an ARG whose default floats", lines("ARG NODE_IMAGE=node:24-alpine", `FROM ${PIN_ARG} AS build`)],
    ["an ARG that was never declared", `FROM ${PIN_ARG} AS build`],
    ["an ARG declared after the first FROM", lines("FROM alpine:3.25.0 AS base", `ARG NODE_IMAGE=${PINNED}`, `FROM ${PIN_ARG} AS build`)],
    ["an expansion with a fallback", lines(`ARG NODE_IMAGE=${PINNED}`, "FROM ${NODE_IMAGE:-node:24-alpine} AS build")],
    ["one stage left behind", lines(`FROM ${PINNED} AS build`, "FROM node:24-alpine AS web")],
  ])("flags %s", (_what, dockerfile) => {
    expect(unpinnedNodeImages(dockerfile)).not.toEqual([]);
  });

  it.each([
    ["the pinned image written in the FROM", `FROM ${PINNED} AS build`],
    ["the pinned image through the ARG, in both spellings", lines(`ARG NODE_IMAGE=${PINNED}`, `FROM ${PIN_ARG} AS build`, "FROM $NODE_IMAGE AS web")],
    ["a quoted ARG default", lines(`ARG NODE_IMAGE="${PINNED}"`, `FROM ${PIN_ARG}`)],
    ["a version with no variant", `FROM node:24.24.0@${DIGEST}`],
    ["a FROM split over lines", lines("FROM \\", `  ${PINNED} \\`, "  AS build")],
    ["an earlier stage as the base", lines(`FROM ${PINNED} AS build`, "FROM build AS web")],
    ["a stage called node as the base", lines(`FROM ${PINNED} AS node`, "FROM node AS worker")],
    ["images that are not Node", lines("FROM alpine:3.25.0", "FROM scratch")],
    ["a comment that names a floating tag", lines("# node:24-alpine moves on its own", `FROM ${PINNED}`)],
  ])("accepts %s", (_what, dockerfile) => {
    expect(unpinnedNodeImages(dockerfile)).toEqual([]);
  });

  it("finds no Node stage where there is none, which is why the repository test asks for at least one", () => {
    expect(nodeStages(lines("FROM alpine:3.25.0", "FROM scratch"))).toEqual([]);
  });

  it("wants the image written once: every stage reads the argument, and all end up on the same image", () => {
    const argument = lines(`ARG NODE_IMAGE=${PINNED}`, `FROM ${PIN_ARG} AS build`, `FROM ${PIN_ARG} AS web`);
    expect(pinProblems(argument)).toEqual([]);
    expect(pinProblems(lines(`ARG NODE_IMAGE=${PINNED}`, `FROM ${PIN_ARG} AS build`, `FROM ${PINNED} AS web`))).toHaveLength(1);
    const other = `node:24.23.0-alpine3.25@${DIGEST}`;
    expect(pinProblems(lines(`FROM ${PINNED} AS build`, `FROM ${other} AS web`)).join("\n")).toContain("2 different Node images");
  });

  it("reads the version out of the pinned image", () => {
    expect(dockerfileNodeVersion(`FROM ${PINNED}`)).toBe("24.24.0");
    expect(dockerfileNodeVersion("FROM node:24-alpine")).toBeNull();
    expect(dockerfileNodeVersion(lines(`FROM ${PINNED} AS build`, `FROM node:24.23.0-alpine3.25@${DIGEST} AS web`))).toBeNull();
  });
});

describe("the Compose check", () => {
  it("finds a build argument that replaces the pin, and ignores a comment that only names it", () => {
    expect(namesNodeImage(lines("services:", "  web:", "    build:", "      args:", "        NODE_IMAGE: node:24-alpine # moves"))).toBe(true);
    expect(namesNodeImage(lines("# the Dockerfile reads NODE_IMAGE", "services:", "  web: {} # NODE_IMAGE stays there"))).toBe(false);
  });
});

describe("the Node version checks on a workflow", () => {
  const wanted = "24.24.0";
  const synced = `${wanted}\n`; // a .node-version that matches the Dockerfile
  const job = (name: string, ...inputs: string[]) =>
    lines(
      `  ${name}:`,
      "    steps:",
      "      - uses: actions/checkout@v7",
      "      - uses: actions/setup-node@v7",
      "        with:",
      ...inputs.map((input) => `          ${input}`),
      "      - run: pnpm install",
    );
  const workflow = (...jobs: string[]) => lines("jobs:", ...jobs);
  const quoted = (text: string, quote: string) => text.replace("uses: actions/setup-node@v7", `uses: ${quote}actions/setup-node@v7${quote}`);
  const check = (text: string, versionFile: string) => workflowProblems("ci.yml", text, wanted, () => versionFile);

  it.each([
    ["a major version", workflow(job("verify", "node-version: 24", "cache: pnpm")), synced],
    ["a range", workflow(job("verify", "node-version: 24.x")), synced],
    ["an alias", workflow(job("verify", "node-version: lts/*")), synced],
    ["an exact version that differs from the Dockerfile", workflow(job("verify", "node-version: 24.23.0")), synced],
    ["a .node-version that differs from the Dockerfile", workflow(job("verify", "node-version-file: .node-version")), "24.23.0\n"],
    ["a .node-version with a major only", workflow(job("verify", "node-version-file: .node-version")), "24\n"],
    ["a .node-version that is empty", workflow(job("verify", "node-version-file: .node-version")), ""],
    ["another version file", workflow(job("verify", "node-version-file: .nvmrc")), synced],
    ["both inputs at once", workflow(job("verify", "node-version: 24.24.0", "node-version-file: .node-version")), synced],
    ["no version at all", workflow(job("verify", "cache: pnpm")), synced],
    ["a second job that diverges", workflow(job("verify", "node-version: 24.24.0"), job("backup", "node-version: 24.23.0")), synced],
    [
      "a step in flow style, which this reading does not understand",
      lines("jobs:", "  verify:", "    steps:", "      - { uses: actions/setup-node@v7, with: { node-version: 24.23.0 } }"),
      synced,
    ],
  ])("flags %s", (_what, text, versionFile) => {
    expect(check(text, versionFile)).not.toEqual([]);
  });

  it.each(['"', "'"])("flags a second job that installs another Node when only its uses is quoted with %s", (quote) => {
    const text = workflow(job("verify", "node-version: 24.24.0"), quoted(job("backup", "node-version: 24.23.0"), quote));
    expect(check(text, synced)).toEqual([expect.stringContaining("installs Node 24.23.0")]);
  });

  // The count of steps is part of the proof: a step the reading skipped would also leave no problem behind
  it.each([
    ["an exact version", workflow(job("verify", "node-version: 24.24.0", "cache: pnpm")), 1],
    ["a quoted exact version with a comment", workflow(job("verify", 'node-version: "24.24.0" # igual ao Dockerfile')), 1],
    ["the .node-version file in every job", workflow(job("verify", "node-version-file: .node-version"), job("backup", "node-version-file: .node-version")), 2],
    ["a workflow that installs no Node", lines("jobs:", "  lint:", "    steps:", "      - run: echo oi"), 0],
    ["a quoted uses with the right version", quoted(workflow(job("verify", "node-version: 24.24.0")), "'"), 1],
  ])("accepts %s", (_what, text, steps) => {
    expect(setupNodeSteps(text), "setup-node steps read").toHaveLength(steps);
    expect(check(text, synced)).toEqual([]);
  });

  it("reads each step on its own: the inputs of one never leak into the next", () => {
    const steps = lines(
      "      - name: Node",
      "        uses: actions/setup-node@v7",
      "        with:",
      "          node-version: 24.23.0",
      "          cache: pnpm",
      "      - uses: actions/setup-node@v7",
      "        with:",
      "          node-version-file: .node-version",
    );
    expect(setupNodeSteps(steps).map(({ inputs }) => inputs)).toEqual([
      { "node-version": "24.23.0", cache: "pnpm" },
      { "node-version-file": ".node-version" },
    ]);
  });
});
