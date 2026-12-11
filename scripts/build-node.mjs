import { build } from "esbuild";

// CJS dependencies call require() for Node built-ins, which ESM output does not provide
const requireShim =
  "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);";

await build({
  entryPoints: ["src/worker/index.ts", "src/worker/run-agent-cli.ts", "src/db/migrate.ts", "src/auth/revoke-cli.ts", "src/auth/role-cli.ts", "src/import/clickup-cli.ts"],
  outdir: "dist",
  outbase: "src",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  external: ["pg-native"],
  banner: { js: requireShim },
});
