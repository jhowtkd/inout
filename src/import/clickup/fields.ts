// Field-level reading of the ClickUp export: the status and priority maps, the list and JSON formats, the dates and the
// "Do ClickUp" section of the description. Pure functions with no database and no file access, so each rule is
// proved on its own. Nothing here ever throws on data: an unreadable value comes back as a flag the caller counts.
import type { TASK_PRIORITIES, TASK_STATUSES } from "@/data/enums";

export type ImportedStatus = (typeof TASK_STATUSES)[number];
export type ImportedPriority = (typeof TASK_PRIORITIES)[number];

/** The actor label of every event the import writes; also how the import tells its own events from an edit made in the Hub. */
export const IMPORT_ACTOR_LABEL = "Importação ClickUp";

/** The header of the ClickUp export, exactly. A file with another header is refused before any row is read. */
export const CLICKUP_COLUMNS = [
  "Task ID",
  "Task Link",
  "Task Type",
  "Task Name",
  "Task Content",
  "Status",
  "Date Created",
  "Date Created Text",
  "Due Date",
  "Due Date Text",
  "Start Date",
  "Start Date Text",
  "Parent ID",
  "Subtasks IDs",
  "Attachments",
  "Assignees",
  "Tags",
  "Priority",
  "List Name",
  "Folder Name/Path",
  "Space Name",
  "Time Estimated",
  "Time Estimated Text",
  "Checklists",
  "Comments",
  "Assigned Comments",
  "Time Spent",
  "Time Spent Text",
  "Rolled Up Time",
  "Rolled Up Time Text",
  "Home Location ID",
  "Home Location",
  "Other Location IDs",
  "Other Locations",
] as const;

/** Removes what the database cannot store (a NUL byte) without changing composed emoji. */
export function cleanText(value: string): string {
  return value.replace(/\u0000/g, "");
}

export function comparisonText(value: string): string {
  return cleanText(value).replace(/[\u200b-\u200d\ufeff\ufe0f]/g, "");
}

/**
 * The key two names are compared by: without accents, letter case, invisible marks or extra spaces ("ALFA " and
 * "Alfa" are the same name; "Cliente  Alfa" and "cliente alfa" too). Used for clients, fronts and people.
 */
export function nameKey(value: string): string {
  return comparisonText(value)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .trim();
}

// ---- Status and priority ----

/** The mandatory map from the ClickUp status text (lowercase) to the eight statuses of the Hub. */
const STATUS_MAP: Readonly<Record<string, ImportedStatus>> = {
  "concluído": "done",
  "✅ concluído": "done",
  done: "done",
  complete: "done",
  "não iniciado": "not_started",
  backlog: "not_started",
  planejamentos: "not_started",
  briefing: "briefing",
  "a fazer": "todo",
  fazendo: "in_progress",
  "in progress": "in_progress",
  "revisão": "internal_review",
  "aprovação cliente": "client_review",
  "aguardando cliente": "awaiting_client",
};

/** Maps a ClickUp status. An unknown one becomes `todo` and says so, so the report can count it with its original text. */
export function mapStatus(raw: string): { status: ImportedStatus; known: boolean } {
  const key = nameKeyKeepingAccents(raw);
  const status = Object.hasOwn(STATUS_MAP, key) ? STATUS_MAP[key] : undefined;
  return status ? { status, known: true } : { status: "todo", known: false };
}

/** The same cleanup as nameKey but with the accents kept: "revisão" and "revisao" are not the same ClickUp status. */
function nameKeyKeepingAccents(value: string): string {
  return comparisonText(value).normalize("NFC").toLowerCase().replace(/\s+/gu, " ").trim();
}

const PRIORITY_MAP: Readonly<Record<string, ImportedPriority>> = { "1": "urgent", "2": "high", "3": "normal", "4": "low" };

/** 1 urgent, 2 high, 3 normal, 4 low; null (or nothing) is normal. Any other value is normal and flagged as unknown. */
export function mapPriority(raw: string): { priority: ImportedPriority; known: boolean } {
  const key = raw.trim().toLowerCase();
  if (key === "" || key === "null") return { priority: "normal", known: true };
  const priority = Object.hasOwn(PRIORITY_MAP, key) ? PRIORITY_MAP[key] : undefined;
  return priority ? { priority, known: true } : { priority: "normal", known: false };
}

// ---- Lists and JSON ----

/** `[Nome Um, Nome Dois]` (no quotes) -> names. `[]`, nothing and `null` are an empty list. Repeats are dropped. */
export function parseBracketList(raw: string): string[] {
  let text = raw.trim();
  if (text === "" || text.toLowerCase() === "null") return [];
  if (text.startsWith("[") && text.endsWith("]")) text = text.slice(1, -1);
  const items: string[] = [];
  for (const piece of text.split(",")) {
    const item = cleanText(piece.trim().replace(/^"([\s\S]*)"$/, "$1")).trim();
    if (item !== "" && !items.includes(item)) items.push(item);
  }
  return items;
}

function parseJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string {
  if (typeof value === "string") return cleanText(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

/** The folder path `["Cliente"]` or `["Cliente","Subpasta"]`, trimmed. Nothing is an empty path; unreadable JSON is null. */
export function parseFolderPath(raw: string): string[] | null {
  if (raw.trim() === "" || raw.trim().toLowerCase() === "null") return [];
  const parsed = parseJson(raw);
  if (!parsed.ok || !Array.isArray(parsed.value)) return null;
  if (!parsed.value.every((item) => typeof item === "string")) return null;
  return (parsed.value as string[]).map((item) => cleanText(item).trim());
}

/** The name of a front: the list, behind the subfolder when there is one ("Subpasta / Lista"). Null when there is neither. */
export function frontName(folderPath: readonly string[], listName: string): string | null {
  const parts = [...folderPath.slice(1), cleanText(listName).trim()].filter((part) => part !== "");
  return parts.length > 0 ? parts.join(" / ") : null;
}

export interface ImportedAttachment {
  title: string;
  /** An http(s) address, or null when the export carried none that can be opened. */
  url: string | null;
}

export interface ImportedComment {
  author: string;
  date: string;
  text: string;
  resolved: boolean;
}

export interface ImportedChecklist {
  name: string;
  items: { text: string; checked: boolean }[];
}

function httpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function asArray(raw: string): { ok: boolean; items: unknown[] } {
  if (raw.trim() === "" || raw.trim().toLowerCase() === "null") return { ok: true, items: [] };
  const parsed = parseJson(raw);
  if (!parsed.ok) return { ok: false, items: [] };
  if (Array.isArray(parsed.value)) return { ok: true, items: parsed.value };
  return { ok: false, items: [] };
}

/** `[{"title","url"}]`. An entry without a usable address keeps its title as text. `ok` is false when the JSON is unreadable. */
export function parseAttachments(raw: string): { ok: boolean; items: ImportedAttachment[] } {
  const { ok, items } = asArray(raw);
  const attachments: ImportedAttachment[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const url = httpUrl(item.url);
    const title = textOf(item.title).trim() || (url ?? "");
    if (title === "") continue;
    attachments.push({ title, url });
  }
  return { ok, items: attachments };
}

/** `[{"text","by","date","resolved","assigned"}]`, in the order they come. `ok` is false when the JSON is unreadable. */
export function parseComments(raw: string): { ok: boolean; items: ImportedComment[] } {
  const { ok, items } = asArray(raw);
  const comments: ImportedComment[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const comment: ImportedComment = {
      author: textOf(item.by).trim(),
      date: textOf(item.date).trim(),
      text: textOf(item.text).replace(/\r\n?/g, "\n").trim(),
      resolved: item.resolved === true,
    };
    if (comment.text === "" && comment.author === "" && comment.date === "") continue;
    comments.push(comment);
  }
  return { ok, items: comments };
}

const CHECKED_KEYS = ["resolved", "checked", "done", "completed", "complete"] as const;
const LABEL_KEYS = ["name", "text", "title", "content", "label", "value"] as const;

function checklistItem(value: unknown): { text: string; checked: boolean } | null {
  if (typeof value === "string" || typeof value === "number") {
    const text = textOf(value).trim();
    return text === "" ? null : { text, checked: false };
  }
  if (!isRecord(value)) return null;
  const label = LABEL_KEYS.map((key) => textOf(value[key]).trim()).find((text) => text !== "");
  if (!label) return null;
  const checked = CHECKED_KEYS.some((key) => value[key] === true || value[key] === "true");
  return { text: label, checked };
}

function checklistItems(value: unknown): { text: string; checked: boolean }[] {
  const list = Array.isArray(value) ? value : isRecord(value) && Array.isArray(value.items) ? value.items : [];
  return list.map(checklistItem).filter((item): item is { text: string; checked: boolean } => item !== null);
}

/**
 * `{ "<nome>": [itens] }` (or `{}`). Each item is a text, or an object with a name and a mark; a list of
 * `{name, items}` objects is read the same way. `ok` is false when the JSON is unreadable.
 */
export function parseChecklists(raw: string): { ok: boolean; items: ImportedChecklist[] } {
  if (raw.trim() === "" || raw.trim().toLowerCase() === "null") return { ok: true, items: [] };
  const parsed = parseJson(raw);
  if (!parsed.ok) return { ok: false, items: [] };
  const lists: ImportedChecklist[] = [];
  if (Array.isArray(parsed.value)) {
    for (const entry of parsed.value) {
      if (!isRecord(entry)) continue;
      const name = LABEL_KEYS.map((key) => textOf(entry[key]).trim()).find((text) => text !== "") ?? "";
      lists.push({ name, items: checklistItems(entry.items ?? entry.children ?? entry.list) });
    }
  } else if (isRecord(parsed.value)) {
    for (const [name, value] of Object.entries(parsed.value)) {
      lists.push({ name: cleanText(name).trim(), items: checklistItems(value) });
    }
  } else {
    return { ok: false, items: [] };
  }
  return { ok: true, items: lists.filter((list) => list.items.length > 0) };
}

// ---- Dates ----

// Before 1990 is an epoch-zero artifact (0, a shifted zero), never a date someone wrote in a task manager
const EARLIEST_MS = Date.UTC(1990, 0, 1);
const LATEST_MS = Date.UTC(2999, 11, 31);

/**
 * A ClickUp date: milliseconds since 1970 as text. Nothing (or `null`) is "no date". Anything that is not whole
 * milliseconds between 1990 and 2999 is invalid, so a damaged value never becomes a wrong date.
 */
export function parseMillis(raw: string): { kind: "none" } | { kind: "date"; date: Date } | { kind: "invalid" } {
  const text = raw.trim();
  if (text === "" || text.toLowerCase() === "null") return { kind: "none" };
  if (!/^\d{1,16}(\.0+)?$/.test(text)) return { kind: "invalid" };
  const milliseconds = Number(text.split(".")[0]);
  if (!Number.isSafeInteger(milliseconds) || milliseconds < EARLIEST_MS || milliseconds > LATEST_MS) {
    return { kind: "invalid" };
  }
  return { kind: "date", date: new Date(milliseconds) };
}

// ---- The description ----

export interface DescriptionSource {
  /** `Task Content`. */
  content: string;
  /** `Task Link`: the original task. */
  link: string;
  /** Every assignee ClickUp had, in order, whoever the Hub could or could not link. */
  assignees: readonly string[];
  tags: readonly string[];
  /** The ClickUp status text, only when the map does not know it. */
  unknownStatus: string | null;
  checklists: readonly ImportedChecklist[];
  attachments: readonly ImportedAttachment[];
  comments: readonly ImportedComment[];
}

function escapeLinkText(text: string): string {
  return text.replace(/[[\]\\]/g, "\\$&").replace(/\s+/g, " ");
}

function escapeLinkTarget(url: string): string {
  // Parentheses and spaces would end the link early; encodeURIComponent leaves the parentheses alone, so they are spelled out
  return url.replace(/[()\s]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
}

/** A multi-line text as the body of a list item: the lines after the first are indented so the item stays whole. */
function listItem(first: string, rest: string): string {
  const lines = rest.split("\n");
  return [`- ${first}${lines[0] ? ` ${lines[0]}` : ""}`, ...lines.slice(1).map((line) => (line === "" ? "" : `  ${line}`))].join("\n");
}

/**
 * The description of an imported task: the original content and, below it, the "Do ClickUp" section with the original
 * link, assignees, tags, the status when it was not recognized, the checklists, the attachments as links and the
 * comments in order. Simple Markdown that also reads well as plain text (the Hub shows the description in a text box).
 * The output depends only on the row, so importing the same row again gives the same text.
 */
export function renderDescription(source: DescriptionSource): string | null {
  const content = cleanText(source.content).replace(/\r\n?/g, "\n").trim();
  const sections: string[] = [];

  const facts: string[] = [];
  if (source.link.trim() !== "") facts.push(`- Tarefa original: ${cleanText(source.link).trim()}`);
  if (source.assignees.length > 0) facts.push(`- Responsáveis no ClickUp: ${source.assignees.join(", ")}`);
  if (source.tags.length > 0) facts.push(`- Etiquetas: ${source.tags.join(", ")}`);
  if (source.unknownStatus !== null) {
    facts.push(`- Status no ClickUp: ${cleanText(source.unknownStatus).trim() || "(vazio)"} (sem equivalente no Hub; entrou como A fazer)`);
  }
  if (facts.length > 0) sections.push(facts.join("\n"));

  if (source.checklists.length > 0) {
    const blocks = source.checklists.map((list) => {
      const items = list.items.map((item) => `- [${item.checked ? "x" : " "}] ${item.text}`);
      return [list.name || "Checklist", ...items].join("\n");
    });
    sections.push(["### Checklists", ...blocks].join("\n\n"));
  }

  if (source.attachments.length > 0) {
    const lines = source.attachments.map((attachment) =>
      attachment.url === null
        ? `- ${attachment.title}`
        : `- [${escapeLinkText(attachment.title)}](${escapeLinkTarget(attachment.url)})`,
    );
    sections.push(["### Anexos", lines.join("\n")].join("\n\n"));
  }

  if (source.comments.length > 0) {
    const lines = source.comments.map((comment) => {
      const who = [comment.author, comment.date].filter((part) => part !== "");
      const head = `${who.length > 0 ? who.join(", ") : "Comentário"}${comment.resolved ? " (resolvido)" : ""}:`;
      return listItem(head, comment.text);
    });
    sections.push(["### Comentários", lines.join("\n")].join("\n\n"));
  }

  const fromClickUp = sections.length > 0 ? ["## Do ClickUp", ...sections].join("\n\n") : "";
  // A rule between the original text and the section, only when there is text above it
  const description = content !== "" && fromClickUp !== "" ? `${content}\n\n---\n\n${fromClickUp}` : content || fromClickUp;
  return description === "" ? null : description;
}
