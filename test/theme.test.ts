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

  it("compiles the graphite palette tokens, focus contrast, and local Inter Variable font", async () => {
    const css = await readFile("src/themes/conteudo-martech/conteudo-martech.css", "utf8");
    expect(css).toContain('[data-astryx-theme="conteudo-martech"]');
    expect(css).toContain("--color-background-body: light-dark(#F2F2F3, #07080A)");
    expect(css).toContain("--color-background-surface: light-dark(#FFFFFF, #111214)");
    expect(css).toContain("--color-background-popover: light-dark(#FFFFFF, #1B1C1E)");
    expect(css).toContain("--color-text-primary: light-dark(#07080A, #FFFFFF)");
    expect(css).toContain("--color-text-secondary: light-dark(#545454, #9C9C9D)");
    expect(css).toContain("--color-border: light-dark(#DCDCDE, #262626)");
    expect(css).toContain("--color-accent: light-dark(#56C2FF, #56C2FF)");
    expect(css).toContain("--focus-outline-color: light-dark(#0B6FA8, #56C2FF)");
    expect(css).toContain("--color-error: light-dark(#C42323, #FF6363)");
    expect(css).toContain("--color-on-error: light-dark(#FFFFFF, #07080A)");
    expect(css).toContain("--color-warning: light-dark(#FFC531, #FFC531)");
    expect(css).toContain("--color-text-warning: light-dark(#8A6100, #FFC531)");
    expect(css).toContain("--color-success: light-dark(#177245, #59D499)");
    expect(css).toContain("--color-info: light-dark(#0B6FA8, #56C2FF)");
    expect(css).toContain("--color-background-cyan: light-dark(#E3F3FC, #56C2FF26)");
    expect(css).toContain("--color-text-purple: light-dark(#0B6FA8, #56C2FF)");
    expect(css).not.toContain("#44C5FF");
    expect(css).not.toContain("#100A18");
    expect(css).not.toContain("#A55CFF");
    expect(css).not.toContain("#1F102E");
    expect(css).toContain("--size-element-md: 36px");
    expect(css).toContain('"Inter Variable"');
  });

  it("maps the Movimento prototype durations and curves into motion tokens", async () => {
    const css = await readFile("src/themes/conteudo-martech/conteudo-martech.css", "utf8");
    expect(css).toContain("--duration-fast: 120ms");
    expect(css).toContain("--duration-medium-min: 200ms");
    expect(css).toContain("--duration-medium: 300ms");
    expect(css).toContain("--duration-slow-min: 520ms");
    expect(css).toContain("--duration-slow: 600ms");
    expect(css).toContain("--ease-standard: cubic-bezier(0.4, 0, 0.2, 1)");
    expect(css).toContain("--ease-entrance: cubic-bezier(0.2, 0.8, 0.2, 1)");
    expect(css).toContain("--ease-move: cubic-bezier(0.2, 0.8, 0.2, 1)");
    expect(css).toContain("--ease-exit: cubic-bezier(0.2, 0.8, 0.2, 1)");
    expect(css).toContain("--ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1)");
    expect(css).toContain("--duration-pulse: 1600ms");
    expect(css).toContain("--duration-toast: 280ms");
  });

  it("uses an ink primary button and a soft gray secondary button", async () => {
    const css = await readFile("src/themes/conteudo-martech/conteudo-martech.css", "utf8");
    expect(css).toContain("background-color: light-dark(#07080A, #E6E6E6);");
    expect(css).toContain("color: light-dark(#FFFFFF, #07080A);");
    expect(css).toContain("background-color: light-dark(#2F3031, #FFFFFF);");
    expect(css).toContain("background-color: light-dark(#EAEAEB, #262626);");
    expect(css).toContain("color: var(--color-text-primary);");
    expect(css).toContain("background-color: light-dark(#DCDCDE, #2F3031);");
  });

  it("covers hover and press for the three button hierarchies, with the disabled guard and touch press", async () => {
    const css = await readFile("src/themes/conteudo-martech/conteudo-martech.css", "utf8");
    for (const variant of ["primary", "secondary", "ghost"]) {
      expect(css).toContain(
        `.astryx-button[data-variant="${variant}"]:hover:where(:not(:disabled,[aria-disabled="true"]))`,
      );
      expect(css).toContain(
        `.astryx-button[data-variant="${variant}"]:active:where(:not(:disabled,[aria-disabled="true"]))`,
      );
    }
    expect(css).toContain('[data-astryx-press="on"]');
    expect(css).toContain("background-color: light-dark(#444546, #C9C9CA);");
    expect(css).toContain("background-color: light-dark(#C9C9CC, #3A3B3C);");
  });

  it("keeps WCAG contrast >= 4.5:1 for body text and status colors in both modes", () => {
    // Status pairs called out in the plan.
    expect(contrastRatio("#FFFFFF", "#C42323")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#07080A", "#FF6363")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#8A6100", "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#0B6FA8", "#FFFFFF")).toBeGreaterThanOrEqual(4.5);

    // Body text, light mode.
    expect(contrastRatio("#07080A", "#F2F2F3")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#07080A", "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#545454", "#F2F2F3")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#545454", "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#8A6100", "#F2F2F3")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#0B6FA8", "#F2F2F3")).toBeGreaterThanOrEqual(4.5);

    // Body text, dark mode.
    expect(contrastRatio("#FFFFFF", "#07080A")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#FFFFFF", "#111214")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#9C9C9D", "#07080A")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#9C9C9D", "#111214")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#9C9C9D", "#1B1C1E")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#FFC531", "#111214")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#59D499", "#111214")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#56C2FF", "#111214")).toBeGreaterThanOrEqual(4.5);

    // Status colors against surfaces stay at >= 3:1.
    expect(contrastRatio("#C42323", "#FFFFFF")).toBeGreaterThanOrEqual(3);
    expect(contrastRatio("#C42323", "#F2F2F3")).toBeGreaterThanOrEqual(3);
    expect(contrastRatio("#FF6363", "#07080A")).toBeGreaterThanOrEqual(3);
    expect(contrastRatio("#FF6363", "#111214")).toBeGreaterThanOrEqual(3);
    expect(contrastRatio("#177245", "#F2F2F3")).toBeGreaterThanOrEqual(3);

    // Button text against its fill in both modes, including the pressed fill.
    expect(contrastRatio("#FFFFFF", "#07080A")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#07080A", "#E6E6E6")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#07080A", "#EAEAEB")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#FFFFFF", "#262626")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#FFFFFF", "#444546")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#07080A", "#C9C9CA")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#07080A", "#C9C9CC")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#FFFFFF", "#3A3B3C")).toBeGreaterThanOrEqual(4.5);
  });

  it("documents the graphite palette and button hierarchy in DESIGN.md", async () => {
    const design = await readFile("src/themes/conteudo-martech/DESIGN.md", "utf8");
    expect(design).toContain('primary: "#07080A"');
    expect(design).toContain('surface: "#FFFFFF"');
    expect(design).toContain('error: "#C42323"');
    expect(design).toContain("solid ink");
    expect(design).not.toContain("#44C5FF");
    expect(design).not.toContain("#100A18");
    expect(design).not.toContain("#A55CFF");
    expect(design).not.toContain("#1F102E");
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
