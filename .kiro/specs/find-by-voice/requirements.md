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
before recording begins (text set by REQ-FV-50, replaced on 2 Dec 2026; the
microphone opens only after the prompt has ended, REQ-FV-64), inviting a short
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

- AC-FV-12: The app speaks the prompt (text: REQ-FV-50) before recording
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
and stop the inference loop. **Team note, 4 Dec 2026 (outside Kiro, with our AI assistant):** not at
the first picture any more; the side must be the same in two processed
pictures in a row, with a small margin at the borders of the middle third.

**REQ-FV-22** After the initial find announcement, the system SHALL resume
watching and report the direction only when the side changes, at most once
every 2 seconds, so that the user is not overwhelmed with continuous
updates. If the object leaves the frame, the system SHALL continue
searching silently. **Team note, 4 Dec 2026 (outside Kiro, with our AI assistant):** a direction that still waits
in the speech queue is replaced by a newer one; while an old direction is
waiting or playing, the new side does not wait for the 2 seconds.

**REQ-FV-23** When the target class has not been seen for a configurable time
limit (default 60 seconds), the system SHALL stop the inference loop and
speak and display: "I could not see it yet. Try turning slowly." Then return
to the ready state.

**REQ-FV-24** The user SHALL be able to cancel the search at any time by pressing
**Escape** or by voice command ("stop", "cancel", "quit"). Cancellation
stops the inference loop and microphone, and returns the app to the ready
state without speaking an error.

**REQ-FV-25** Direction comes only from where the bounding box lies in the
picture, using `kit/see/side.js` thresholds (1/3 and 2/3; 0.4 / 0.6 until the team change of 4 Dec 2026,
see REQ-6 of the kit spec). The spec records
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
example: cup." and return to the ready state. (Text changed on 1 Dec 2026 by
REQ-FV-51.) This is not the "I do not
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
`main.js` SHALL register it with `registerOfflineSafely` (the wrapper of
`registerOffline` in `kit/offline/register.js`, shared by both apps) only after the page has started, and at the time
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
  calls `registerOffline` (through `registerOfflineSafely`) with `swUrl: './sw.js'` and the manifest version,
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

## 13. Spoken Path for Blind Users

Decision of the account owner, 1 Dec 2026 21:39. Team measurement on 1 Dec
21:01 with moonshine-tiny on the target Mac: single object words alone were
heard as nothing in 10 of 20 cases and right in 6 of 20; a whole sentence had
1 error in 11 words. The target group is blind: typing is not the main path
and is not required anywhere. REQ-FV-13, AC-FV-12, REQ-FV-45 and AC-FV-48
keep their numbers; where their message texts differ, this section decides.
Existing numbers are unchanged.

**REQ-FV-50** The spoken start prompt, and the same text in the result region,
SHALL be "What are you looking for? Say it in a short sentence, like: find my,
and then the thing." (Replaced on 2 Dec 2026 by REQ-FV-64, point 5: the earlier
text "Say what you are looking for, in a short sentence, for example: find my
cup." was longer, and its example was itself a valid command, so a recording of
the app's own voice made the app look for a cup.)

**REQ-FV-51** The too-long message (REQ-FV-45) SHALL be "Please say it in a
short sentence, for example: find my cup." It SHALL NOT ask for a single word.

**REQ-FV-52** When the heard text is empty, or `matchClass` returns `null`,
the app SHALL, without a key press, say and show "I did not catch that. Say it
again, like: find my, and then the thing." (text replaced on 2 Dec 2026 by
REQ-FV-64, point 5) and listen again, under the
same rules as the first listen: it waits until speaking has really finished
(REQ-FV-64), and the
cancel words work. A Find cycle SHALL listen at most twice. Only when the
second listen also gives empty text or `null` SHALL the app say "I do not know
that one." and end the cycle with Find enabled and focused. An ambiguous
result keeps the "Did you mean ...?" question; a too-long result ends the
cycle with the message of REQ-FV-51.

**REQ-FV-53** The page SHALL offer the 80 objects as a list that a
screen-reader user can operate without typing: a listbox labelled "Or choose
what to look for", one Tab stop directly after Find, with one option per class,
named by the spoken names of `kit/see/spoken-names.js` (through the app's
names, no table of its own) and sorted alphabetically. Arrow Up/Down, Home and
End move; Enter, Space or the screen reader's activate gesture (a click)
chooses. Choosing an entry starts the same search as a spoken match and does
not open the microphone. While a cycle runs the list is `aria-disabled` and a
choice does nothing. The safety text stays visible.

**REQ-FV-54** The matcher SHALL give the right class, or an ambiguous result
that asks "Did you mean ...?", never a confidently wrong class, for the real
transcripts of the team's sentence measurement of 1 Dec 2026 21:42 (20 short
sentences, same speaker and Mac, 13 of 20 right before this requirement):

| Transcript | Said | Result |
|---|---|---|
| "Where's the coach?" | where is the couch | sofa |
| "Where is my cell for?" | where is my cell phone | cell phone |
| "Where is the bordered plan?" | where is the potted plant | pottedplant (before: aeroplane 0.85) |
| "Fint and I." | find the knife | no wrong class (null is fine: the app asks again) |

"Where are my sisters?" (scissors), "Fight my two brush," (toothbrush),
"Find "Sustit" chair." (chair), "What is the dinging table?" (diningtable),
"I find my laptop" (laptop) and "Fight my umbrella." (umbrella) stay right;
"hello" and "about" still match nothing.

**Acceptance criteria**

- AC-FV-56: The prompt is exactly the text of REQ-FV-50, spoken and in the
  result region. Covered by `tests/find-by-voice-main.test.js`.
- AC-FV-57: `MESSAGES.tooLong` is exactly the text of REQ-FV-51 and contains no
  request for a single word; with a too-long result the app says it after one
  listen. Covered by `tests/find-by-voice-main.test.js`.
- AC-FV-58: Empty transcript then "find my cup": the retry message is spoken,
  there are two listens and one key press, and the search for cup starts.
  `null` then a match: same. Empty twice, and `null` twice: "I do not know that
  one.", Find enabled, not aria-busy, focused. A cancel word during the second
  listen cancels without an error. The second listen waits until speaking has
  finished. Covered by `tests/find-by-voice-main.test.js`.
- AC-FV-59 (property): for any sequence of cycles whose transcripts are empty,
  unknown or valid, a cycle listens once when the first transcript is valid and
  twice otherwise, never more than twice, and ends with Find enabled and
  focused. Covered by `tests/find-by-voice-main.test.js`.
- AC-FV-60: The list has 80 options with unique spoken names, sorted
  alphabetically, covering the 80 classes; "potted plant", "dining table" and
  "TV" appear, the raw VOC spellings do not. Covered by
  `tests/find-by-voice-main.test.js`.
- AC-FV-61: Choosing an entry (click, or Arrow keys and Enter) starts the
  search for that class with `micInit` 0 and no `listenOnce` call; a choice
  while a cycle runs does nothing; Escape cancels such a search; a camera error
  is announced once. Covered by `tests/find-by-voice-main.test.js`.
- AC-FV-62: In `index.html` the list is a `ul` with `role="listbox"`,
  `tabindex="0"`, a name from `aria-labelledby`, and sits between Find and
  Guiding sound in the Tab order in every phase. Covered by
  `tests/find-by-voice-a11y.test.js` (expected Tab order updated:
  Find, object list, Guiding sound, Speak results, counter panel).
- AC-FV-63: Every row of the table in REQ-FV-54, the six already-right
  transcripts, "hello" and "about" give the stated result; the 80 spoken names
  give their own class alone and in a request; every word of `COMMON_WORDS`
  matches nothing alone or in a request. Covered by
  `tests/find-by-voice-matcher-transcripts.test.js`.
- AC-FV-64 (team step, browser): NVDA and VoiceOver reach the list with Tab,
  read its name and the active option, move with the arrow keys, and start the
  search with Enter or the activate gesture; the retry is heard on the target
  Mac with moonshine-tiny.

---

## 14. Lights Out

Added 2 Dec 2026. An optional mode in which the screen goes black while the
app searches, so the object is found by the spoken directions and the guiding
sound alone. The message of the feature is: the app never needed the screen.
Wording in the UI: **"Lights Out: search with the screen off"**. The page, the
spec and the code comments describe what the app does (the screen is off, the
app still works) and nothing else; they never present the mode as a way to
imagine or imitate another person's experience. Existing numbers are unchanged.

**REQ-FV-55** The page SHALL have a button **"Lights Out"** directly next to
**"Find"**. It SHALL be a native `<button>`, reachable by Tab, with a visible
focus ring. When the system is ready and the user activates it (click, Enter or
Space), the system SHALL start a search exactly like Find (REQ-FV-13 to
REQ-FV-24, including the listen, retry, confirmation and cancel rules), with
the screen dark. While a cycle runs, Lights Out is disabled like Find.

**REQ-FV-56** Dark SHALL mean a full-viewport black layer above the page
(`#lights-out-layer`). The layer is visual only: it SHALL have
`aria-hidden="true"`, SHALL take no focus (no `tabindex`, no interactive
content), and SHALL contain nothing and wrap nothing. Every element underneath
(result region, buttons, object list, toggles, safety text, counter panel)
SHALL stay in the accessibility tree, SHALL NOT get `aria-hidden` or `inert`
because of the layer, and SHALL keep working with a screen reader. The layer
SHALL NOT hide the safety text from assistive technology.

**REQ-FV-57** When Lights Out is activated, the system SHALL speak and show the
sentence **"Lights out. Listen for the sound and the directions. Press Escape
to stop."** and SHALL show the layer only after that sentence has been spoken
(through the wait of REQ-FV-64: until the speech has really ended, plus 300
ms; no fixed limit of 4 s). The Lights Out search needs
speech and the guiding sound: the screen comes back when the guiding sound
reports the centred object (REQ-FV-59). So when "Speak results" or "Guiding
sound" is off, Lights Out SHALL turn both on for this search only, SHALL say
**"Speech and guiding sound are on for this search."** before the sentence
above, and SHALL restore the user's settings when the cycle ends (REQ-FV-58).
The checkboxes and `sessionStorage` are not changed by this override. If the
user changes a checkbox during the search, that choice is the setting that is
restored.

**REQ-FV-58** The layer SHALL be removed ("the screen comes back") at the
first of these events, and SHALL NOT be shown again by any of them:

1. the target is centred, that is, the guiding sound reports it and the app has
   said "Right in front of you.";
2. the search ends without finding it (REQ-FV-23 timeout); the same applies to
   every other end of the cycle with a message ("I do not know that one.", too
   long, declined);
3. the user presses **Escape**. Escape keeps its meaning of REQ-FV-24 (cancel
   the search) and ends Lights Out with the same single press. The voice
   words of REQ-FV-24 do the same;
4. the user activates any button (REQ-FV-62 adds Stop, which also cancels);
5. an error message is shown (REQ-FV-41 to REQ-FV-44).

Events 1 and 4 remove the layer only; the search goes on with the screen on.
Events 2, 3 and 5 end the cycle. The user's settings (REQ-FV-57) are restored
when the cycle ends, not when the layer is removed.

**REQ-FV-59** When the screen comes back after a centred target (event 1 of
REQ-FV-58), the system SHALL say and show **"Lights on."** after the existing
final message "Right in front of you.". The other events do not add a message.

**REQ-FV-60** Lights Out SHALL NOT store anything, SHALL NOT add a network
request and SHALL NOT add a third-party URL. It works offline: the new module
`lights-out.js` is part of the shell (`shell-manifest.json` lists it and
`version` is raised, REQ-FV-47).

**REQ-FV-61** With `prefers-reduced-motion: reduce` the layer SHALL appear and
disappear without a fade. Otherwise the fade SHALL take at most 300 ms.

**REQ-FV-62** The page SHALL have a native `<button>` **"Stop"** next to
Lights Out. It is enabled while a cycle is listening, confirming or searching,
disabled otherwise, and cancels the cycle exactly like Escape (REQ-FV-24).
Reason: Escape does not exist on a touch screen with a screen reader, and
property P-FV-LO-3 names the Stop control.

**Acceptance criteria**

- AC-FV-65: In `index.html` Lights Out and Stop are `<button type="button">`
  elements right after Find, with the names "Lights Out" and "Stop"; the visible
  text "Lights Out: search with the screen off" is the description of the
  Lights Out button (`aria-describedby`); Tab order: Find, Lights Out, object
  list, Guiding sound, Speak results, counter panel (Stop is a Tab stop while a
  cycle runs). Styles give buttons a `:focus-visible` outline. Covered by
  `tests/find-by-voice-lights-out.test.js` and
  `tests/find-by-voice-a11y.test.js`.
- AC-FV-66: Activating Lights Out (Enter, Space or click) on the real path of
  `main.js` speaks "Lights out. Listen for the sound and the directions. Press
  Escape to stop." and only after that shows the layer, then asks "What are you
  looking for? ..." like Find; the Find path is unchanged when Lights Out is
  not used. Covered by `tests/find-by-voice-lights-out.test.js`.
- AC-FV-67: The layer is in `index.html` with `aria-hidden="true"`, without
  `tabindex`, with no children, and is never an ancestor of another element;
  showing and hiding it changes only `data-on`; `styles.css` makes it fixed,
  full-viewport and black, and does not hide `#safety-text`. Covered by
  `tests/find-by-voice-lights-out.test.js`.
- AC-FV-68: Each ending event of REQ-FV-58 removes the layer, driven through
  `main.js` with the real search loop, the real guiding-sound player (fake
  AudioContext) and the real keyboard and button bindings: centred, timeout,
  Escape (one press ends the search and the layer), a button, an error. After
  an ending event no other event shows it again. Covered by
  `tests/find-by-voice-lights-out.test.js`.
- AC-FV-69: After a centred target the spoken order is "Right in front of
  you.", then "Lights on."; no other ending says "Lights on.". Covered by
  `tests/find-by-voice-lights-out.test.js`.
- AC-FV-70: With Speak results off, with Guiding sound off, and with both off,
  Lights Out says "Speech and guiding sound are on for this search.", speaks the
  sentence, and the search has speech and sound; afterwards `state`, the
  checkboxes, `sessionStorage` and `speak.setEnabled` are back to the user's
  values. With both on nothing is overridden and the note is not spoken. A
  checkbox changed during the search is the value restored. Covered by
  `tests/find-by-voice-lights-out.test.js`.
- AC-FV-71: `styles.css` has no `transition` longer than 300 ms for the layer
  and sets `transition: none` for it under `prefers-reduced-motion: reduce`.
  Covered by `tests/find-by-voice-lights-out.test.js`.
- AC-FV-72: `lights-out.js` is in `shell-manifest.json`; `OFFLINE_VERSION` and
  `version` are equal and raised; no URL appears in the new text and code; no
  app file presents the mode as imitating another person's experience (the
  test looks for the words "simulat" and "pretend" in the app files). Covered by
  `tests/offline-apps.test.js` and `tests/find-by-voice-lights-out.test.js`.
- AC-FV-73 (team step, browser): with NVDA and VoiceOver, the result region is
  read while the layer is shown, Tab reaches Stop, Escape and Stop bring the
  screen back, and the black layer does not hide the safety text from the
  screen reader; the fade looks right and is absent with reduced motion.

---

## 15. Guiding Sound: When the Target Counts as Centred

Added 2 Dec 2026 after a team check in a real browser: with a cup held in front
of a MacBook camera, Lights Out never reached "Right in front of you." or
"Lights on.". The first thresholds were `distanceFromCentre < 0.1` (box centre
within ±5 % of the picture width) and a box area of at least 0.25 of the
picture. Team calculation (not a measurement of every device): a laptop camera
(720p, about 60° wide) sees a picture about 1.15·d wide and 0.65·d high at
distance d, so a cup (box about 9 × 11 cm, about 100 cm²) covers
100 / (0.75·d²) of the picture: about 0.08 at 40 cm, 0.05 at 50 cm, 0.04 at
60 cm. 0.25 is reached only at about 23 cm, so the cup had to almost touch the
camera and be exactly centred. This section changes the two numbers of the
"centred" flag of `paramsFor` (design §7). Existing numbers are unchanged;
REQ-FV-57 to REQ-FV-59 and the spoken "close" / "far" size cue of REQ-FV-26
(box area ≥ 0.25 and < 0.05) are not changed by it.

**REQ-FV-63** The guiding sound SHALL count the target as centred when the
horizontal distance of the box centre from the picture centre, in the measure
`distanceFromCentre = |cx − 0.5| · 2` (0 at the centre, 1 at an edge), is
less than 0.2 (the box centre lies within ±10 % of the picture width around
the centre), and the box covers at least 0.06 of the picture (box area as a
fraction of picture area; on a laptop camera a cup at about 47 cm or closer,
by the calculation above). Only then does the player play the final tone
and does the app say "Right in front of you." (and, in Lights Out, "Lights
on."). "Larger in the picture" is not a distance measurement: the app does not
measure or report distance. The beat rate (position weight, the size at which
the beat is fastest, interval range 150 – 1000 ms; design §7) is not changed
by this requirement.

**Acceptance criteria**

- AC-FV-74: `paramsFor(box, facingMode).centred` is true exactly when
  `distanceFromCentre < 0.2` and area ≥ 0.06, for both cameras. Examples on
  both sides of each boundary: box centre 0.59 (centred) and 0.61 (not),
  0.41 (centred) and 0.39 (not), area 0.0601 (centred) and 0.0599 (not), and
  area exactly 0.06 (centred); a cup-sized box (area about 0.08) near the
  centre is centred, which the old thresholds did not allow. A box with
  distance and area that passed the old thresholds is still centred. The beat
  interval of every box is the same as before the change. Covered by
  `tests/find-by-voice-guidance.test.js`; the existing P-FV-7, P-FV-8, P-FV-9
  and Lights Out tests stay as they are.
- AC-FV-75 (team step, Chrome on the MacBook): a cup held about 40 – 45 cm in
  front of the camera and roughly in the middle of the picture reaches the
  final tone, "Right in front of you." and, in Lights Out, "Lights on."; a cup
  at the side of the picture, or far away, does not. Not claimed until a person
  has done it.

---

## 16. What the App Heard, and the Microphone Window

Added 2 Dec 2026 after the team listening test of 21:10: a tester heard "I did
not catch that" again and again, and nobody could tell whether the microphone
heard nothing, heard the wrong words, or heard the app's own voice, because the
heard text is never shown. Team measurement of 1 Dec: 10 of 20 single words
came back as empty text, so the team suspects that little or no audio reaches
the recogniser in a real browser. Existing numbers are unchanged. The number
REQ-FV-66 is used in section 18.

**REQ-FV-65** When a listen gives a transcript that matches no class (the cases
that lead to the retry of REQ-FV-52 or to "I do not know that one."), the
result region SHALL also show, as a second line, what was heard:

1. For a non-empty transcript the line is **"I heard: "** followed by the
   transcript, at most 80 characters; a longer transcript is cut at 80
   characters and **"…"** is added. For an empty transcript (or one of only
   white space) the line is **"I heard: nothing."**.
2. Only when the page address contains the switch `?diag=1` (read once from
   `location.search` when the app starts; nothing is stored), the line SHALL
   also end with two measured numbers of that listen: **" (S s of sound, level
   L %)"**. S is the length of the recorded audio in seconds with one decimal.
   L is the peak absolute sample value of the whole recording as a whole
   percent (0 – 100). They let a tester tell "no sound arrived" (0.0 s) from
   "too quiet" (low level) from "misheard" (sound and level fine, wrong
   words). `kit/hear` SHALL return the two numbers with the transcript, as
   `durationS` and `peakPct` next to `text`, computed from the samples it
   already has; no new audio processing. For an empty recording both are 0.
3. The line is shown only. It SHALL NOT be spoken (the spoken messages stay
   exactly as they are), SHALL NOT be stored anywhere (no `localStorage`, no
   `sessionStorage`, no IndexedDB, no cache), SHALL NOT be logged to the
   console and SHALL NOT be sent anywhere. It is cleared at the next Find, the
   next Lights Out start and a list choice. It also shows the latest listen
   only: a listen that matches a class (or is a cancel word) clears it.
4. The line lives in its own element **`#heard-line`**, directly after the
   result region and outside every `aria-live` element, so a screen reader
   does not read the long line on every update and a user can read it on
   purpose. The safety text and every existing id stay unchanged.
5. The transcript is inserted as text (`textContent`), never as HTML.

**REQ-FV-67** `kit/hear/mic-recorder.js` creates its `AudioContext` in
`start()`, which runs long after the user's click, and used to call `resume()`
only in `stop()`, after the recording. A context that the browser created
suspended then recorded silence. `start()` SHALL await `ctx.resume()` whenever
`ctx.state` is not `"running"`, before the buffer is cleared and recording
begins. A `resume()` that is refused, throws, or does not settle within 2 s
SHALL NOT stop the recording attempt (Chrome keeps the promise of a
`resume()` pending without a user gesture; `start()` must not hang). This
change is right whatever the cause of the empty transcripts is.

**Acceptance criteria**

- AC-FV-76: Without the switch, a transcript that matches no class gives "I
  heard: <text>" in `#heard-line` and an empty one gives "I heard: nothing.",
  both without numbers; the same on the retry and on the final "I do not know
  that one."; a transcript that matches, or is only a cancel word, leaves the
  line empty. Covered by `tests/find-by-voice-heard-line.test.js`.
- AC-FV-77: With `?diag=1` the same lines end with " (S s of sound, level L
  %)", with S and L from the listen; `?diag=10`, `?xdiag=1` and no switch give
  no numbers. An 85-character transcript is shown as its first 80 characters
  plus "…"; one of exactly 80 has no "…". Covered by
  `tests/find-by-voice-heard-line.test.js`.
- AC-FV-78: `kit/hear` `listenOnce` returns `durationS` and `peakPct` for a fake
  recording: 32000 samples at 16 kHz with peak 0.25 give 2.0 s and 25 %; an
  empty recording gives 0 and 0; a peak above 1 gives 100. Covered by
  `tests/hear-diagnostics.test.js`.
- AC-FV-79: The line is not spoken (the spoken messages of a cycle are equal
  with and without it), nothing is written to `sessionStorage`, there is no
  `console` call, and the line is cleared at the next Find, the next Lights Out
  start and a list choice. The new module and the new code in `ui.js` and
  `main.js` name no storage, no cache, no `console` and no network call.
  Covered by `tests/find-by-voice-heard-line.test.js`.
- AC-FV-80: In `index.html` `#heard-line` is directly after `#result-region`,
  is not inside an `aria-live` element and has no `aria-live` itself; every id
  that existed before is still there once; the safety text is unchanged; a
  transcript containing "<b>" appears literally and creates no element.
  Covered by `tests/find-by-voice-heard-line.test.js`.
- AC-FV-81: With a fake `AudioContext` that starts "suspended" and delivers
  samples only after `resume()`, the first listen returns those samples
  (before the change it returned none); `resume()` is not called when the
  context is already running; a rejected, throwing or never-settling
  `resume()` does not stop or hang `start()`. Covered by
  `tests/hear-diagnostics.test.js`.
- AC-FV-82: `heard-line.js` is in `shell-manifest.json`; `OFFLINE_VERSION` and
  `version` are equal and each one higher than before this section ("9" →
  "10"); no URL appears in the new text and code. Covered by
  `tests/offline-apps.test.js` and `tests/find-by-voice-heard-line.test.js`.
- AC-FV-83 (team step, Chrome on the MacBook): with `?diag=1` and a spoken
  sentence the line shows a duration near the length of the recording and a
  level above 0; with the microphone covered it shows "0.0 s" or a level near
  0. Not claimed until a person has done it.

---

## 17. The App Must Not Hear Its Own Voice

Added 2 Dec 2026 after the first team listening test with a real loudspeaker
(21:10). The person asked for a bottle or a book and the app "talked, but not
what it should". Cause: before listening, `main.js` waited for its own voice
for at most `SILENCE_MAX_MS = 4000` ms. That limit dates from run 62, when the
prompt was "Say what you are looking for". Since REQ-FV-50 the prompt takes
about 5 s with a normal voice and longer with a slow one. After 4 s the
microphone opened and recorded the end of the prompt ("... find my cup") from
the loudspeaker, so the app looked for a cup or ended with the wrong message.
With Lights Out it is worse: "Speech and guiding sound are on for this
search.", "Lights out. Listen for the sound and the directions. Press Escape
to stop." and the prompt are queued before the first listen. All earlier
browser checks used a stubbed, silent `speechSynthesis` whose utterances end
at once, so this was never seen. Existing numbers are unchanged; REQ-FV-65
(the "I heard" line) and REQ-FV-67 (the audio context resume) stay as they are.

**REQ-FV-64** The microphone SHALL open only after the app's own speech has
really finished:

1. The last queued utterance has fired its `end` (or `error`) event, and
   `speechSynthesis.speaking` is false, followed by a pause of 300 ms. The
   wait replaces the limit of "at most 4 s" in REQ-FV-52 and REQ-FV-57 and in
   the design.
2. Emergency limit, only for a browser that never fires the end event: it is
   computed from the text that is being spoken or queued, as 1500 ms plus 120
   ms per character (about 8 characters per second, so a slow voice is not cut
   off). It is never a fixed 4 s. When the limit is reached the app listens
   anyway (as before this change) and logs one console warning. After the
   limit there is no further pause.
3. This applies to every place that listens after the app has spoken: the
   first listen and the automatic retry (REQ-FV-52), the yes/no confirmation
   after "Did you mean ...?" (REQ-FV-17), the voice-cancel listens during the
   search after each spoken direction (REQ-FV-24), and the Lights Out start
   (REQ-FV-57: the layer is shown after the speech has ended). When "Speak
   results" is off, or the device has no local voice, nothing is spoken and
   nothing is waited for. Haunted Mirror does not listen and is not changed.
4. `kit/speak` SHALL offer `whenIdle()`, which resolves when the queue is empty
   and the current utterance has ended, so that the app does not poll, and
   `pendingChars()`, the number of characters still playing or queued, from
   which the app computes the limit of point 2. `kit/speak` SHALL keep a
   reference to the current utterance object until its end or error event
   (Chrome can garbage-collect an utterance and then never fire `onend`). The
   existing `kit/speak` API and tests are unchanged.
5. The prompt is shorter and contains no example that is itself a valid
   command, so that even a recorded echo matches no object. The prompt
   (REQ-FV-50) is "What are you looking for? Say it in a short sentence, like:
   find my, and then the thing." and the retry (REQ-FV-52) is "I did not catch
   that. Say it again, like: find my, and then the thing." Heard back as
   transcripts, neither matches a class with the real matcher. The too-long
   message (REQ-FV-51) ends the cycle without listening, so it keeps its
   example.

Known limit, not changed here: a listen that is already running when the app
starts to speak (a direction or "Still looking." during a voice-cancel listen)
still records that speech. REQ-FV-64 covers the start of a listen, not its
duration.

**Acceptance criteria**

- AC-FV-84: With a fake `speechSynthesis` whose utterances take 6000 ms on a
  fake clock, the first `listenOnce` of Find is not called before the end of
  the prompt plus 300 ms (not after 4000 ms, as before); the same for the
  automatic retry. Covered by `tests/find-by-voice-speech-wait.test.js`.
- AC-FV-85: The same for the yes/no listen after "Did you mean ...?" and for the
  voice-cancel listen after "Looking for cup." and after a spoken direction.
  Covered by `tests/find-by-voice-speech-wait.test.js`.
- AC-FV-86: With Lights Out and "Speak results" off (three queued messages, 5 s
  each), the layer is shown only after the sentence has ended plus 300 ms and
  the first listen follows the prompt by 300 ms (at 15 600 ms). Covered by
  `tests/find-by-voice-speech-wait.test.js`.
- AC-FV-87: With an utterance that never fires its end event, the app listens at
  `1500 + 120 × characters` ms, not before, and logs one warning. Covered by
  `tests/find-by-voice-speech-wait.test.js`.
- AC-FV-88: `kit/speak` `whenIdle()` resolves at once when idle, only after the
  last queued utterance (end or error event) and after
  `speechSynthesis.speaking` is false, and after `cancel()`; a late event of a
  cancelled utterance does not make it idle while a new one plays;
  `pendingChars()` counts the playing and queued text. The kit source holds the
  current utterance in a variable until its end event. Covered by
  `tests/speak-idle.test.js` and `tests/find-by-voice-speech-wait.test.js`.
- AC-FV-89: `MESSAGES.prompt` and `MESSAGES.retry` are exactly the texts of
  REQ-FV-64 point 5; fed to `matchClass` as transcripts (whole, and every tail
  from any word to the end), they give no class. Covered by
  `tests/find-by-voice-speech-wait.test.js`.
- AC-FV-90: `main.js` has no fixed silence limit and does not poll
  `isSpeaking`; every listen goes through the one wait; `speech-wait.js` is in
  `shell-manifest.json`; `OFFLINE_VERSION` and `version` are equal and raised
  ("10" → "11"); the new module has no URL; Haunted Mirror does not use the new
  code. Covered by `tests/find-by-voice-speech-wait.test.js` and
  `tests/offline-apps.test.js`.
- AC-FV-91 (team step, Chrome on the MacBook with the loudspeaker): after "What
  are you looking for?..." the "I heard" line (REQ-FV-65, `?diag=1`) shows what
  the person said and not the app's own prompt; the same after the retry, the
  confirmation and in Lights Out. Not claimed until a person has done it.

---

## 18. Bluetooth Headsets and the Open Microphone: Say It Honestly

Added 2 Dec 2026 after the team listening test and a code review. Facts, as
found: after the first Find, `kit/hear/mic-recorder.js` keeps the microphone
stream open until the page is closed (it is not closed after a listen or at the
end of a search). While a microphone is in use, Bluetooth headsets switch to a
mono headset mode, so the guiding sound (REQ-FV-63 and design §7) cannot come
from the side. The browser checks showed that Find works offline with "Since
load: 0 requests", so audio does not leave the device. This section changes
text only. Closing the microphone during the search is a known limit that is
not changed here. Existing numbers are unchanged; REQ-FV-64, REQ-FV-65 and
REQ-FV-67 stay as they are.

**REQ-FV-66** The system SHALL tell the user about both facts, on the page and
in the README, and SHALL NOT change any behaviour to do so:

1. `index.html` SHALL have a short note with `id="headset-note"` directly after
   the "Guiding sound" checkbox and its label (the next element after the
   `<label id="guidance-row">`, before `#guidance-note`), with exactly this text:
   **"Bluetooth headphones play in mono while the microphone is on. For the
   guiding sound from the side, use wired headphones or the built-in
   microphone."** It is a `<p>` of plain text, part of the normal reading
   order. It SHALL NOT be an `aria-live` element, SHALL NOT be inside one, SHALL
   NOT have a live-region role (`status`, `alert`, `log`), `aria-hidden`,
   `hidden` or a `tabindex`. It adds no Tab stop and changes no existing id.
2. The README, in the section "What it can and cannot do", SHALL have two new
   bullets with exactly this text:
   - "After the first Find, the microphone stays on until you close the page, so
     the app can hear "stop" during a search. The browser shows that it is on.
     Audio is processed on your device and not sent anywhere (checked: offline,
     the page counter shows 0 requests)."
   - "Bluetooth headphones switch to mono while the microphone is on, so the
     guiding sound cannot come from the side. Use wired headphones, or choose
     the built-in microphone as the input. Closing the microphone during the
     search is a known limit we have not changed yet."
3. `apps/find-by-voice/mic.js`, `kit/hear/` and the logic of `main.js` SHALL NOT
   change. The only change in `main.js` is the constant `OFFLINE_VERSION`,
   which is raised with the manifest `version` ("11" → "12", together), because
   `index.html` is in the shell (REQ-FV-47). Haunted Mirror, the rest of the
   kit and the landing page are not touched. No new URL, no storage, no
   network call, no new dependency.

**Acceptance criteria**

- AC-FV-92: In `index.html` there is exactly one `#headset-note`, a `<p>`, whose
  text is exactly the sentence of REQ-FV-66 point 1, and it is the next element
  sibling of the `<label>` that contains `#guidance-toggle`; `#guidance-note`
  follows it. Covered by `tests/find-by-voice-headset-note.test.js`.
- AC-FV-93: `#headset-note` has no `aria-live`, no live-region `role`, no
  `aria-hidden`, no `hidden`, no `tabindex`, and no ancestor with `aria-live`,
  `aria-hidden` or `hidden`; the set of interactive elements and the Tab order
  of every phase are as before; ids stay unique; the static accessibility
  checks of `tests/find-by-voice-a11y.test.js` and the DOM checks of
  `tests/find-by-voice-dom.test.js` stay green without changes. Covered by
  `tests/find-by-voice-headset-note.test.js` and those two files.
- AC-FV-94: `README.md` contains both bullets of REQ-FV-66 point 2, word for
  word, as list items of the section "What it can and cannot do". Covered by
  `tests/find-by-voice-headset-note.test.js`.
- AC-FV-95: `OFFLINE_VERSION` and the manifest `version` are equal and
  at least "12"; neither `mic.js`, `kit/hear/` nor `main.js` mentions the note
  or Bluetooth; no file of Haunted Mirror or of the landing page mentions
  `headset-note`; the new text has no URL. Covered by
  `tests/find-by-voice-headset-note.test.js` and `tests/offline-apps.test.js`.
- AC-FV-96 (team step, browser and headset): NVDA and VoiceOver read the note in
  order after "Guiding sound", and with a Bluetooth headset the team hears that
  the sound is mono while the microphone is on. Not claimed until a person has
  done it.

---

## 19. A Returning Visitor Gets the Current Version

Added 2 Dec 2026 after the team browser check of 19:40
(`docs/browser-check-haunted-mirror-2026-12-01.md`, finding F14): a profile
that had offline version 8 still ran version 8 after the files on the server
were updated to version 9. Existing numbers are unchanged.

**REQ-FV-68** A visitor who already has an older version of Find by Voice SHALL
get the current version at the latest on the next page load after the files on
the server changed, without mixing files of two versions in one load, and the
app SHALL still work offline as in REQ-FV-46 (the page counter shows "Since
load: 0 requests"). The mechanism is in the kit worker and is specified in
spectrekit-core **REQ-41** (AC-56 – AC-64, design §3.12); the app's own logic
does not change. The only change in this app is that `OFFLINE_VERSION` and the
manifest `version` are raised together by one ("12" → "13"). Opening the app
as `?diag=1` is a navigation and is checked like any other (AC-62).

- AC-FV-97: `OFFLINE_VERSION` and `version` in `shell-manifest.json` are equal
  and at least "13". Covered by `tests/offline-apps.test.js` and
  `tests/offline-update.test.js`. The update behaviour itself is covered by
  the tests of spectrekit-core REQ-41.

---

## 20. The Look of the Landing Page

Added 2 Dec 2026. Visual only. Today the app uses the browser's default look
(white page, system buttons, a blue focus ring). The landing page (`index.html`,
spec landing-page) has a night look in two variants, "a" (Trick, spooky, default)
and "b" (Treat, friendly), chosen by the visitor on the landing page and stored
in `localStorage` under `spectrekit-look`. The app SHALL look like part of the
same kit. Existing numbers are unchanged. The shared module is landing-page
**REQ-LP-20**; the value rule is **REQ-LP-21**.

**REQ-FV-69 (look)** `styles.css` SHALL give the page the look of the landing
page, and nothing else changes in the page:

1. Custom properties on `body` for look "a" and a block `body[data-look="b"]` for
   look "b", with the same values as `index.html` for `--bg`, `--ink`, `--muted`,
   `--accent`, `--focus`, `--card`, `--edge`, `--title-font`, `--title-glow`,
   `--title-spacing` and `--card-radius`. No scene property, no scene picture, no
   image, no web font, no URL. The favicon stays the only picture.
2. Night only: `color-scheme: dark`, no `prefers-color-scheme` rule, no light
   variant. Page background `--bg`, text `--ink`, explanatory text, hints and
   notes (including `#heard-line` and `#headset-note`) `--muted`. The heading
   uses `--title-font`, `--title-spacing` and `--title-glow`. Buttons, the mode
   badge, the object list and the counter panel use the card style of the landing
   page: `--card` background, 2 px `--edge` border, `--card-radius`. The chosen
   entry of the object list is `--bg` text on an `--accent` background.
3. Colours are written only as custom properties, system colours or `rgb()`. The
   hex colour `#000` stays in exactly two rules: `#preview` (black-backed) and
   `#lights-out-layer` (REQ-FV-56, unchanged).
4. Every text colour SHALL be `--ink` or `--muted` (and `--bg` on `--accent` for the
   chosen list entry). Each of them SHALL have at least 7:1 contrast against its
   background (`--bg` and `--card` for `--ink` and `--muted`, `--accent` for
   `--bg`), in both looks, computed from the custom property values. Disabled
   controls and the disabled object list SHALL NOT be dimmed with `opacity`; they
   use a dashed border and `--muted`, so the text keeps 7:1.
5. A visible focus ring of at least 3 px, solid, in `--focus`, SHALL be set on every
   button (`button:focus-visible`, `outline: 3px solid var(--focus)`), on the
   checkboxes, on the object list and on the counter panel. No rule removes an
   outline.
6. Find, Lights Out, Stop (every `button`) SHALL be at least 3rem high with text of
   at least 1.25rem.
7. Under `forced-colors: active` the page SHALL use system colours (`Canvas`,
   `CanvasText`, `ButtonText`, `ButtonFace`, `GrayText`, `Highlight`,
   `HighlightText`), SHALL keep every border, and SHALL set the focus rings to
   `Highlight`. No hex colour inside that block.
8. No new animation and no transition. The only transition in `styles.css` is the
   250 ms fade of the Lights Out layer (REQ-FV-56), with its
   `prefers-reduced-motion: reduce` rule, both exactly as they are. No new
   `@keyframes`.
9. `index.html` is not changed: ids, DOM order, `aria-*` attributes, the live
   regions, the Lights Out layer, the `tabindex="0"` of the object list and of
   the counter panel and the Tab order of every phase stay exactly as they are.
   The safety text stays the first element after the heading, and bold. The "I
   heard" line (REQ-FV-65) and the headset note (REQ-FV-66) keep their place
   and their text. No rule hides any of them.

**REQ-FV-70 (stored look, applied once)** The app SHALL read the stored look once
at load and set it on `<body>`:

1. `main.js` imports `applyLook` from `../../kit/look/look.js` and calls it once,
   as the first statement of the browser bootstrap (the block that runs only when
   `window` exists). The call has no argument, is not awaited and cannot throw.
   Missing, junk or blocked storage gives look "a" (REQ-LP-20). The app does not
   show the switch and never writes the key. Apart from this import, this call and
   the constant of point 3, `main.js` and every other app and kit file stay as they
   are.
2. `../../kit/look/look.js` is in `shell-manifest.json` (`shellUrls`), because it
   is part of the static import graph of `main.js` (REQ-FV-46, AC-FV-49).
3. `OFFLINE_VERSION` in `main.js` and `version` in `shell-manifest.json` are
   raised together by one ("13" → "14"), so that the update check of
   spectrekit-core REQ-41 brings the new look to returning visitors (REQ-FV-68).

Known limit: the call sits in `main.js`, which runs after its imports are loaded.
A visitor with a stored look "b" can see look "a" for a moment on a page load
before `data-look="b"` is set. An inline script in the page would avoid that, but
it would add a second `<script>` to `index.html`, which the page's DOM tests and
this change rule out. Under `forced-colors: active` the Lights Out layer and the
preview keep their existing rules; how the layer looks under forced colours is
not changed here.

**Acceptance criteria**

- AC-FV-98: `styles.css` declares the properties of REQ-FV-69 point 1 on `body`
  and on `body[data-look="b"]`, every value equals the one in `index.html` for the
  same look, and no scene property is present. No `url(`, no `@import`, no
  `@font-face`, no `http(s)`. Covered by `tests/look.test.js`.
- AC-FV-99: For both looks, `--ink` and `--muted` have at least 7:1 against `--bg`
  and `--card`, and `--bg` has at least 7:1 against `--accent`; every `color:`
  declaration outside the forced-colors block is `var(--ink)`, `var(--muted)` or
  `var(--bg)` (the last one only together with `background: var(--accent)`); no
  `opacity` is set on a disabled control or on the object list. Covered by
  `tests/look.test.js`.
- AC-FV-100: `styles.css` has `:focus-visible` (or `:focus`) rules with `outline:
  3px solid var(--focus)` (or larger) for `button`, `input[type="checkbox"]`,
  `#object-list` and `#counter-panel`; no rule has `outline: none` or `outline: 0`.
  Covered by `tests/look.test.js`.
- AC-FV-101: The rule for `button` has `min-height` of at least 3rem and
  `font-size` of at least 1.25rem; no rule for `#find-btn`, `#lights-out-btn` or
  `#stop-btn` lowers either value; `#preview` keeps `background: #000`. Covered
  by `tests/look.test.js`.
- AC-FV-102: A `@media (forced-colors: active)` block exists, uses system colours,
  has no hex colour, sets `Highlight` for the focus rings and does not turn
  borders off. `color-scheme: dark` is set and `prefers-color-scheme` is not
  used. Covered by `tests/look.test.js`.
- AC-FV-103: `styles.css` has no `animation` and no `@keyframes`; the only
  `transition` declarations are the two of the Lights Out layer, unchanged; the
  only hex colour is `#000` and only in the rules of `#preview` and
  `#lights-out-layer`. Covered by `tests/look.test.js` and
  `tests/find-by-voice-lights-out.test.js` (unchanged).
- AC-FV-104: `main.js` imports `applyLook`, and calls it once, first in the browser
  bootstrap and before `createDeferredRegistration`; the bootstrap still has no
  `await`, and no app file contains the string `localStorage` (the check of
  AC-FV-32 stays true: only the kit module reads it); `look.js`
  is in the manifest; `OFFLINE_VERSION` equals the manifest `version` and is at
  least "14"; `index.html` has no `data-look`, no look switch and exactly one
  `<script>`. The existing tests `tests/find-by-voice-dom.test.js`,
  `tests/find-by-voice-a11y.test.js`, `tests/find-by-voice-lights-out.test.js`,
  `tests/find-by-voice-headset-note.test.js`, `tests/find-by-voice-privacy.test.js`
  and `tests/offline-apps.test.js` pass without any change. Covered by
  `tests/look.test.js` and those files.
- AC-FV-105 (team step, Chrome): axe-core reports 0 violations in look "a" and in
  look "b" (set the key on the landing page, then open the app) at 1280×720 and at
  360×640; screenshots of both looks and both sizes are kept, including a search
  with Lights Out; a stored "b" shows look "b" after a reload (and how long the
  first frame shows look "a", REQ-FV-70); forced colours and
  `prefers-reduced-motion: reduce` are looked at once. Not claimed until a person
  has done it.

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
| P-FV-7 | The guiding-sound pan value sign matches the side: pan < 0 for 'left', between −1/3 and 1/3 for 'center' (middle third, team change of 4 Dec 2026; −0.2 to 0.2 before), > 0 for 'right' | `fc.constantFrom('left','center','right')` × `fc.float({min:0, max:1})` as cx |
| P-FV-8 | The guiding-sound beat interval decreases (or stays equal) as the box gets more central and larger | `fc.tuple(fc.float({min:0,max:1}), fc.float({min:0,max:1}))` for cx and coverage, monotonicity check |
| P-FV-9 | When nothing is in view (no detection), the guiding-sound function returns null/no-parameters | constant |
| P-FV-10 | For every box inside the frame and either camera, `paramsFor(box).centred` is true exactly when `distanceFromCentre < 0.2` and area ≥ 0.06 (REQ-FV-63) | `fc.record` of `x`, `y`, `w`, `h` in [0, 1] with `x + w ≤ 1` and `y + h ≤ 1`, mixed with `fc.constantFrom` values on and next to both boundaries (centre 0.4 and 0.6, area 0.06), × `fc.constantFrom('user', 'environment', null)` |
| P-FV-LO-1 | For every sequence of events (start, detection, centred, timeout, escape, button, error), the layer is shown only between a Lights Out start and the first ending event (centred, timeout, escape, button, error), and never after an ending event until the next start. A start while a search is still running is ignored | `fc.array(fc.constantFrom('start','detection','centred','timeout','escape','button','error'))`, run on the pure model (`lights-out.js`) and through `main.js` with the real search loop, player and bindings |
| P-FV-LO-2 | The user's speak and guidance settings after a Lights Out search equal the settings before it, for every starting combination; during the search both are on | `fc.boolean()` × `fc.boolean()` × the ending event, through `main.js` (state, checkboxes, `sessionStorage`, `speak.setEnabled`) |
| P-FV-LO-3 | While the layer is shown, the result region and the Find, Lights Out and Stop controls are not `aria-hidden` and not `inert`, and neither is any ancestor; the layer is `aria-hidden`, has no `tabindex` and contains nothing | `fc.array(fc.constantFrom(phases))` with the layer on or off, on the real `index.html` and `ui.js` |
| P-FV-12 | The shown line is always `"I heard: "` + a prefix of the transcript of at most 80 characters (+ `"…"` when the transcript was cut), or `"I heard: nothing."` for an empty or white-space transcript; with the switch it is followed by `" (S s of sound, level L %)"` and without it by nothing; `0 ≤ L ≤ 100`, and S and L are the numbers `kit/hear` makes from the samples | `fc.fullUnicodeString()` (also > 80 characters and white space) × `fc.array(fc.float({ min: -3, max: 3, noNaN: true }))` as samples × `fc.boolean()` for the switch, through `kit/hear` `measureSamples` and `formatHeardLine`, and through `main.js` for a sample of the cases |
| P-FV-11 | For any list of 1 to 3 queued utterance texts and any durations whose sum ends before the emergency limit (`1500 + 120 × characters`) minus the pause, the first listen starts at or after the end of the last utterance + 300 ms, and no emergency warning is logged | `fc.array(fc.string(…), { minLength: 1, maxLength: 3 })` × `fc.array(fc.double({ min: 0, max: 1 }))` scaled to the budget, through the real `kit/speak`, a fake `speechSynthesis` and a fake clock, with `createSpeechWaiter` |
