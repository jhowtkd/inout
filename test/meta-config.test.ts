import { describe, expect, it } from "vitest";
import { DEFAULT_META_API_VERSION, readMetaConfig } from "@/worker/metaConfig";

function env(values: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const next = { ...process.env };
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next;
}

describe("readMetaConfig", () => {
  it("defaults to a supported Marketing API version", () => {
    // Marketing API v24.0 expired on 2026-11-10; v27.0 is current (see the round-2 report).
    expect(DEFAULT_META_API_VERSION).toBe("v27.0");
    expect(readMetaConfig(env({ META_ACCESS_TOKEN: "token", META_API_VERSION: undefined }))).toEqual({
      accessToken: "token",
      apiVersion: "v27.0",
    });
    expect(readMetaConfig(env({ META_ACCESS_TOKEN: "token", META_API_VERSION: "" }))).toEqual({
      accessToken: "token",
      apiVersion: "v27.0",
    });
  });

  it("honours an explicit version and trims the token", () => {
    expect(readMetaConfig(env({ META_ACCESS_TOKEN: "  token  ", META_API_VERSION: "v99.0" }))).toEqual({
      accessToken: "token",
      apiVersion: "v99.0",
    });
  });

  it("returns null without a token", () => {
    expect(readMetaConfig(env({ META_ACCESS_TOKEN: undefined }))).toBeNull();
    expect(readMetaConfig(env({ META_ACCESS_TOKEN: "  " }))).toBeNull();
  });
});
