import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  COLOR_MODE_COOKIE,
  COLOR_MODE_MAX_AGE_SECONDS,
  parseColorMode,
  serializeColorModeCookie,
} from "@/app/theme-mode";
import { conteudoMartechTheme } from "@/themes/conteudo-martech/conteudo-martech";

function relativeLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const channels = [0, 2, 4].map((offset) => {
    const srgb = Number.parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrastRatio(a: string, b: string): number {
  const lumA = relativeLuminance(a);
  const lumB = relativeLuminance(b);
  const [bright, dark] = lumA >= lumB ? [lumA, lumB] : [lumB, lumA];
  return (bright + 0.05) / (dark + 0.05);
}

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
    expect(css).toContain("--color-error: light-dark(#B42318, #C92A2A)");
    expect(css).toContain("--color-on-error: light-dark(#FFFFFF, #FFFFFF)");
    expect(css).toContain('"Inter Variable"');
  });

  it("keeps WCAG contrast >= 4.5:1 on error badges and >= 3:1 against light/dark surfaces", () => {
    expect(contrastRatio("#FFFFFF", "#B42318")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#FFFFFF", "#C92A2A")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#B42318", "#FFFFFF")).toBeGreaterThanOrEqual(3);
    expect(contrastRatio("#B42318", "#F4F4F7")).toBeGreaterThanOrEqual(3);
    expect(contrastRatio("#C92A2A", "#100A18")).toBeGreaterThanOrEqual(3);
    expect(contrastRatio("#C92A2A", "#1A1226")).toBeGreaterThanOrEqual(3);
  });

  it("ships visible :focus-visible outline rules in @astryxdesign/core", async () => {
    const coreCss = await readFile("node_modules/@astryxdesign/core/dist/astryx.css", "utf8");
    expect(coreCss).toMatch(/:focus-visible[^{]*\{[^}]*outline-width:var\(--focus-outline-width\)/);
    expect(coreCss).toMatch(/:focus-visible[^{]*\{[^}]*outline-style:var\(--focus-outline-style\)/);
    expect(coreCss).toMatch(/:focus-visible[^{]*\{[^}]*outline-color:var\(--focus-outline-color\)/);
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
