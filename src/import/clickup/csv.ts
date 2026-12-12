// Reads the ClickUp export (UTF-8, optional BOM, comma-separated, fields with line breaks inside quotes) into tasks.
// A file that is not a ClickUp export (damaged CSV, missing columns) fails whole with a message that never quotes
// the content. A single row that cannot be used is refused with its reason and the others go on.
import { readFile, stat } from "node:fs/promises";
import { CsvFormatError, parseCsv } from "@/ads/csv";
import {
  CLICKUP_COLUMNS,
  cleanText,
  comparisonText,
  mapPriority,
  mapStatus,
  parseAttachments,
  parseBracketList,
  parseChecklists,
  parseComments,
  parseFolderPath,
  parseMillis,
  type ImportedAttachment,
  type ImportedChecklist,
  type ImportedComment,
  type ImportedPriority,
  type ImportedStatus,
} from "./fields";

/** The largest export the importer opens. A real one (thousands of tasks) is a few megabytes. */
export const MAX_EXPORT_BYTES = 256 * 1024 * 1024;

/** A failure of the file as a whole. The message is fixed text: it never carries what the file says. */
export class ClickUpFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClickUpFileError";
  }
}

export type UnreadableField = "folder" | "attachments" | "comments" | "checklists";

export interface ClickUpTask {
  /** Position of the row among the data rows of the file (the first one is 1): a line number would lie, a field may span lines. */
  record: number;
  id: string;
  link: string;
  title: string;
  content: string;
  status: ImportedStatus;
  statusText: string;
  statusKnown: boolean;
  createdAt: Date;
  dueAt: Date | null;
  parentId: string | null;
  priority: ImportedPriority;
  priorityKnown: boolean;
  assignees: string[];
  tags: string[];
  listName: string;
  /** Null when the folder path was unreadable: a root task cannot be placed, a child inherits its mother's placement. */
  folderPath: string[] | null;
  attachments: ImportedAttachment[];
  comments: ImportedComment[];
  checklists: ImportedChecklist[];
  unreadable: UnreadableField[];
}

export interface RefusedRow {
  record: number;
  /** The ClickUp id when it has the shape of one; otherwise null, so what is printed is never the row's text. */
  id: string | null;
  reason: string;
}

export interface ParsedExport {
  /** How many data rows the file has. */
  records: number;
  tasks: ClickUpTask[];
  refused: RefusedRow[];
}

/** A ClickUp id is short and made of letters, digits and a few separators; anything else is not printed anywhere. */
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

function oneLine(value: string): string {
  return cleanText(value).replace(/\s*[\r\n\u2028\u2029]+\s*/g, " ").trim();
}

function isNothing(value: string): boolean {
  const text = value.trim().toLowerCase();
  return text === "" || text === "null";
}

/** Parses the text of an export. Throws ClickUpFileError when the file as a whole cannot be read. */
export function parseClickUpCsv(text: string): ParsedExport {
  let records: string[][];
  try {
    records = parseCsv(text);
  } catch (error) {
    if (error instanceof CsvFormatError) throw new ClickUpFileError(error.message);
    throw error;
  }
  const header = records[0];
  if (!header) throw new ClickUpFileError("O arquivo está vazio: falta o cabeçalho do export do ClickUp.");

  const known = new Set<string>(CLICKUP_COLUMNS);
  const columnOf = new Map<string, number>();
  header.forEach((name, index) => {
    const key = comparisonText(name).trim();
    // Columns the importer does not use may repeat or be new; one it reads may not, or the value it takes would be a guess
    if (!known.has(key)) return;
    if (columnOf.has(key)) throw new ClickUpFileError(`O cabeçalho repete a coluna "${key}".`);
    columnOf.set(key, index);
  });
  const missing = CLICKUP_COLUMNS.filter((column) => !columnOf.has(column));
  if (missing.length > 0) {
    throw new ClickUpFileError(`Isto não parece um export do ClickUp: faltam colunas no cabeçalho (${missing.join(", ")}).`);
  }
  const at = (record: string[], column: (typeof CLICKUP_COLUMNS)[number]): string => record[columnOf.get(column)!] ?? "";

  const tasks: ClickUpTask[] = [];
  const refused: RefusedRow[] = [];
  const firstRecordOf = new Map<string, number>();
  const refuse = (record: number, rawId: string, reason: string) => {
    const id = ID_PATTERN.test(rawId.trim()) ? rawId.trim() : null;
    refused.push({ record, id, reason });
  };

  for (let index = 1; index < records.length; index += 1) {
    const row = records[index]!;
    const record = index;
    const rawId = row[columnOf.get("Task ID")!] ?? "";
    if (row.length !== header.length) {
      refuse(record, rawId, `número de colunas diferente do cabeçalho (esperado ${header.length}, veio ${row.length})`);
      continue;
    }
    const id = rawId.trim();
    if (id === "") {
      refuse(record, rawId, "Task ID vazio");
      continue;
    }
    if (!ID_PATTERN.test(id)) {
      refuse(record, rawId, "Task ID com formato inválido");
      continue;
    }
    const first = firstRecordOf.get(id);
    if (first !== undefined) {
      refuse(record, id, `Task ID repetido (a primeira ocorrência é o registro ${first})`);
      continue;
    }

    const title = oneLine(at(row, "Task Name"));
    if (title === "") {
      refuse(record, id, "título vazio");
      continue;
    }
    const created = parseMillis(at(row, "Date Created"));
    if (created.kind === "none") {
      refuse(record, id, "data de criação ausente");
      continue;
    }
    if (created.kind === "invalid") {
      refuse(record, id, "data de criação inválida");
      continue;
    }
    const due = parseMillis(at(row, "Due Date"));
    if (due.kind === "invalid") {
      refuse(record, id, "data de entrega inválida");
      continue;
    }
    const rawParent = at(row, "Parent ID").trim();
    if (!isNothing(rawParent) && !ID_PATTERN.test(rawParent)) {
      refuse(record, id, "Parent ID com formato inválido");
      continue;
    }

    const statusText = cleanText(at(row, "Status")).trim();
    const status = mapStatus(statusText);
    const priority = mapPriority(at(row, "Priority"));
    const unreadable: UnreadableField[] = [];
    const folderPath = parseFolderPath(at(row, "Folder Name/Path"));
    if (folderPath === null) unreadable.push("folder");
    const attachments = parseAttachments(at(row, "Attachments"));
    if (!attachments.ok) unreadable.push("attachments");
    const comments = parseComments(at(row, "Comments"));
    if (!comments.ok) unreadable.push("comments");
    const checklists = parseChecklists(at(row, "Checklists"));
    if (!checklists.ok) unreadable.push("checklists");

    firstRecordOf.set(id, record);
    tasks.push({
      record,
      id,
      link: cleanText(at(row, "Task Link")).trim(),
      title,
      content: at(row, "Task Content"),
      status: status.status,
      statusText,
      statusKnown: status.known,
      createdAt: created.date,
      dueAt: due.kind === "date" ? due.date : null,
      parentId: isNothing(rawParent) ? null : rawParent,
      priority: priority.priority,
      priorityKnown: priority.known,
      assignees: parseBracketList(at(row, "Assignees")),
      tags: parseBracketList(at(row, "Tags")),
      listName: oneLine(at(row, "List Name")),
      folderPath,
      attachments: attachments.items,
      comments: comments.items,
      checklists: checklists.items,
      unreadable,
    });
  }
  return { records: records.length - 1, tasks, refused };
}

/** Reads and parses an export from disk. UTF-8 only: bytes that are not valid text refuse the file instead of becoming "?". */
export async function readClickUpFile(path: string): Promise<ParsedExport> {
  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    throw new ClickUpFileError("Não foi possível abrir o arquivo do ClickUp (confira o caminho e a permissão de leitura).");
  }
  if (size > MAX_EXPORT_BYTES) throw new ClickUpFileError("O arquivo é grande demais para ser um export do ClickUp.");
  const bytes = await readFile(path);
  let text: string;
  try {
    // TextDecoder drops a leading BOM by default; fatal turns invalid UTF-8 into an error instead of U+FFFD
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ClickUpFileError("O arquivo não é um texto UTF-8 válido.");
  }
  return parseClickUpCsv(text);
}
