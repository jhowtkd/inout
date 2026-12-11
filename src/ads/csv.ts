import { gunzipSync } from "node:zlib";

/**
 * A small CSV reader for the query results the agent downloads. It reads RFC 4180 text (quoted fields,
 * commas and line breaks inside quotes, doubled quotes), skips blank lines, strips a byte-order mark and
 * accepts gzip. Nothing here knows about any platform: it throws CsvFormatError with static text only, never
 * with the content it was reading.
 */

/** The largest CSV (after decompression) the reader accepts: the agent only reads small daily aggregates. */
export const MAX_CSV_BYTES = 5 * 1024 * 1024;

export class CsvFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvFormatError";
  }
}

/** Gzip magic number: the first two bytes of every gzip stream. */
function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * The text of a downloaded CSV: gzip is detected by its magic bytes (so it works whether or not the server
 * labelled it), the size is capped before and after decompressing (a tiny archive must not inflate into
 * memory), and the bytes must be valid UTF-8. A leading byte-order mark is dropped.
 */
export function decodeCsvBytes(bytes: Uint8Array, maxBytes: number = MAX_CSV_BYTES): string {
  let raw: Uint8Array = bytes;
  if (isGzip(bytes)) {
    try {
      raw = gunzipSync(bytes, { maxOutputLength: maxBytes });
    } catch {
      throw new CsvFormatError("CSV compactado inválido ou grande demais.");
    }
  }
  if (raw.length > maxBytes) throw new CsvFormatError("CSV grande demais.");
  try {
    // TextDecoder drops a leading BOM by default; `fatal` turns invalid UTF-8 into an error instead of U+FFFD.
    return new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    throw new CsvFormatError("CSV com texto inválido.");
  }
}

/**
 * Splits CSV text into records of fields. A line break ends a record only outside quotes; "\n", "\r\n" and
 * a lone "\r" all count. Empty lines are skipped. A quote opens a quoted field only at the start of a field
 * (a quote in the middle of an unquoted field is kept as text); inside quotes, `""` is one quote. Anything
 * between a closing quote and the next comma or line break, and a quote left open at the end, are errors.
 */
export function parseCsv(input: string): string[][] {
  // A byte-order mark is not part of the first header name (decodeCsvBytes already drops it for bytes).
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  // True once the current line has produced any field character, quote or comma: an empty line has not.
  let lineHasContent = false;
  let inQuotes = false;
  // Just after the closing quote of a quoted field: only a comma or a line break may follow.
  let afterQuote = false;
  let atFieldStart = true;

  const endField = (): void => {
    record.push(field);
    field = "";
    atFieldStart = true;
    afterQuote = false;
  };
  const endRecord = (): void => {
    if (lineHasContent) {
      endField();
      records.push(record);
    }
    record = [];
    field = "";
    lineHasContent = false;
    atFieldStart = true;
    afterQuote = false;
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === "\n" || char === "\r") {
      // "\r\n" is one break: swallow the "\n" that follows a "\r".
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      endRecord();
      continue;
    }
    lineHasContent = true;
    if (char === ",") {
      endField();
      continue;
    }
    if (afterQuote) throw new CsvFormatError("CSV malformado: texto depois de aspas.");
    if (char === '"' && atFieldStart) {
      inQuotes = true;
      atFieldStart = false;
      continue;
    }
    field += char;
    atFieldStart = false;
  }
  if (inQuotes) throw new CsvFormatError("CSV malformado: aspas sem fechar.");
  endRecord();
  return records;
}

export interface CsvTable {
  header: string[];
  /** One object per data row, keyed by the header names (no prototype: a column named like a method is inert). */
  records: Record<string, string>[];
}

/**
 * Reads CSV text whose first record is the header. Header names are kept exactly as written (a line break or a
 * space at the edge of a name is part of it: what a name may look like is for the caller to decide), and they must
 * be unique and not blank. Every row must have exactly as many fields as the header. An empty text has no header
 * and no rows.
 */
export function readCsv(text: string): CsvTable {
  const [header, ...rows] = parseCsv(text);
  if (!header) return { header: [], records: [] };
  if (header.some((name) => name.trim() === "")) throw new CsvFormatError("CSV malformado: coluna sem nome.");
  if (new Set(header).size !== header.length) throw new CsvFormatError("CSV malformado: coluna repetida.");
  const records = rows.map((row) => {
    if (row.length !== header.length) throw new CsvFormatError("CSV malformado: linha com colunas a mais ou a menos.");
    const record: Record<string, string> = Object.create(null);
    header.forEach((name, column) => {
      record[name] = row[column]!;
    });
    return record;
  });
  return { header, records };
}
