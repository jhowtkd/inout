import { defineTheme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral";

export const conteudoMartechTheme = defineTheme({
  name: "conteudo-martech",
  extends: neutralTheme,

  typography: {
    scale: { base: 14, ratio: 1.2 },
    body: {
      family: "Inter Variable",
      fallbacks: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    },
    heading: {
      family: "Inter Variable",
      fallbacks: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      weight: "semibold",
      weights: { 1: "semibold", 2: "semibold", 3: "medium", 4: "medium" },
    },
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
    // Graphite palette: gray for everything, color only for state (light / dark).
    // The accent stays blue because accent-variant status dots rely on it.
    "--color-accent": ["#56C2FF", "#56C2FF"],
    "--color-on-accent": ["#07080A", "#07080A"],
    "--color-accent-muted": ["#56C2FF26", "#56C2FF33"],
    "--color-text-accent": ["#0B6FA8", "#56C2FF"],
    "--color-icon-accent": ["#0B6FA8", "#56C2FF"],
    "--focus-outline-color": ["#0B6FA8", "#56C2FF"],

    // Surfaces
    "--color-background-body": ["#F2F2F3", "#07080A"],
    "--color-background-surface": ["#FFFFFF", "#111214"],
    "--color-background-card": ["#FFFFFF", "#111214"],
    "--color-background-popover": ["#FFFFFF", "#1B1C1E"],
    "--color-background-muted": ["#F2F2F3", "#1B1C1E"],

    // Text & Icons
    "--color-text-primary": ["#07080A", "#FFFFFF"],
    "--color-text-secondary": ["#545454", "#9C9C9D"],
    "--color-text-disabled": ["#6A6B6C", "#6A6B6C"],
    "--color-icon-primary": ["#07080A", "#FFFFFF"],
    "--color-icon-secondary": ["#545454", "#9C9C9D"],

    // Borders
    "--color-border": ["#DCDCDE", "#262626"],
    "--color-border-emphasized": ["#C9C9CC", "#2F3031"],
    "--color-border-control": ["#8E8F91", "#6A6B6C"],

    // Agent blue: purple variant becomes the agent blue, since the "Agente IA"
    // badge and suggested questions use it.
    "--color-background-purple": ["#E3F3FC", "#56C2FF26"],
    "--color-border-purple": ["#A9DCF7", "#56C2FF"],
    "--color-text-purple": ["#0B6FA8", "#56C2FF"],
    "--color-icon-purple": ["#0B6FA8", "#56C2FF"],

    // Categorical Cyan
    "--color-background-cyan": ["#E3F3FC", "#56C2FF26"],
    "--color-border-cyan": ["#A9DCF7", "#56C2FF"],
    "--color-text-cyan": ["#0B6FA8", "#56C2FF"],
    "--color-icon-cyan": ["#0B6FA8", "#56C2FF"],

    // Status: red needs you now, yellow needs attention, green is done or on plan
    "--color-success": ["#177245", "#59D499"],
    "--color-on-success": ["#FFFFFF", "#07080A"],
    "--color-success-muted": ["#59D49933", "#59D49926"],
    "--color-text-success": ["#177245", "#59D499"],
    "--color-error": ["#C42323", "#FF6363"],
    "--color-on-error": ["#FFFFFF", "#07080A"],
    "--color-error-muted": ["#C4232324", "#FF636333"],
    "--color-text-error": ["#C42323", "#FF6363"],
    "--color-warning": ["#FFC531", "#FFC531"],
    "--color-on-warning": ["#07080A", "#07080A"],
    "--color-warning-muted": ["#FFC53140", "#FFC53133"],
    "--color-text-warning": ["#8A6100", "#FFC531"],
    "--color-info": ["#0B6FA8", "#56C2FF"],
    "--color-on-info": ["#FFFFFF", "#07080A"],
    "--color-info-muted": ["#56C2FF33", "#56C2FF33"],
    "--color-text-info": ["#0B6FA8", "#56C2FF"],

    // Ink shadow instead of the old plum tone
    "--shadow-low":
      "0 1px 3px light-dark(rgba(7, 8, 10, 0.06), rgba(0, 0, 0, 0.35)), 0 1px 2px light-dark(rgba(7, 8, 10, 0.04), rgba(0, 0, 0, 0.25))",
    "--shadow-med": "0 4px 12px light-dark(rgba(7, 8, 10, 0.08), rgba(0, 0, 0, 0.45))",

    // Shapes (4px controls, 16px cards, full pills)
    "--radius-none": "0px",
    "--radius-inner": "4px",
    "--radius-element": "4px",
    "--radius-container": "16px",
    "--radius-page": "16px",
    "--radius-chat": "12px",
    "--radius-full": "9999px",

    // Element heights aligned with DESIGN.md (36px standard control)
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
    // Spring curve for the completion circle: cubic-bezier(.34,1.56,.64,1).
    "--ease-spring": "cubic-bezier(0.34, 1.56, 0.64, 1)",
    // Looping agent pulse and the undo toast entrance, from the same prototype.
    "--duration-pulse": "1600ms",
    "--duration-toast": "280ms",
  },

  components: {
    button: {
      base: {
        borderRadius: "var(--radius-element)",
        fontWeight: "var(--font-weight-medium)",
        paddingInline: "var(--spacing-3)",
      },
      "size:md": {
        paddingInline: "var(--spacing-4)",
      },
      // Padrão, hover, clique, inativo e espera (Estados.dc.html). Inativo (opacidade) e espera (Spinner)
      // vêm do Button; o tema define as cores de repouso, hover e clique das três hierarquias.
      "variant:primary": {
        backgroundColor: "light-dark(#07080A, #E6E6E6)",
        color: "light-dark(#FFFFFF, #07080A)",
        ":hover": {
          backgroundColor: "light-dark(#2F3031, #FFFFFF)",
        },
        ":active:where(:not(:disabled,[aria-disabled=\"true\"]))": {
          backgroundColor: "light-dark(#444546, #C9C9CA)",
        },
      },
      "variant:secondary": {
        backgroundColor: "light-dark(#EAEAEB, #262626)",
        color: "var(--color-text-primary)",
        ":hover": {
          backgroundColor: "light-dark(#DCDCDE, #2F3031)",
        },
        ":active:where(:not(:disabled,[aria-disabled=\"true\"]))": {
          backgroundColor: "light-dark(#C9C9CC, #3A3B3C)",
        },
      },
      "variant:ghost": {
        ":hover": {
          backgroundColor: "light-dark(#EAEAEB, #262626)",
        },
        ":active:where(:not(:disabled,[aria-disabled=\"true\"]))": {
          backgroundColor: "light-dark(#DCDCDE, #2F3031)",
        },
      },
    },
    card: {
      base: {
        borderRadius: "var(--radius-container)",
        boxShadow: "var(--shadow-low)",
        "--astryx-card-padding": "var(--spacing-5)",
      },
    },
    section: {
      base: {
        "--astryx-section-padding": "var(--spacing-5)",
      },
    },
    badge: {
      base: {
        borderRadius: "var(--radius-full)",
      },
    },
    text: {
      // Extra text color used by task rows (overdue date, failed save).
      "color:error": {
        color: "var(--color-text-error)",
      },
    },
    "side-nav": {
      base: {
        backgroundColor: "var(--color-background-body)",
        minHeight: "100%",
        paddingBlock: "var(--spacing-3)",
        paddingInline: "var(--spacing-2)",
      },
      "mode:topbar": {
        paddingBlock: "0",
        paddingInline: "var(--spacing-4)",
        minHeight: "auto",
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
    "chat-composer": {
      base: {
        paddingInline: "var(--spacing-3)",
        paddingBlockEnd: "var(--spacing-3)",
      },
    },
  },
});
