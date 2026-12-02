# haunted-mirror — Requirements

EARS notation is used throughout.
Acceptance criteria are numbered **AC-N** and referenced in tasks.md.
This spec builds on `spectrekit-core`; kit modules are reused by name and
their requirements (REQ-1 – REQ-34) are not repeated here.

---

## 1. Page Structure and Entry Point

**REQ-HM-1** When the page loads, the system SHALL render a single-page UI with
one primary action button labelled **"Describe"**.

**REQ-HM-2** When the page loads, the system SHALL display explanatory text
above the camera viewport describing the camera permission flow: what will
be requested, why, and what happens if permission is denied.

**REQ-HM-3** The system SHALL make the **"Describe"** button the default focus
target on page load so that pressing Enter activates it without any pointer
interaction.

**REQ-HM-4** When the **"Describe"** button is focused or the page has no other
focused input, pressing **Enter** SHALL trigger a describe cycle identical
to clicking the button.

**REQ-HM-5** When the **"Describe"** button is focused or the page has no other
focused input, pressing **Space** SHALL also trigger a describe cycle.

**Acceptance criteria**

- AC-HM-1: On page load, `document.activeElement` is the Describe button.
- AC-HM-2: Pressing Enter while Describe is focused fires one describe cycle.
- AC-HM-3: Pressing Space while Describe is focused fires one describe cycle.
- AC-HM-4: The camera permission explanation text is present in the DOM before
  any `getUserMedia` call is made.
- AC-HM-5: The page contains exactly one `<h1>` and the Describe button is a
  native `<button>` element.

---

## 2. Camera Initialisation

**REQ-HM-6** When the user first activates the Describe button, the system SHALL
request camera access via `kit/see` with `facingMode: { ideal: 'environment' }`
(rear camera preferred).

**REQ-HM-7** When camera access is granted, the system SHALL start a live video
preview in a `<video>` element that is visible but does not auto-describe;
inference runs only on explicit activation.

**REQ-HM-8** The system SHALL never store or transmit video frames (enforced by
`kit/see`; the app must not add any secondary frame capture path).

**Acceptance criteria**

- AC-HM-6: `getUserMedia` is called with `{ video: { facingMode: { ideal: 'environment' } } }`.
- AC-HM-7: After camera grant, a `<video>` element with `autoplay` and
  `playsinline` is visible and not muted for accessibility (muting the camera
  preview has no audio effect but must not suppress TTS).
- AC-HM-8: No canvas `toDataURL`, `captureStream`, or `drawImage` call persists
  a frame outside the inference path in `kit/see`.

---

## 3. Describe Cycle

**REQ-HM-9** When the Describe button is activated and camera is ready, the
system SHALL request one inference frame from `kit/see`, build a sentence via
`kit/see/sentence.js`, and display the result.

**REQ-HM-10** When a describe result is available, the system SHALL write the
sentence into an `aria-live="assertive"` region so that screen readers
announce it immediately.

**REQ-HM-11** When a describe result is available and the **"Speak results"**
toggle is on (default: on), the system SHALL pass the sentence to `kit/speak`
for audio output.

**REQ-HM-12** While inference is in progress, the Describe button SHALL be
disabled and show a loading indicator visible to sighted users and an
`aria-busy="true"` state for screen readers.

**REQ-HM-13** When inference completes or fails, the Describe button SHALL
return to its enabled state.

**Acceptance criteria**

- AC-HM-9: After activation, the aria-live region contains the sentence from
  `buildSentence` within 500 ms of `see:result` firing.
- AC-HM-10: While inference is in progress, the Describe button has
  `disabled` attribute and `aria-busy="true"`.
- AC-HM-11: When Speak results is on, `kit/speak speak()` is called exactly
  once per describe cycle.
- AC-HM-12: When Speak results is off, `kit/speak speak()` is NOT called.
- AC-HM-13: After inference, the Describe button is re-enabled regardless of
  whether the result was a success or error.

---

## 4. Speak Results Toggle

**REQ-HM-14** The page SHALL include a **"Speak results"** toggle (checkbox or
switch) that enables or disables audio output from `kit/speak`.

**REQ-HM-15** When the toggle changes, the system SHALL update `kit/speak`'s
`enabled` state immediately so that the next describe cycle reflects the
new setting.

**REQ-HM-16** The toggle state SHALL persist in `sessionStorage` only (not
`localStorage`); a fresh session resets to on.

**Acceptance criteria**

- AC-HM-14: Toggling "Speak results" off and triggering a describe cycle does
  not produce audio (verify via spy on `kit/speak speak`).
- AC-HM-15: Toggling "Speak results" on after it was off resumes audio on the
  next describe cycle.
- AC-HM-16: The toggle state is restored from `sessionStorage` on page reload
  within the same session.

---

## 5. Mode Badge

**REQ-HM-17** When the app is in basic mode, the system SHALL display a visible
badge reading exactly **"Basic mode: names 80 common objects and their side."**

**REQ-HM-18** When the app is in detail mode (Florence-2 active), the system
SHALL replace the badge with **"Detail mode (WebGPU)"**.

**REQ-HM-19** The badge SHALL be a live region (`aria-live="polite"`) so mode
switches are announced to screen readers without interrupting other speech.

**Acceptance criteria**

- AC-HM-17: On load (before any detail model opt-in), the badge text is exactly
  "Basic mode: names 80 common objects and their side."
- AC-HM-18: After the detail model has loaded and the user has pressed Describe,
  `kit/see` dispatches `see:result` with mode `detail` and a `description`;
  after that event the badge text is exactly "Detail mode (WebGPU)". The event
  comes from the real `kit/see` path (REQ-HM-45), not from a test-made event.
- AC-HM-19: The badge element has `aria-live="polite"`.

---

## 6. Detail Mode Opt-in

**REQ-HM-20** When `gpuReady` is `true`, the system SHALL show an optional
**"Detail (223 MB)"** button below the mode badge.

**REQ-HM-21** When the user clicks "Detail (223 MB)", the system SHALL call
`kit/see loadDetail()` and show a progress indicator with percentage and
phase text sourced from `kit:progress` events.

**REQ-HM-22** When the detail model finishes loading, the system SHALL hide the
"Detail (223 MB)" button and update the mode badge (REQ-HM-18). (Wiring, see
REQ-HM-45: the app switches on the first `see:result` with mode `detail`, which
`kit/see` sends for the first Describe after the load; until then the badge
stays at basic mode.)

**REQ-HM-23** When `gpuReady` is `false`, the **"Detail (223 MB)"** button SHALL
NOT be rendered.

**Acceptance criteria**

- AC-HM-20: When `gpuReady` is `true`, the DOM contains a button with accessible
  label "Detail (223 MB)".
- AC-HM-21: When `gpuReady` is `false`, no such button is present in the DOM.
- AC-HM-22: Clicking "Detail (223 MB)" calls `kit/see loadDetail()` once.
- AC-HM-23: During detail model loading a progress indicator is visible with a
  non-empty phase string. The `kit:progress` block name is `see:detail`
  (the same name in `kit/see/detail.js`, `main.js` and the specs; the earlier
  spelling `see-detail` is gone).
- AC-HM-24: After detail model load, the "Detail (223 MB)" button is removed
  from the DOM.

---

## 7. Network Counter Panel

**REQ-HM-24** The page SHALL display a persistent network counter panel showing:
- total request count since page load,
- total bytes since page load,
- bytes broken down by origin,
- the label **"Since load: 0 requests"** when request count is zero.

**REQ-HM-25** The counter panel SHALL update in real time by polling
`kit/net getTotals()` or reacting to a counter-change event no less than
once per second.

**REQ-HM-26** The counter panel SHALL always be visible (not collapsible in the
default view) so privacy can be audited at a glance.

**Acceptance criteria**

- AC-HM-25: On a warm cache with no network activity, the panel shows "Since
  load: 0 requests".
- AC-HM-26: When a model fetch occurs, the panel updates within 1 s to reflect
  the new byte count and origin.
- AC-HM-27: The panel is present in the DOM at all times; it is not hidden by
  any CSS class or attribute during normal operation.

---

## 8. Error States

**REQ-HM-27** When camera access is denied, the system SHALL display an error
message in the aria-live region, speak the error via `kit/speak`, return to
phase `ready` with the Describe button enabled, not `aria-busy` and focused,
so that the user can retry without reloading the page. This applies equally
to the no-camera, model-failed and frames-failing errors and to a cycle
timeout (REQ-HM-28, REQ-HM-29, REQ-HM-37, REQ-HM-40).

**REQ-HM-28** When no camera is detected (device has no camera), the system SHALL
display a distinct message from permission-denied, announce it, and speak it.

**REQ-HM-29** When the basic model fails to load, the system SHALL display an
error message, announce it via the aria-live region, speak it, and return to
phase `ready` as described in REQ-HM-27 (the Describe button is not
disabled).

**REQ-HM-30** Each error state SHALL produce exactly one aria-live announcement
and exactly one `kit/speak speak()` call. Retrying a failed state SHALL NOT
produce a second announcement unless the user explicitly retries.

**Acceptance criteria**

- AC-HM-28: Camera-denied error text is present in the aria-live region and
  `kit/speak speak()` is called exactly once.
- AC-HM-29: No-camera error text is distinct from permission-denied text.
- AC-HM-30: Model-load failure text is present in the aria-live region and
  `kit/speak speak()` is called exactly once.
- AC-HM-31: Exactly one announcement is produced per error event regardless of
  how many times the error handler fires.
- AC-HM-32: After any error (camera-denied, no-camera, model-failed,
  frames-failing) or a cycle timeout, `phase` is `ready`, the Describe button
  does not have the `disabled` attribute, is not `aria-busy="true"`, and is
  `document.activeElement`. Pressing Describe again starts a new cycle
  without a page reload.
  Covered by `tests/haunted-mirror-errors.test.js`.

---

## 9. Safety Text

**REQ-HM-31** The safety text **"Not a mobility aid. Do not use it to identify
medication or cross streets."** SHALL be visible on the page at all times,
regardless of mode, error state, or model loading state.

**REQ-HM-32** The safety text SHALL NOT be removable, hideable, or overridden by
any user action or dynamic state change.

**Acceptance criteria**

- AC-HM-33: The safety text is present in the DOM in every application state
  (loading, ready, error, detail mode).
- AC-HM-34: No CSS class, attribute, or JavaScript mutation hides or removes the
  safety text element during test-driven state transitions.

---

## 10. Accessibility Baseline

**REQ-HM-33** All interactive controls SHALL have accessible names either via
visible label text, `aria-label`, or `aria-labelledby`.

**REQ-HM-34** The colour contrast of all text SHALL meet WCAG 2.1 AA (4.5:1 for
normal text, 3:1 for large text).

**REQ-HM-35** The page SHALL be operable by keyboard alone: Tab order covers all
controls, Enter/Space activates buttons and toggles.

**Acceptance criteria**

- AC-HM-35: An axe-core accessibility audit on the loaded page reports zero
  critical or serious violations.
- AC-HM-36: All interactive elements have a computed accessible name (verified
  via accessibility tree snapshot).
- AC-HM-37: Navigating by Tab alone reaches: Describe button, Speak results
  toggle, Detail button (when visible), network counter panel.

---

## 11. Describe Cycle Robustness

Added after the browser check of 2026-12-01
(`docs/browser-check-haunted-mirror-2026-12-01.md`, findings F2, F3, F7, F8,
F9; Kiro runs 45, 46 and 48). These items extend sections 3 and 8; existing
numbers are unchanged.

**REQ-HM-36** While the vision model is downloading for the first time, the
system SHALL say "Loading the vision model. The first time takes up to a
minute." once at the start, and SHALL then say "Still loading." at most once
every 10 s until the model is ready, so that the user is never without a
message for more than 10 s.

**REQ-HM-37** The system SHALL start the 10 s describe-cycle timeout only when
the model is ready. When a cycle exceeds the timeout, the system SHALL
announce the timeout message once and return to phase `ready` as described in
REQ-HM-27. The first wait after the first model load has a longer limit
(REQ-HM-44).

**REQ-HM-38** When a describe cycle ends (result, nothing recognised, error or
timeout), the system SHALL place the focus on the Describe button.

**REQ-HM-39** When a describe cycle completes and nothing is recognised, the
system SHALL announce and speak "I do not see anything I know. Try pointing
the camera somewhere else."

**REQ-HM-40** When `kit/see` has 5 failing frames in a row, it SHALL stop the
loop with back-off (no immediate retry) and dispatch a `see:error` event.
When the app receives `see:error`, it SHALL announce the frames-failing error
once and return to phase `ready` as described in REQ-HM-27.

**Acceptance criteria**

- AC-HM-38: During the first model download, the aria-live region receives
  "Loading the vision model. The first time takes up to a minute." once.
  Covered by `tests/haunted-mirror-main.test.js`.
- AC-HM-39: While the model is still downloading, "Still loading." is
  announced, and two such announcements are at least 10 s apart (fake
  timers). No gap between messages exceeds 10 s.
  Covered by `tests/haunted-mirror-main.test.js`.
- AC-HM-40: With a model download longer than 10 s, no timeout message is
  announced during the download; the 10 s timeout starts at the moment the
  model becomes ready.
  Covered by `tests/haunted-mirror-main.test.js`.
- AC-HM-41: When no result arrives within 10 s after the model is ready, the
  timeout message is announced exactly once and spoken exactly once, and the
  state of AC-HM-32 holds. (Not in the first wait after the first model load:
  there the limit is 30 s, AC-HM-51.)
  Covered by `tests/haunted-mirror-main.test.js`.
- AC-HM-42: After every cycle end (result, nothing recognised, error,
  timeout), `document.activeElement` is the Describe button, which is enabled
  and not `aria-busy`.
  Covered by `tests/haunted-mirror-main.test.js`.
- AC-HM-43: When `see:result` carries zero detections, the aria-live region
  contains "I do not see anything I know. Try pointing the camera somewhere
  else." and `speak()` is called once with the same text (Speak results on).
  Covered by `tests/haunted-mirror-main.test.js`.
- AC-HM-44: After 5 consecutive failing frames, `kit/see` stops the loop,
  waits with back-off before any further attempt, and dispatches `see:error`
  once. A successful frame resets the failure count.
  Covered by `tests/see-backoff.test.js`.
- AC-HM-45: When `see:error` fires, the app announces the frames-failing
  message once, speaks it once, and the state of AC-HM-32 holds.
  Covered by `tests/haunted-mirror-main.test.js`.

---

## 12. Offline Use

Added after the browser check of 2026-12-01
(`docs/browser-check-haunted-mirror-2026-12-01.md`, finding F10). Measured in
Chrome: the app never registers a service worker, there is no
`shell-manifest.json`, and with the network off the app page does not load at
all (`ERR_INTERNET_DISCONNECTED`). The README says the apps work offline after
the first load, so this section makes that true. Existing numbers are
unchanged.

**REQ-HM-41** After one complete visit with the network on, the app SHALL load
and start with the network off: the page, its own scripts and styles, every
kit module it imports, the self-hosted transformers.js copy and the ONNX WASM
files. The models are not part of this shell; transformers.js keeps them in
the browser cache (REQ-HM-43).

**REQ-HM-42** The app SHALL have its own service worker, `apps/haunted-mirror/sw.js`,
that re-uses the kit worker in `kit/offline/` (the kit logic is not copied),
and a `shell-manifest.json` next to it with a `version` and the list
`shellUrls` of every file the app needs to start offline. A worker file in
`kit/offline/` would only control `/kit/offline/`, and a plain static host
cannot send `Service-Worker-Allowed`, so the worker lives in the app folder.
`main.js` SHALL register it with `registerOfflineSafely` (the wrapper of
`registerOffline` in `kit/offline/register.js`, shared by both apps) only after the page has started, and at the time
REQ-HM-44 sets (after the first result, or after an idle delay). Registration SHALL
NOT delay the first Describe, and a missing `serviceWorker` or a failed
registration SHALL NOT change anything else in the app.

**REQ-HM-43** When `navigator.onLine` is false at the time a model is loaded,
the app SHALL configure the transformers.js environment as offline
(`configureModelEnv(env, { offline: true })` from `kit/net/model-env.js`)
before the load, for the basic model and for the Detail model, so that the
app does not wait for Hugging Face. The flag is read again at every model
load.

**Acceptance criteria**

- AC-HM-46: Every path in `apps/haunted-mirror/shell-manifest.json` exists in
  the repository (files made by `npm run vendor` are checked against the
  vendor script), and the manifest covers the full static import graph of
  `main.js`, `index.html` and `styles.css`.
  Covered by `tests/offline-apps.test.js`.
- AC-HM-47: `apps/haunted-mirror/sw.js` imports the kit worker. `main.js`
  calls `registerOffline` (through `registerOfflineSafely`) with `swUrl: './sw.js'` and the manifest version,
  after `createApp()` has finished, and without awaiting it in the Describe
  path (when it is called: AC-HM-52). A registration that rejects or throws, and a browser without
  `serviceWorker`, leave start-up unchanged.
  Covered by `tests/offline-apps.test.js`.
- AC-HM-48: The kit worker resolves relative `shellUrls` against the worker's
  own location, precaches them, and answers a shell URL from the cache after
  the worker was restarted without a new install.
  Covered by `tests/offline-apps.test.js`.
- AC-HM-49: `main.js` applies `configureModelEnv` with
  `offline: !navigator.onLine` in the one function that loads transformers.js,
  which both the basic and the Detail path use.
  Covered by `tests/offline-apps.test.js` (source check).
- AC-HM-50 (team step, Chrome): after one online visit, with the network off
  the page reloads, the worker shows "activated and is running", Describe
  works with the cached model, and the panel shows "Since load: 0 requests".

**REQ-HM-47** (browser finding F14) A visitor who already has an older version
of Haunted Mirror SHALL get the current version at the latest on the next page
load after the files on the server changed, without mixing files of two
versions in one load, and the app SHALL still work offline as in REQ-HM-41.
The mechanism is in the kit worker and is specified in spectrekit-core
**REQ-41** (AC-56 – AC-64, design §3.12); the app's own logic does not change.
The only change in this app is that `OFFLINE_VERSION` and the manifest
`version` are raised together by one ("6" → "7"), so this change reaches the
browsers that run the fixed worker.

- AC-HM-57: `OFFLINE_VERSION` and `version` in `shell-manifest.json` are equal
  and at least "7". Covered by `tests/offline-apps.test.js` and
  `tests/offline-update.test.js`. The update behaviour itself is covered by
  the tests of spectrekit-core REQ-41.

---

## 13. First Visit

Added after the re-check of 2026-12-01 21:31–21:36
(`docs/browser-check-haunted-mirror-2026-12-01.md`, finding F12). Measured in
Chrome on a first visit with a fresh profile, 1 of 3 runs: "Loading the
vision model…" for about 13 s, then at about 20 s "Nothing came back from the
camera. Please press Describe to try again."; the second press gave the right
sentence. Likely cause (not proven): the model load and the offline worker's
download of the shell files (about 42 MB) ran at the same time, and the first
frame after the model was ready took longer than the 10 s cycle limit. A
first visit is the case a jury sees. Existing numbers are unchanged.

**REQ-HM-44** On a first visit the app SHALL not report the camera error
("Nothing came back from the camera…") before 30 s have passed since the
vision model finished loading. This longer limit applies only to the first
wait for a result after the model has finished loading for the first time;
every later cycle keeps the 10 s limit (REQ-HM-37). During the longer limit
the app SHALL say "Still loading." every 10 s, so the user is never without a
message for more than 10 s. The offline worker (REQ-HM-42) SHALL be
registered only after the first result of a cycle (the first sentence, or the
"nothing recognised" message), or after the page has been idle for 30 s with
no cycle running. While a cycle runs the idle timer is stopped; after a cycle
that ends without a result it starts again. A failed or missing registration
SHALL NOT change anything else in the app.

**Acceptance criteria**

- AC-HM-51: With a camera whose model load has just finished and no frame
  arriving: at 10 s and at 20 s the app says "Still loading." (shown and
  spoken) and does not show the camera error; at 30 s it shows and speaks the
  camera error once, and Describe is enabled and focused. A frame before 30 s
  gives the normal sentence. In the second cycle, and in a retry after the
  30 s timeout, the camera error comes at 10 s. A camera that never announces a
  model download keeps the 10 s limit.
  Covered by `tests/haunted-mirror-main.test.js`.
- AC-HM-52: The worker is not registered before the first result and is
  registered once after it; a cycle that ends in an error does not register
  and starts the idle timer again; with no cycle the worker is registered
  after 30 s; a registration that throws or rejects leaves the cycle result
  unchanged.
  Covered by `tests/haunted-mirror-main.test.js` and
  `tests/offline-deferred.test.js`.

---

## 14. Detail Describe

Added after the code review of 2026-12-01: the Detail button loaded Florence-2
but nothing ever called it. `kit/see` only dispatched basic results and
`describeDetail()` had no caller, so no detail sentence and no mode switch could
happen. Existing numbers are unchanged. Not yet seen in a real browser.

**REQ-HM-45** When the detail model is loaded (`kit/see isDetailLoaded()`), a
Describe press SHALL be answered by `kit/see describeDetail()` on the current
camera frame instead of waiting for the basic loop: the sentence from
Florence-2 is shown, and spoken once when Speak results is on. `kit/see` takes
the frame itself (the app never reads pixels, design §9) and, on success,
dispatches `see:result` with `mode: 'detail'` and a `description`; that event
switches the badge and removes the Detail button (REQ-HM-18, REQ-HM-22).
Before the model is loaded, and when `gpuReady` is false, a press runs basic
mode exactly as before.

**REQ-HM-46** While Florence-2 runs, the system SHALL say and show "Still
describing." every 10 s, so the user is never without a message for more than
10 s. When Florence-2 fails, or has not answered after 60 s, the cycle
SHALL continue in basic mode (the sentence of `buildSentence`, or the basic
loop result) with no error announcement and without switching the mode; the
failure is logged to the console only (design §6). The basic 10 s / 30 s
limits (REQ-HM-37, REQ-HM-44) are unchanged.

**Acceptance criteria**

- AC-HM-53: With the Florence-2 classes stubbed and everything else real
  (`main.js`, `kit/see`, `kit/see/detail.js`, `createFlorenceLoader`), a press
  after the Detail load shows and speaks the stub's sentence once, the badge
  reads "Detail mode (WebGPU)" and the Detail button is gone. The camera
  frame reaches Florence-2 as a RawImage made from the preview video inside
  the kit. Covered by `tests/haunted-mirror-detail.test.js` and
  `tests/haunted-mirror-safety.test.js`.
- AC-HM-54: When Florence-2 throws, the cycle gives the basic sentence, the
  badge stays at basic mode, the Detail button stays and the failure is
  logged. Covered by `tests/haunted-mirror-detail.test.js`.
- AC-HM-55: While Florence-2 is slow the app says "Still describing." at 10 s
  intervals (fake timers); the sentence is spoken once when it arrives; after 60 s
  the cycle continues in basic mode. Covered by
  `tests/haunted-mirror-detail.test.js`.
- AC-HM-56: A press before the detail model has loaded, and any press without
  WebGPU, never calls Florence-2. A late detail `see:result` does not end a
  basic wait. Covered by `tests/haunted-mirror-detail.test.js` and
  `tests/haunted-mirror-main.test.js`.

---

## 15. The Look of the Landing Page

Added 2 Dec 2026. Visual only. Today the app uses the browser's default look
(white page, system buttons). The landing page (`index.html`, spec
landing-page) has a night look in two variants, "a" (Trick, spooky, default) and
"b" (Treat, friendly), chosen by the visitor on the landing page and stored in
`localStorage` under `spectrekit-look`. The app SHALL look like part of the same
kit. Existing numbers are unchanged. The shared module is landing-page
**REQ-LP-20**; the value rule is **REQ-LP-21**.

**REQ-HM-48 (look)** `styles.css` SHALL give the page the look of the landing
page, and nothing else changes in the page:

1. Custom properties on `body` for look "a" and a block `body[data-look="b"]` for
   look "b", with the same values as `index.html` for `--bg`, `--ink`, `--muted`,
   `--accent`, `--focus`, `--card`, `--edge`, `--title-font`, `--title-glow`,
   `--title-spacing` and `--card-radius`. No scene property, no scene picture, no
   image, no web font, no URL. The favicon stays the only picture.
2. Night only: `color-scheme: dark`, no `prefers-color-scheme` rule, no light
   variant. Page background `--bg`, text `--ink`, explanatory text and notes
   `--muted`. The heading uses `--title-font`, `--title-spacing` and
   `--title-glow`. Buttons, the mode badge and the counter panel use the card
   style of the landing page: `--card` background, 2 px `--edge` border,
   `--card-radius`.
3. Colours are written only as custom properties, system colours or `rgb()`. The
   one hex colour is `#000` for `#preview`, which stays black-backed.
4. Every text colour SHALL be `--ink` or `--muted`, and each of them SHALL have at
   least 7:1 contrast against `--bg` and against `--card`, in both looks, computed
   from the custom property values. Disabled controls SHALL NOT be dimmed with
   `opacity`; they use a dashed border and `--muted`, so the text keeps 7:1.
5. A visible focus ring of at least 3 px, solid, in `--focus`, SHALL be set with
   `:focus-visible` on every button, on the checkbox and on the counter panel. No
   rule removes an outline.
6. Describe and Detail (every `button`) SHALL be at least 3rem high with text of at
   least 1.25rem.
7. Under `forced-colors: active` the page SHALL use system colours (`Canvas`,
   `CanvasText`, `ButtonText`, `ButtonFace`, `GrayText`, `Highlight`), SHALL keep
   every border, and SHALL set the focus ring to `Highlight`. No hex colour inside
   that block.
8. No new animation and no transition: no `animation`, no `transition`, no
   `@keyframes` in `styles.css`. Under `prefers-reduced-motion: reduce` nothing
   moves, as before.
9. `index.html` is not changed: ids, DOM order, `aria-*` attributes, live regions,
   `tabindex="0"` of the counter panel and the Tab order stay exactly as they
   are. The safety text stays the first element after the heading, and bold. No
   rule hides it.

**REQ-HM-49 (stored look, applied once)** The app SHALL read the stored look once
at load and set it on `<body>`:

1. `main.js` imports `applyLook` from `../../kit/look/look.js` and calls it once,
   as the first statement of the browser bootstrap (the block that runs only when
   `window` exists). The call has no argument, is not awaited and cannot throw.
   Missing, junk or blocked storage gives look "a" (REQ-LP-20). The app does not
   show the switch and never writes the key. Apart from this import, this call and
   the constant of point 3, `main.js` and every other app and kit file stay as they
   are.
2. `../../kit/look/look.js` is in `shell-manifest.json` (`shellUrls`), because it
   is part of the static import graph of `main.js` (REQ-HM-41, AC-HM-46).
3. `OFFLINE_VERSION` in `main.js` and `version` in `shell-manifest.json` are
   raised together by one ("7" → "8"), so that the update check of spectrekit-core
   REQ-41 brings the new look to returning visitors (REQ-HM-47).

Known limit: the call sits in `main.js`, which runs after its imports are loaded.
A visitor with a stored look "b" can see look "a" for a moment on a page load
before `data-look="b"` is set. An inline script in the page would avoid that, but
it would change `index.html`, which this change keeps as it is. A mirror of the
landing page is not claimed until it has been seen in a browser.

**Acceptance criteria**

- AC-HM-58: `styles.css` declares the properties of REQ-HM-48 point 1 on `body`
  and on `body[data-look="b"]`, every value equals the one in `index.html` for the
  same look, and no scene property is present. No `url(`, no `@import`, no
  `@font-face`, no `http(s)`. Covered by `tests/look.test.js`.
- AC-HM-59: For both looks, `--ink` and `--muted` have at least 7:1 against `--bg`
  and `--card`; every `color:` declaration outside the forced-colors block is
  `var(--ink)` or `var(--muted)`; no `opacity` is set on a disabled control.
  Covered by `tests/look.test.js`.
- AC-HM-60: `styles.css` has `:focus-visible` rules with `outline: 3px solid
  var(--focus)` (or larger) for `button`, `input[type="checkbox"]` and
  `#counter-panel`; no rule has `outline: none` or `outline: 0`. Covered by
  `tests/look.test.js`.
- AC-HM-61: The rule for `button` has `min-height` of at least 3rem and
  `font-size` of at least 1.25rem; no rule for `#describe-btn` or `#detail-btn`
  lowers either value; `#preview` keeps `background: #000`. Covered by
  `tests/look.test.js`.
- AC-HM-62: A `@media (forced-colors: active)` block exists, uses system colours,
  has no hex colour, sets `Highlight` for the focus rings and does not turn
  borders off. `color-scheme: dark` is set and `prefers-color-scheme` is not
  used. Covered by `tests/look.test.js`.
- AC-HM-63: `styles.css` has no `animation`, `transition` or `@keyframes`; the
  only hex colour is `#000` and only in the `#preview` rule. Covered by
  `tests/look.test.js`.
- AC-HM-64: `main.js` imports `applyLook`, and calls it once, first in the browser
  bootstrap and before `createDeferredRegistration`; the bootstrap still has no
  `await`; `look.js` is in the manifest; `OFFLINE_VERSION` equals the manifest
  `version` and is at least "8"; `index.html` has no `data-look`, no look switch
  and no new `<script>`. The existing tests `tests/haunted-mirror-dom.test.js`,
  `tests/haunted-mirror-a11y.test.js`, `tests/haunted-mirror-safety.test.js` and
  `tests/offline-apps.test.js` pass without any change. Covered by
  `tests/look.test.js` and those files.
- AC-HM-65 (team step, Chrome): axe-core reports 0 violations in look "a" and in
  look "b" (set the key on the landing page, then open the app) at 1280×720 and at
  360×640; screenshots of both looks and both sizes are kept; a stored "b" shows
  look "b" after a reload (and how long the first frame shows look "a", REQ-HM-49);
  forced colours and `prefers-reduced-motion: reduce` are looked at once. Not
  claimed until a person has done it.

---

## Correctness Properties (for fast-check)

| # | Property | fast-check strategy |
|---|---|---|
| P-HM-1 | Every error state (camera-denied, no-camera, model-failed, frames-failing) produces exactly one aria-live announcement | `fc.constantFrom('camera-denied','no-camera','model-failed')` applied to the error handler |
| P-HM-2 | Every error state calls `kit/speak speak()` exactly once | same |
| P-HM-3 | The Describe button is never enabled while `aria-busy="true"` on the same element | arbitrary activation sequence |
| P-HM-4 | The safety text element is always in the DOM regardless of state transitions | `fc.array(fc.constantFrom('load','describe','error','detail'))` applied as state sequence |
| P-HM-5 | The network counter's displayed request count equals `getTotals().requestCount` after any sequence of model loads | `fc.nat({max:50})` simulated requests |
