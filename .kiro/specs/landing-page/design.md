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

---

# Version 2: night-room scene and look switch

Reference: `docs/design/landing-scene-draft.html` (team draft, not Kiro, not a
page). The look is kept; the markup and CSS are cleaned up. Where this section
differs from the text above, this section wins (see the notes in requirements).

## Markup order

```
<body data-look="a">
  <svg class="sprite" aria-hidden="true" focusable="false">  one <symbol id="scene">
  <div class="page">
    <svg class="scene scene-narrow" slice>  <use href="#scene">
    <svg class="scene scene-wide" meet>     <use href="#scene">
    <main>
      h1 "SpectreKit"
      p#privacy-text
      p#safety-text
      nav > ul.cards > li > a.card ×2   (Haunted Mirror, Find by Voice)
      fieldset.look > legend + div.options > label > input[type=radio] ×2
      div.more > p#offline-note, p#download-note, p#source-note > a#source-link
  <script>   look switch, inline, no src
```

The two scene SVGs are decorative and come before `<main>` in the markup, so
the reading order for a screen reader is unchanged: heading, sentence, safety
text, first card, second card, switch. Only one scene SVG is displayed at a
time (`display: none` on the other).

The sprite is hidden with `position: absolute; width: 0; height: 0`, not
`display: none`: gradients and filters inside a `display: none` SVG do not
render in some browsers.

## Looks

All look values are custom properties on `body`: `body` holds look "a",
`body[data-look="b"]` overrides them. Custom properties inherit into the
`<use>` shadow tree; selectors such as `.ghost .face` do not reach it. So the
symbol uses `style="fill: var(--ghost)"`, `style="opacity: var(--smile)"` and
so on. Gradient stops use `style="stop-color: var(--wall1)"`; a stop takes its
values from its place in the sprite, which is also inside `body`.

| Property | Look a (spooky) | Look b (friendly) |
|---|---|---|
| `--bg` | `#120c1f` | `#2b1950` |
| `--wall1`, `--wall2` | `#1c2340`, `#0b0d1c` | `#5b3a9a`, `#2f1d5a` |
| `--ink` | `#f4efff` | `#ffffff` |
| `--muted` | `#d9cff0` | `#f1e8ff` |
| `--accent` | `#ff9a3c` | `#ffb347` |
| `--focus` | `#ffd98a` | `#ffe29a` |
| `--card` | `#1f1533` | `#3b2470` |
| `--edge` | `#7d66b0` | `#8d6ad6` |
| `--ghost` | `#efe9ff` | `#ffffff` |
| `--ghost-op`, `--fog` | .82, .3 | .97, .15 |
| `--smile`, `--oh`, `--cheeks` | 0, 1, 0 | 1, 0, .8 |
| title | serif stack, orange glow | rounded stack, hard shadow |

Computed ratios (hand calculation, the tests recompute them): look a, ink on
bg about 16:1, muted on bg 12.9:1, muted on card 11.6:1, accent on bg 9.1:1,
edge on bg 4.0:1. Look b, ink on bg 15.5:1, muted on card 10.5:1, accent on bg
8.7:1, edge on bg 3.8:1. The accent colour is also the link colour.

Fonts are local system stacks (`Iowan Old Style`, `Palatino`, `Georgia`;
`ui-rounded`, `Arial Rounded MT Bold`). No font file is loaded.

## Scene

One `<symbol id="scene" viewBox="0 0 800 600" overflow="visible">`. The wall,
the floor and the lantern light are rectangles far larger than the viewBox with
`userSpaceOnUse` gradients that pad their end colours, so any aspect ratio
shows room and never a bar. Filters set their own regions: the default 10 %
region would clip the blur of thin shapes (the shelf, the floor shadow, the
fog) and leave a hard edge.

The lantern light is a radial gradient (centre 520/340, radii 270/200) with
five stops that ease to `stop-opacity="0"`. It is drawn over the cup, so the
cup is tinted, and under the ghost. A small second radial gradient sits at the
lantern. No edge is visible because the rectangle is much larger than the
gradient and the last stop is fully transparent.

## Layout

- **Below 900 px:** `.scene-narrow` is `clamp(6rem, 22svh, 14rem)` high,
  `preserveAspectRatio="xMidYMid slice"`, `overflow: hidden`, and fades out at
  the bottom with `mask-image: linear-gradient(to bottom, black 70%, transparent)`.
- **From 900 px:** `.page` is a two-column grid (`1.35fr 1fr`).
  `.scene-wide` is sticky, `100svh` high, `meet`, and masked to the right and
  bottom with two gradients intersected (`mask-composite: intersect`, with the
  `-webkit-` form). The text column is `align-self: center`. If the text is
  taller than the window, the page scrolls and the scene stays.

## First screen by calculation

360×640, root 16 px: padding 12; scene 141 (22 % of 640); h1 37 + 4; sentence
3 lines of 28 = 84 + 8 margin; safety text 2 lines of 23 = 46 + 16; two cards
of about 106 (2 × 12 padding, name 26, description up to 2 lines of 26, border
4) + gap 12 = 224. Sum ≈ 570 px of 640. At 1280×720 the text column starts at
about 48 px and safety text plus cards end near 420 px. Both are estimates; the
browser check at both sizes is a team step. If a card description wraps to 3
lines at 360 px, the scene is the part to shrink.

## Switch and script

Radios are native, so Tab enters the group, the arrow keys move and select,
and the browser handles the group. Each radio has an `aria-label`
("Trick, spooky look", "Treat, friendly look") that starts with the visible
text. Labels are `min-height: 44px`. Focus ring: `label:has(input:focus-visible)`
gets the same outline as links; a browser without `:has()` keeps its own radio
focus ring (the outline is never removed). The two rules are separate so a
browser without `:has()` does not drop the link rule.

One inline script (no `src`, no URL, no `//` in it) does: read
`localStorage['spectrekit-look']` in `try/catch` (`window.localStorage` itself
may throw); `'b'` gives look b, everything else look a; set `data-look` on
`body`; tick the matching radio; on `change` set `data-look` and write the
value in `try/catch`. Nothing else is stored. Without JavaScript the page
stays in look a and the radios do nothing. The script is at the end of `body`
and runs before the first paint in practice, so a stored look "b" does not
flash look "a" in the tests we can run; this is a browser-check item.

## Motion

`@property --float` (a `<length>`, initial `0px`, inherits). The only
animation is `float`, in the `no-preference` block: it changes `--float`
between `0px` and `-12px`, 6 s, `alternate` (a full cycle is 12 s), on the two
`.scene` elements. The ghost group has `transform: translateY(var(--float))`.
This way the animation moves the ghost inside the `<use>` tree without a class
selector. Limit: a browser without `@property` support (Firefox before 128,
Safari before 16.4) would jump the ghost once every 6 s instead of floating.
The `reduce` block sets `animation: none !important` and
`transition: none !important` on everything. There are no transitions.

## Night only, forced colours

`color-scheme: dark` on `:root`, no `prefers-color-scheme` rule. In
`forced-colors: active` the sprite and both scenes are hidden, the grid
becomes a single column, and text, cards and borders use `Canvas`,
`CanvasText`, `LinkText`, `ButtonText` and `Highlight`.

## What changes in the tests

Replaced because the page changed on purpose: "exactly one inline SVG", "at
most three colours in the SVG", "no `<script>`", "no `url(`", the light
palette tests, `.button` (now `.card`, same size rules), and the animation
keyframes check (now `--float`, not `transform:`). Everything else stays. New
tests are listed in tasks.md.
