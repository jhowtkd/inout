import { defineTheme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral";

const FONT = {
  family: "Montserrat Variable",
  fallbacks: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
};

/** A solid fill where the theme expects a gradient. */
const SOLID_PANEL = "linear-gradient(var(--color-background-surface), var(--color-background-surface))";

/** Disabled and not merely busy: a busy button keeps its colors under the spinner. */
const DISABLED = ':is(:disabled,[aria-disabled="true"]):not([aria-busy="true"])';
const DISABLED_FILL = {
  backgroundColor: "var(--color-background-disabled)",
  color: "var(--color-text-secondary)",
  opacity: "1",
};

const NESTED_IN_A_BOX = `:is(${["card", "layout-panel", "drawer", "dialog", "bottom-sheet", "popover"]
  .map((box) => `.astryx-${box} *`)
  .join(", ")})`;

/**
 * Tema Sintaxe (#160), with the values of the approved prototype (docs/prototipo-calmo/estilo.css).
 * Every color is [light, dark]. The glass also turns solid in src/app/glass.css, for the two
 * conditions a theme cannot express: no backdrop-filter support and reduced transparency.
 */
export const conteudoMartechTheme = defineTheme({
  name: "conteudo-martech",
  extends: neutralTheme,

  typography: {
    scale: { base: 14, ratio: 1.2 },
    body: FONT,
    heading: { ...FONT, weight: "bold", weights: { 1: "bold", 2: "bold", 3: "bold", 4: "bold" } },
  },

  // Prototype motion scale: 120 ms for hover/touch, 200 ms for state in place,
  // 300 ms for panels and screen changes, 520–600 ms for meaningful moments.
  // The min variants are overridden below to the exact prototype durations.
  motion: {
    fast: 120,
    medium: 300,
    slow: 600,
    ratio: 0.75,
  },

  tokens: {
    // Titles, buttons and strong text at 800, as in the prototype.
    "--font-weight-bold": "800",

    // Page and boxes
    "--color-background-body": ["#F7F7F9", "#101426"],
    "--color-background-surface": ["#FFFFFF", "#1B2145"],
    "--color-background-card": ["#FFFFFF", "#1B2145"],
    "--color-background-popover": ["#FFFFFF", "#1B2145"],
    "--color-background-muted": ["#ECEDF1", "#2D3251"],
    "--color-background-inverted": ["#21274F", "#FFFFFF"],
    "--color-background-error-inverted": ["#B8193A", "#B8193A"],
    "--color-skeleton": ["#E5E6EB", "#313656"],

    // Text and icons
    "--color-text-primary": ["#101426", "#F4F5FA"],
    "--color-text-secondary": ["#5C5E6B", "#C5C9DF"],
    "--color-text-disabled": ["#6F7180", "#9A9FBA"],
    "--color-icon-primary": ["#101426", "#F4F5FA"],
    "--color-icon-secondary": ["#5C5E6B", "#C5C9DF"],
    "--color-icon-disabled": ["#6F7180", "#9A9FBA"],
    "--color-on-dark": "#FFFFFF",
    "--color-on-light": "#101426",

    // Lines. The control border reaches 3:1 on the page, the glass and the boxes.
    "--color-border": ["#E3E4EA", "#313656"],
    "--color-border-emphasized": ["#D3D5DE", "#454A65"],
    "--color-border-control": ["#7C7E8D", "#8289AE"],

    // Accent that means something (chosen, progress, field focus): the purple of the prototype's step bar
    // and focus ring in light mode. The brand lilac is `--color-brand`: at 2.95:1 on white, it only decorates.
    "--color-accent": ["#8139DE", "#45FFFF"],
    "--color-on-accent": ["#FFFFFF", "#101426"],
    "--color-accent-muted": ["#8139DE24", "#45FFFF33"],
    "--color-text-accent": ["#6B2BB8", "#45FFFF"],
    "--color-icon-accent": ["#6B2BB8", "#45FFFF"],
    "--focus-outline-color": ["#8139DE", "#45FFFF"],
    "--focus-outline-width": "3px",
    "--focus-outline-offset": "2px",

    // Navy tints for hover, press, chosen and the scrim
    "--color-neutral": ["#21274F14", "#FFFFFF1A"],
    "--color-overlay-hover": ["#21274F0D", "#FFFFFF0D"],
    "--color-overlay-pressed": ["#21274F1A", "#FFFFFF1A"],
    "--color-overlay": ["#10142680", "#090B18CC"],
    "--color-tint-hover": ["#101426", "#FFFFFF"],
    "--color-shadow": ["#1014261A", "#0000004D"],

    // Neutral badges and the agent's (the `purple` variant): the brand hue, readable as text
    "--color-background-gray": ["#E2E8EB", "#2D3251"],
    "--color-border-gray": ["#D3D5DE", "#454A65"],
    "--color-text-gray": ["#21274F", "#F4F5FA"],
    "--color-icon-gray": ["#5C5E6B", "#C5C9DF"],
    "--color-background-purple": ["#B479FF33", "#45FFFF1F"],
    "--color-border-purple": ["#B479FF", "#45FFFF"],
    "--color-text-purple": ["#6B2BB8", "#45FFFF"],
    "--color-icon-purple": ["#6B2BB8", "#45FFFF"],

    // Information blue, unchanged by the new identity
    "--color-background-cyan": ["#E3F3FC", "#56C2FF26"],
    "--color-border-cyan": ["#A9DCF7", "#56C2FF"],
    "--color-text-cyan": ["#0B6FA8", "#56C2FF"],
    "--color-icon-cyan": ["#0B6FA8", "#56C2FF"],

    // Status. Error is for a form or a system failure, never for a late task.
    "--color-success": ["#177245", "#59D499"],
    "--color-on-success": ["#FFFFFF", "#101426"],
    "--color-success-muted": ["#59D49933", "#59D49926"],
    "--color-on-success-muted": ["#0F5A35", "#59D499"],
    "--color-text-success": ["#177245", "#59D499"],
    "--color-error": ["#B8193A", "#FF8299"],
    "--color-on-error": ["#FFFFFF", "#101426"],
    "--color-error-muted": ["#B8193A1A", "#FF829926"],
    "--color-on-error-muted": ["#96122D", "#FFA9B8"],
    "--color-text-error": ["#B8193A", "#FF8299"],
    "--color-warning": ["#9A5B00", "#FFC766"],
    "--color-on-warning": ["#FFFFFF", "#101426"],
    "--color-warning-muted": ["#FFC7664D", "#FFC76626"],
    "--color-on-warning-muted": ["#7A4800", "#FFC766"],
    "--color-text-warning": ["#9A5B00", "#FFC766"],
    "--color-info": ["#0B6FA8", "#56C2FF"],
    "--color-on-info": ["#FFFFFF", "#101426"],
    "--color-info-muted": ["#56C2FF33", "#56C2FF33"],
    "--color-on-info-muted": ["#09547F", "#8FD6FF"],
    "--color-text-info": ["#0B6FA8", "#56C2FF"],

    // Three levels: a box, a box over others, the main box of the screen
    "--shadow-low": "0 8px 24px light-dark(rgb(16 20 38 / 0.13), rgb(0 0 0 / 0.5))",
    "--shadow-med": "0 14px 32px light-dark(rgb(16 20 38 / 0.3), rgb(0 0 0 / 0.78))",
    "--shadow-high": "0 18px 48px light-dark(rgb(16 20 38 / 0.34), rgb(0 0 0 / 0.85))",

    // Shapes: 10px controls, 16px boxes, full pills
    "--radius-none": "0px",
    "--radius-inner": "4px",
    "--radius-element": "10px",
    "--radius-container": "16px",
    "--radius-page": "16px",
    "--radius-chat": "14px",
    "--radius-full": "9999px",

    // Element heights (36px standard control, 44px on touch)
    "--size-element-sm": "32px",
    "--size-element-md": "36px",
    "--size-element-lg": "44px",

    // Motion (Movimento.dc.html): durations and the three approved curves.
    // 120 ms (hover/touch), 200 ms (state in place), 300 ms (panels/search),
    // 520 ms (complete task), 600 ms (new agent item, pace bar).
    "--duration-medium-min": "200ms",
    "--duration-slow-min": "520ms",
    // Quick exit: panels, new item, toast, pace bar and motion on screen.
    "--ease-entrance": "cubic-bezier(0.2, 0.8, 0.2, 1)",
    "--ease-move": "cubic-bezier(0.2, 0.8, 0.2, 1)",
    "--ease-exit": "cubic-bezier(0.2, 0.8, 0.2, 1)",
    // Standard: state changes and the tasks completion.
    "--ease-standard": "cubic-bezier(0.4, 0, 0.2, 1)",
  },

  localTokens: {
    // Titles, and the two actions: one highlighted button per screen, the rest secondary.
    "--color-title": ["#21274F", "#FFFFFF"],
    "--color-action": ["#21274F", "#45FFFF"],
    "--color-action-pressed": ["#343C70", "#1FDDE0"],
    "--color-on-action": ["#FFFFFF", "#101426"],
    "--color-action-secondary": ["#E2E8EB", "#1A334C"],
    "--color-action-secondary-pressed": ["#CDD6DB", "#24476A"],
    "--color-on-action-secondary": ["#21274F", "#45FFFF"],
    "--color-background-disabled": ["#EDEEF2", "#2D3251"],
    "--color-background-field": ["#E3EDF1", "#29344F"],
    "--color-background-selected": ["#FFFFFF", "#3B4270"],

    // Brand accent for decoration: the mark of the current menu item, the gradient.
    "--color-brand": ["#B479FF", "#45FFFF"],
    "--color-on-brand": "#101426",
    // The avatar stays lilac in both modes.
    "--color-avatar": "#B479FF",
    // Once per screen, on the agent symbol.
    "--gradient-brand": "linear-gradient(90deg, #B479FF, #45FFFF)",

    // Glass: two stains on the page, the translucent boxes over them and their lit edges.
    "--backdrop-image":
      "radial-gradient(49.3% 58.3% at 24.6% 86.9%, light-dark(rgb(180 121 255 / 0.183), rgb(180 121 255 / 0.265)), transparent), radial-gradient(57.8% 69.7% at 79.2% 54%, light-dark(rgb(69 255 255 / 0.162), rgb(69 255 255 / 0.142)), transparent)",
    "--glass-card": ["rgb(255 255 255 / 0.74)", "rgb(24 30 58 / 0.9)"],
    "--glass-panel":
      "linear-gradient(light-dark(rgb(255 255 255 / 0.74), rgb(46 51 91 / 0.55)), light-dark(rgb(255 255 255 / 0.46), rgb(25 28 49 / 0.55)))",
    "--glass-dock": ["rgb(255 255 255 / 0.82)", "rgb(30 36 74 / 0.82)"],
    "--glass-filter": "blur(28px) saturate(1.5)",
    "--glass-edge":
      "inset 0 1px 0 light-dark(#FFFFFF, #454A65), inset 0 -1px 0 light-dark(rgb(255 255 255 / 0.5), #282D4B)",
    "--radius-dock": "24px",

    // Spring curve for the completion circle: cubic-bezier(.34,1.56,.64,1).
    "--ease-spring": "cubic-bezier(0.34, 1.56, 0.64, 1)",
    // Looping agent pulse and the undo toast entrance, from the same prototype.
    "--duration-pulse": "1600ms",
    "--duration-toast": "280ms",
  },

  adaptations: {
    rules: [
      {
        when: { contrast: "more" },
        value: {
          tokens: { "--color-border": "var(--color-text-secondary)" },
          localTokens: {
            "--glass-card": "var(--color-background-surface)",
            "--glass-panel": SOLID_PANEL,
            "--glass-dock": "var(--color-background-surface)",
            "--glass-filter": "none",
            "--glass-edge": "inset 0 0 0 1px var(--color-text-secondary)",
          },
        },
      },
    ],
  },

  components: {
    "app-shell": {
      base: {
        backgroundImage: "var(--backdrop-image)",
      },
    },
    // The stained page shows through the content; the boxes on it bring their own fill.
    "layout-content": {
      base: {
        backgroundColor: "transparent",
      },
    },
    // Side panel (the agent): the outer glass box.
    "layout-panel": {
      base: {
        backgroundImage: "var(--glass-panel)",
        boxShadow: "var(--glass-edge)",
        WebkitBackdropFilter: "var(--glass-filter)",
        backdropFilter: "var(--glass-filter)",
      },
    },
    // The menu paints its own solid fill inside this panel, so there is nothing to blur.
    "app-shell-sidenav": {
      base: {
        backgroundImage: "none",
        boxShadow: "none",
        WebkitBackdropFilter: "none",
        backdropFilter: "none",
      },
    },
    heading: {
      // By the token, not by `color:primary`: the build writes its own color rule after that one.
      base: {
        "--color-text-primary": "var(--color-title)",
      },
      "level:1": {
        letterSpacing: "-0.02em",
      },
    },
    button: {
      base: {
        borderRadius: "var(--radius-element)",
        fontWeight: "var(--font-weight-bold)",
        paddingInline: "var(--spacing-3)",
        textUnderlineOffset: "3px",
      },
      "size:md": {
        paddingInline: "var(--spacing-4)",
      },
      // Rest, hover, press, disabled and busy. Busy (Spinner) comes from the Button; the theme paints the
      // other four. Disabled stays legible: its own fill with supporting text, not a faded button.
      "variant:primary": {
        backgroundColor: "var(--color-action)",
        color: "var(--color-on-action)",
        ":hover": {
          textDecoration: "underline",
        },
        ":active:where(:not(:disabled,[aria-disabled=\"true\"]))": {
          backgroundColor: "var(--color-action-pressed)",
        },
        [DISABLED]: DISABLED_FILL,
      },
      "variant:secondary": {
        backgroundColor: "var(--color-action-secondary)",
        color: "var(--color-on-action-secondary)",
        ":hover": {
          textDecoration: "underline",
        },
        ":active:where(:not(:disabled,[aria-disabled=\"true\"]))": {
          backgroundColor: "var(--color-action-secondary-pressed)",
        },
        [DISABLED]: DISABLED_FILL,
      },
      "variant:ghost": {
        ":hover": {
          backgroundColor: "var(--color-background-muted)",
          textDecoration: "underline",
        },
        ":active:where(:not(:disabled,[aria-disabled=\"true\"]))": {
          backgroundColor: "var(--color-border-emphasized)",
        },
      },
    },
    card: {
      base: {
        borderRadius: "var(--radius-container)",
        boxShadow: "var(--glass-edge), var(--shadow-low)",
        "--astryx-card-padding": "var(--spacing-5)",
      },
      "elevation:med": {
        boxShadow: "var(--glass-edge), var(--shadow-med)",
      },
      "elevation:high": {
        boxShadow: "var(--glass-edge), var(--shadow-high)",
      },
      "variant:default": {
        // Translucent without a filter: only the page's own smooth stains pass behind a card, so a blur
        // there would cost scrolling and change nothing.
        backgroundColor: "var(--glass-card)",
        // Pinned table columns paint an opaque card color: it would show as a stripe on the glass and
        // cover the lit edge, so a card with a table is solid, with its line outside.
        ":has(.astryx-table)": {
          backgroundColor: "var(--color-background-card)",
          boxShadow: "0 0 0 1px var(--color-border), var(--shadow-low)",
        },
        // Glass is never nested: inside any other box, a card is a flat solid surface with a line.
        [NESTED_IN_A_BOX]: {
          backgroundColor: "var(--color-background-surface)",
          boxShadow: "inset 0 0 0 1px var(--color-border)",
        },
      },
    },
    section: {
      base: {
        "--astryx-section-padding": "var(--spacing-5)",
      },
      // In the glass panel a section only divides it. Elsewhere it keeps its fill: the sticky footer
      // of the task panel needs one.
      "variant:section": {
        ":is(.astryx-layout-panel *)": {
          backgroundColor: "transparent",
        },
      },
    },
    badge: {
      base: {
        borderRadius: "var(--radius-full)",
      },
    },
    avatar: {
      base: {
        backgroundColor: "var(--color-avatar)",
      },
    },
    "avatar-fallback": {
      base: {
        color: "var(--color-on-brand)",
        fontWeight: "var(--font-weight-bold)",
      },
    },
    link: {
      base: {
        textDecoration: "underline",
        textUnderlineOffset: "3px",
      },
    },
    // Chosen boxes use the action color, as the button does.
    "checkbox-indicator": {
      checked: {
        backgroundColor: "var(--color-action)",
        borderColor: "var(--color-action)",
        color: "var(--color-on-action)",
      },
    },
    "checkbox-indicator-check": {
      base: {
        color: "var(--color-on-action)",
      },
    },
    "segmented-control": {
      base: {
        borderRadius: "var(--radius-full)",
        backgroundColor: "light-dark(#E2E8EB, #232845)",
      },
    },
    "segmented-control-item": {
      base: {
        "--color-text-secondary": "light-dark(#5C5E6B, #C5C9DF)",
        borderRadius: "var(--radius-full)",
      },
      selected: {
        backgroundColor: "var(--color-background-selected)",
        color: "var(--color-title)",
      },
    },
    item: {
      selected: {
        "--color-text-secondary": "light-dark(#5C5E6B, #C5C9DF)",
      },
    },
    "progress-bar-fill": {
      "variant:neutral": {
        backgroundColor: "var(--color-text-secondary)",
      },
      "variant:disabled": {
        backgroundColor: "var(--color-text-secondary)",
      },
    },
    text: {
      // Extra text color used by task rows (failed save; the overdue date until the list is redesigned).
      "color:error": {
        color: "var(--color-text-error)",
      },
    },
    "side-nav": {
      base: {
        backgroundColor: "var(--color-background-surface)",
        minHeight: "100%",
        paddingBlock: "var(--spacing-3)",
        paddingInline: "var(--spacing-2)",
      },
      "mode:topbar": {
        // The phone's top strip: the same color as the bar around it.
        backgroundColor: "var(--color-background-body)",
        paddingBlock: "0",
        paddingInline: "var(--spacing-4)",
        minHeight: "auto",
      },
    },
    "side-nav-item": {
      selected: {
        backgroundColor: "var(--color-background-muted)",
        color: "var(--color-title)",
        // The 3px brand mark at the start of the row, centered and shorter than it.
        backgroundImage: "linear-gradient(var(--color-brand), var(--color-brand))",
        backgroundPosition: "left center",
        backgroundRepeat: "no-repeat",
        backgroundSize: "3px 16px",
      },
    },
    "side-nav-section": {
      base: {
        paddingBlock: "var(--spacing-2)",
      },
    },
    "list-item": {
      base: {
        paddingBlock: "var(--spacing-4)",
        paddingInline: "var(--spacing-5)",
        gap: "var(--spacing-3)",
        // Hover and open (`isSelected`) share the raised row tone; keyboard focus rings the whole row.
        ":is([data-selected=\"selected\"])": {
          backgroundColor: "var(--color-background-muted)",
        },
        ":hover": {
          backgroundColor: "var(--color-background-muted)",
        },
        ":has(:focus-visible)": {
          outlineWidth: "var(--focus-outline-width)",
          outlineStyle: "var(--focus-outline-style)",
          outlineColor: "var(--focus-outline-color)",
          outlineOffset: "calc(-1 * var(--focus-outline-width))",
        },
      },
    },
    "collapsible-trigger": {
      base: {
        paddingBlock: "var(--spacing-1-5)",
        paddingInline: "var(--spacing-1)",
      },
    },
    "collapsible-content": {
      base: {
        paddingBlockStart: "var(--spacing-2)",
      },
    },
    banner: {
      base: {
        paddingBlock: "var(--spacing-3)",
        paddingInline: "var(--spacing-4)",
      },
    },
    "banner-content": {
      base: {
        paddingBlock: "var(--spacing-3)",
        paddingInline: "var(--spacing-4)",
      },
    },
    "chat-message-list": {
      base: {
        paddingBlock: "0",
        paddingInline: "var(--spacing-2)",
      },
    },
    "chat-message-bubble": {
      "sender:user": {
        backgroundColor: "var(--color-background-muted)",
        borderEndEndRadius: "var(--radius-inner)",
      },
    },
    "chat-composer": {
      base: {
        // The box itself reads the popover surface; the root around it is only
        // spacing and must stay clear so the panel shows through.
        "--color-background-popover": "var(--color-background-field)",
        paddingInline: "var(--spacing-3)",
        paddingBlockEnd: "var(--spacing-3)",
      },
    },
  },
});
