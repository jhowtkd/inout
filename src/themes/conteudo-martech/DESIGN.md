---
version: alpha
name: Conteúdo Martech
description: A graphite system where color only signals state, with solid ink primary actions, a blue agent accent, and Inter typography.
colors:
  primary: "#07080A"
  primary-60: "#2F3031"
  secondary: "#56C2FF"
  accent-text: "#0B6FA8"
  accent-surface: "#E3F3FC"
  tertiary: "#EAEAEB"
  neutral: "#F2F2F3"
  surface: "#FFFFFF"
  on-surface: "#07080A"
  text: "#545454"
  muted: "#6A6B6C"
  border: "#DCDCDE"
  dark-surface: "#07080A"
  dark-elevated: "#111214"
  dark-overlay: "#1B1C1E"
  dark-border: "#262626"
  dark-text: "#FFFFFF"
  dark-text-secondary: "#9C9C9D"
  success: "#177245"
  success-dark: "#59D499"
  error: "#C42323"
  error-dark: "#FF6363"
  warning: "#FFC531"
  warning-text: "#8A6100"
  info: "#0B6FA8"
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
    textColor: "{colors.on-surface}"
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
    textColor: "{colors.accent-text}"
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
    backgroundColor: "{colors.accent-surface}"
    textColor: "{colors.accent-text}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    padding: "6px 10px"
  nav-link:
    textColor: "{colors.surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.none}"
    padding: "0px"
  section-label:
    textColor: "{colors.accent-text}"
    typography: "{typography.overline}"
    rounded: "{rounded.none}"
    padding: "0px"
---

# Conteúdo Martech

## Overview
Conteúdo Martech is a graphite, high-contrast system: gray for everything, color only to name the state of something. Light mode layers white surfaces over a neutral #F2F2F3 background; dark mode layers #111214 panels over a #07080A base. Typography and spacing stay generous overall, while forms and result blocks become denser to support efficient action.

## Colors
- **Primary (#07080A):** the ink used for the main action fill and for primary text in light mode. It is also the base dark background. The primary button is solid ink, with no brand color.
- **Primary hover (#2F3031):** hover tone for the solid ink primary button in light mode; also the dark hover tone for secondary buttons.
- **Surface (#FFFFFF):** the main card and page surface in light mode. It keeps forms, metrics, and supporting content highly legible.
- **Neutral (#F2F2F3):** the page background in light mode.
- **Secondary button (#EAEAEB):** soft light gray fill for the secondary button, with ink text.
- **Text (#545454):** the secondary body-copy gray for supporting content and descriptions (6.8:1 on #F2F2F3, 7.6:1 on white). It stays readable for long-form explanatory text.
- **Muted (#6A6B6C):** restricted to disabled text and control borders. It does not reach reading contrast on the dark panel (3.5:1), so supporting text in dark mode uses #9C9C9D instead.
- **Border (#DCDCDE):** a light neutral line for input outlines, dividers, and subtle separation.
- **Accent (#56C2FF) and accent text (#0B6FA8):** blue belongs to the agent — its dot, cursor, suggested questions, and tasks it created. #56C2FF is the accent on dark surfaces and fills; #0B6FA8 is its readable form on light surfaces (5.4:1 on white).
- **Accent surface (#E3F3FC):** soft blue tint for cyan and agent chips and badges in light mode.
- **Success (#177245 light, #59D499 dark):** completed or on plan.
- **Warning (#FFC531; #8A6100 in light mode):** attention, still time — high priority, paused account. #8A6100 reaches 5.5:1 on white.
- **Error (#C42323 light, #FF6363 dark):** needs you now — overdue task, critical alert, failure.
- **Dark surfaces (#07080A body, #111214 panel, #1B1C1E elevated, #262626 border):** dark mode uses the graphite scale. Primary text is #FFFFFF and supporting text is #9C9C9D.
- **No decorative color:** if an element has color, it is saying what state it is in. Red needs you now, yellow needs attention while there is still time, green is done or on plan, and blue is the agent.

## Typography
The system is built on Inter in every interface, as in the previous theme, with system monospace only for codes. Headlines are semibold at the top level and become progressively lighter in subordinate levels, which gives the interface a refined editorial feel rather than a heavy corporate one. Body text stays light and readable, while labels use a modest semibold weight to support forms and navigation.

Use `headline-display` and `headline-lg` for hero statements and major page titles, with tight negative letter spacing for impact. `headline-md` and `headline-sm` work for section titles and supporting copy. `body-md` is the default reading size, while `body-sm` is ideal for legal text, helper text, and small UI explanations. `label-md` and `label-sm` should be used for buttons, nav items, and form labels. The `overline` style supports the small uppercase-feeling kicker labels. Avoid heavy tracking except for the smallest labels and overlines.

## Layout
The layout uses a broad desktop canvas with a calm, centered reading rhythm rather than stretching edge-to-edge, with substantial outer padding and large breathing room between sections. The spacing scale is straightforward: 8px for fine tuning, 16px for local grouping, 32px and 40px for structural separation, and 80px for major section breaks.

Cards and form panels are padded generously at 40px, which suits the premium, spacious feel of the page. Form controls sit in a compact grid to maximize completion efficiency, while supporting sections below the fold become more open and editorial. Use a fluid responsive container, but preserve the strong left/right balance on large screens and stack content vertically on smaller ones.

## Elevation & Depth
Depth is created mostly through contrast, layering, and soft shadows rather than complex 3D effects. Light-mode shadows use an ink tint (rgba(7, 8, 10, …)); dark-mode shadows use black. Cards separate from the page through a subtle shadow and tonal contrast. The brand leans more toward clean surfaces and soft elevation than dense shadow stacks.

Borders are light and restrained, especially for inputs and dividing lines (#DCDCDE in light mode, #262626 in dark mode). Keep elevation simple and functional: one soft shadow for cards, minimal or no shadow for controls.

## Shapes
The shape language is clean and slightly rounded, with 4px radii on buttons and inputs and 16px on larger cards. This creates a balanced feel: precise enough for a B2B/education audience, but soft enough to feel approachable. Full rounding is reserved for pills, chips, and badge-like treatments.

Overall, the system prefers geometric rectangles with mild softness over playful curves. Interactive UI remains disciplined and consistent. Do not introduce exaggerated rounding on standard controls.

## Components
Buttons use a compact, conversion-oriented size. `button-primary` is the main action style: solid ink fill in light mode (#07080A with white text), inverting to a light gray fill in dark mode (#E6E6E6 with #07080A text), with 9px vertical padding, 20px horizontal padding, 36px minimum height, and 4px radius. Hover uses #2F3031 in light mode and #FFFFFF in dark mode. Use it for submit actions and high-value CTAs. `button-secondary` is the quieter solid button: #EAEAEB in light mode and #262626 in dark mode, with primary text and #DCDCDE / #2F3031 hover. The hierarchy reads primary, secondary, ghost. `button-secondary-outline` remains the inverse style for dark backgrounds, with a transparent fill and white text. `button-link` is for inline actions and uses accent text (#0B6FA8 in light mode, #56C2FF in dark mode) with no border or background.

Cards should use `card` with white background, 16px radius, 40px padding, and a soft shadow. Keep card content structured and readable, especially for forms and testimonial panels. Avoid adding decorative borders unless needed for grouping.

Inputs use `input`: white background, light border, small radius, and comfortable internal padding. The visual treatment should remain understated so labels and placeholder text stay readable. For selects or text fields, keep height consistent and avoid over-styling the focus state beyond a clear accent outline or border shift.

Chips and badges should be pill-shaped using `chip`, with soft blue-tinted backgrounds (#E3F3FC in light mode, translucent #56C2FF in dark mode) and compact padding. Use these for tags, testimonial headers, or quick status labels. Navigation links should follow `nav-link`, staying white on dark backgrounds with minimal decoration.

Section kicker labels should use `section-label` in the accent text color and may be rendered in uppercase or small-caps-like styling. Reassurance markers, such as the security indicator, should use the success green sparingly and never compete with the primary action.

## Do's and Don'ts
- Do use Inter consistently across headings, body copy, labels, and controls.
- Do keep primary actions solid ink and secondary actions soft gray; color only to name a state.
- Do reserve blue for the agent and the status colors for their states.
- Do keep form fields compact and orderly, with clear labels and minimal decoration.
- Don't introduce heavy shadows, glossy effects, or skeuomorphic treatments.
- Don't use large border radii on standard buttons, inputs, or cards.
- Don't let body text become too dark or too bold; the current light-weight hierarchy is part of the brand.
- Don't use #6A6B6C for supporting text on dark panels; use #9C9C9D instead.
- Don't mix unrelated accent colors; blue is reserved for the agent.
