// Sanitizes Postgres-unsafe sequences (NUL and lone UTF-16 surrogates) before clipping.
export function clip(value: string, limit: number) {
  const clean = value.replace(/\u0000/g, "")
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, match => match.length === 2 ? match : "");
  if (clean.length <= limit) return clean;
  return clean.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}
