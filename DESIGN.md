---
# gstack: design-md-format=spec
name: Anon Voice Studio
description: A quiet notebook at night; warm ink on dark paper, one lamp-amber light, nothing that shouts.
colors:
  background: "#12110f"
  surface: "#1b1a17"
  surface-raised: "#25231f"
  border: "#34312b"
  text: "#ece6da"
  text-muted: "#9d9585"
  primary: "#e2a85c"
  on-primary: "#1c1307"
  primary-hover: "#ecb873"
  accent: "#e2a85c"
  success: "#93c08c"
  warning: "#e0b25a"
  error: "#ec7d72"
typography:
  display:
    fontFamily: Instrument Serif
    fontWeight: 400
    fontSize: clamp(2rem, 7vw, 2.75rem)
    letterSpacing: -0.01em
  body:
    fontFamily: Source Sans 3
    fontSize: 1.0625rem
    lineHeight: 1.55
  label:
    fontFamily: Source Sans 3
    fontSize: 0.8125rem
    letterSpacing: 0.06em
  mono:
    fontFamily: JetBrains Mono
    fontFeature: tnum
rounded:
  sm: 6px
  md: 12px
  lg: 18px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.md}"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  input:
    borderColor: "{colors.border}"
    rounded: "{rounded.md}"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
---

# Anon Voice Studio

## Overview

**Creative North Star:** a private diary you open at night. The app holds something personal (your real voice), so it should feel calm and discreet, never like a creator dashboard.
**Product context:** a local, single-user tool. You record on your phone and open the app over the home network. The flow runs from voice recording to anonymous voice to a YouTube-ready MP4. One page, three steps.
**Mode per surface:** Operate (all three steps). There is no marketing surface.
**Reference sites:** none (the user set the direction; research was skipped on purpose).
**Key characteristics:**
- One narrow column, generous dark space, one warm light source (amber).
- Serif headings in a quiet diary voice; plain sans for everything you tap.
- Huge, thumb-reachable controls; nothing smaller than 48 px to tap.
- Honest status: progress in words ("Converting voice 3/12"), and a warning where anonymity is weak.

## Colors

**Strategy:** Restrained. Near-black warm neutrals plus a single amber accent. Amber means "this is the thing to tap" or "selected". Nothing else uses it.
**Light or dark:** dark only. The use scene is a phone at night, often with private content, so a bright screen is the wrong signal.
The neutrals are warm, derived from the amber hue at very low saturation, so the page reads as paper rather than a blue-grey UI. Hierarchy comes from surface steps (background, then surface, then raised) and from borders, not from lightness inversion. Warning amber-yellow is reserved for the DSP "light disguise, not anonymous" notice. Error coral appears only on failures.

## Typography

Instrument Serif (display only: the page title and step headings) gives the diary register. Source Sans 3 covers body, buttons and labels; it's highly legible at phone sizes. JetBrains Mono with tabular figures is for durations, progress percentages and credit estimates, so numbers don't jitter. All three load from Google Fonts with `display=swap` and system fallbacks (Georgia, system sans, ui-monospace). The app still works offline on the LAN, just with fallback faces. Labels are small caps-style uppercase with wide tracking.

## Layout

Mobile-first, single column, max width 560 px, centered on desktop, 16 px side gutters on phones. Each step is a numbered section. Done steps collapse to a one-line summary, so the current step is always near the top. The primary action button sticks to the bottom of the viewport on phones, inside the thumb zone. Vertical rhythm: 24 px between groups, 48 px between steps.

## Elevation & Depth

Flat. Depth is surface tone plus 1 px warm borders. The only shadow is on the sticky action bar (0 -8px 24px rgba(0,0,0,.45)), so content scrolling beneath it stays legible.

## Shapes

Cards are 18 px, buttons and inputs 12 px, chips full-round. An inner element's radius is 12 px inside an 18 px card with 6 px of padding; on larger padding, cards keep 18 px.

## Components

- **Primary button:** amber fill and dark text, minimum height 56 px, full width on phone. Hover lightens it. Focus-visible gets a 2 px amber outline with a 3 px offset. Disabled is surface-raised with muted text, plus a reason shown beneath it.
- **Drop zone:** a dashed border card that is also a native file input (tap opens camera roll or files). It shows the file name and duration after upload.
- **Segmented control (background, provider):** full-width, 48 px tall, with an amber underline on the selected segment.
- **Voice card:** surface card, minimum height 72 px. A play/pause button (48 px circle) on the left; name (serif) and description on the right. Selected means a 2 px amber border and a check. The "Original" card shows a dashed border and a "for comparison" label, and can't be selected.
- **Warning note:** warning-colored left rule plus text. Used for DSP and for the credit estimate before spending.
- **Progress:** a thin amber bar, a word label above it and a mono percentage.

## Do's and Don'ts

- Do keep every tap target at least 48 px (56 px for primary actions).
- Do say what is happening in words, with numbers in mono.
- Do show the "light disguise, not anonymous" warning whenever DSP is selected, before previews and before render.
- Do show the credit estimate before any ElevenLabs render.
- Don't use amber for anything that isn't actionable or selected.
- Don't add gradients, glows, illustrations or emoji: this is a diary, not a creator dashboard.
- Don't use a light theme or pure #000/#fff.

## Motion

- **Approach:** minimal-functional.
- **Easing:** enter(ease-out) exit(ease-in) move(ease-in-out)
- **Duration:** micro(80ms) for presses, short(200ms) for step collapse, medium(300ms) for progress fill.
- **The one authored moment:** when the render finishes, the finished video fades up in place of the progress bar (300 ms).
- Respect `prefers-reduced-motion`: no transitions.

## Decisions Log
| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-10-06 | Initial design system created | /design-consultation, with the direction pre-set by the user (dark, minimal, calm private diary, mobile-first, big tap targets); no competitor research, by choice |
