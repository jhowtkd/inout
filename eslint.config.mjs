import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "dist/**",
    "next-env.d.ts",
    "src/themes/**/*.js",
    "src/themes/**/*.d.ts",
  ]),
  {
    files: ["src/themes/**/*.doc.mjs"],
    rules: {
      "import/no-anonymous-default-export": "off",
    },
  },
]);
