import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MAX_SCAN_BYTES } from "@/ads/nekt";
import { readNektConfig } from "@/worker/nektConfig";

const KEY = "chave-ficticia-para-testes";

afterEach(() => vi.restoreAllMocks());

describe("readNektConfig", () => {
  it("returns null without a key, so the round records the misconfiguration", () => {
    expect(readNektConfig({})).toBeNull();
    expect(readNektConfig({ NEKT_API_KEY: "" })).toBeNull();
    expect(readNektConfig({ NEKT_API_KEY: "   " })).toBeNull();
    // The ceiling alone is not a configuration.
    expect(readNektConfig({ NEKT_MAX_SCAN_BYTES: "1000" })).toBeNull();
  });

  it("trims the key and defaults the ceiling to 50 MB", () => {
    expect(DEFAULT_MAX_SCAN_BYTES).toBe(50 * 1024 * 1024);
    expect(readNektConfig({ NEKT_API_KEY: `  ${KEY}\n` })).toEqual({ apiKey: KEY, maxScanBytes: 52_428_800 });
    expect(readNektConfig({ NEKT_API_KEY: KEY, NEKT_MAX_SCAN_BYTES: "" })).toEqual({ apiKey: KEY, maxScanBytes: 52_428_800 });
    expect(readNektConfig({ NEKT_API_KEY: KEY, NEKT_MAX_SCAN_BYTES: "  " })).toEqual({ apiKey: KEY, maxScanBytes: 52_428_800 });
  });

  it("reads the ceiling as a count of bytes", () => {
    expect(readNektConfig({ NEKT_API_KEY: KEY, NEKT_MAX_SCAN_BYTES: "10485760" })?.maxScanBytes).toBe(10_485_760);
    expect(readNektConfig({ NEKT_API_KEY: KEY, NEKT_MAX_SCAN_BYTES: " 2048 " })?.maxScanBytes).toBe(2048);
  });

  it("falls back to the default, with a warning that does not echo the value, when the ceiling makes no sense", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const bad of ["0", "-5", "1.5", "50MB", "abc", "1e6", "99999999999999999999"]) {
      expect(readNektConfig({ NEKT_API_KEY: KEY, NEKT_MAX_SCAN_BYTES: bad })?.maxScanBytes, bad).toBe(DEFAULT_MAX_SCAN_BYTES);
    }
    expect(warn).toHaveBeenCalledTimes(7);
    const text = warn.mock.calls.map((call) => call.join(" ")).join("\n");
    expect(text).toContain("NEKT_MAX_SCAN_BYTES inválido");
    expect(text).not.toContain("50MB");
    expect(text).not.toContain(KEY);
  });

  it("reads the process environment by default", () => {
    vi.stubEnv("NEKT_API_KEY", KEY);
    vi.stubEnv("NEKT_MAX_SCAN_BYTES", "4096");
    expect(readNektConfig()).toEqual({ apiKey: KEY, maxScanBytes: 4096 });
    vi.unstubAllEnvs();
  });
});
