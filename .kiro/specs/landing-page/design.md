# landing-page — Design

## Files

Only `index.html` changes, plus a `<link rel="icon">` line in each app's
`index.html`. No separate CSS or image file: the Pages workflow
(`.github/workflows/pages.yml`) copies only `index.html` from the root, so a
sibling file would be missing in the hosted demo. Styles are one inline
`<style>` block; the picture is inline SVG.

## Markup order

```
<main>
  <header> h1 "SpectreKit"; p#privacy-text (tagline) </header>
  <svg class="ghost" aria-hidden="true">          decorative
  <p id="safety-text">
  <nav aria-label="Apps"> ul > li > a.button ×2 </nav>
  <div class="more">                               below the first screen
    p#offline-note
    p#download-note
    p#source-note > a#source-link href="#source-link"
  </div>
</main>
```

The workflow replaces `href="#source-link"` with the repository URL in
`_site`, so the repo file itself contains no URL.

## First screen on 360×640

h1 and tagline, a ghost at `clamp(5rem, 20vh, 10rem)` height, the safety text
and two buttons of about 3 lines each have to fit. Margins are small and the
ghost shrinks first. This is checked by calculation only; a browser check at
360×640 is a team step.

## Colours (CSS custom properties, hex only so tests can read them)

| Property | Dark (default) | Light |
|---|---|---|
| `--bg` | `#130a1e` | `#faf6ff` |
| `--text` | `#f4eefa` | `#1f1230` |
| `--muted` | `#d9cde6` | `#44325a` |
| `--button-bg` | `#ff8a1f` | `#b34700` |
| `--button-text` | `#1a0d00` | `#ffffff` |
| `--button-hover-bg` | `#ffa347` | `#8f3a00` |
| `--link` | `#ffb86b` | `#7a3200` |
| `--focus` | `#ffd98a` | `#1f1230` |

Ghost colours (`--ghost`, `--ghost-detail`, `--glow`) are decorative only.

## Motion

All animation lives in `@media (prefers-reduced-motion: no-preference)`: one
`@keyframes` that moves the ghost group by 0.4rem with `translateY`, 5 s per
half cycle, alternating. A `reduce` block sets `animation: none` and
`transition: none`. There are no transitions otherwise.

## Focus and size

`a:focus-visible` gets a 0.25rem outline in `--focus` with an offset. The
buttons have `min-height: 3rem`, `font-size: 1.25rem` and a 2 px transparent
border that shows in forced-colors mode. No `maximum-scale` in the viewport
meta tag, so zoom works.

## Favicon

A data URI SVG: dark purple rounded square, orange ghost, two colours, no
text. The SVG namespace is percent-encoded (`http%3A%2F%2F...`) so the page
contains no literal URL; browsers decode it before parsing.
