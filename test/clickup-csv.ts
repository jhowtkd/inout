import { CLICKUP_COLUMNS } from "@/import/clickup/fields";

// Builds ClickUp export text for the import tests: the exact header, one record per row, every field quoted only
// when it has to be (comma, quote or line break), UTF-8 with a BOM like the real export. Everything the tests feed
// through it is invented (Cliente Alfa, Pessoa Um, example.com).

export type ClickUpColumn = (typeof CLICKUP_COLUMNS)[number];
export type ClickUpRow = Partial<Record<ClickUpColumn, string>>;

export const HEADER_LINE = CLICKUP_COLUMNS.join(",");

function quote(field: string): string {
  return /[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;
}

/** A row of the export: every column, empty unless the row names it. */
export function recordOf(row: ClickUpRow): string {
  return CLICKUP_COLUMNS.map((column) => quote(row[column] ?? "")).join(",");
}

/** The whole file: BOM, header, rows. Lines end with \n like the real export. */
export function csvText(rows: readonly ClickUpRow[], options: { bom?: boolean } = {}): string {
  const body = [HEADER_LINE, ...rows.map(recordOf)].join("\n") + "\n";
  return (options.bom === false ? "" : "﻿") + body;
}

/** 2026-11-03T12:00:00Z plus whole days, as the milliseconds ClickUp writes. */
export function day(offset: number, hour = 12): string {
  return String(Date.UTC(2026, 10, 3 + offset, hour, 0, 0));
}

let sequence = 0;

/**
 * A valid root task in `Cliente Alfa / Lista Um`. Tests override what they are about. Ids are `t` plus a counter,
 * so two calls never collide inside a test file (pass `Task ID` to choose one).
 */
export function task(row: ClickUpRow = {}): ClickUpRow {
  sequence += 1;
  const id = row["Task ID"] ?? `t${String(sequence).padStart(4, "0")}`;
  return {
    "Task ID": id,
    "Task Link": `https://app.clickup.com/t/${id}`,
    "Task Type": "Task",
    "Task Name": `Tarefa ${id}`,
    "Task Content": "",
    Status: "a fazer",
    "Date Created": day(0),
    "Parent ID": "null",
    Assignees: "[]",
    Tags: "[]",
    Priority: "null",
    "List Name": "Lista Um",
    "Folder Name/Path": JSON.stringify(["Cliente Alfa"]),
    "Space Name": "Espaço",
    Checklists: "{}",
    Comments: "[]",
    Attachments: "[]",
    ...row,
  };
}

/** A child of `parent`, in the same folder and list unless the test says otherwise. */
export function child(parent: ClickUpRow, row: ClickUpRow = {}): ClickUpRow {
  return task({
    "List Name": parent["List Name"],
    "Folder Name/Path": parent["Folder Name/Path"],
    ...row,
    "Parent ID": parent["Task ID"],
  });
}
