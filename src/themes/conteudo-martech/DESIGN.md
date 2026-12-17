---
version: alpha
name: Conteúdo Martech
description: A modern, high-contrast marketing system with bright cyan-to-violet accents, airy white content areas, and a professional conversion-first tone.
colors:
  primary: "#44C5FF"
  primary-60: "#6FD3FF"
  primary-70: "#58CCFF"
  secondary: "#A55CFF"
  tertiary: "#1F102E"
  neutral: "#F4F4F7"
  surface: "#FFFFFF"
  on-surface: "#1F1A2B"
  text: "#495057"
  muted: "#6B7280"
  border: "#E5E7EB"
  dark-surface: "#100A18"
  dark-elevated: "#1A1226"
  success: "#70E38A"
  error: "#E25555"
typography:
  headline-display:
    fontFamily: Inter
    fontSize: 56px
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: -0.1px
  headline-lg:
    fontFamily: Inter
    fontSize: 45px
    fontWeight: 600
    lineHeight: 49.5px
    letterSpacing: -0.1px
  headline-md:
    fontFamily: Inter
    fontSize: 35px
    fontWeight: 400
    lineHeight: 42px
    letterSpacing: 0px
  headline-sm:
    fontFamily: Inter
    fontSize: 27px
    fontWeight: 400
    lineHeight: 32px
    letterSpacing: 0px
  title-md:
    fontFamily: Inter
    fontSize: 21px
    fontWeight: 300
    lineHeight: 25px
    letterSpacing: 0px
  body-lg:
    fontFamily: Inter
    fontSize: 18px
    fontWeight: 300
    lineHeight: 28px
    letterSpacing: 0px
  body-md:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: 300
    lineHeight: 24px
    letterSpacing: 0px
  body-sm:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 300
    lineHeight: 20px
    letterSpacing: 0px
  label-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: 500
    lineHeight: 22px
    letterSpacing: 0px
  label-md:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
  label-sm:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
  overline:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.08em
rounded:
  none: 0px
  sm: 4px
  md: 8px
  lg: 12px
  xl: 16px
  full: 9999px
spacing:
  xs: 8px
  sm: 16px
  md: 32px
  lg: 40px
  xl: 80px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    padding: "9px 20px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.primary-60}"
    textColor: "{colors.surface}"
    rounded: "{rounded.sm}"
  button-secondary:
    backgroundColor: "{colors.tertiary}"
    textColor: "{colors.surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    padding: "9px 20px"
    height: "36px"
  button-secondary-outline:
    backgroundColor: "transparent"
    textColor: "{colors.surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    padding: "9px 20px"
    height: "36px"
  button-link:
    backgroundColor: "transparent"
    textColor: "{colors.primary}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.none}"
    padding: "0px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.xl}"
    padding: "40px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.sm}"
    padding: "11px 14px"
  chip:
    backgroundColor: "#F3EEFF"
    textColor: "{colors.secondary}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    padding: "6px 10px"
  nav-link:
    textColor: "{colors.surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.none}"
    padding: "0px"
  section-label:
    textColor: "{colors.primary}"
    typography: "{typography.overline}"
    rounded: "{rounded.none}"
    padding: "0px"
---

# Conteúdo Martech

## Overview
Conteúdo Martech feels polished, performance-driven, and slightly futuristic, with a strong emphasis on lead generation and institutional trust. The interface balances a dark, dramatic hero with bright white conversion surfaces, creating a professional tone that still feels energetic and modern. Spacing is generous overall, but the content density increases inside forms and result blocks to support efficient action.

## Colors
- **Primary (#44C5FF):** A vivid cyan used for action states, primary buttons, and small accent labels. It keeps the brand feeling digital and optimistic.
- **Secondary (#A55CFF):** A saturated violet accent that pairs with the cyan for gradients, highlights, and premium emphasis. It adds a tech-forward, creative edge.
- **Tertiary (#1F102E):** A deep plum-black used in the dark hero atmosphere and strong contrast areas. It anchors the brand’s more serious, strategic side.
- **Surface (#FFFFFF):** The main card and page surface color. It keeps forms, metrics, and supporting content highly legible.
- **On-surface (#1F1A2B):** A near-black text color for titles and important copy on light backgrounds. It preserves readability without looking harsh.
- **Text (#495057):** The primary body-copy gray used for supporting content and descriptions. It is softer than the headings and works well for long-form explanatory text.
- **Muted (#6B7280):** A subdued utility gray for hints, helper text, and secondary labels. It helps establish hierarchy without relying on low-contrast styling.
- **Border (#E5E7EB):** A light neutral line used for input outlines, dividers, and subtle separation. It keeps the UI clean and structured.
- **Dark-surface (#100A18):** The base of the hero and top navigation area. This rich dark backdrop makes the accent colors glow.
- **Dark-elevated (#1A1226):** A slightly lifted dark tone for layered composition inside the hero treatment. It supports depth without visible heavy shadows.
- **Success (#70E38A):** Used sparingly for reassurance states such as security indicators. It communicates safety and trust.
- **Error (#E25555):** Reserved for validation and destructive feedback. It should remain rare and clearly functional.

## Typography
The system is built on Inter, matching the extracted styleguide and the crisp, contemporary look of the page. Headlines are semibold at the top level and become progressively lighter in subordinate levels, which gives the interface a refined editorial feel rather than a heavy corporate one. Body text stays light and readable, while labels use a modest semibold weight to support forms and navigation.

Use `headline-display` and `headline-lg` for hero statements and major page titles, with tight negative letter spacing for impact. `headline-md` and `headline-sm` work for section titles and supporting marketing copy. `body-md` is the default reading size, while `body-sm` is ideal for legal text, helper text, and small UI explanations. `label-md` and `label-sm` should be used for buttons, nav items, and form labels. The `overline` style supports the small uppercase-feeling section kicker used in the hero. Avoid heavy tracking except for the smallest labels and overlines.

## Layout
The layout uses a broad desktop canvas with a split hero: marketing content on the left and a high-priority form card on the right. Content is centered within a fixed visual rhythm rather than stretching edge-to-edge, with substantial outer padding and large breathing room between sections. The spacing scale is straightforward: 8px for fine tuning, 16px for local grouping, 32px and 40px for structural separation, and 80px for major section breaks.

Cards and form panels are padded generously at 40px, which suits the premium, spacious feel of the page. Form controls sit in a compact grid to maximize completion efficiency, while supporting sections below the fold become more open and editorial. Use a fluid responsive container, but preserve the strong left/right hero balance on large screens and stack content vertically on smaller ones.

## Elevation & Depth
Depth is created mostly through contrast, layering, and soft shadows rather than complex 3D effects. The white form card uses a subtle shadow to separate it from the dark hero background, and content blocks on the white section feel lifted through spacing and tonal separation. The brand leans more toward clean surfaces and soft elevation than dense shadow stacks.

Borders are light and restrained, especially for inputs and dividing lines in the form. On the dark hero, the large ring-like background shapes and curved gradients provide visual depth without relying on heavy blur effects. Keep elevation simple and functional: one soft shadow for cards, minimal or no shadow for controls.

## Shapes
The shape language is clean and slightly rounded, with 4px radii on buttons and inputs and 16px on larger cards. This creates a balanced feel: precise enough for a B2B/education audience, but soft enough to feel approachable. Full rounding is reserved for pills, chips, and badge-like treatments.

Overall, the system prefers geometric rectangles with mild softness over playful curves. Large decorative arcs in the hero are part of the brand expression, but interactive UI remains disciplined and consistent. Do not introduce exaggerated rounding on standard controls.

## Components
Buttons use a compact, conversion-oriented size. `button-primary` is the main action style: cyan fill, white text, 9px vertical padding, 20px horizontal padding, 36px minimum height, and 4px radius. Use it for submit actions and high-value CTAs. `button-primary-hover` should brighten slightly rather than change shape. `button-secondary-outline` is the inverse style for dark backgrounds, with a transparent fill and white border/text. `button-link` is for inline actions and should remain visually light, with no border or background.

Cards should use `card` with white background, 16px radius, 40px padding, and a soft shadow. Keep card content structured and readable, especially for forms and testimonial panels. Avoid adding decorative borders unless needed for grouping.

Inputs use `input`: white background, light border, small radius, and comfortable internal padding. The visual treatment should remain understated so labels and placeholder text stay readable. For selects or text fields, keep height consistent and avoid over-styling the focus state beyond a clear accent outline or border shift.

Chips and badges should be pill-shaped using `chip`, with soft tinted backgrounds and compact padding. Use these for tags, testimonial headers, or quick status labels. Navigation links should follow `nav-link`, staying white on dark backgrounds with minimal decoration.

Section kicker labels should use `section-label` in the cyan accent and may be rendered in uppercase or small-caps-like styling. Reassurance markers, such as the security indicator, should use the success green sparingly and never compete with primary CTA colors.

## Do's and Don'ts
- Do use Inter consistently across headings, body copy, labels, and controls.
- Do keep primary actions cyan and secondary inverse actions white-outlined on dark backgrounds.
- Do preserve the strong dark hero contrast and the bright white content sections below it.
- Do keep form fields compact and orderly, with clear labels and minimal decoration.
- Don't introduce heavy shadows, glossy effects, or skeuomorphic treatments.
- Don't use large border radii on standard buttons, inputs, or cards.
- Don't let body text become too dark or too bold; the current light-weight hierarchy is part of the brand.
- Don't mix unrelated accent colors when cyan, violet, and neutral tones already define the system.