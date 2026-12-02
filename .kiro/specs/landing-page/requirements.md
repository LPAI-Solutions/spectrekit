# landing-page — Requirements

EARS notation. Scope: `index.html` at the repository root, and a favicon
link in the three HTML pages. `apps/` and `kit/` logic is not touched.

Goal: a visitor understands SpectreKit in five seconds: one sentence, one
picture, two big buttons. Quiet Halloween mood that never gets in the way of
a screen reader or a low-vision user.

**REQ-LP-1** The page SHALL contain exactly one `<h1>` with the text
"SpectreKit", followed by the sentence "Apps that see, hear and speak for
blind and low-vision people. Camera and voice never leave your device." in the
element with `id="privacy-text"`.

**REQ-LP-2** The page SHALL contain exactly one picture, an inline SVG of a
friendly ghost with a lantern in at most three colours. The SVG SHALL be
decorative (`aria-hidden="true"`) or, if it carries meaning, have
`role="img"` and a short text alternative. The SVG SHALL scale with the
viewport, and on a 360×640 px screen it SHALL leave room for both buttons in
the first screen.

**REQ-LP-3** The page SHALL contain two links styled as buttons, in this
order: "Haunted Mirror — says what is in front of the camera" to
`apps/haunted-mirror/`, and "Find by Voice — finds an object you name" to
`apps/find-by-voice/`. Each SHALL be a real `<a href>` with a relative
href, a touch target of at least 48×48 CSS px, text of at least 1.25rem, and a
visible focus ring. They SHALL be reachable with Tab in reading order, with
no positive `tabindex`.

**REQ-LP-4** The safety text "Not a mobility aid. Do not use it to identify
medication or cross streets." (`id="safety-text"`) SHALL be visible on the
first screen and SHALL come before the two app links in the markup.

**REQ-LP-5** Below the first screen, the page SHALL show in this order: the
sentence "Works offline after the first visit; the counter on each page shows
0 requests." (`id="offline-note"`), the download note (`id="download-note"`,
with the measured numbers: about 53 MB for Haunted Mirror, about 32 MB for
the speech model of Find by Voice), and the source-code link
(`id="source-link"`).

**REQ-LP-6** The page SHALL use a near-black, slightly purple background and a
pumpkin-orange accent for the buttons. Body text SHALL have a contrast ratio
of at least 7:1 and button text at least 4.5:1. Where
`prefers-color-scheme: light` applies, the page SHALL switch to a light
palette that meets the same ratios. The focus ring SHALL have at least 3:1
against the background.

**REQ-LP-7** Where `prefers-reduced-motion: reduce` applies, the page SHALL
have no animation or transition. Otherwise the page SHALL have at most one
animation (a slow float of the ghost), with a cycle of at least 3 s and no
change of opacity or colour.

**REQ-LP-8** The page SHALL use relative links only, and SHALL make no request
beyond its own files: no script, no web font, no external stylesheet, no
image file, no absolute URL. Styles are inline in `index.html`, because the
Pages workflow copies only `index.html` from the repository root.

**REQ-LP-9** The page SHALL keep the ids `safety-text`, `privacy-text`,
`download-note` and `source-link`. The page SHALL NOT contain a draft note.

**REQ-LP-10** Each of `index.html`, `apps/haunted-mirror/index.html` and
`apps/find-by-voice/index.html` SHALL declare an icon with
`<link rel="icon">` whose `href` is a `data:` URI of an SVG (a ghost, two
colours, no text), so that the browser does not request `/favicon.ico`. The
data URI SHALL contain no `http(s)` URL; the SVG namespace is written
percent-encoded.

## Version 2: night-room scene and look switch

Scope: `index.html` and its tests only. `apps/` and `kit/` are not touched.
Visual reference: `docs/design/landing-scene-draft.html` (a team draft made
outside Kiro; read only, never shipped as a page). Where version 2 changes an
earlier requirement, the earlier text above stays as the record and the
change is named here.

**REQ-LP-11 (scene; replaces the picture of REQ-LP-2)** The page SHALL draw
one inline SVG night room, defined once as a `<symbol>` and shown with
`<use>`: a moon in a window, an ornate mirror (Haunted Mirror), a shelf with a
cup (Find by Voice), a floating ghost holding a lantern whose warm light falls
on the cup, fog and soft shadows. The scene SHALL be decorative: every `<svg>`
on the page SHALL carry `aria-hidden="true"` and `focusable="false"`. The page
SHALL use no external image, no font file and make no new request.

**REQ-LP-12 (two looks)** The page SHALL have two looks in the same SVG,
switched by CSS custom properties set on `body` (they inherit into the `<use>`
tree; class selectors do not reach it). Look "a" (spooky): cold blue night,
half-transparent ghost, "oh" mouth, serif title with glow. Look "b"
(friendly): warm purple, smiling ghost with cheeks, rounded title. Look "a"
SHALL apply by default.

**REQ-LP-13 (look switch)** The page SHALL contain a `<fieldset>` with
`<legend>Trick or treat?</legend>` and two radio buttons with the visible
labels "Trick" and "Treat" and the accessible names "Trick, spooky look" and
"Treat, friendly look". The fieldset SHALL come after the two app cards. The
arrow keys SHALL switch the radios, the focus ring SHALL be visible, and each
label SHALL be at least 44 px high. The choice SHALL be stored only in
`localStorage` under `spectrekit-look`. If `localStorage` throws or holds any
value other than `b`, look "a" SHALL apply and the change handler SHALL NOT
throw. The switch SHALL make no request and store nothing else.

**REQ-LP-14 (layout)** Below 900 px wide, the page SHALL show a cropped scene
on top (`preserveAspectRatio` slice, fading out at the bottom), then the
heading, the sentence, the safety text, the two cards, the switch and the rest.
From 900 px, the scene SHALL stand on the left, fill the height and show
window, mirror, ghost and shelf fully (`preserveAspectRatio` meet; the room
extends beyond the viewBox, so there are no bars), fade softly into the dark
on the right and bottom (CSS mask), and the text column SHALL stand on the
right. The lantern light SHALL have no visible edge.

**REQ-LP-15 (first screen)** At 1280×720 and at 360×640 the safety text and
both app cards SHALL be visible without scrolling.

**REQ-LP-16 (night only; replaces the light palette of REQ-LP-6)** The page
SHALL be a night scene in both looks and SHALL NOT have a light colour scheme.
Where `forced-colors: active` applies, the scene SHALL be hidden and the text
SHALL use system colours. The apps keep their own colour schemes.

**REQ-LP-17 (contrast; extends REQ-LP-6)** In both looks, body text SHALL have
at least 7:1 contrast against the page background, and the text of cards and
of the switch at least 4.5:1 against their backgrounds. axe-core SHALL report
0 violations in both looks.

**REQ-LP-18 (motion; replaces REQ-LP-7)** Where `prefers-reduced-motion:
reduce` applies, the page SHALL have no animation at all. Otherwise the only
animation SHALL be a slow float of the ghost with a cycle of at least 4 s and
nothing flashing.

**REQ-LP-19 (kept; replaces the "no script" part of REQ-LP-8)** The page SHALL
keep the ids `safety-text`, `privacy-text`, `download-note` and `source-link`,
the relative links `apps/haunted-mirror/` and `apps/find-by-voice/`, the
inline favicon, and SHALL work under a sub-path and offline. The page MAY
contain exactly one inline `<script>` (no `src`) for the look switch. It SHALL
contain no http(s) URL. The size rules of REQ-LP-3 (cards at least 3rem high,
text at least 1.25rem, visible focus ring) still apply to the cards.

### Acceptance criteria, version 2

- AC-LP-11: Tests find exactly one `<symbol id="scene">`, at least one `<use href="#scene">`, and every `<svg>` tag has `aria-hidden="true"` and `focusable="false"`. No `<img>`, no `<image>`.
- AC-LP-12: Tests find the scene's look values (`--wall1`, `--wall2`, `--ghost`, `--ghost-op`, `--smile`, `--oh`, `--cheeks`, `--fog`) in both look rules of `body`, used through `var()` in the symbol; no class selector reaches into the symbol.
- AC-LP-13: Tests find the fieldset, legend and radios with the exact names; with a fake storage: default "a", stored "b" gives "b", other values give "a", throwing storage gives "a" and the change handler does not throw; the key is `spectrekit-look`.
- AC-LP-14: Tests find `slice` on the narrow scene and `meet` on the wide one, `min-width: 900px` with a mask on the wide scene, and a lantern gradient that ends at `stop-opacity="0"`.
- AC-LP-15: First screen is checked by calculation in the design notes; the browser check at both sizes is a team step.
- AC-LP-16: Tests find no `prefers-color-scheme` rule, `color-scheme: dark`, and a `forced-colors: active` block that hides the scene and uses system colours.
- AC-LP-17: Tests compute WCAG ratios from the custom properties of both looks. The axe-core run is a team step (the repository has no axe-core dependency).
- AC-LP-18: The reduced-motion rule disables all animation; the one animation lasts at least 4 s and changes only `--float`.
- AC-LP-19: DOM order is heading, sentence, safety text, first card, second card, switch; the page has one inline script without `src`; no http(s) URL in the page.

## Acceptance criteria

- AC-LP-1: Tests find one h1, the sentence in `#privacy-text`, and no draft note.
- AC-LP-2: Tests find one inline SVG that is `aria-hidden="true"` or has `role="img"` plus a label.
- AC-LP-3: Tests find both app links with exact relative hrefs, `.button` CSS with `min-height: 3rem` and `font-size` ≥ 1.25rem, and a `:focus-visible` outline.
- AC-LP-4: The index of `id="safety-text"` is smaller than the index of the first `<a`.
- AC-LP-5: Markup order is offline note, download note, source link, all after the app links.
- AC-LP-6: Tests compute WCAG ratios from the CSS custom properties of both palettes.
- AC-LP-7: Outside the `no-preference` media block there is no `animation`, `transition` or `@keyframes`; durations inside are ≥ 3 s; keyframes do not touch opacity.
- AC-LP-8: The page text contains no `http:`, `https:` or `//`.
- AC-LP-9: The four ids exist and are unique.
- AC-LP-10: All three pages declare an icon with a `data:` href.


## Version 3: one look module for the apps

Added 2 Dec 2026. Scope: a new module `kit/look/look.js` and its tests. `index.html`
is not changed (its inline script stays as it is, REQ-LP-19). The apps use the
module; their rules are in haunted-mirror **REQ-HM-48, REQ-HM-49** and
find-by-voice **REQ-FV-69, REQ-FV-70**. Where this section changes an earlier
requirement, the earlier text stays as the record and the change is named.

**REQ-LP-20 (look module)** `kit/look/look.js` SHALL be a plain ES module with no
import, no timer, no event listener, no request and no storage write. It SHALL
export:

1. `LOOK_KEY`, the string `spectrekit-look` (the key of the landing page script).
2. `lookFromStorage(storage)`, a pure function. It returns `"b"` if and only if
   `storage.getItem(LOOK_KEY)` returns exactly the string `"b"`. In every other
   case it returns `"a"`: nothing stored, any other value (`"a"`, `""`, `"B"`,
   `" b"`, markup, a JSON string), a `storage` that is `null` or `undefined`,
   and a `getItem` that throws. It never throws.
3. `applyLook(root = globalThis)`, the one apply call. It reads `root.localStorage`
   (the property access itself can throw and is guarded), passes the result to
   `lookFromStorage`, sets the attribute `data-look` to `"a"` or `"b"` on
   `root.document.body`, and returns the look. It never throws: a root without
   a document or body only returns the look. It is called once per page load.
4. Nothing else. The module SHALL NOT call `setItem`, `removeItem` or `clear`, and
   SHALL NOT render or read any switch. Only the landing page writes the key.

**REQ-LP-21 (same values; changes the last sentence of REQ-LP-16)** REQ-LP-16
said "The apps keep their own colour schemes". From this version the apps take
the colours, title font and card radius of this page. Every custom property
that an app declares for look "a" or look "b" SHALL have exactly the value that
`index.html` has for the same look. The apps do not take the scene properties
(`--wall1`, `--wall2`, `--ghost`, `--ghost-op`, `--smile`, `--oh`, `--cheeks`,
`--fog`, `--float`) and show no scene picture. The apps are night only, like
this page.

### Acceptance criteria, version 3

- AC-LP-20: With a fake storage: nothing stored gives `"a"`; `"b"` gives `"b"`;
  `"a"`, `""`, `"B"`, `" b"`, `"b "`, `"null"`, `"<script>"`, `'{"look":"b"}'`
  give `"a"`; a throwing `getItem`, a `null` storage and an `undefined` storage
  give `"a"`. A property test (any string) gives `"b"` only for `"b"`. The
  function does not call `setItem` (a spy sees no call) and does not change the
  storage. `applyLook` with a root whose `localStorage` getter throws, with a
  root without `document`, and with a `body` whose `setAttribute` throws, does
  not throw and returns `"a"`; with a stored `"b"` it sets `data-look="b"` once.
  Covered by `tests/look.test.js`.
- AC-LP-21: `LOOK_KEY` equals the key in the inline script of `index.html`, the
  source of `look.js` has no `setItem`, `removeItem`, `clear`, `import`, `fetch`,
  `setTimeout`, `addEventListener`, `http:` or `https:`, and the rule "only `b`
  is `b`" of the inline script and of the module gives the same answer for the
  same stored values. Covered by `tests/look.test.js`.
- AC-LP-22: For every custom property that `apps/haunted-mirror/styles.css` or
  `apps/find-by-voice/styles.css` declares on `body` (look a) or on
  `body[data-look="b"]`, the value equals the value in `index.html` for the same
  look; none of the scene properties appears in an app. Covered by
  `tests/look.test.js`.
