import { DataError } from "./errors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Strict reader over untrusted input (server action arguments, JSON bodies): unknown keys, wrong types and
 * out-of-range values are rejected, never coerced silently. Collects every issue before throwing once.
 */
export class InputReader {
  private readonly input: Record<string, unknown>;
  private readonly issues: Record<string, string> = {};

  constructor(input: unknown, allowedKeys: readonly string[]) {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      throw new DataError("invalid_input", "Dados inválidos.");
    }
    this.input = input as Record<string, unknown>;
    for (const key of Object.keys(this.input)) {
      if (!allowedKeys.includes(key)) this.issues[key] = "Campo não permitido.";
    }
  }

  has(key: string): boolean {
    return Object.hasOwn(this.input, key) && this.input[key] !== undefined;
  }

  private fail(key: string, message: string): undefined {
    this.issues[key] ??= message;
    return undefined;
  }

  string(key: string, options: { min?: number; max: number; label: string; pattern?: RegExp; patternMessage?: string }) {
    const value = this.input[key];
    if (typeof value !== "string") return this.fail(key, `${options.label}: informe um texto.`);
    const trimmed = value.trim();
    const min = options.min ?? 1;
    if (trimmed.length < min) {
      return this.fail(key, min === 1 ? `${options.label}: obrigatório.` : `${options.label}: mínimo de ${min} caracteres.`);
    }
    if (trimmed.length > options.max) return this.fail(key, `${options.label}: máximo de ${options.max} caracteres.`);
    if (options.pattern && !options.pattern.test(trimmed)) {
      return this.fail(key, options.patternMessage ?? `${options.label}: formato inválido.`);
    }
    return trimmed;
  }

  /**
   * Optional free text: empty or whitespace-only becomes null. A pattern, when given, applies to the trimmed
   * text that is not empty (an empty value clears the field instead of failing).
   */
  nullableText(
    key: string,
    options: { max: number; label: string; pattern?: RegExp; patternMessage?: string },
  ): string | null | undefined {
    const value = this.input[key];
    if (value === null) return null;
    if (typeof value !== "string") return this.fail(key, `${options.label}: informe um texto.`);
    const trimmed = value.trim();
    if (trimmed.length > options.max) return this.fail(key, `${options.label}: máximo de ${options.max} caracteres.`);
    if (trimmed !== "" && options.pattern && !options.pattern.test(trimmed)) {
      return this.fail(key, options.patternMessage ?? `${options.label}: formato inválido.`);
    }
    return trimmed === "" ? null : trimmed;
  }

  oneOf<T extends string>(key: string, values: readonly T[], label: string): T | undefined {
    const value = this.input[key];
    if (typeof value === "string" && (values as readonly string[]).includes(value)) return value as T;
    return this.fail(key, `${label}: valor inválido.`);
  }

  boolean(key: string, label: string): boolean | undefined {
    const value = this.input[key];
    if (typeof value === "boolean") return value;
    return this.fail(key, `${label}: valor inválido.`);
  }

  int(key: string, options: { min: number; max: number; label: string }): number | undefined {
    const value = this.input[key];
    if (typeof value !== "number" || !Number.isInteger(value)) {
      return this.fail(key, `${options.label}: informe um número inteiro.`);
    }
    if (value < options.min || value > options.max) {
      return this.fail(key, `${options.label}: entre ${options.min} e ${options.max}.`);
    }
    return value;
  }

  /**
   * An http(s) link up to 2.048 characters; null or blank clears the value. Stores the full address
   * (href), not the text as typed: a text like `https:host/path` parses as host `host` but would open
   * as a path inside the Hub, so the normalized address is what gets saved and measured.
   */
  nullableUrl(key: string, options: { label: string }): string | null | undefined {
    const value = this.input[key];
    if (value === null) return null;
    if (typeof value !== "string") return this.fail(key, `${options.label}: informe um link.`);
    const trimmed = value.trim();
    if (trimmed === "") return null;
    if (trimmed.length > 2_048) return this.fail(key, `${options.label}: máximo de 2048 caracteres.`);
    let address: URL;
    try {
      address = new URL(trimmed);
    } catch {
      return this.fail(key, `${options.label}: informe um link http ou https válido.`);
    }
    if (address.protocol !== "http:" && address.protocol !== "https:") {
      return this.fail(key, `${options.label}: use um link http ou https.`);
    }
    if (address.href.length > 2_048) return this.fail(key, `${options.label}: máximo de 2048 caracteres.`);
    return address.href;
  }

  nullableInt(key: string, options: { min: number; max: number; label: string }): number | null | undefined {
    const value = this.input[key];
    if (value === null) return null;
    if (typeof value !== "number" || !Number.isInteger(value)) {
      return this.fail(key, `${options.label}: informe um número inteiro.`);
    }
    if (value < options.min || value > options.max) {
      return this.fail(key, `${options.label}: entre ${options.min} e ${options.max}.`);
    }
    return value;
  }

  /** A Date or an ISO 8601 string; null clears the value. */
  nullableDate(key: string, label: string): Date | null | undefined {
    const value = this.input[key];
    if (value === null) return null;
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) return this.fail(key, `${label}: data inválida.`);
      // PostgreSQL has no year 0000 (it goes from 0001 BC to AD 0001), so the field refuses it here
      // instead of letting the write fail later with a generic error.
      if (value.getUTCFullYear() === 0) return this.fail(key, `${label}: data inválida.`);
      return new Date(value.getTime());
    }
    if (typeof value !== "string") return this.fail(key, `${label}: data inválida.`);
    const prefix = value.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(prefix)) return this.fail(key, `${label}: data inválida.`);
    if (prefix.slice(0, 4) === "0000") return this.fail(key, `${label}: data inválida.`);
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return this.fail(key, `${label}: data inválida.`);
    // The offset can move the instant into year 0000 even when the written year is 0001
    // (e.g. "0001-01-01T00:00:00+01:00" becomes 0000-12-31 in UTC, which Postgres rejects).
    if (date.getUTCFullYear() === 0) return this.fail(key, `${label}: data inválida.`);
    // new Date rolls a nonexistent day over (February 29 lands on March 1 outside leap years) instead of failing,
    // so the stated day is parsed back at midnight UTC and must round-trip to the same ten characters, whatever
    // the time or offset. Comparing text also keeps years 0000-0099 literal, which Date.UTC would shift to 19xx.
    const probe = new Date(`${prefix}T00:00:00.000Z`);
    if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== prefix) {
      return this.fail(key, `${label}: data inválida.`);
    }
    return date;
  }

  uuid(key: string, label: string): string | undefined {
    const value = this.input[key];
    if (typeof value === "string" && UUID.test(value)) return value.toLowerCase();
    return this.fail(key, `${label}: identificador inválido.`);
  }

  nullableUuid(key: string, label: string): string | null | undefined {
    if (this.input[key] === null) return null;
    return this.uuid(key, label);
  }

  /** Throws one DataError with every collected issue; call it before using the values read. */
  done(): void {
    const keys = Object.keys(this.issues);
    if (keys.length === 0) return;
    throw new DataError("invalid_input", this.issues[keys[0]], { ...this.issues });
  }
}

export function parseId(value: unknown, label = "Identificador"): string {
  if (typeof value === "string" && UUID.test(value)) return value.toLowerCase();
  throw new DataError("invalid_input", `${label} inválido.`, { id: `${label} inválido.` });
}

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** "Padaria São João!" -> "padaria-sao-joao" */
export function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
}
