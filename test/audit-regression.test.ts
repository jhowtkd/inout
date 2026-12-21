import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

// Regressões da auditoria (issue #127) sem prova derivada dos tokens:
// F-04 (foco visível) e F-19 (contraste do indicador de erro). Os testes de
// theme.test.ts calculam pares de hex fixos; aqui os pares saem do CSS
// compilado do tema, então trocar um token quebra o teste pelo contraste dele.

function relativeLuminance(hex: string): number {
  const clean = hex.replace("#", "").slice(0, 6);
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

/** Primeiro `light-dark(claro, escuro)` do token no CSS compilado do tema. */
function lightDarkPair(css: string, token: string): [string, string] {
  const match = css.match(new RegExp(`${token}:\\s*light-dark\\((#[0-9a-fA-F]{6}),\\s*(#[0-9a-fA-F]{6})\\)`));
  if (!match) throw new Error(`token ${token} sem par light-dark no tema compilado`);
  return [match[1]!, match[2]!];
}

describe("Auditoria #127 · F-04 foco visível e F-19 contraste do erro (tokens do tema)", () => {
  it("F-19: texto sobre o erro mantém contraste >= 4.5:1 nos dois modos", async () => {
    const css = await readFile("src/themes/conteudo-martech/conteudo-martech.css", "utf8");
    const onError = lightDarkPair(css, "--color-on-error");
    const error = lightDarkPair(css, "--color-error");
    for (const mode of [0, 1] as const) {
      expect(contrastRatio(onError[mode]!, error[mode]!), `modo ${mode}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("F-04: a cor do foco visível contrasta >= 3:1 com corpo e superfície nos dois modos", async () => {
    const css = await readFile("src/themes/conteudo-martech/conteudo-martech.css", "utf8");
    const focus = lightDarkPair(css, "--focus-outline-color");
    for (const surfaceToken of ["--color-background-body", "--color-background-surface"]) {
      const surface = lightDarkPair(css, surfaceToken);
      for (const mode of [0, 1] as const) {
        expect(contrastRatio(focus[mode]!, surface[mode]!), `${surfaceToken} modo ${mode}`).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
