---
version: beta
name: Conteúdo Martech
description: The Sintaxe theme. Calm glass boxes over a softly stained page, one highlighted action per screen, late work in neutral text, and Montserrat everywhere.
colors:
  background: "#F7F7F9"
  surface: "#FFFFFF"
  text: "#101426"
  title: "#21274F"
  text-supporting: "#5C5E6B"
  action: "#21274F"
  on-action: "#FFFFFF"
  action-secondary: "#E2E8EB"
  on-action-secondary: "#21274F"
  accent: "#8139DE"
  brand: "#B479FF"
  link: "#6B2BB8"
  focus: "#8139DE"
  border: "#E3E4EA"
  border-control: "#7C7E8D"
  selected: "#ECEDF1"
  field: "#E3EDF1"
  error: "#B8193A"
  warning: "#9A5B00"
  success: "#177245"
  info: "#0B6FA8"
  dark-background: "#101426"
  dark-surface: "#1B2145"
  dark-text: "#F4F5FA"
  dark-title: "#FFFFFF"
  dark-text-supporting: "#C5C9DF"
  dark-action: "#45FFFF"
  dark-on-action: "#101426"
  dark-action-secondary: "#1A334C"
  dark-on-action-secondary: "#45FFFF"
  dark-accent: "#45FFFF"
  dark-border: "#313656"
  dark-border-control: "#8289AE"
  dark-selected: "#2D3251"
  dark-field: "#29344F"
  dark-error: "#FF8299"
  dark-warning: "#FFC766"
  dark-success: "#59D499"
  dark-info: "#56C2FF"
typography:
  heading-1:
    fontFamily: Montserrat
    fontSize: 24px
    fontWeight: 800
    letterSpacing: -0.02em
  heading-2:
    fontFamily: Montserrat
    fontSize: 20px
    fontWeight: 800
  heading-3:
    fontFamily: Montserrat
    fontSize: 17px
    fontWeight: 800
  body:
    fontFamily: Montserrat
    fontSize: 14px
    fontWeight: 400
  label:
    fontFamily: Montserrat
    fontSize: 14px
    fontWeight: 500
  button:
    fontFamily: Montserrat
    fontSize: 14px
    fontWeight: 800
rounded:
  none: 0px
  inner: 4px
  element: 10px
  chat: 14px
  container: 16px
  dock: 24px
  full: 9999px
spacing:
  xs: 8px
  sm: 12px
  md: 16px
  lg: 20px
components:
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.on-action}"
    typography: "{typography.button}"
    rounded: "{rounded.element}"
    height: "36px"
  button-secondary:
    backgroundColor: "{colors.action-secondary}"
    textColor: "{colors.on-action-secondary}"
    typography: "{typography.button}"
    rounded: "{rounded.element}"
    height: "36px"
  button-disabled:
    backgroundColor: "#EDEEF2"
    textColor: "{colors.text-supporting}"
  card:
    backgroundColor: "rgb(255 255 255 / 0.74)"
    textColor: "{colors.text}"
    rounded: "{rounded.container}"
    padding: "20px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.element}"
  link:
    textColor: "{colors.link}"
---

# Conteúdo Martech

## Overview
The Sintaxe theme gives Inout the visual identity of Conteúdo Martech in light and dark. A screen is a quiet page with two soft stains, lilac and cyan, and translucent boxes over it. One button stands out; everything else waits. Late work informs, it does not alarm.

The reference is the approved prototype in `docs/prototipo-calmo` (its Fundamentos page lists every value), and the roles come from the "Tema Sintaxe" table of issue #160. Where the two disagree, roles, contrast and accessibility follow #160, and looks follow the prototype.

The current values live in `conteudoMartechTheme.ts`. Run `pnpm theme:build` after changing it; `test/theme.test.ts` recomputes every contrast from the built CSS and fails when the generated files are stale.

## Colors
Each role is a token with a light and a dark value. Components and screens name the role, never the color.

| Role | Token | Light | Dark |
| --- | --- | --- | --- |
| Page | `--color-background-body` + `--backdrop-image` | #F7F7F9 | #101426 |
| Solid box | `--color-background-surface` | #FFFFFF | #1B2145 |
| Text | `--color-text-primary` | #101426 | #F4F5FA |
| Title | `--color-title` | #21274F | #FFFFFF |
| Supporting text | `--color-text-secondary` | #5C5E6B | #C5C9DF |
| Main action | `--color-action`, `--color-on-action` | #21274F, #FFFFFF | #45FFFF, #101426 |
| Second action | `--color-action-secondary`, `--color-on-action-secondary` | #E2E8EB, #21274F | #1A334C, #45FFFF |
| Brand accent, only to decorate | `--color-brand`, `--color-on-brand` | #B479FF, #101426 | #45FFFF, #101426 |
| Avatar | `--color-avatar`, `--color-on-brand` | #B479FF, #101426 | #B479FF, #101426 |
| Accent that means something | `--color-accent`, `--color-on-accent` | #8139DE, #FFFFFF | #45FFFF, #101426 |
| Link | `--color-text-accent` | #6B2BB8 | #45FFFF |
| Focus | `--focus-outline-color` | #8139DE | #45FFFF |
| Line | `--color-border` | #E3E4EA | #313656 |
| Field border | `--color-border-control` | #7C7E8D | #8289AE |
| Current menu item | `--color-background-muted` | #ECEDF1 | #2D3251 |
| Selected segment | `--color-background-selected` | #FFFFFF | #3B4270 |
| Quiet field | `--color-background-field` | #E3EDF1 | #29344F |
| Error | `--color-error`, `--color-text-error` | #B8193A | #FF8299 |
| Attention | `--color-warning`, `--color-text-warning` | #9A5B00 | #FFC766 |
| Success | `--color-success`, `--color-text-success` | #177245 | #59D499 |
| Information | `--color-info`, `--color-text-info` | #0B6FA8 | #56C2FF |

- **One highlighted action per screen.** The main action color belongs to the next step. Any other button is secondary or ghost.
- **Late is not an error.** A late task shows its date in neutral text. Error red is for a form or a system failure, so it still means "something broke". Attention amber is for what deserves a look while there is time.
- **The brand accent decorates.** #B479FF reaches only 2.95:1 on white: current menu mark, avatar (lilac in both modes), gradient. Never text in light mode, and never the only sign of a state. For a chosen, active or filled part use `--color-accent`; for text use the link color.
- **The brand colors belong to the whole product, not only to the agent.** The agent is known by its symbol and name. Its badge uses the `purple` variant.
- **Attention and information go inside a box.** On the light page itself, at the center of the stains, they stay near 4.3:1. On glass and solid boxes they pass 4.5:1.

## Typography
Montserrat is self-hosted (`@fontsource-variable/montserrat`, SIL Open Font License) and used for everything; only codes use the system monospace. Titles, buttons and strong text are 800; body is 400; labels are 500. Issue #160 asked for 600 in titles, but the approved prototype settled on 800.

Noir Pro is not in the app: it waits for a confirmed license.

The type scale (14px base, ratio 1.2) is the one the screens were built with. The open task uses a 1.75rem title (28px at the default browser setting) in `src/app/task-page.css`.

## Layout
At 1280px and above, the menu, content and agent occupy 256px, 680px and 256px. Only the gaps and margins change up to 1440px. Below 1280px the content uses one column up to 680px wide, with a bottom dock and an agent sheet. See `src/app/frame.css` for the fixed widths and responsive gaps. Use `--spacing-*` for spacing inside each screen. The page color and stains stay fixed while the content scrolls.

## Elevation & Depth
**Glass.** An outer box is translucent, with a lit top edge (`--glass-edge`) and one of three shadows. `--glass-panel` with `--glass-filter` (28px blur, 1.5 saturation) is for a box that things can pass behind, including the menu and agent panel. `--glass-card` is for a box that scrolls with the content: it has no filter, because only the page's own smooth stains are behind it, and a blur there costs scrolling and changes nothing. `--glass-dock` is for the phone and tablet dock.

**Glass is never nested.** A card inside a card, side panel, drawer, dialog, sheet or popover becomes a solid surface with a line. The theme does this on its own; do not add glass to a part inside a box.

**A card with a table is solid.** Pinned table columns paint an opaque card color, which would show as a stripe on glass. The theme does this on its own too.

**Glass turns solid** when the browser has no `backdrop-filter` and when the person reduces transparency (`src/app/glass.css`), and when the person asks for more contrast (an adaptation in the theme, which also strengthens the lines).

**Three shadows.** `--shadow-low` for a box, `--shadow-med` for a box over others, `--shadow-high` for the main box of the screen, dialogs and sheets. On a card, use `elevation="med"` or `elevation="high"`.

## Shapes
10px on buttons and fields, 16px on boxes, 24px on the phone and tablet dock (`--radius-dock`), full pills for badges and segmented controls, 4px on checkboxes.

## Components
- **Button.** `primary` is the main action, `secondary` the soft fill, `ghost` plain text. Hover underlines the label, press changes the fill. Disabled keeps its label readable on `--color-background-disabled`, without fading; a busy button keeps its colors under the spinner.
- **Card.** The outer box. Padding 0 for lists, 16 to 20px for content.
- **Input.** Solid surface with a 3:1 border; focus turns the border to the accent. The chat composer uses the quiet field color.
- **Link.** Always underlined, 3px below the text, in the link color.
- **Checkbox.** Filled with the main action color when checked.
- **Segmented control.** A pill track with the chosen segment raised in color.
- **Menu item.** The current page has the chosen fill, title color and a 3px brand mark at its start.
- **Agent symbol.** The only place for `--gradient-brand`, once per screen. No component of the theme uses it.

Focus is a 3px ring, 2px away from the control, on everything that takes the keyboard. Motion keeps the durations and curves of the app (see "Movimento" in `AGENTS.md`), and nothing moves with reduced motion.

## Do's and Don'ts
- Do name a role token; don't write a color, a size or a shadow in a screen.
- Do keep one primary button on the screen.
- Do show a date for late work, in neutral text.
- Do check the contrast where the text appears, on the glass and not only on white.
- Don't use the brand accent as text in light mode.
- Don't nest glass, and don't add a blur to a box that scrolls.
- Don't use the gradient for a button, a bar or a background.
- Don't fade text to show it is secondary or disabled; use its token.
