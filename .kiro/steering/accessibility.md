---
inclusion: fileMatch
fileMatchPattern: "apps/**"
---

# Accessibility (WCAG 2.2)

Both apps must conform to WCAG 2.2 (target AA).

## Core path: keyboard + screen reader

- `Enter` on a focused **Describe** button is the main path in Haunted
  Mirror. It must work with no pointer, no touch, no camera gestures.
- All interactive elements are real `<button>`/`<a>` elements with visible
  focus indicators (2px minimum, high contrast).
- Every input has a visible label. No icon-only controls without text.

## Live results

- Detection results go into an `aria-live="polite"` region.
- Announce a summary ("A cup. To your left."), not raw model dumps or
  repeated identical frames.

## 'Speak results' toggle

- A labeled toggle controls app speech output. When a screen reader is the
  user's speech channel, it is off, so results are never spoken twice.
- Toggle state is announced when changed.

## Safety text

- This appears with the results, every time results are shown:
  > Not a mobility aid. Do not use it to identify medication or cross streets.

## Other rules

- Contrast ratio ≥ 4.5:1 for text, ≥ 3:1 for UI borders and focus rings.
- Respect `prefers-reduced-motion`: no camera-frame pulsing or animated
  transitions on results.
- Page in logical DOM order; no `role="presentation"` on interactive
  elements. Prefer semantic HTML over ARIA.
- Test path: keyboard-only + NVDA or VoiceOver before release.
