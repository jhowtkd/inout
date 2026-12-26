import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("auditoria de interface: CSS dos 9 achados", () => {
  it("gives the login CTA a 44px target and full width on a narrow phone", async () => {
    const css = await readFile("src/app/login.css", "utf8");
    expect(css).toContain("min-height: var(--size-element-lg)");
    expect(css).toContain("@media (max-width: 480px)");
    expect(css).toContain("width: 100%");
    expect(await readFile("src/app/globals.css", "utf8")).toContain('@import "./login.css"');
  });

  it("paints named spend slices in distinct tones and keeps Outros muted", async () => {
    const css = await readFile("src/app/director.css", "utf8");
    expect(css).toContain('[data-spend="0"] > .inout-spend-fill');
    expect(css).toContain("var(--color-action)");
    expect(css).toContain('[data-spend="1"] > .inout-spend-fill');
    expect(css).toContain("var(--color-info)");
    expect(css).toContain('[data-spend="2"] > .inout-spend-fill');
    expect(css).toContain("var(--color-success)");
    expect(css).toContain('[data-spend="3"] > .inout-spend-fill');
    expect(css).toContain('[data-spend="others"] > .inout-spend-fill');
    expect(css).toContain("var(--color-border-control)");
    expect(css).toContain("var(--color-on-info)");
    expect(css).toContain("var(--color-on-success)");
  });

  it("gives the agent composer an opaque footer so messages do not bleed through", async () => {
    const css = await readFile("src/app/frame.css", "utf8");
    expect(css).toContain(".inout-agent-chat-layout > :last-child");
    expect(css).toContain("background-color: var(--color-background-surface)");
    expect(css).toContain(".inout-agent-composer");
  });
});
