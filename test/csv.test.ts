import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { CsvFormatError, decodeCsvBytes, MAX_CSV_BYTES, parseCsv, readCsv } from "@/ads/csv";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("parseCsv", () => {
  it("splits plain records and fields", () => {
    expect(parseCsv("a,b,c\n1,2,3\n")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
  });

  it("keeps a comma inside quotes as text", () => {
    expect(parseCsv('nome,valor\n"Silva, Ana",10\n')).toEqual([
      ["nome", "valor"],
      ["Silva, Ana", "10"],
    ]);
  });

  it("reads doubled quotes as one quote and keeps line breaks inside quotes", () => {
    expect(parseCsv('a,b\n"diz ""oi""","linha 1\nlinha 2"\n')).toEqual([
      ["a", "b"],
      ['diz "oi"', "linha 1\nlinha 2"],
    ]);
    // A CRLF inside quotes is data too.
    expect(parseCsv('a\n"x\r\ny"\n')).toEqual([["a"], ["x\r\ny"]]);
  });

  it("skips empty lines, wherever they are", () => {
    expect(parseCsv("\n\na,b\n\n1,2\n\n\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("a,b\r\n\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("\n\n")).toEqual([]);
  });

  it("does not skip a blank line inside a quoted field, nor a line of one empty quoted field", () => {
    expect(parseCsv('a\n"x\n\ny"\n')).toEqual([["a"], ["x\n\ny"]]);
    expect(parseCsv('a\n""\n')).toEqual([["a"], [""]]);
  });

  it("accepts LF, CRLF and a lone CR as line breaks, and a missing final break", () => {
    expect(parseCsv("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("a,b\r1,2\r")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("keeps empty fields, which is how a null arrives", () => {
    expect(parseCsv("a,b,c\n1,,\n,,\n")).toEqual([
      ["a", "b", "c"],
      ["1", "", ""],
      ["", "", ""],
    ]);
    expect(parseCsv('a,b\n"",x\n')).toEqual([
      ["a", "b"],
      ["", "x"],
    ]);
  });

  it("keeps a quote in the middle of an unquoted field as text", () => {
    expect(parseCsv('a,b\n5" tela,ok\n')).toEqual([
      ["a", "b"],
      ['5" tela', "ok"],
    ]);
  });

  it("drops a leading byte-order mark", () => {
    expect(parseCsv("﻿a,b\n1,2\n")[0]).toEqual(["a", "b"]);
  });

  it("refuses malformed quoting instead of guessing", () => {
    expect(() => parseCsv('a\n"aberta\n')).toThrow(CsvFormatError);
    expect(() => parseCsv('a\n"x"y\n')).toThrow(CsvFormatError);
    expect(() => parseCsv('a\n"x" ,b\n')).toThrow(CsvFormatError);
    expect(() => parseCsv('a\n"""\n')).toThrow(CsvFormatError);
  });

  it("never echoes the content in an error", () => {
    const failure = (() => {
      try {
        parseCsv('a\n"segredo-xyz"y\n');
      } catch (error) {
        return error as Error;
      }
      return new Error("sem erro");
    })();
    expect(failure).toBeInstanceOf(CsvFormatError);
    expect(failure.message).not.toContain("segredo");
  });
});

describe("readCsv", () => {
  it("maps each row to its header names", () => {
    const { header, records } = readCsv("day,spend\n2026-12-09,12.5\n2026-12-10,0\n");
    expect(header).toEqual(["day", "spend"]);
    expect(records.map((record) => ({ ...record }))).toEqual([
      { day: "2026-12-09", spend: "12.5" },
      { day: "2026-12-10", spend: "0" },
    ]);
  });

  it("has no rows for a header-only or an empty text", () => {
    expect(readCsv("day,spend\n")).toEqual({ header: ["day", "spend"], records: [] });
    expect(readCsv("")).toEqual({ header: [], records: [] });
  });

  it("refuses repeated or blank column names and rows of the wrong width", () => {
    expect(() => readCsv("a,a\n1,2\n")).toThrow(CsvFormatError);
    expect(() => readCsv("a,\n1,2\n")).toThrow(CsvFormatError);
    expect(() => readCsv("a,b\n1\n")).toThrow(CsvFormatError);
    expect(() => readCsv("a,b\n1,2,3\n")).toThrow(CsvFormatError);
  });

  it("keeps each header name exactly as written: a line break or a space at its edge is not trimmed into another name", () => {
    expect(readCsv('"a\n",b\n1,2\n').header).toEqual(["a\n", "b"]);
    expect(readCsv('"\r\na",b\n1,2\n').header).toEqual(["\r\na", "b"]);
    expect(readCsv(" a,b \n1,2\n").header).toEqual([" a", "b "]);
    expect(readCsv(" a,b \n1,2\n").records[0]![" a"]).toBe("1");
    // A name of nothing but spaces is still no name.
    expect(() => readCsv("a, \n1,2\n")).toThrow(CsvFormatError);
  });

  it("is not polluted by a column named like a prototype member", () => {
    const { records } = readCsv("__proto__,constructor\nx,y\n");
    expect(Object.getPrototypeOf(records[0])).toBeNull();
    expect(records[0]!["__proto__"]).toBe("x");
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});

describe("decodeCsvBytes", () => {
  it("decodes plain UTF-8 and drops the byte-order mark", () => {
    expect(decodeCsvBytes(bytes("a,b\n1,2\n"))).toBe("a,b\n1,2\n");
    expect(decodeCsvBytes(Uint8Array.from([0xef, 0xbb, 0xbf, ...bytes("a\n")]))).toBe("a\n");
    expect(decodeCsvBytes(bytes("nome\nJoão da Conceição\n"))).toBe("nome\nJoão da Conceição\n");
  });

  it("detects gzip by its magic bytes, with or without any header from the server", () => {
    const text = 'day,valor\n2026-12-09,"1,5"\n';
    const compressed = gzipSync(bytes(text));
    expect(compressed[0]).toBe(0x1f);
    expect(decodeCsvBytes(compressed)).toBe(text);
    expect(readCsv(decodeCsvBytes(compressed)).records[0]!.valor).toBe("1,5");
  });

  it("refuses a gzip that inflates past the cap, or that is corrupt", () => {
    const bomb = gzipSync(Buffer.alloc(1024 * 1024, 0x61));
    expect(bomb.length).toBeLessThan(10_000);
    expect(() => decodeCsvBytes(bomb, 64 * 1024)).toThrow(CsvFormatError);
    const corrupt = Uint8Array.from([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad, 0xbe, 0xef, 0x00, 0x00]);
    expect(() => decodeCsvBytes(corrupt)).toThrow(CsvFormatError);
  });

  it("refuses text above the cap and invalid UTF-8", () => {
    expect(() => decodeCsvBytes(bytes("x".repeat(100)), 50)).toThrow("CSV grande demais.");
    expect(MAX_CSV_BYTES).toBe(5 * 1024 * 1024);
    expect(() => decodeCsvBytes(Uint8Array.from([0x61, 0xff, 0xfe, 0x62]))).toThrow(CsvFormatError);
  });
});
