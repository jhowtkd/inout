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

  tokens: {
    // Primary Cyan (#44C5FF) + high-contrast plum ink (#100A18)
    "--color-accent": ["#44C5FF", "#44C5FF"],
    "--color-on-accent": ["#100A18", "#100A18"],
    "--color-accent-muted": ["#44C5FF26", "#44C5FF33"],
    "--color-text-accent": ["#0077B6", "#44C5FF"],
    "--color-icon-accent": ["#0077B6", "#44C5FF"],
    "--focus-outline-color": ["#006494", "#44C5FF"],

    // Surfaces (Light: neutral #F4F4F7 + white #FFFFFF | Dark: #100A18 + #1A1226 + #1F102E)
    "--color-background-body": ["#F4F4F7", "#100A18"],
    "--color-background-surface": ["#FFFFFF", "#1A1226"],
    "--color-background-card": ["#FFFFFF", "#1A1226"],
    "--color-background-popover": ["#FFFFFF", "#1F102E"],
    "--color-background-muted": ["#F4F4F7", "#1F102E"],

    // Text & Icons
    "--color-text-primary": ["#1F1A2B", "#F4F4F7"],
    "--color-text-secondary": ["#495057", "#C2B8D6"],
    "--color-text-disabled": ["#6B7280", "#7D7294"],
    "--color-icon-primary": ["#1F1A2B", "#F4F4F7"],
    "--color-icon-secondary": ["#495057", "#B8AECB"],

    // Borders
    "--color-border": ["#E5E7EB", "#2E2242"],
    "--color-border-emphasized": ["#D1D5DB", "#41315C"],
    "--color-border-control": ["#9CA3AF", "#5B467D"],

    // Secondary Violet (#A55CFF) & Chip (#F3EEFF)
    "--color-background-purple": ["#F3EEFF", "#A55CFF2B"],
    "--color-border-purple": ["#D8C2FF", "#A55CFF"],
    "--color-text-purple": ["#7C3AED", "#D0A6FF"],
    "--color-icon-purple": ["#A55CFF", "#D0A6FF"],

    // Categorical Cyan (#44C5FF / #6FD3FF)
    "--color-background-cyan": ["#E6F7FF", "#44C5FF26"],
    "--color-border-cyan": ["#6FD3FF", "#44C5FF"],
    "--color-text-cyan": ["#006494", "#6FD3FF"],
    "--color-icon-cyan": ["#0088CC", "#44C5FF"],

    // Status (success: #70E38A, error: #B42318 / #C92A2A)
    "--color-success": ["#15803D", "#70E38A"],
    "--color-on-success": ["#FFFFFF", "#100A18"],
    "--color-success-muted": ["#70E38A33", "#70E38A26"],
    "--color-error": ["#B42318", "#C92A2A"],
    "--color-on-error": ["#FFFFFF", "#FFFFFF"],
    "--color-error-muted": ["#E2555524", "#E2555533"],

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

    // Soft restrained elevation
    "--shadow-low":
      "0 1px 3px light-dark(rgba(31, 16, 46, 0.06), rgba(0, 0, 0, 0.35)), 0 1px 2px light-dark(rgba(31, 16, 46, 0.04), rgba(0, 0, 0, 0.25))",
    "--shadow-med": "0 4px 12px light-dark(rgba(31, 16, 46, 0.08), rgba(0, 0, 0, 0.45))",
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
      "variant:primary": {
        backgroundColor: "#44C5FF",
        color: "#100A18",
        ":hover": {
          backgroundColor: "#6FD3FF",
        },
      },
      "variant:secondary": {
        backgroundColor: "light-dark(#1F102E, #2C1B40)",
        color: "#FFFFFF",
        ":hover": {
          backgroundColor: "light-dark(#2E1A42, #3D2757)",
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
