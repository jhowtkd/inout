import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { conteudoMartechTheme } from "@/themes/conteudo-martech/conteudo-martech";

describe("Conteúdo Martech Astryx theme", () => {
  it("exports a built Astryx theme named conteudo-martech", () => {
    expect(conteudoMartechTheme.name).toBe("conteudo-martech");
    expect((conteudoMartechTheme as { __built?: boolean }).__built).toBe(true);
  });

  it("compiles expected brand tokens and control sizing into CSS", async () => {
    const css = await readFile("src/themes/conteudo-martech/conteudo-martech.css", "utf8");
    expect(css).toContain('[data-astryx-theme="conteudo-martech"]');
    expect(css).toContain("#44C5FF");
    expect(css).toContain("#100A18");
    expect(css).toContain("--size-element-md: 36px");
  });

  it("registers conteudo-martech as default theme in src/astryx-themes.ts", async () => {
    const moduleSource = await readFile("src/astryx-themes.ts", "utf8");
    expect(moduleSource).toContain('defaultThemeSlug: keyof typeof themes = "conteudo-martech"');
    expect(moduleSource).toContain("./themes/conteudo-martech/conteudo-martech.css");
  });
});
