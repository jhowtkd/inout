import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  COLOR_MODE_COOKIE,
  COLOR_MODE_MAX_AGE_SECONDS,
  parseColorMode,
  serializeColorModeCookie,
} from "@/app/theme-mode";
import { conteudoMartechTheme } from "@/themes/conteudo-martech/conteudo-martech";

describe("Conteúdo Martech Astryx theme", () => {
  it("exports a built Astryx theme named conteudo-martech", () => {
    expect(conteudoMartechTheme.name).toBe("conteudo-martech");
    expect((conteudoMartechTheme as { __built?: boolean }).__built).toBe(true);
  });

  it("compiles expected brand tokens, focus contrast, and local Inter Variable font", async () => {
    const css = await readFile("src/themes/conteudo-martech/conteudo-martech.css", "utf8");
    expect(css).toContain('[data-astryx-theme="conteudo-martech"]');
    expect(css).toContain("#44C5FF");
    expect(css).toContain("#100A18");
    expect(css).toContain("--size-element-md: 36px");
    expect(css).toContain("--focus-outline-color: light-dark(#006494, #44C5FF)");
    expect(css).toContain('"Inter Variable"');
  });

  it("registers conteudo-martech and its font stylesheet in src/astryx-themes.ts", async () => {
    const moduleSource = await readFile("src/astryx-themes.ts", "utf8");
    expect(moduleSource).toContain('defaultThemeSlug: keyof typeof themes = "conteudo-martech"');
    expect(moduleSource).toContain("./themes/conteudo-martech/conteudo-martech.css");
    expect(moduleSource).toContain("./themes/conteudo-martech/conteudo-martech.fonts.css");
  });

  it("does not depend on next/font/google in RootLayout", async () => {
    const layoutSource = await readFile("src/app/layout.tsx", "utf8");
    expect(layoutSource).not.toContain("next/font/google");
  });

  it("parses and serializes persisted color mode cookies safely", () => {
    expect(parseColorMode("dark")).toBe("dark");
    expect(parseColorMode("light")).toBe("light");
    expect(parseColorMode(undefined)).toBe("light");
    expect(parseColorMode(null)).toBe("light");
    expect(parseColorMode("invalid")).toBe("light");

    expect(serializeColorModeCookie("dark")).toBe(
      `${COLOR_MODE_COOKIE}=dark; Path=/; Max-Age=${COLOR_MODE_MAX_AGE_SECONDS}; SameSite=Lax`,
    );
    expect(serializeColorModeCookie("light")).toBe(
      `${COLOR_MODE_COOKIE}=light; Path=/; Max-Age=${COLOR_MODE_MAX_AGE_SECONDS}; SameSite=Lax`,
    );
  });
});
