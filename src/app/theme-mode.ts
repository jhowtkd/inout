export type ColorMode = "light" | "dark";

export const COLOR_MODE_COOKIE = "inout-color-mode";
export const COLOR_MODE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export function parseColorMode(value: string | undefined | null): ColorMode {
  return value === "dark" ? "dark" : "light";
}

export function serializeColorModeCookie(mode: ColorMode): string {
  return `${COLOR_MODE_COOKIE}=${mode}; Path=/; Max-Age=${COLOR_MODE_MAX_AGE_SECONDS}; SameSite=Lax`;
}
