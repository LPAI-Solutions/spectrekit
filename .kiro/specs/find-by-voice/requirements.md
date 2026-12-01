# find-by-voice — Requirements

EARS notation is used throughout.
Acceptance criteria are numbered **AC-FV-N** and referenced in tasks.md.
This spec builds on `spectrekit-core`; kit modules are reused by name and
their requirements (REQ-1 – REQ-37) are not repeated here.

---

## 1. Page Structure and Entry Point

**REQ-FV-1** When the page loads, the system SHALL render a single-page UI with
one primary action button labelled **"Find"**.

**REQ-FV-2** When the page loads, the system SHALL display explanatory text
above the camera viewport describing both the microphone and camera
permission flows: what will be requested, why, and what happens if
permission is denied.

**REQ-FV-3** The system SHALL make the **"Find"** button the default focus
target on page load so that pressing Enter activates it without any pointer
interaction.

**REQ-FV-4** When the **"Find"** button is focused, pressing **Enter** SHALL
trigger a listen cycle identical to clicking the button.

**REQ-FV-5** When the **"Find"** button is focused, pressing **Space** SHALL
also trigger a listen cycle.

**REQ-FV-6** The page SHALL display the safety text **"Not a mobility aid. Do
not use it to identify medication or cross streets."** at all times,
regardless of mode, error state, or model loading state.

**REQ-FV-7** The safety text SHALL NOT be removable, hideable, or overridden by
any user action or dynamic state change.

**Acceptance criteria**

- AC-FV-1: On page load, `document.activeElement` is the Find button.
- AC-FV-2: Pressing Enter while Find is focused fires one listen cycle.
- AC-FV-3: Pressing Space while Find is focused fires one listen cycle.
- AC-FV-4: The camera and microphone permission explanation text is present in
  the DOM before any `getUserMedia` call is made.
- AC-FV-5: The page contains exactly one `<h1>` and the Find button is a
  native `<button>` element.
- AC-FV-6: The safety text is present in the DOM in every application state
  (loading, listening, searching, found, error).
- AC-FV-7: No CSS class, attribute, or JavaScript mutation hides or removes the
  safety text element during test-driven state transitions.

---

## 2. Camera and Microphone Initialisation

**REQ-FV-8** When the user first activates the Find button, the system SHALL
request camera access via `kit/see` with `facingMode: { ideal: 'environment' }`.

**REQ-FV-9** When camera access is granted, the system SHALL start a live video
preview in a `<video>` element that is visible but does not begin inference
until a target class has been identified.

**REQ-FV-10** When the user first activates the Find button, the system SHALL
request microphone access via `kit/hear`.

**REQ-FV-11** The system SHALL never store or transmit video frames (enforced by
`kit/see`; the app must not add any secondary frame capture path).

**REQ-FV-12** The system SHALL never store or transmit audio recordings. Audio
buffers are released immediately after transcription by `kit/hear`.

**Acceptance criteria**

- AC-FV-8: `getUserMedia` for video is called with
  `{ video: { facingMode: { ideal: 'environment' } } }`.
- AC-FV-9: `getUserMedia` for audio is called when the Find button is first
  activated, not at page load.
- AC-FV-10: After both permissions are granted, a `<video>` element with
  `autoplay` and `playsinline` is visible.
- AC-FV-11: No canvas `toDataURL`, `captureStream`, or `drawImage` call
  persists a frame outside the inference path in `kit/see`.

---

## 3. Voice Input and Class Matching

**REQ-FV-13** When the Find button is activated and the microphone is ready, the
system SHALL request a single short transcription from `kit/hear` (a one-shot
listen call, not a continuous recording loop). The app SHALL speak a prompt
"Say what you are looking for" before recording begins, inviting a short
phrase because single words are harder for speech recognition than short
sentences (Moonshine tiny measured at 29.5% word error rate on a laptop
microphone with a non-native English speaker, 2026-11-30).

**REQ-FV-14** When a transcript is received, the system SHALL strip filler words
("find", "my", "the", "a", "where", "is", "are", "look", "for", "show",
"me") and attempt to match the remainder against the fixed list of 80 COCO
class names (from `kit/config.js`).

**REQ-FV-15** The matcher SHALL accept plurals by stripping a trailing "s" from
the query before matching. The matcher SHALL apply a fixed alias table to map
common alternative names to their COCO class before scoring; the alias table
SHALL include at minimum: `mug` → `cup`, `phone` → `cell phone`, `mobile` →
`cell phone`, `couch` → `sofa`, `telly` → `tv`, `television` → `tv`,
`tv monitor` → `tv`. Class labels are the raw detector labels (see
REQ-FV-27), so the alias target is always the detector's spelling: `couch`
is an alias of the class `sofa`. The VOC-style classes `motorbike`,
`aeroplane`, `pottedplant`, `diningtable` and `tvmonitor` have aliases
`motorcycle`; `airplane`, `plane`; `plant`, `potted plant`; `table`,
`dining table`; `tv`, `television`, `monitor`.

**REQ-FV-16** The matcher SHALL tolerate mis-heard words by scoring candidates
using edit distance or phonetic similarity (not exact string match), because
the speech model has a 29.5% word error rate (team measurement, 2026-11-30).
The matcher returns the COCO class name with the highest score above a
configurable minimum threshold.

**REQ-FV-17** When the best match score is ambiguous (the top two candidates are
within a configurable tolerance of each other), the system SHALL ask back
once, by voice and in the aria-live region: "Did you mean [class name]?"
with yes/no by voice or by pressing Y/N.

**REQ-FV-18** When no candidate scores above the minimum threshold after alias
and filler expansion, the system SHALL speak and display: "I do not know
that one." and return to the ready state.

**REQ-FV-19** No text in the app, in the UI, or in spoken output SHALL promise
accurate dictation. The UI hint text SHALL state that short phrases work
better than single words.

**Acceptance criteria**

- AC-FV-12: The app speaks "Say what you are looking for" before recording
  starts.
- AC-FV-13: Given the transcript "find my cup", the matcher returns `'cup'`.
- AC-FV-14: Given the transcript "mug", the matcher returns `'cup'` via the
  alias table.
- AC-FV-15: Given the transcript "find my cups", the matcher returns `'cup'`
  via plural stripping.
- AC-FV-16: Given a transcript with no recognisable class word or alias, the
  system speaks "I do not know that one."
- AC-FV-17: When the top two candidates are within tolerance, the confirmation
  prompt is spoken exactly once.
- AC-FV-18: The UI hint text does not contain the word "accurately" or promise
  free dictation.
- AC-FV-45: `matchClass('couch').cls === 'sofa'`, and every class the matcher
  returns is one of the 80 raw labels of the detector.

---

## 4. Search Loop

**REQ-FV-20** When a target class has been identified, the system SHALL start the
camera inference loop via `kit/see` basic mode and search for that class at
a rate of at most 2 frames per second (configurable, default 2 fps, minimum
interval 500 ms). The rate limit is enforced in the app, not expected from
`kit/see`.

**REQ-FV-21** When a detection whose `label` matches the target class appears in
a result frame, the system SHALL immediately speak the direction message
("Cup, to your left.", "Cup, in front of you.", or "Cup, to your right.")
and stop the inference loop.

**REQ-FV-22** After the initial find announcement, the system SHALL resume
watching and report the direction only when the side changes, at most once
every 2 seconds, so that the user is not overwhelmed with continuous
updates. If the object leaves the frame, the system SHALL continue
searching silently.

**REQ-FV-23** When the target class has not been seen for a configurable time
limit (default 60 seconds), the system SHALL stop the inference loop and
speak and display: "I could not see it yet. Try turning slowly." Then return
to the ready state.

**REQ-FV-24** The user SHALL be able to cancel the search at any time by pressing
**Escape** or by voice command ("stop", "cancel", "quit"). Cancellation
stops the inference loop and microphone, and returns the app to the ready
state without speaking an error.

**REQ-FV-25** Direction comes only from where the bounding box lies in the
picture, using `kit/see/side.js` thresholds (0.4 / 0.6). The spec records
explicitly: **this is not a depth or distance measurement.** No distance in
metres is ever reported. No navigation guidance is implied.

**REQ-FV-26** Size estimation for proximity feedback (optional "close" / "far"
qualifier) MAY use the fraction of the frame the bounding box covers (box
area as a fraction of frame area). If used, the display SHALL accompany this
qualifier with the note **"'Close' means the object is large in the picture,
not that a distance has been measured."** The spec records explicitly: this
is not a depth or distance measurement.

**Acceptance criteria**

- AC-FV-19: The inference loop fires at most 2 frames per second.
- AC-FV-20: When a matching detection appears, the spoken message is
  `'<ClassName>, to your left.'`, `'<ClassName>, in front of you.'`, or
  `'<ClassName>, to your right.'` for the respective side.
- AC-FV-21: The spoken class name uses the human-readable spoken name from the
  shared spoken-names table (see REQ-FV-30), not the raw label string.
- AC-FV-22: After the initial announcement, a repeated direction is spoken at
  most once every 2 seconds and only on a side change.
- AC-FV-23: After 60 seconds with no matching detection, the system speaks "I
  could not see it yet. Try turning slowly."
- AC-FV-24: Pressing Escape stops the search loop and returns the button to
  its enabled, non-searching state.
- AC-FV-25: Saying "stop" stops the search loop identically to pressing Escape.

---

## 5. Spoken Names Table (Kit Requirement)

**REQ-FV-27** The system SHALL NOT speak raw D-FINE label strings when they differ
from natural English. The raw D-FINE labels for the following six COCO
classes use VOC-style spellings (confirmed from the model's `config.json`,
2026-11-30): `motorbike`, `aeroplane`, `sofa`, `pottedplant`, `diningtable`,
`tvmonitor`. Without a spoken-names table, `kit/see/sentence.js` would say
"A diningtable" or "A tvmonitor", which is not acceptable.

**REQ-FV-28** A shared spoken-names table SHALL be added to the kit (the design
names this as a change to `kit/see/sentence.js` or a new
`kit/see/spoken-names.js`). Both Haunted Mirror and Find by Voice SHALL use
this table. This is a kit change; no kit task is added in this spec.

**REQ-FV-29** The spoken-names table SHALL map at minimum:
- `motorbike` → `"motorbike"` (acceptable spoken form; no change needed)
- `aeroplane` → `"aeroplane"` (acceptable spoken form; no change needed)
- `sofa` → `"sofa"` (acceptable as spoken; alias `couch` acceptable too)
- `pottedplant` → `"potted plant"`
- `diningtable` → `"dining table"`
- `tvmonitor` → `"TV"`

All other COCO class names pass through unchanged. The table is the
authoritative source; neither app contains its own inline mapping.

**REQ-FV-30** When building the direction message in Find by Voice, the system
SHALL look up each matched label in the spoken-names table before passing
it to `kit/speak`. The raw label is used only for matching against
detection results; the spoken name is used in all user-facing output.

**Acceptance criteria**

- AC-FV-26: When the matched target is `'pottedplant'`, the spoken message
  contains `"potted plant"`, not `"pottedplant"`.
- AC-FV-27: When the matched target is `'tvmonitor'`, the spoken message
  contains `"TV"`, not `"tvmonitor"`.
- AC-FV-28: When the matched target is `'diningtable'`, the spoken message
  contains `"dining table"`, not `"diningtable"`.
- AC-FV-29: For all COCO class names not in the VOC-style list, the spoken
  name is identical to the raw label.

---

## 6. Network Counter and Privacy

**REQ-FV-31** The page SHALL display a persistent network counter panel showing
total request count, total bytes, and bytes by origin, identical in
behaviour to the Haunted Mirror counter panel.

**REQ-FV-32** After the first model load, the network counter SHALL show 0
requests. The app SHALL work fully offline.

**REQ-FV-33** No camera frame and no audio recording is ever stored or sent.
The network counter stays at 0 after model caching. No third-party URL
appears in `apps/find-by-voice/`.

**Acceptance criteria**

- AC-FV-30: On a warm cache with no network activity, the counter panel shows
  "Since load: 0 requests".
- AC-FV-31: After N simulated model fetches, the displayed request count
  equals `kit/net getTotals().requestCount`.
- AC-FV-32: No `<img src>`, `<script src>`, or `<link href>` in `index.html`
  points to a third-party origin.

---

## 7. Speak Results Toggle

**REQ-FV-34** The page SHALL include a **"Speak results"** toggle (checkbox or
switch) that enables or disables audio output from `kit/speak`.

**REQ-FV-35** When the toggle is off, the system SHALL still write all messages
into the aria-live region so screen-reader users receive output.

**REQ-FV-36** The toggle state SHALL persist in `sessionStorage` only (not
`localStorage`); a fresh session resets to on.

**Acceptance criteria**

- AC-FV-33: When "Speak results" is off, `kit/speak speak()` is not called
  but the aria-live region is still updated.
- AC-FV-34: Toggling "Speak results" on after it was off resumes audio on the
  next direction announcement.
- AC-FV-35: The toggle state is restored from `sessionStorage` on page reload
  within the same session.

---

## 8. Accessibility Baseline

**REQ-FV-37** All interactive controls SHALL have accessible names either via
visible label text, `aria-label`, or `aria-labelledby`.

**REQ-FV-38** Every spoken message SHALL also be written into an
`aria-live="assertive"` region so screen readers announce it immediately.
No information is conveyed by colour or sound alone.

**REQ-FV-39** The page SHALL be fully operable by keyboard alone: Tab order
covers all controls; Enter/Space activates buttons and toggles; Escape
cancels the search.

**REQ-FV-40** The app SHALL be tested against NVDA on Windows and VoiceOver on
macOS and iOS as described in `docs/screen-reader-test-path.md`.

**Acceptance criteria**

- AC-FV-36: An axe-core accessibility audit on the loaded page reports zero
  critical or serious violations.
- AC-FV-37: All interactive elements have a computed accessible name.
- AC-FV-38: Navigating by Tab alone reaches: Find button, Speak results
  toggle, network counter panel.
- AC-FV-39: Every spoken output message also appears in the
  `aria-live="assertive"` region.

---

## 9. Error States

**REQ-FV-41** When camera access is denied, the system SHALL display and speak an
error message and keep the Find button disabled until the page is reloaded.

**REQ-FV-42** When microphone access is denied, the system SHALL display and
speak a distinct error message and keep the Find button disabled.

**REQ-FV-43** When the basic model fails to load, the system SHALL display and
speak an error message and disable the Find button.

**REQ-FV-44** Each error state SHALL produce exactly one aria-live announcement
and exactly one `kit/speak speak()` call. A guard prevents duplicate
announcements if the same error fires more than once.

**Acceptance criteria**

- AC-FV-40: Camera-denied error text is present in the aria-live region and
  `kit/speak speak()` is called exactly once.
- AC-FV-41: Microphone-denied error text is distinct from camera-denied text.
- AC-FV-42: Model-load failure text is in the aria-live region and
  `kit/speak speak()` is called exactly once.
- AC-FV-43: Exactly one announcement is produced per error event regardless of
  how many times the error handler fires.
- AC-FV-44: After any error, the Find button has the `disabled` attribute.

---

## 10. Long Input

**REQ-FV-45** The matcher SHALL consider only short input. When a transcript
has more than 6 words after the FILLER_WORDS are dropped, the matcher SHALL
NOT match any class and SHALL return the distinct result `{ tooLong: true }`
(not `null`). Reason: free text gave false matches in the team measurement
with moonshine-tiny (single words, 1 Dec 2026), for example "can" in a long
sentence matched "car" at 0.67. When the app receives `{ tooLong: true }`, it
SHALL speak and display "Please say only the name of the object, for
example: cup." and return to the ready state. This is not the "I do not
know that one." message of REQ-FV-18.

**Acceptance criteria**

- AC-FV-46: Given "There is a small lamp on the table near the bed.", the
  matcher returns `{ tooLong: true }` and not `bed`.
- AC-FV-47: Given "find my cup" and "where is my phone", the matcher still
  returns `cup` and `cell phone`. Filler words do not count towards the
  limit of 6; 6 words match, 7 are too long.
- AC-FV-48: When the matcher returns `{ tooLong: true }`, the app speaks and
  displays "Please say only the name of the object, for example: cup." and
  not "I do not know that one." (tested with the app, task 4 or later).

---

## 11. Offline Use

Added after the browser check of Haunted Mirror of 2026-12-01
(`docs/browser-check-haunted-mirror-2026-12-01.md`, finding F10), which applies
to this app in the same way: REQ-FV-32 says the app SHALL work fully offline,
but the app has no service worker and no `shell-manifest.json`. Existing
numbers are unchanged.

**REQ-FV-46** After one complete visit with the network on, the app SHALL load
and start with the network off: the page, its own scripts and styles, every
kit module it imports (including `kit/hear/`), the self-hosted transformers.js
copy and the ONNX WASM files. The models are not part of this shell;
transformers.js keeps them in the browser cache (REQ-FV-48).

**REQ-FV-47** The app SHALL have its own service worker, `apps/find-by-voice/sw.js`,
that re-uses the kit worker in `kit/offline/` (the kit logic is not copied),
and a `shell-manifest.json` next to it with a `version` and the list
`shellUrls` of every file the app needs to start offline. The worker lives in
the app folder because a worker under `kit/offline/` only controls
`/kit/offline/` and a plain static host cannot send `Service-Worker-Allowed`.
`main.js` SHALL register it with `registerOffline` from
`kit/offline/register.js` only after the page has started, and at the time
REQ-FV-49 sets (after the first finished cycle, or after an idle delay). Registration SHALL
NOT delay the first Find, and a missing `serviceWorker` or a failed
registration SHALL NOT change anything else in the app.

**REQ-FV-48** When `navigator.onLine` is false at the time a model is loaded
(vision or speech), the app SHALL configure the transformers.js environment as
offline (`configureModelEnv(env, { offline: true })` from
`kit/net/model-env.js`) before the load, so that the app does not wait for
Hugging Face. The flag is read again at every model load, not only the first.

**Acceptance criteria**

- AC-FV-49: Every path in `apps/find-by-voice/shell-manifest.json` exists in
  the repository (files made by `npm run vendor` are checked against the
  vendor script), and the manifest covers the full static import graph of
  `main.js`, `index.html` and `styles.css`.
  Covered by `tests/offline-apps.test.js`.
- AC-FV-50: `apps/find-by-voice/sw.js` imports the kit worker. `main.js`
  calls `registerOffline` with `swUrl: './sw.js'` and the manifest version,
  after `createApp()` has finished, and without awaiting it in the Find path.
  (When it is called: AC-FV-55.) A registration that rejects or throws, and a browser without
  `serviceWorker`, leave start-up unchanged.
  Covered by `tests/offline-apps.test.js`.
- AC-FV-51: The kit worker resolves relative `shellUrls` against the worker's
  own location, precaches them, and answers a shell URL from the cache after
  the worker was restarted without a new install (same test as AC-HM-48).
  Covered by `tests/offline-apps.test.js`.
- AC-FV-52: `main.js` applies `configureModelEnv` with
  `offline: !navigator.onLine` on every call of the function that loads
  transformers.js (not only the first), which the camera and the microphone
  path both use.
  Covered by `tests/offline-apps.test.js` (source check).
- AC-FV-53 (team step, Chrome): after one online visit, with the network off
  the page reloads, the worker shows "activated and is running", Find works
  with the cached models, and the panel shows "Since load: 0 requests".

---

## 12. First Visit

Added after finding F12 of the Haunted Mirror browser check
(`docs/browser-check-haunted-mirror-2026-12-01.md`, 21:31–21:36), which applies
to this app in the same way: on a first visit the model load and the offline
worker's download (about 42 MB) run at the same time, and the first frame
after the model is ready is slow. Find by Voice has no 10 s camera error: its
search timeout is 60 s (REQ-FV-23) and starts only when the camera and model
are ready, so no limit needs to grow here. What applies is the rule that the
user is never without a message, and the worker download. Existing numbers are
unchanged.

**REQ-FV-49** After the vision model has finished loading for the first time,
and until the first frame has been read, the search status message SHALL be
"Still loading." (every 10 s) and not "Still looking.". Later searches say
"Still looking." from the start. The search timeout of REQ-FV-23 is not
shortened. The offline worker (REQ-FV-47) SHALL be registered only after the
first finished cycle (the first find, or any cycle that ends with a message
and not with an error or a stop), or after the page has been idle for 30 s
with no cycle running. While a cycle runs the idle timer is stopped; after a
cycle that ends in an error or a stop it starts again. A failed or missing
registration SHALL NOT change anything else in the app.

**Acceptance criteria**

- AC-FV-54: With a vision model that has just been loaded and no frame read
  yet, the 10 s status message of a search is "Still loading."; after the first
  `see:result` it is "Still looking."; in a later search it is "Still looking."
  from the start; without a model download it is always "Still looking.". The
  search timeout stays 60 s.
  Covered by `tests/find-by-voice-main.test.js`.
- AC-FV-55: The worker is not registered before the first finished cycle and
  is registered once after it (first find, "I do not know that one.", too long,
  declined or search timeout); an error or a stop does not register and starts
  the idle timer again; with no cycle the worker is registered after 30 s; a
  registration that throws or rejects leaves the cycle unchanged.
  Covered by `tests/find-by-voice-main.test.js` and
  `tests/offline-deferred.test.js`.

---

## Correctness Properties (for fast-check)

These are pure-function properties testable with `node --test` and fast-check
without a browser.

| # | Property | fast-check strategy |
|---|---|---|
| P-FV-1 | Every COCO class name and every alias maps to its canonical class after matcher processing | `fc.constantFrom(...cocoClasses, ...Object.keys(ALIASES))` |
| P-FV-2 | Matching ignores case: `matchClass('Cup')` and `matchClass('cup')` return the same result | `fc.constantFrom(...cocoClasses).map(s => s.toUpperCase())` |
| P-FV-3 | Matching ignores surrounding filler words: wrapping any class name in filler words still matches | `fc.constantFrom('find my', 'the', 'where is', 'show me', 'look for')` as prefix, any class as core |
| P-FV-4 | Plural stripping: a class name with a trailing "s" appended still matches the class | `fc.constantFrom(...cocoClasses).map(s => s + 's')` |
| P-FV-5 | A transcript containing no COCO class word and no alias never maps to a class (returns null) | `fc.string().filter(s => noClassOrAlias(s))` |
| P-FV-6 | The direction message for a matched target depends only on the target's spoken name and the box side; the same inputs always produce the same output | `fc.constantFrom('left','center','right')` × `fc.constantFrom(...cocoClasses)` |
| P-FV-7 | The guiding-sound pan value sign matches the side: pan < 0 for 'left', ≈ 0 for 'center', > 0 for 'right' | `fc.constantFrom('left','center','right')` × `fc.float({min:0, max:1})` as cx |
| P-FV-8 | The guiding-sound beat interval decreases (or stays equal) as the box gets more central and larger | `fc.tuple(fc.float({min:0,max:1}), fc.float({min:0,max:1}))` for cx and coverage, monotonicity check |
| P-FV-9 | When nothing is in view (no detection), the guiding-sound function returns null/no-parameters | constant |
