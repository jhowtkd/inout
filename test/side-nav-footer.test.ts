import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppSideNav } from "@/app/_components/workspace/AppSideNav";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@astryxdesign/core/Toast", () => ({ useToast: () => () => undefined }));

// 45 characters: long enough to push row-mates out of the fixed-width menu
const EMAIL_45 = "mariana.silva.albuquerque@agency.example.test";
const NAME = "Mariana Silva Albuquerque";

function renderSideNav() {
  return renderToStaticMarkup(
    createElement(AppSideNav, {
      user: { id: "user-1", email: EMAIL_45, name: NAME, avatarUrl: null, role: "member" },
      clients: [],
      openTaskCount: 0,
      alertCount: 0,
      navView: "tasks",
      selectedSlug: null,
      isAdmin: false,
      onNavigate: () => undefined,
      onSelectClient: () => undefined,
      onCreateClient: () => undefined,
    }),
  );
}

/**
 * Direction of the innermost Astryx stack whose markup contains every given offset. Opening divs are
 * matched with their closes by depth; Astryx stacks render their direction in a data attribute.
 */
function innermostStackDirection(html: string, ...mustContain: number[]): string | null {
  const openings: Array<{ index: number; direction: string }> = [];
  for (const match of html.matchAll(/<div class="astryx-stack[^>]*?data-direction="(horizontal|vertical)"/g)) {
    openings.push({ index: match.index, direction: match[1] });
  }
  let result: string | null = null;
  for (const { index, direction } of openings) {
    const tag = /<\/?div[\s>]/g;
    tag.lastIndex = index;
    let depth = 0;
    let end = -1;
    let found: RegExpExecArray | null;
    while ((found = tag.exec(html)) !== null) {
      depth += found[0][1] === "/" ? -1 : 1;
      if (depth === 0) {
        end = found.index;
        break;
      }
    }
    if (end !== -1 && mustContain.every((at) => at > index && at < end)) result = direction;
  }
  return result;
}

describe("side navigation footer", () => {
  it("keeps Sair and + Cliente on their own row below the profile", () => {
    const html = renderSideNav();
    const emailAt = html.indexOf(EMAIL_45);
    const signOutAt = html.indexOf(">Sair</span>");
    const newClientAt = html.indexOf(">+ Cliente</span>");
    expect(emailAt).toBeGreaterThan(-1);
    expect(signOutAt).toBeGreaterThan(-1);
    expect(newClientAt).toBeGreaterThan(-1);
    // Document order: profile first, then the buttons
    expect(emailAt).toBeLessThan(signOutAt);
    expect(signOutAt).toBeLessThan(newClientAt);
    // The smallest stack holding both the profile and the buttons lays them out vertically, so a long
    // name or e-mail can never push the buttons out of the visible menu again
    expect(innermostStackDirection(html, emailAt, newClientAt)).toBe("vertical");
  });

  it("constrains the name and e-mail to one truncated line each", () => {
    const html = renderSideNav();
    const emailAt = html.indexOf(EMAIL_45);
    expect(emailAt).toBeGreaterThan(-1);
    const textsStackOpen = html.lastIndexOf('<div class="astryx-stack', emailAt);
    const tag = html.slice(textsStackOpen, html.indexOf(">", textsStackOpen));
    expect(tag).toContain('data-direction="vertical"');
    expect(tag).toContain('data-gap="0"');
    // The texts sit inside a constraining wrapper, not directly in the profile row, so they shrink
    // inside the remaining width instead of overflowing it
    const before = html.slice(Math.max(0, textsStackOpen - 500), textsStackOpen);
    expect(before).toMatch(/<div class="astryx-stack-item[^"]*" data-size="fill">$/);
  });
});
