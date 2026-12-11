import { DEFAULT_MAX_SCAN_BYTES } from "@/ads/nekt";

// The Nekt credentials live here, in the worker: the web never reads them, and they never reach a log,
// an error, the database or a response (NektAdsClient keeps the key private and builds its errors from
// static text and numeric codes only).

export interface NektConfig {
  apiKey: string;
  /** Bytes one query may scan before the round of the account fails and the next queries are suspended. */
  maxScanBytes: number;
}

/**
 * The Nekt configuration, or null when no key is set (the round then records a configuration failure and
 * calls nothing). `NEKT_API_KEY` should belong to a service account with read access only. The scan
 * ceiling `NEKT_MAX_SCAN_BYTES` is a count of bytes; unset or empty it is 50 MB, and a value that is not a
 * positive whole number falls back to 50 MB with a warning that never echoes the value.
 */
export function readNektConfig(env: NodeJS.Dict<string> = process.env): NektConfig | null {
  const apiKey = env.NEKT_API_KEY?.trim();
  if (!apiKey) return null;
  return { apiKey, maxScanBytes: readMaxScanBytes(env.NEKT_MAX_SCAN_BYTES) };
}

function readMaxScanBytes(raw: string | undefined): number {
  const text = raw?.trim();
  if (!text) return DEFAULT_MAX_SCAN_BYTES;
  const value = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (Number.isSafeInteger(value) && value > 0) return value;
  console.warn("NEKT_MAX_SCAN_BYTES inválido (use um número inteiro de bytes); usando o padrão de 50 MB.");
  return DEFAULT_MAX_SCAN_BYTES;
}
