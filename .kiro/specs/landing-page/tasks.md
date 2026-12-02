# landing-page — Tasks

`→ REQ-LP-N` reference requirements.md. A task is ticked only after
`npm test` ran and passed.

- [x] 1. **Write `index.html`**: markup order, inline SVG ghost, inline CSS
  with both palettes, focus ring, motion rules, below-the-fold notes.
  - → REQ-LP-1 … REQ-LP-9

- [x] 2. **Add the favicon** as a `data:` SVG `<link rel="icon">` to
  `index.html`, `apps/haunted-mirror/index.html` and
  `apps/find-by-voice/index.html`.
  - → REQ-LP-10

- [x] 3. **Extend `tests/pages-workflow.test.js`**: app links, safety text
  before links, no URL, ids, SVG decorative or labelled, WCAG contrast from
  the custom properties, motion rules, button size, focus ring, favicon on
  all three pages. The existing link-name assertion changes from a colon to
  the em dash of REQ-LP-3; no test is deleted.
  - → AC-LP-1 … AC-LP-10

- [x] 4. **Run `npm test`** and a browser check at 360×640 (first screen shows
  both buttons and the safety text), with a screen reader and with
  `prefers-reduced-motion: reduce`.
