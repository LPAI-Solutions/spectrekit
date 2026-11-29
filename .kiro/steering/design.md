---
inclusion: manual
---

# Design

## Look: night film

Dark, calm, cinematic. UI sits back and lets the camera and the results
lead. No glow, no neon, no busy gradients.

## Palette

- Background: deep blue-black (#0b0e14 and near variants).
- Primary accent: teal (used for active states, focus rings, the
  Describe button).
- Secondary accent: amber (used for results text and the Speak toggle).
- Text: off-white with contrast ≥ 4.5:1 against every background it
  appears on.

## Contrast

Dark UI with high contrast is a requirement, not a preference (see
accessibility.md). Focus rings are 2px teal with a subtle offset; they
must stay ≥ 3:1 against adjacent colors.

## Rules

- One system font stack, no webfont download (privacy.md: no third-party
  CDNs).
- Layout is a single centered column; results appear below the video with
  generous spacing.
- State changes (listening, detecting, offline-ready) use small colored
  dots and text labels, never color alone.
- The network counter is always visible in the footer, styled as
  instrumentation, not decoration.
- No animation longer than 150ms; none on results (see
  `prefers-reduced-motion`).
