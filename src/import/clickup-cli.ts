import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createDb } from "@/db/client";
import { importClickUp } from "./clickup";
import { ClickUpFileError, readClickUpFile } from "./clickup/csv";
import { readPeopleFile } from "./clickup/people";
import { formatReport } from "./clickup/report";

function argumentsForImport() {
  const { positionals, values, tokens } = parseArgs({
    options: { people: { type: "string" }, report: { type: "string" }, "dry-run": { type: "boolean" } },
    allowPositionals: true,
    tokens: true,
  });
  const flags = tokens.filter(token => token.kind === "option").map(token => token.name);
  if (new Set(flags).size !== flags.length || positionals.length !== 1 || !positionals[0] ||
      values.people === "" || values.report === "") throw new Error();
  return { path: positionals[0], ...values };
}

async function main() {
  let args;
  try {
    args = argumentsForImport();
  } catch {
    console.error("Uso: pnpm import:clickup tarefas.csv [--people pessoas.csv] [--dry-run] [--report arquivo.json]");
    process.exitCode = 2;
    return;
  }
  const input = await readClickUpFile(args.path);
  const people = args.people ? await readPeopleFile(args.people) : undefined;
  const { db, pool } = createDb();
  const output = args.report;
  try {
    const report = await importClickUp(db, input, {
      people,
      dryRun: args["dry-run"],
      async writeReport(result) {
        if (!output) return;
        try {
          // Never truncate an input file. A write failure must still roll back the import.
          await writeFile(output, JSON.stringify(result, null, 2) + "\n", { flag: "wx", mode: 0o600 });
        } catch {
          throw new ClickUpFileError("Não foi possível criar o relatório. Use um caminho novo com permissão de escrita.");
        }
      },
    });
    console.log(formatReport(report));
  } finally {
    await pool.end();
  }
}

// Database errors can contain the entire parameter batch.
main().catch(error => {
  console.error("Falha na importação:", error instanceof ClickUpFileError
    ? error.message : "confira os arquivos, o banco e as migrações.");
  process.exitCode = 1;
});
