// The optional people file (`--people pessoas.csv`, columns nome,email): who each ClickUp name is in the Hub. It is the
// only way a task gets an assignee, and it is read at run time from a path the operator passes: it never lives in the
// repository. The importer creates a user with just the e-mail and the name for each person who has none.
import { readFile, stat } from "node:fs/promises";
import { CsvFormatError, parseCsv } from "@/ads/csv";
import { ClickUpFileError } from "./csv";
import { cleanText, comparisonText, nameKey } from "./fields";

export interface Person {
  /** The name as written in the file, which is how it appears in ClickUp. */
  name: string;
  /** Lowercase: an address is never told apart by letter case. */
  email: string;
}

export interface PeopleRefusal {
  /** Position among the data rows (the first is 1). */
  record: number;
  reason: string;
}

export interface PeopleFile {
  people: Person[];
  refused: PeopleRefusal[];
  /** nameKey -> person. A name that appears with two different addresses is in no entry: nobody can tell which is meant. */
  byName: Map<string, Person>;
}

const MAX_PEOPLE_BYTES = 5 * 1024 * 1024;
const EMAIL_PATTERN = /^[^\s@,;<>()[\]\\"]+@[^\s@,;<>()[\]\\"]+\.[^\s@,;<>()[\]\\"]+$/;

const NAME_HEADERS = new Set(["nome", "name"]);
const EMAIL_HEADERS = new Set(["email", "e-mail"]);

/** Parses the text of a people file. Throws ClickUpFileError when the file lacks the nome and email columns. */
export function parsePeopleCsv(text: string): PeopleFile {
  let records: string[][];
  try {
    records = parseCsv(text);
  } catch (error) {
    if (error instanceof CsvFormatError) throw new ClickUpFileError(`Arquivo de pessoas: ${error.message}`);
    throw error;
  }
  const header = records[0];
  const nameColumn = header?.findIndex((column) => NAME_HEADERS.has(nameKey(column))) ?? -1;
  const emailColumn = header?.findIndex((column) => EMAIL_HEADERS.has(nameKey(column))) ?? -1;
  if (!header || nameColumn < 0 || emailColumn < 0) {
    throw new ClickUpFileError("O arquivo de pessoas precisa ter a primeira linha com as colunas nome,email.");
  }

  const people: Person[] = [];
  const refused: PeopleRefusal[] = [];
  const firstRecord = new Map<string, number>();
  const addressesOfName = new Map<string, Set<string>>();
  for (let index = 1; index < records.length; index += 1) {
    const row = records[index]!;
    if (row.length !== header.length) {
      refused.push({ record: index, reason: "número de colunas diferente do cabeçalho" });
      continue;
    }
    const name = cleanText(row[nameColumn] ?? "").replace(/\s+/g, " ").trim();
    const email = row[emailColumn].trim().toLowerCase();
    const key = nameKey(name);
    if (name === "" || key === "") {
      refused.push({ record: index, reason: "nome vazio" });
      continue;
    }
    if (comparisonText(email) !== email || !EMAIL_PATTERN.test(email)) {
      refused.push({ record: index, reason: "e-mail inválido" });
      continue;
    }
    if (!firstRecord.has(key)) firstRecord.set(key, index);
    const addresses = addressesOfName.get(key) ?? new Set<string>();
    addresses.add(email);
    addressesOfName.set(key, addresses);
    people.push({ name, email });
  }

  const byName = new Map<string, Person>();
  for (const person of people) {
    const key = nameKey(person.name);
    if (addressesOfName.get(key)!.size > 1) continue;
    if (!byName.has(key)) byName.set(key, person);
  }
  for (const [key, addresses] of addressesOfName) {
    if (addresses.size <= 1) continue;
    // Said once per ambiguous name, at the first row that carries it
    const record = firstRecord.get(key)!;
    refused.push({ record, reason: "o mesmo nome aparece com e-mails diferentes (ninguém recebe tarefas por esse nome)" });
  }
  return { people, refused, byName };
}

/** Reads a people file from disk (UTF-8, with or without BOM). */
export async function readPeopleFile(path: string): Promise<PeopleFile> {
  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    throw new ClickUpFileError("Não foi possível abrir o arquivo de pessoas (confira o caminho e a permissão de leitura).");
  }
  if (size > MAX_PEOPLE_BYTES) throw new ClickUpFileError("O arquivo de pessoas é grande demais.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path));
  } catch {
    throw new ClickUpFileError("O arquivo de pessoas não é um texto UTF-8 válido.");
  }
  return parsePeopleCsv(text);
}
