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

## Version 2: night-room scene and look switch

- [x] 5. **Spec**: requirements REQ-LP-11 … REQ-LP-19, design notes and these
  tasks (this change).
  - → REQ-LP-11 … REQ-LP-19

- [x] 6. **Rewrite `index.html`**: symbol scene once, two `<use>` (slice, meet),
  looks as custom properties on `body`, cards, switch fieldset, inline look
  script, layout below and from 900 px, night only, forced colours, float
  through `--float`. Favicon, ids and links unchanged.
  - → REQ-LP-11 … REQ-LP-19

- [x] 7. **Tests in `tests/pages-workflow.test.js`** (existing tests stay; the
  ones listed in design.md are replaced because the page changed on purpose):
  DOM reading order, fieldset/legend/radio names, look logic with a fake
  storage (default, stored b, junk, throwing storage, change handler), contrast
  of both looks, every svg `aria-hidden`/`focusable`, reduced motion, no
  http(s) URL, one script without `src`, layout rules, forced colours.
  - → AC-LP-11 … AC-LP-19

- [ ] 8. **Run `npm test`** (10 times in a row, as for the other tasks), then
  the team steps that need a browser: axe-core in both looks, 1280×720 and
  360×640 first screen, Tab and arrow keys on the switch, reduced motion,
  forced colours, offline reload with counter 0, a stored look "b" on reload.
  - → REQ-LP-14 … REQ-LP-18
  - Team, 2 Dec: `npm test` 10 of 10 green (946 tests); browser check passed
    for everything except the offline reload of the landing page itself
    (finding F13 in `docs/browser-check-haunted-mirror-2026-12-01.md`).
    Stays open until F13 is fixed.

## Version 3: one look module for the apps

- [ ] 9. **`kit/look/look.js`, the shared look module (REQ-LP-20, REQ-LP-21)**
  - Order of work: requirements (REQ-LP-20, REQ-LP-21, AC-LP-20 – AC-LP-22),
    design ("Version 3"), this task, tests, code.
  - `kit/look/look.js` (new): `LOOK_KEY`, `DEFAULT_LOOK`, `lookFromStorage(storage)`
    (pure), `applyLook(root = globalThis)`. Read only; never throws; no import.
  - `index.html` is not changed. The Pages workflow is not changed (`cp -R kit`
    already copies the folder).
  - Tests: `tests/look.test.js` (new, shared with the two app tasks): the function
    with default, `"b"`, junk, null storage, throwing storage; a property over any
    string; `applyLook` with a throwing getter, no document, a throwing
    `setAttribute`; no write call on the storage; source checks; key and rule equal
    to the inline script of `index.html`; value parity of both apps with `index.html`.
    `tests/pages-workflow.test.js` runs unchanged.
  - Done when the code and the tests exist.
  - Open until `npm test` has been run and is green; not ticked by the run that
    wrote the code, because that run could not execute the tests.
  - → REQ-LP-20, REQ-LP-21, AC-LP-20, AC-LP-21, AC-LP-22
