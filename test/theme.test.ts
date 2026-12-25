import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";
import {
  COLOR_MODE_COOKIE,
  COLOR_MODE_MAX_AGE_SECONDS,
  parseColorMode,
  serializeColorModeCookie,
} from "@/app/theme-mode";
import { conteudoMartechTheme } from "@/themes/conteudo-martech/conteudo-martech";

const THEME_DIR = "src/themes/conteudo-martech";
const MODES = ["light", "dark"] as const;
type Mode = (typeof MODES)[number];
/** Red, green, blue (0-255) and alpha (0-1). */
type Rgba = readonly [number, number, number, number];

let css = "";
let glassCss = "";
let tokens: Record<string, string> = {};

beforeAll(async () => {
  css = await readFile(`${THEME_DIR}/conteudo-martech.css`, "utf8");
  glassCss = await readFile("src/app/glass.css", "utf8").catch(() => "");
  // The first `:scope` block that declares custom properties is the root of the theme.
  const root = css.match(/:scope \{\n(\s+--[\s\S]*?)\n {2}\}/)![1]!;
  tokens = Object.fromEntries(
    [...root.matchAll(/(--[\w-]+):\s*([\s\S]*?);/g)].map((match) => [match[1]!, match[2]!.trim()]),
  );
});

/** Splits on the commas that are not inside parentheses. */
function splitArgs(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  return [...parts, current.trim()];
}

/** The value of a token in one mode, with `var()` and `light-dark()` resolved. */
function resolve(value: string, mode: Mode): string {
  const at = value.search(/light-dark\(|var\(/);
  if (at === -1) return value;
  const open = value.indexOf("(", at);
  let close = open;
  for (let depth = 0; close < value.length; close += 1) {
    if (value[close] === "(") depth += 1;
    if (value[close] === ")" && --depth === 0) break;
  }
  const args = splitArgs(value.slice(open + 1, close));
  const inner = value.startsWith("light-dark(", at)
    ? args[mode === "light" ? 0 : 1]!
    : (tokens[args[0]!] ?? args[1]);
  if (inner === undefined) throw new Error(`token without value: ${args[0]}`);
  return resolve(value.slice(0, at) + inner + value.slice(close + 1), mode);
}

function token(name: string, mode: Mode): string {
  if (!(name in tokens)) throw new Error(`token missing from the theme: ${name}`);
  return resolve(tokens[name]!, mode);
}

function parseColor(value: string): Rgba {
  const hex = value.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (hex) {
    const channel = (offset: number) => Number.parseInt(hex[1]!.slice(offset, offset + 2), 16);
    return [channel(0), channel(2), channel(4), hex[2] ? Number.parseInt(hex[2], 16) / 255 : 1];
  }
  const rgb = value.match(/^rgba?\(([^)]+)\)$/);
  if (rgb) {
    const [r, g, b, a = 1] = rgb[1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
    return [r!, g!, b!, a];
  }
  throw new Error(`not a color: ${value}`);
}

function over(top: Rgba, bottom: Rgba): Rgba {
  const mix = (index: 0 | 1 | 2) => top[index] * top[3] + bottom[index] * (1 - top[3]);
  return [mix(0), mix(1), mix(2), 1];
}

/** The `saturate()` filter, as in the Filter Effects spec. */
function saturate([r, g, b]: Rgba, amount: number): Rgba {
  const clamp = (value: number) => Math.min(255, Math.max(0, value));
  return [
    clamp(r * (0.213 + 0.787 * amount) + g * (0.715 - 0.715 * amount) + b * (0.072 - 0.072 * amount)),
    clamp(r * (0.213 - 0.213 * amount) + g * (0.715 + 0.285 * amount) + b * (0.072 - 0.072 * amount)),
    clamp(r * (0.213 - 0.213 * amount) + g * (0.715 - 0.715 * amount) + b * (0.072 + 0.928 * amount)),
    1,
  ];
}

function luminance([r, g, b]: Rgba): number {
  const linear = [r, g, b].map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function contrast(front: Rgba, back: Rgba): number {
  const a = luminance(front[3] < 1 ? over(front, back) : front);
  const b = luminance(back);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Every color the page background takes: the flat color under the two radial stains, on a grid. */
function backdropColors(mode: Mode): Rgba[] {
  const stains = splitArgs(token("--backdrop-image", mode)).map((gradient) => {
    const match = gradient.match(
      /^radial-gradient\(([\d.]+)% ([\d.]+)% at ([\d.]+)% ([\d.]+)%, (.+), transparent\)$/,
    );
    if (!match) throw new Error(`unexpected stain: ${gradient}`);
    const [rx, ry, x, y] = match.slice(1, 5).map(Number) as [number, number, number, number];
    return { rx, ry, x, y, color: parseColor(match[5]!) };
  });
  expect(stains).toHaveLength(2);
  const colors: Rgba[] = [];
  for (let x = 0; x <= 100; x += 2) {
    for (let y = 0; y <= 100; y += 2) {
      let color = parseColor(token("--color-background-body", mode));
      for (const stain of [...stains].reverse()) {
        const distance = Math.hypot((x - stain.x) / stain.rx, (y - stain.y) / stain.ry);
        const [r, g, b, alpha] = stain.color;
        color = over([r, g, b, alpha * Math.max(0, 1 - distance)], color);
      }
      colors.push(color);
    }
  }
  return colors;
}

/** The places text sits on, each with every color it can take. */
function surfaces(mode: Mode): Record<string, Rgba[]> {
  const page = backdropColors(mode);
  const panelStops = splitArgs(token("--glass-panel", mode).replace(/^linear-gradient\((.+)\)$/, "$1")).map(
    parseColor,
  );
  expect(panelStops).toHaveLength(2);
  const card = parseColor(token("--glass-card", mode));
  const solid = (name: string) => [parseColor(token(name, mode))];
  // With and without the saturation of the filter: Safari may drop a filter that comes from a variable.
  const behindGlass = page.flatMap((color) => [color, saturate(color, 1.5)]);
  return {
    page,
    "glass card": behindGlass.map((color) => over(card, color)),
    "glass panel": behindGlass.flatMap((color) => panelStops.map((stop) => over(stop, color))),
    surface: solid("--color-background-surface"),
    popover: solid("--color-background-popover"),
    muted: solid("--color-background-muted"),
    field: solid("--color-background-field"),
  };
}

function worst(front: Rgba, backs: Rgba[]): number {
  return Math.min(...backs.map((back) => contrast(front, back)));
}

/** The declarations of the rule with exactly this selector (all of them, when it is written more than once). */
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blocks = [...css.matchAll(new RegExp(`^\\s*${escaped} \\{\\n([^}]*)\\}`, "gm"))];
  if (blocks.length === 0) throw new Error(`rule missing from the theme: ${selector}`);
  return blocks.map((block) => block[1]!).join("\n");
}

function declared(selector: string, property: string, mode: Mode): Rgba {
  const value = rule(selector).match(new RegExp(`(?:^|\\n)\\s*${property}: ([^;]+);`))?.[1];
  if (!value) throw new Error(`${selector} does not set ${property}`);
  return parseColor(resolve(value, mode));
}

describe("Conteúdo Martech Astryx theme", () => {
  it("exports a built Astryx theme named conteudo-martech", () => {
    expect(conteudoMartechTheme.name).toBe("conteudo-martech");
    expect((conteudoMartechTheme as { __built?: boolean }).__built).toBe(true);
    expect(css).toContain('[data-astryx-theme="conteudo-martech"]');
  });

  it("keeps the generated files in step with the theme source", async () => {
    const { stdout } = await promisify(execFile)("pnpm", [
      "exec",
      "astryx",
      "theme",
      "build",
      `${THEME_DIR}/conteudoMartechTheme.ts`,
      "--check",
    ]);
    expect(stdout).toContain("up to date");
  }, 60_000);

  // Roles of the "Tema Sintaxe" table (#160) with the values of the approved prototype (docs/prototipo-calmo).
  it.each([
    ["fundo", "--color-background-body", "#F7F7F9", "#101426"],
    ["superfície", "--color-background-surface", "#FFFFFF", "#1B2145"],
    ["texto", "--color-text-primary", "#101426", "#F4F5FA"],
    ["título", "--color-title", "#21274F", "#FFFFFF"],
    ["texto discreto", "--color-text-secondary", "#5C5E6B", "#C5C9DF"],
    ["ação principal", "--color-action", "#21274F", "#45FFFF"],
    ["texto da ação principal", "--color-on-action", "#FFFFFF", "#101426"],
    ["ação secundária", "--color-action-secondary", "#E2E8EB", "#1A334C"],
    ["texto da ação secundária", "--color-on-action-secondary", "#21274F", "#45FFFF"],
    ["acento da marca", "--color-brand", "#B479FF", "#45FFFF"],
    ["avatar", "--color-avatar", "#B479FF", "#B479FF"],
    ["acento com significado", "--color-accent", "#8139DE", "#45FFFF"],
    ["ligação", "--color-text-accent", "#6B2BB8", "#45FFFF"],
    ["foco", "--focus-outline-color", "#8139DE", "#45FFFF"],
    ["linha", "--color-border", "#E3E4EA", "#313656"],
    ["erro", "--color-text-error", "#B8193A", "#FF8299"],
    ["atenção", "--color-text-warning", "#9A5B00", "#FFC766"],
    ["sucesso", "--color-text-success", "#177245", "#59D499"],
    ["informação", "--color-text-info", "#0B6FA8", "#56C2FF"],
    ["campo", "--color-background-field", "#E3EDF1", "#29344F"],
  ])("paints the role %s with the approved values", (_role, name, light, dark) => {
    expect(token(name, "light").toUpperCase()).toBe(light);
    expect(token(name, "dark").toUpperCase()).toBe(dark);
  });

  it("drops the graphite palette and Inter from the theme and from the dependencies", async () => {
    const files = await Promise.all(
      [
        `${THEME_DIR}/conteudo-martech.css`,
        `${THEME_DIR}/conteudo-martech.js`,
        `${THEME_DIR}/conteudo-martech.fonts.css`,
        `${THEME_DIR}/conteudoMartechTheme.ts`,
        `${THEME_DIR}/conteudoMartechTheme.doc.mjs`,
        `${THEME_DIR}/DESIGN.md`,
        "package.json",
        "pnpm-lock.yaml",
      ].map((path) => readFile(path, "utf8")),
    );
    const all = files.join("\n");
    for (const color of ["#07080A", "#F2F2F3", "#111214", "#1B1C1E", "#545454", "#9C9C9D", "#C42323", "#FFC531"]) {
      expect(all).not.toContain(color);
    }
    expect(all).not.toMatch(/\bInter\b|fontsource-variable\/inter/);
  });

  it("sets every text in the self-hosted Montserrat, titles and buttons at weight 800", async () => {
    expect(token("--font-family-body", "light")).toMatch(/^"?Montserrat Variable"?,/);
    expect(token("--font-family-heading", "light")).toMatch(/^"?Montserrat Variable"?,/);
    for (const level of [1, 2, 3, 4]) expect(token(`--text-heading-${level}-weight`, "light")).toBe("800");
    expect(rule(".astryx-button")).toContain("font-weight: var(--font-weight-bold);");
    expect(token("--font-weight-bold", "light")).toBe("800");
    expect(rule(".astryx-heading")).toContain("--color-text-primary: var(--color-title);");

    const fonts = await readFile(`${THEME_DIR}/conteudo-martech.fonts.css`, "utf8");
    expect(fonts).toContain('@import "@fontsource-variable/montserrat";');
    const pkg = JSON.parse(await readFile("package.json", "utf8")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies).toHaveProperty("@fontsource-variable/montserrat");
    // Noir Pro has no confirmed license yet.
    expect(css + fonts + JSON.stringify(pkg)).not.toMatch(/noir/i);
  });

  it("maps the Movimento prototype durations and curves into motion tokens", () => {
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

  it("keeps the control heights, the 16px boxes, the 24px dock and three growing shadows", () => {
    expect(token("--size-element-sm", "light")).toBe("32px");
    expect(token("--size-element-md", "light")).toBe("36px");
    expect(token("--size-element-lg", "light")).toBe("44px");
    expect(token("--radius-element", "light")).toBe("10px");
    expect(token("--radius-container", "light")).toBe("16px");
    expect(token("--radius-dock", "light")).toBe("24px");
    for (const mode of MODES) {
      const levels = ["low", "med", "high"].map((level) => {
        const shadow = token(`--shadow-${level}`, mode);
        return { blur: Number(shadow.match(/^0 \d+px (\d+)px/)![1]), alpha: parseColor(shadow.match(/rgb.+$/)![0])[3] };
      });
      expect(levels[0]!.blur).toBeLessThan(levels[1]!.blur);
      expect(levels[1]!.blur).toBeLessThan(levels[2]!.blur);
      expect(levels[0]!.alpha).toBeLessThan(levels[1]!.alpha);
      expect(levels[1]!.alpha).toBeLessThan(levels[2]!.alpha);
    }
  });

  describe.each(MODES)("contrast in %s mode", (mode) => {
    // Attention and info only pass inside a box: the light page is too dark for them at the center of the stains.
    const onlyInBoxes = ["--color-text-warning", "--color-text-info"];

    it.each([
      "--color-text-primary",
      "--color-title",
      "--color-text-secondary",
      "--color-text-accent",
      "--color-text-error",
      "--color-text-success",
      "--color-text-purple",
      ...onlyInBoxes,
    ])("reads %s at 4.5:1 or more on the page, the glass and the solid boxes", (name) => {
      const color = parseColor(token(name, mode));
      for (const [place, backs] of Object.entries(surfaces(mode))) {
        if (place === "page" && mode === "light" && onlyInBoxes.includes(name)) continue;
        expect(worst(color, backs), `${name} on ${place}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it("draws focus, field borders and marks that mean something at 3:1 or more", () => {
      for (const name of [
        "--focus-outline-color",
        "--color-accent",
        "--color-action",
        "--color-border-control",
        "--color-error",
        "--color-warning",
        "--color-success",
        "--color-info",
      ]) {
        const color = parseColor(token(name, mode));
        for (const [place, backs] of Object.entries(surfaces(mode))) {
          expect(worst(color, backs), `${name} on ${place}`).toBeGreaterThanOrEqual(3);
        }
      }
    });

    it("reads the text of every fill at 4.5:1 or more", () => {
      for (const [front, back] of [
        ["--color-on-action", "--color-action"],
        ["--color-on-action", "--color-action-pressed"],
        ["--color-on-action-secondary", "--color-action-secondary"],
        ["--color-on-action-secondary", "--color-action-secondary-pressed"],
        ["--color-on-accent", "--color-accent"],
        ["--color-on-error", "--color-error"],
        ["--color-on-warning", "--color-warning"],
        ["--color-on-success", "--color-success"],
        ["--color-on-info", "--color-info"],
        ["--color-on-brand", "--color-brand"],
        ["--color-on-brand", "--color-avatar"],
        ["--color-text-gray", "--color-background-gray"],
        ["--color-text-secondary", "--color-background-disabled"],
      ] as const) {
        const ratio = contrast(parseColor(token(front, mode)), parseColor(token(back, mode)));
        expect(ratio, `${front} on ${back}`).toBeGreaterThanOrEqual(4.5);
      }
      // Tinted fills are translucent: they count over the box they sit on.
      for (const [front, back] of [
        ["--color-text-purple", "--color-background-purple"],
        ["--color-on-error-muted", "--color-error-muted"],
        ["--color-on-warning-muted", "--color-warning-muted"],
        ["--color-on-success-muted", "--color-success-muted"],
        ["--color-on-info-muted", "--color-info-muted"],
      ] as const) {
        const fill = parseColor(token(back, mode));
        const { "glass card": card, "glass panel": panel, surface } = surfaces(mode);
        const backs = [...card!, ...panel!, ...surface!].map((color) => over(fill, color));
        expect(worst(parseColor(token(front, mode)), backs), `${front} on ${back}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  });

  it("never uses the light brand accent (2.95:1 on white) as text or as a meaningful mark", () => {
    const lilac = parseColor(token("--color-brand", "light"));
    expect(contrast(lilac, parseColor("#FFFFFF"))).toBeLessThan(3);
    for (const [name, value] of Object.entries(tokens)) {
      if (/^--color-(text|icon|on|accent|title)|^--focus/.test(name) && !value.startsWith("color-mix")) {
        expect(resolve(value, "light").toUpperCase(), name).not.toContain("#B479FF");
      }
    }
  });

  it("shows the brand gradient in no component: it belongs to the agent symbol, once per screen", () => {
    expect(token("--gradient-brand", "light")).toBe("linear-gradient(90deg, #B479FF, #45FFFF)");
    expect(css.match(/var\(--gradient-brand\)/g)).toBeNull();
  });

  describe("glass", () => {
    it("blurs 28px and saturates 1.5 on the outer panel, over the stained page", () => {
      expect(token("--glass-filter", "light")).toBe("blur(28px) saturate(1.5)");
      expect(rule(".astryx-layout-panel")).toContain("backdrop-filter: var(--glass-filter);");
      expect(rule(".astryx-layout-panel")).toContain("background-image: var(--glass-panel);");
      expect(rule(".astryx-app-shell")).toContain("background-image: var(--backdrop-image);");
      expect(rule('.astryx-card[data-variant="default"]')).toContain("background-color: var(--glass-card);");
    });

    it("turns a card inside another box into a solid surface, so glass is never nested", () => {
      const nested = css.match(/\.astryx-card\[data-variant="default"\]:is\(([^{]+)\) \{([^}]*)\}/)!;
      for (const box of ["card", "layout-panel", "drawer", "dialog", "bottom-sheet", "popover"]) {
        expect(nested[1]).toContain(`.astryx-${box} *`);
      }
      expect(nested[2]).toContain("background-color: var(--color-background-surface);");
      expect(nested[2]).toContain("box-shadow: none;");
      const filters = [...css.matchAll(/^\s*([^\n{]+) \{[^}]*\bbackdrop-filter: var\(--glass-filter\)/gm)];
      expect(filters.map((match) => match[1])).toEqual([".astryx-layout-panel"]);
    });

    it("keeps a card with a table solid, because pinned columns paint an opaque card color", () => {
      const withTable = rule('.astryx-card[data-variant="default"]:has(.astryx-table)');
      expect(withTable).toContain("background-color: var(--color-background-card);");
      // The lit edge would be cut by those columns. The shadow stays with the elevation of the card.
      expect(withTable).toContain("--glass-edge: 0 0 transparent;");
      expect(withTable).not.toContain("box-shadow");
    });

    it("draws one line around a card: Astryx already gives it a 1px border", () => {
      const lines = [...css.matchAll(/^\s*(\.astryx-card[^\n{]*) \{[^}]*box-shadow: ([^;]*);/gm)];
      expect(lines.length).toBeGreaterThan(3);
      for (const [, selector, shadow] of lines) expect(`${selector} ${shadow}`).not.toContain("0 0 0 1px");
    });

    it("clears a section only inside the glass panel: the sticky footer of the task panel keeps its fill", () => {
      const clear = [...css.matchAll(/^\s*(\.astryx-section[^\n{]*) \{[^}]*background-color: transparent;/gm)];
      expect(clear.map((match) => match[1])).toEqual(['.astryx-section[data-variant="section"]:is(.astryx-layout-panel *)']);
    });

    it("fills the box of the agent question, not the space around it", () => {
      const composer = rule(".astryx-chat-composer");
      expect(composer).toContain("--color-background-popover: var(--color-background-field);");
      expect(composer).not.toMatch(/(^|[^-])background-color:/);
    });

    it("goes solid without backdrop-filter support and with reduced transparency", async () => {
      expect(await readFile("src/app/globals.css", "utf8")).toContain('@import "./glass.css";');
      const solid = /--glass-card: var\(--color-background-surface\);\s*--glass-panel: linear-gradient\(var\(--color-background-surface\), var\(--color-background-surface\)\);\s*--glass-filter: none;/;
      const support = glassCss.split("@media (prefers-reduced-transparency: reduce)");
      expect(support).toHaveLength(2);
      expect(support[0]).toMatch(/@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/);
      expect(support[0]).toMatch(solid);
      expect(support[1]).toMatch(solid);
    });

    it("goes solid with stronger lines when the person asks for more contrast", () => {
      const more = css.slice(css.indexOf("@media (prefers-contrast: more)"));
      expect(css).toContain("@media (prefers-contrast: more)");
      expect(more).toContain("--glass-card: var(--color-background-surface);");
      expect(more).toContain("--glass-filter: none;");
      expect(more).toContain("--color-border: var(--color-text-secondary);");
    });
  });

  it("paints the button hierarchy with the action roles and underlines on hover", () => {
    for (const mode of MODES) {
      expect(declared('.astryx-button[data-variant="primary"]', "background-color", mode)).toEqual(
        parseColor(token("--color-action", mode)),
      );
      expect(declared('.astryx-button[data-variant="primary"]', "color", mode)).toEqual(
        parseColor(token("--color-on-action", mode)),
      );
      expect(declared('.astryx-button[data-variant="secondary"]', "background-color", mode)).toEqual(
        parseColor(token("--color-action-secondary", mode)),
      );
      expect(declared('.astryx-button[data-variant="secondary"]', "color", mode)).toEqual(
        parseColor(token("--color-on-action-secondary", mode)),
      );
    }
    for (const variant of ["primary", "secondary", "ghost"]) {
      expect(rule(`.astryx-button[data-variant="${variant}"]:hover:where(:not(:disabled,[aria-disabled="true"]))`)).toContain(
        "text-decoration: underline;",
      );
    }
  });

  it("covers hover and press for the three button hierarchies, with the disabled guard and touch press", () => {
    for (const variant of ["primary", "secondary", "ghost"]) {
      expect(css).toContain(
        `.astryx-button[data-variant="${variant}"]:hover:where(:not(:disabled,[aria-disabled="true"]))`,
      );
      expect(css).toContain(
        `.astryx-button[data-variant="${variant}"]:active:where(:not(:disabled,[aria-disabled="true"]))`,
      );
    }
    expect(css).toContain('[data-astryx-press="on"]');
    expect(css).toContain("background-color: var(--color-action-pressed);");
    expect(css).toContain("background-color: var(--color-action-secondary-pressed);");
  });

  it("documents the Sintaxe theme in DESIGN.md and AGENTS.md", async () => {
    const design = await readFile(`${THEME_DIR}/DESIGN.md`, "utf8");
    for (const value of ["#21274F", "#45FFFF", "#B479FF", "#6B2BB8", "#8139DE", "#B8193A", "#FF8299", "#9A5B00", "#FFC766"]) {
      expect(design).toContain(value);
    }
    expect(design).toContain("Montserrat");
    expect(design).toContain("never nested");
    expect(design).not.toMatch(/graphite|blue belongs to the agent|blue is reserved for the agent/i);

    const agents = await readFile("AGENTS.md", "utf8");
    expect(agents).toContain("## Tema Sintaxe");
    expect(agents).toContain("src/app/glass.css");
  });

  it("ships visible :focus-visible outline rules in @astryxdesign/core, 3px wide in this theme", async () => {
    const coreCss = await readFile("node_modules/@astryxdesign/core/dist/astryx.css", "utf8");
    expect(coreCss).toMatch(/:focus-visible[^{]*\{[^}]*outline-width:var\(--focus-outline-width\)/);
    expect(coreCss).toMatch(/:focus-visible[^{]*\{[^}]*outline-style:var\(--focus-outline-style\)/);
    expect(coreCss).toMatch(/:focus-visible[^{]*\{[^}]*outline-color:var\(--focus-outline-color\)/);
    expect(token("--focus-outline-width", "light")).toBe("3px");
    expect(token("--focus-outline-offset", "light")).toBe("2px");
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
