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
