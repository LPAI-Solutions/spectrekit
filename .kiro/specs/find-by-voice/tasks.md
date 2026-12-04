# find-by-voice — Tasks

Each task is sized for one agent run. `→ REQ-FV-N` / `AC-FV-N` reference
requirements.md. `→ P-FV-N` reference correctness properties. Tests are
included in the same run as the code. Kit modules are imported from
`../../kit/`; do not reimplement them. All pure-function tests run with
`node --test tests/*.test.js` and fast-check; no browser required for
tasks 1–3.

---

- [x] 1. **Create `matcher.js`: transcript → class matching (pure)**
  - Implement `matchClass(transcript)` per design §3.1: filler-word removal,
    plural stripping, alias expansion, normalised Levenshtein + metaphone
    scoring against all 80 COCO classes, ambiguity detection.
  - Export `FILLER_WORDS`, `ALIASES`, `COCO_CLASSES`, `MIN_SCORE`,
    `AMBIGUITY_TOLERANCE`.
  - Import the class list from `../../kit/config.js`; do not duplicate the list.
  - Tests (node --test, no browser):
    - "find my cup" → `{cls:'cup', ambiguous:false}`.
    - "mug" → `{cls:'cup'}` via alias.
    - "find my cups" → `{cls:'cup'}` via plural strip.
    - "where is the phone" → `{cls:'cell phone'}` via alias.
    - "telly" → `{cls:'tvmonitor'}` via alias.
    - Transcript with no class word → returns `null`.
  - Property tests P-FV-1, P-FV-2, P-FV-3, P-FV-4, P-FV-5 with fast-check.
  - → REQ-FV-14, REQ-FV-15, REQ-FV-16, REQ-FV-18, AC-FV-13, AC-FV-14,
    AC-FV-15, AC-FV-16

- [x] 2. **Create `direction.js`: direction message builder (pure)**
  - Implement `buildDirectionMessage(targetSpokenName, side, box)` per
    design §3.2.
  - Output forms: "Name, to your left.", "Name, in front of you.", "Name, to
    your right." Use side `'center'` → "in front of you"; never output "to
    your center".
  - Optional size cue: when `box` is provided and box area fraction ≥ 0.25,
    append "close" qualifier ("close" in spoken output only); when < 0.05,
    append "far". When box is null or area is in between, omit.
  - Spoken message for `pottedplant` lookup shows "potted plant" (this
    function receives the spoken name, not the raw label; the mapping
    happens in main.js via the kit spoken-names table).
  - Tests (node --test, no browser):
    - Side 'left' → message contains "to your left".
    - Side 'center' → message contains "in front of you"; does not contain
      "to your center".
    - Side 'right' → message contains "to your right".
    - Target "potted plant", side 'left' → "Potted plant, to your left."
    - Target "TV", side 'center' → "TV, in front of you."
    - Large box (area ≥ 0.25) → message contains "close"; note present.
    - Null box → no size cue.
  - Property test P-FV-6: same (name, side, box) → same output always.
  - → REQ-FV-25, REQ-FV-26, REQ-FV-30, AC-FV-20, AC-FV-21, AC-FV-26,
    AC-FV-27, AC-FV-28, AC-FV-29

- [x] 3. **Create `index.html` page skeleton**
  - Full HTML structure from design.md §4: `<h1>`, safety text, permission
    explainer, usage hint (no dictation promise), `<video>`, mode badge,
    Find button with `autofocus`, result region, Speak toggle, Guiding sound
    toggle (hidden until task 8), counter panel.
  - Safety text static and outside any conditional rendering path.
  - Hint text must NOT contain "accurately" or promise free dictation;
    it MUST state that short phrases work better than single words.
  - `<script type="module" src="main.js">`.
  - Tests (DOM snapshot):
    - Safety text present in DOM; text is exactly "Not a mobility aid. Do
      not use it to identify medication or cross streets."
    - Find is a native `<button>` with `autofocus`.
    - Result region has `aria-live="assertive"`.
    - Mode badge has `aria-live="polite"`.
    - Page contains exactly one `<h1>`.
    - Hint text does not contain "accurately" and does not promise
      free dictation.
  - → REQ-FV-1, REQ-FV-2, REQ-FV-6, REQ-FV-7, REQ-FV-19, REQ-FV-38,
    AC-FV-5, AC-FV-6, AC-FV-7, AC-FV-18

- [x] 4. **Create `ui.js`, `camera.js`, `mic.js`, `counter-panel.js`**
  - `ui.js`: `applyUpdate(update)` covering all phases (loading, ready,
    listening, confirming, searching, error); `bindFindButton`,
    `bindSpeakToggle`; `readSpeakToggleState` / `writeSpeakToggleState`
    via `sessionStorage`; all DOM mutations go through `applyUpdate`.
  - `camera.js`: `getUserMedia({ video: { facingMode: { ideal: 'environment' }
    } })` → `kit/see init()`; rejects `{code:'camera-denied'}` on
    `NotAllowedError`, `{code:'no-camera'}` on `NotFoundError`.
  - `mic.js`: `getUserMedia({ audio: true })` → `kit/hear init()`; rejects
    `{code:'mic-denied'}` on `NotAllowedError`.
  - `counter-panel.js`: same as haunted-mirror; poll `kit/net getTotals()`
    every 1 s; show "Since load: 0 requests" at zero; export `start()` and
    `stop()`.
  - Tests:
    - `applyUpdate({phase:'searching'})` disables Find button, sets
      `aria-busy="true"`.
    - `applyUpdate({phase:'ready'})` re-enables Find button.
    - `readSpeakToggleState` returns `true` when no key is set.
    - `writeSpeakToggleState(false)` → `readSpeakToggleState` returns
      `false`.
    - `camera.js` stub: `NotAllowedError` → rejects with
      `{code:'camera-denied'}`.
    - `mic.js` stub: `NotAllowedError` → rejects with `{code:'mic-denied'}`.
    - Counter panel with `getTotals()` stub returning count=0 → "Since load:
      0 requests".
  - → REQ-FV-3, REQ-FV-8, REQ-FV-10, REQ-FV-31, REQ-FV-34, REQ-FV-36,
    AC-FV-1, AC-FV-8, AC-FV-9, AC-FV-30, AC-FV-33, AC-FV-35

- [x] 5. **Create `search-loop.js`: rate-limited inference loop**
  - Implement `search(config)` per design §3.3: listen to `see:result`
    events, enforce ≤ 2 fps (MIN_INTERVAL_MS 500 ms), report first match
    and subsequent side changes (at most every SIDE_REPORT_INTERVAL_MS 2000
    ms), 60-second timeout, `cancel()` path.
  - Export `MIN_INTERVAL_MS`, `SIDE_REPORT_INTERVAL_MS`,
    `SEARCH_TIMEOUT_MS`.
  - Tests (using stubbed `see:result` events, node --test):
    - Emitting 5 `see:result` events within 500 ms produces at most 1 frame
      processed (rate limit enforced).
    - When a matching label appears, the callback is called with the correct
      side and the loop stops.
    - When a non-matching label appears, the callback is not called.
    - Timeout fires after SEARCH_TIMEOUT_MS with the timeout message, not
      the found callback.
    - `cancel()` before timeout resolves without calling found or timeout
      callbacks.
    - Side change after first find: callback called again after 2 s; a
      second same-side result within 2 s does not fire the callback.
  - → REQ-FV-20, REQ-FV-21, REQ-FV-22, REQ-FV-23, REQ-FV-24, AC-FV-19,
    AC-FV-22, AC-FV-23, AC-FV-24, AC-FV-25

- [x] 6. **Create `main.js`: entry point, state machine, keyboard/voice cancel**
  - Node part (done): `tests/find-by-voice-main.test.js` with purpose-built
    fakes. Browser part (team step in the browser check, not a Kiro test):
    real camera, microphone and voice ("stop" while the speech model and the
    detector run together), the first-visit model download messages, focus
    after each cycle, NVDA/VoiceOver. Permission and model errors re-enable
    Find (F3) instead of keeping it disabled; the message tells the user to
    reload.
  - Loading sequence: `kit/net install` → `detect()` → `kit/speak init()`
    → `counter-panel.start()` → render initial UI; camera and mic opened
    lazily on first Find activation.
  - State machine per design §3.4 / §5: ready → listening → (confirming |
    searching) → ready.
  - On listening: speak "Say what you are looking for"; call
    `kit/hear listenOnce()`; run `matchClass()`; dispatch state.
  - On confirming: speak "Did you mean [name]?"; await voice (yes/no) or
    key (Y/N); proceed or return to ready.
  - On searching: call `search-loop.js search()`; handle found, timeout, and
    cancel paths; speak and write direction messages.
  - Keyboard: Escape cancels at any phase; Enter/Space fire Find when in
    ready phase.
  - Voice cancel: if `matchClass(transcript) === 'stop'/'cancel'/'quit'` during
    search, cancel and return to ready. (These words are not COCO classes and
    need explicit handling, not matcher scoring.)
  - Spoken-names lookup: before building the direction message, look up the
    raw label in `kit/see/spoken-names.js` (or equivalent kit export) to get
    the spoken name; never build a message with the raw label directly.
  - Error handler guarded by `if (state.lastError) return`.
  - Tests:
    - Pressing Enter while ready fires one listen cycle.
    - Speak toggle off → `kit/speak speak()` not called but aria-live updated.
    - Camera-denied → aria-live updated, `speak()` called once; second call
      to same error handler → `speak()` still called only once.
    - Microphone-denied → distinct error message from camera-denied.
    - `matchClass` returning null → "I do not know that one." spoken and in
      aria-live.
    - After ambiguous match, yes → search loop starts; no → returns to ready.
  - Property test: error handler called N times → exactly one `speak()` call
    (matches P-HM-1/P-HM-2 pattern, applied to FV error states).
  - → REQ-FV-4, REQ-FV-5, REQ-FV-13, REQ-FV-17, REQ-FV-24, REQ-FV-27,
    REQ-FV-28, REQ-FV-30, REQ-FV-34, REQ-FV-35, REQ-FV-38, REQ-FV-41,
    REQ-FV-42, REQ-FV-43, REQ-FV-44,
    AC-FV-2, AC-FV-3, AC-FV-12, AC-FV-17, AC-FV-25, AC-FV-33, AC-FV-39,
    AC-FV-40, AC-FV-41, AC-FV-42, AC-FV-43, AC-FV-44

- [x] 7. **Safety text, accessibility audit, and privacy integration test**
  - Safety text invariant: test that walks every reachable app state (loading,
    ready, listening, confirming, searching, error) and asserts the safety
    text element is present and not hidden.
  - Property test P-FV-5 analogue: apply arbitrary state sequences via
    `applyUpdate`; safety text always in `document.body`.
  - Node part (`tests/find-by-voice-safety.test.js`,
    `find-by-voice-a11y.test.js`, `find-by-voice-privacy.test.js`):
    static checks on `index.html` (one h1, unique ids, accessible name for
    every control, no positive tabindex); Tab order computed from the real
    `index.html` and `ui.js` for every phase (Find, Speak results, counter
    panel reachable); privacy with the real `kit/net` counter: warm start
    gives `requestCount` 0 and "Since load: 0 requests"; no URL outside
    `kit/net/allowlist.js` in `apps/find-by-voice/`.
  - Property test: N simulated fetches → panel count equals
    `getTotals().requestCount`.
  - Browser part (team step in the browser check, not a Kiro test): the
    axe-core audit in each major state (zero critical/serious violations;
    axe-core is not an npm dependency of this repo), the computed
    accessibility tree, colour contrast, and a warm-cache reload showing
    "Since load: 0 requests" with the network off.
  - → REQ-FV-6, REQ-FV-7, REQ-FV-11, REQ-FV-12, REQ-FV-32, REQ-FV-33,
    REQ-FV-37, REQ-FV-38, REQ-FV-39,
    AC-FV-6, AC-FV-7, AC-FV-30, AC-FV-31, AC-FV-32, AC-FV-36, AC-FV-37,
    AC-FV-38

- [x] 8. **[optional, can be dropped without affecting any other task] Create `guidance.js`: guiding sound (Web Audio)**
  - Implement the pure function `paramsFor(box, facingMode)` per design §7:
    pan from box cx mirrored for front camera; beat interval as a clamped
    monotone function of distanceFromCentre and box area; centred flag when
    distanceFromCentre < 0.1 and area ≥ 0.25; returns null when box is null.
  - Implement `GuidancePlayer`: `start(params)` → StereoPannerNode + ticking
    oscillator at beatIntervalMs; `update(params)` → smooth pan and interval
    changes; `stop()` → silence; final tone (880 Hz, 300 ms) on centred;
    vibrate call guarded by feature detection; respects both Guiding sound
    and Speak results toggles; no sound while object is not in view.
  - No new dependency beyond Web Audio (already in the browser); no model
    download; `guidance.js` exports only pure `paramsFor`; `GuidancePlayer`
    is separate.
  - Bind the Guiding sound toggle in `main.js` (toggle hidden in skeleton
    HTML until this task; task reveals it).
  - Tests (node --test, pure functions only; GuidancePlayer is integration):
    - `paramsFor(box, false)` pan sign matches side per P-FV-7.
    - `paramsFor(box, true)` pan mirrors (front camera) per P-FV-7.
    - `paramsFor(null, false)` returns null per P-FV-9.
    - Property test P-FV-8: beat interval decreases as box gets more central
      and larger (monotonicity over sampled pairs).
    - `paramsFor` with centred + large box → `centred === true`.
  - → P-FV-7, P-FV-8, P-FV-9
  - Layout as built: `guidance.js` (pure `paramsFor` only),
    `guidance-player.js` (`GuidancePlayer`, Web Audio, injectable fakes),
    wiring in `main.js`, `ui.js` (`bindGuidanceToggle`) and `camera.js`
    (`facingMode()`); the toggle is revealed in `index.html`. Node tests:
    `tests/find-by-voice-guidance.test.js` (pure function, player with a
    fake AudioContext, main.js wiring).
  - Browser part (team step in the browser check, not a Kiro test): hear the
    sound with headphones (left object → left ear, front camera mirrored),
    the beat speeding up as the object gets central and larger, the final
    tone with "Right in front of you.", silence when the object leaves the
    picture, both toggles, `navigator.vibrate` on a phone, and that the
    audio context starts after the Find key press.

- [x] 9. **Offline use (finding F10)**
  - Add `apps/find-by-voice/sw.js` (re-uses `kit/offline/sw.js` with
    `import '../../kit/offline/sw.js';`, no copied logic) and
    `apps/find-by-voice/shell-manifest.json` (`version` and `shellUrls`
    relative to the worker: own html/js/css, every kit module of the static
    import graph of `main.js` including `kit/hear/`, the self-hosted
    transformers.js, the four `onnx-wasm/` files, the manifest itself).
  - `main.js`: export `registerOfflineWorker()` (calls `registerOfflineSafely`
    from `kit/offline/register.js`, which calls `registerOffline` with
    `swUrl: './sw.js'` and the manifest version; never throws); the browser bootstrap runs it after `createApp()`
    has settled, not awaited.
  - `main.js`: `loadTransformers()` applies
    `configureModelEnv(env, { offline: !navigator.onLine })` on every call,
    not only the first.
  - The fix in `kit/offline/sw.js` is made once, in task 11 of the
    haunted-mirror spec (resolve `shellUrls` against `self.location`; restore
    state after a worker restart).
  - Tests in `tests/offline-apps.test.js` (shared with Haunted Mirror): same
    list as haunted-mirror task 11, for this app.
  - Done when the code and the Node tests exist. The offline reload in Chrome
    (worker activated, page loads with the network off, Find works with the
    cached models, "Since load: 0 requests") is a team step in the browser
    check, not part of this task.
  - → REQ-FV-46, REQ-FV-47, REQ-FV-48, AC-FV-49, AC-FV-50, AC-FV-51,
    AC-FV-52, AC-FV-53

- [x] 10. **First visit (finding F12)**
  - `main.js`: until the first frame after the first vision-model load, the
    10 s search status message is "Still loading." (then "Still looking."); the
    search timeout (60 s, already longer than the 30 s first limit of Haunted
    Mirror, and started only when the model is ready) is not changed. Find has
    no 10 s camera error, so there is no limit to extend.
  - `kit/offline/register.js` `createDeferredRegistration` (made in
    haunted-mirror task 12). `main.js` calls `hold()` when Find is pressed,
    `trigger()` at the first find and at every normal cycle end, `release()`
    after an error or a stop; the bootstrap calls `arm()` after `createApp()`
    settled. Registration never blocks start-up.
  - `OFFLINE_VERSION` in `main.js` and `version` in `shell-manifest.json`
    both changed from `"2"` to `"3"`.
  - Tests (`tests/find-by-voice-main.test.js`, `tests/offline-deferred.test.js`,
    `tests/offline-apps.test.js`, fake timers): "Still loading." until the
    first frame, "Still looking." afterwards and in later searches; search
    timeout stays 60 s; no registration before the first finished cycle, one
    after it; idle registration with no cycle; error and stop do not register;
    a failing registration is harmless.
  - Done when the code and the Node tests exist. A first-visit run in Chrome
    is a team step in the browser check, not part of this task.
  - → REQ-FV-49, AC-FV-54, AC-FV-55

- [x] 11. **Start prompt names the pattern (REQ-FV-50)**
  - `MESSAGES.prompt` = "Say what you are looking for, in a short sentence,
    for example: find my cup." Spoken and written to the result region (the
    existing `say()` does both).
  - Tests (`tests/find-by-voice-main.test.js`): exact text; spoken once and in
    the result region after Enter.
  - → REQ-FV-50, AC-FV-56

- [x] 12. **Too-long message asks for a sentence (REQ-FV-51)**
  - `MESSAGES.tooLong` = "Please say it in a short sentence, for example:
    find my cup." The too-long result still ends the cycle after one listen.
  - Tests: exact text, no "only the name" / "single word"; spoken and shown.
  - → REQ-FV-51, AC-FV-57

- [x] 13. **Ask again once instead of giving up (REQ-FV-52)**
  - `main.js`: `MESSAGES.retry`; listen loop with `MAX_LISTENS = 2`; empty text
    or a `null` match says the retry and listens again with no key press, after
    `waitForSilence()`, with cancel words; the second failure says "I do not
    know that one." and ends the cycle (Find enabled, focused). `beginCycle()`
    shared with task 14.
  - Tests: empty -> second listen -> success; empty twice; `null` then success;
    `null` twice; cancel word during the second listen; ambiguous after the
    retry; second listen waits for the end of speech; fast-check property over
    sequences of empty/unknown/valid transcripts (at most two listens, Find
    enabled and focused at the end). Existing tests that scripted one
    transcript for a `null` match now script two (listed in the report).
  - → REQ-FV-52, AC-FV-58, AC-FV-59

- [x] 14. **List of the 80 objects for screen-reader users (REQ-FV-53)**
  - `index.html`: label, hint and `ul#object-list` (listbox) after the result
    region; `styles.css`; `ui.js` `populateObjectList`, `bindObjectList`,
    `aria-disabled` in `applyUpdate`; `main.js` `buildObjectChoices`,
    `onChoose`; `OFFLINE_VERSION` and manifest `version` "3" -> "4" together.
  - Tests: `tests/find-by-voice-main.test.js` (80 unique sorted entries; click
    and Arrow/Enter start the search for that class with no microphone;
    ignored while a cycle runs; Escape; camera error);
    `tests/find-by-voice-a11y.test.js` (static checks and expected Tab order
    updated to Find, object list, Guiding sound, Speak results, counter
    panel); `tests/find-by-voice-dom.test.js` and the safety tests unchanged.
  - Browser part (team step): NVDA and VoiceOver (AC-FV-64).
  - → REQ-FV-53, AC-FV-60, AC-FV-61, AC-FV-62, AC-FV-64

- [x] 15. **Matcher: measured transcripts (REQ-FV-54)**
  - `matcher.js`: `HEARD_AS` (exact only: coach -> sofa, cell -> cell phone);
    `plan` in `COMMON_WORDS`.
  - Tests (`tests/find-by-voice-matcher-transcripts.test.js`, new; existing
    matcher tests untouched): the four transcripts, the six already-right ones,
    "hello" and "about"; properties over the 80 spoken names and
    `COMMON_WORDS`.
  - → REQ-FV-54, AC-FV-63

- [x] 16. **Lights Out: page, styles, `ui.js`, pure model (REQ-FV-55, REQ-FV-56, REQ-FV-61, REQ-FV-62)**
  - `index.html`: Lights Out and Stop buttons after Find, `#lights-out-hint`
    ("Lights Out: search with the screen off. ..."), `#lights-out-layer`
    (`aria-hidden="true"`, `data-on="false"`, last element of `<body>`).
  - `styles.css`: layer (fixed, full viewport, black, fade of 250 ms,
    `transition: none` under `prefers-reduced-motion: reduce`,
    `pointer-events: none`); `button:focus-visible` outline.
  - `ui.js`: `setLightsOutLayer`, `bindLightsOutButton`, `bindStopButton`,
    `bindButtonActivation`; `applyUpdate` disables Lights Out like Find and
    enables Stop with listening, confirming, searching. All null-safe.
  - `lights-out.js` (new, pure): `reduceLights`, `planLightsSettings`,
    `LIGHTS_EVENTS`, `ENDING_EVENTS`.
  - Tests: `tests/find-by-voice-lights-out.test.js` (static page, CSS, ui,
    P-FV-LO-1 on the model, P-FV-LO-3 on the real page);
    `tests/find-by-voice-a11y.test.js` (names, Tab order per phase updated).
  - Browser part (team step): AC-FV-73.
  - → REQ-FV-55, REQ-FV-56, REQ-FV-61, REQ-FV-62, AC-FV-65, AC-FV-67,
    AC-FV-71, P-FV-LO-1, P-FV-LO-3

- [x] 17. **Lights Out in `main.js` (REQ-FV-55 – REQ-FV-60, REQ-FV-62)**
  - `main.js`: `MESSAGES.lightsOut`, `lightsSettings`, `lightsOn`;
    `startFind({ lightsOut })`; `lightsEvent`; `teardown(event)`; settings
    override and restore; "Lights on." after the centred message; bindings.
    `OFFLINE_VERSION` and manifest `version` "7" -> "8", `./lights-out.js`
    added to `shellUrls`. Haunted Mirror is not touched.
  - Tests (real path, same file as task 16): the sentence before the layer;
    each ending event; one Escape press; settings for all four starting
    combinations and for a checkbox changed during the search; "Lights on."
    only after centred; P-FV-LO-1 and P-FV-LO-2 through `main.js`; Find
    unchanged; no URL, no "simulat"/"pretend" in the app files;
    `tests/offline-apps.test.js` (manifest covers the new module, versions
    equal) runs unchanged.
  - Browser part (team step): AC-FV-73.
  - → REQ-FV-55 – REQ-FV-60, REQ-FV-62, AC-FV-66, AC-FV-68, AC-FV-69,
    AC-FV-70, AC-FV-72, P-FV-LO-1, P-FV-LO-2
  - Team, 2 Dec (tasks 16 and 17): `npm test` 10 of 10 green (946 tests);
    muted browser check of AC-FV-73 passed for the layer, Escape, the end of
    the cycle, the fade and reduced motion, axe 0, offline with worker
    version 8. Still open: the NVDA and VoiceOver part, which needs a person
    listening.

- [ ] 18. **Centred threshold of the guiding sound (REQ-FV-63)**
  - Why: in a real browser (2 Dec) a cup held in front of a MacBook camera never
    reached "Right in front of you." / "Lights on.". Team calculation: a cup
    covers about 0.08 of a laptop camera's picture at 40 cm and 0.04 at 60 cm;
    the old 0.25 needs about 23 cm. This task supersedes the numbers
    `< 0.1` and `≥ 0.25` in task 8.
  - `guidance.js`: `CENTRED_DISTANCE = 0.2`, `CENTRED_AREA = 0.06`; the beat
    size scale moves to its own constant `BEAT_FULL_AREA = 0.25`, so beat
    intervals stay as they were. `POSITION_WEIGHT`, the beat clamps and
    `direction.js` (`CLOSE_AREA`, the "close" / "far" cue) are not changed.
    Docblock: new numbers and the cup calculation in one sentence.
  - `OFFLINE_VERSION` in `main.js` and `version` in `shell-manifest.json`
    "8" -> "9" together (`guidance.js` is in the shell). Haunted Mirror, the
    kit and the landing page are not touched.
  - Tests (`tests/find-by-voice-guidance.test.js`): examples on both sides of
    each boundary, a cup-sized box centred, a box that passed the old
    thresholds still centred, beat intervals equal to the old formula,
    property P-FV-10 (fast-check over boxes inside the frame, including the
    boundaries). P-FV-7, P-FV-8, P-FV-9 and the Lights Out tests stay as they
    are.
  - Browser part (team step): AC-FV-75.
  - Open until `npm test` has been run and is green; not ticked by the run that
    wrote the code, because that run could not execute the tests.
  - → REQ-FV-63, AC-FV-74, AC-FV-75, P-FV-10
  - Team, 2 Dec: `npm test` 10 of 10 green (953 tests); muted browser check
    of the new state passed (Lights Out, Find, offline with worker version 9).
    Stays open until AC-FV-75 is checked with a real cup (planned 2 Dec 21:00).


- [ ] 20. **Show what the app heard; resume the audio context (REQ-FV-65, REQ-FV-67)**
  - Why: team listening test, 2 Dec 21:10: "I did not catch that" again and
    again, and the heard text is never shown. Team measurement of 1 Dec: 10 of
    20 single words came back empty.
  - `kit/hear/index.js`: export `measureSamples(samples)`; `listenOnce` resolves
    with `{ text, startMs, endMs, durationS, peakPct }` (design §16.1).
  - `kit/hear/mic-recorder.js`: `start()` awaits `ctx.resume()` when
    `ctx.state !== 'running'`, before `buffer = []`; refused, throwing or
    2 s-late `resume()` does not stop `start()` (design §16.2).
  - `apps/find-by-voice/heard-line.js` (new, pure): `formatHeardLine`,
    `parseDiagSwitch`, constants.
  - `ui.js` `setHeardLine`; `index.html` `<p id="heard-line">` directly after
    `#result-region`; `main.js`: switch read once, line set after a listen
    without a match, cleared by a match, a cancel word, too long and
    `beginCycle`.
  - `OFFLINE_VERSION` in `main.js` and `version` in `shell-manifest.json` "9" ->
    "10" together; `./heard-line.js` added to `shellUrls`. Haunted Mirror, the
    landing page and the rest of the kit are not touched. No new dependency,
    no URL.
  - Tests, written before the code (red first): `tests/hear-diagnostics.test.js`
    (new), `tests/find-by-voice-heard-line.test.js` (new), property P-FV-12;
    `tests/offline-apps.test.js` unchanged.
  - Browser part (team step): AC-FV-83.
  - Open until `npm test` has been run and is green; not ticked by the run that
    wrote the code, because that run could not execute the tests.
  - → REQ-FV-65, REQ-FV-67, AC-FV-76 – AC-FV-83, P-FV-12
  - Team, 2 Dec 22:10: `npm test` 10 of 10 green (1062 tests). Stays open until the browser check with a real voice (planned 3 Dec).

- [ ] 21. **The microphone opens only after the app's own speech has ended (REQ-FV-64)**
  - Why: team listening test, 2 Dec 21:10, real loudspeaker: the person asked
    for a bottle or a book and the app "talked, but not what it should".
    `waitForSilence()` waited at most `SILENCE_MAX_MS = 4000` ms (a limit from
    run 62, when the prompt was five words). The prompt of REQ-FV-50 takes
    about 5 s or more, so the microphone recorded "... find my cup" from the
    loudspeaker. With Lights Out three messages are queued before the first
    listen. Earlier browser checks used a silent stub whose utterances end at
    once.
  - Order of work: requirements (REQ-FV-64, section 17, AC-FV-84 – AC-FV-91,
    P-FV-11; REQ-FV-13/50/52/57 and AC-FV-12/66 updated), design (§14.1, §14.2,
    §15.3, new §17), this task, tests, code.
  - `kit/speak/index.js`: `whenIdle()`, `pendingChars()`; `_current` keeps the
    utterance until its end or error event. Existing API and tests unchanged.
  - `apps/find-by-voice/speech-wait.js` (new): `createSpeechWaiter`,
    `emergencyLimitMs` (1500 ms + 120 ms per character), `SPEECH_PAUSE_MS`
    (300). `main.js`: `waitForOwnVoice()` before the Lights Out layer, both
    Find listens, the confirmation listen and every voice-cancel listen;
    `speakNow()`; `SILENCE_*` removed; `MESSAGES.prompt` = "What are you looking
    for? Say it in a short sentence, like: find my, and then the thing.",
    `MESSAGES.retry` = "I did not catch that. Say it again, like: find my, and
    then the thing."; `OFFLINE_VERSION` and the manifest `version` "10" -> "11"
    together; `./speech-wait.js` added to `shellUrls`. Haunted Mirror, the
    landing page and the rest of the kit are not touched. No new dependency, no
    URL.
  - Tests: `tests/speak-idle.test.js` (new), `tests/find-by-voice-speech-wait.test.js`
    (new; includes P-FV-11 and the two texts against the real matcher). Changed:
    `tests/find-by-voice-main.test.js` (texts; the "second listen waits" test
    uses `whenIdle`), `tests/find-by-voice-lights-out.test.js` (two tests that
    polled `isSpeaking` use `whenIdle`).
  - Red run: NOT DONE. The run that wrote this task had no way to execute
    commands (file tools only), so the tests were not run red against the old
    code, and they were not run green against the new code either. Expected
    red against the code of task 20: `speak-idle` (no `whenIdle`,
    `pendingChars`), `speech-wait` (no `speech-wait.js`: the file fails to
    import; with the module stubbed, the first listen comes at 4000 ms instead
    of 6300 ms). Team step: run `git stash` of the code files only (or check out
    task 20 for `apps/` and `kit/`), run `node --test tests/speak-idle.test.js
    tests/find-by-voice-speech-wait.test.js`, write the red result here, then
    run `npm test` ten times.
  - Open until `npm test` has been run and is green; not ticked by the run that
    wrote the code, because that run could not execute the tests.
  - Browser part (team step): AC-FV-91, with the loudspeaker and `?diag=1`.
  - Not changed, known limit: a listen that is already running when a direction
    or "Still looking." starts to be spoken still records it (REQ-FV-64 covers
    the start of a listen).
  - → REQ-FV-64, REQ-FV-50, REQ-FV-52, REQ-FV-57, AC-FV-84 – AC-FV-91, P-FV-11
  - Team, 2 Dec 22:10: `npm test` 10 of 10 green (1062 tests). Stays open until the browser check with a real voice (planned 3 Dec).

- [ ] 22. **Tell users about Bluetooth headsets and the open microphone (REQ-FV-66)**
  - Why: team listening test and code review, 2 Dec. After the first Find,
    `kit/hear/mic-recorder.js` keeps the microphone stream open until the page
    is closed. While a microphone is in use, Bluetooth headsets switch to a mono
    headset mode, so the guiding sound cannot come from the side. Browser checks
    showed "Since load: 0 requests" offline, so audio does not leave the device.
    Text only; no behaviour changes.
  - Order of work: requirements (section 18, REQ-FV-66, AC-FV-92 – AC-FV-96; the
    sentence "The number REQ-FV-66 is not used." in section 16 now points to
    section 18), this task, tests, then page and README.
  - `index.html`: `<p id="headset-note">` directly after the Guiding sound
    `<label>` and before `#guidance-note`, text exactly "Bluetooth headphones
    play in mono while the microphone is on. For the guiding sound from the
    side, use wired headphones or the built-in microphone." Plain text, no
    `aria-live`, no role, not inside an `aria-live` element.
  - `README.md`, section "What it can and cannot do": the two bullets of
    REQ-FV-66 point 2, word for word.
  - `OFFLINE_VERSION` in `main.js` and `version` in `shell-manifest.json`
    "11" -> "12" together (`index.html` is in the shell). That constant is the only
    change in `main.js`. `mic.js`, `kit/hear/`, Haunted Mirror, the rest of the
    kit and the landing page are not touched. No new dependency, no URL.
  - Tests (`tests/find-by-voice-headset-note.test.js`, new): the note exists once,
    is a `<p>`, has the exact text, is the next element after the Guiding sound
    label and before `#guidance-note`; no `aria-live`, role, `aria-hidden`,
    `hidden` or `tabindex`, and no such ancestor; the interactive elements are
    unchanged; the README contains both bullets in the right section; the
    versions are equal and at least "12"; `mic.js`, `kit/hear/` and `main.js` do
    not mention Bluetooth or the note; Haunted Mirror and the landing page do
    not have `headset-note`; the new text has no URL. Unchanged and must stay
    green: `tests/find-by-voice-a11y.test.js`, `tests/find-by-voice-dom.test.js`,
    `tests/offline-apps.test.js`.
  - Browser part (team step): AC-FV-96, with a Bluetooth headset and with NVDA
    and VoiceOver.
  - Not changed, known limit: the microphone is not closed during the search.
  - Open until `npm test` has been run and is green; not ticked by the run that
    wrote the code, because that run could not execute the tests.
  - → REQ-FV-66, AC-FV-92 – AC-FV-96
  - Team, 2 Dec 22:10: `npm test` 10 of 10 green (1062 tests). Stays open until the browser check with a real voice (planned 3 Dec).

- [ ] 23. **The look of the landing page (REQ-FV-69, REQ-FV-70)**
  - Why: the app showed the browser's default look (white page, system buttons,
    a fixed blue focus ring) next to a landing page with a night look. Visual only.
  - Order of work: requirements (section 20, AC-FV-98 – AC-FV-105; landing-page
    REQ-LP-20, REQ-LP-21), design (§20), this task, tests, code.
  - `apps/find-by-voice/styles.css`: custom properties of look a on `body` and of
    look b on `body[data-look="b"]` (values of `index.html`); card style for
    buttons, mode badge, object list, counter panel; `--title-font` for the
    heading; focus rings of 3 px in `--focus` (the `button:focus-visible` rule keeps
    its own selector); `button` at least 3rem high, 1.25rem text; disabled by
    dashed border, not opacity (Stop, the disabled list); chosen entry `--bg` on
    `--accent`; `forced-colors: active` block; no new animation or transition.
    `#preview` stays `background: #000`. `#lights-out-layer` rules and its
    reduced-motion rule are not changed.
  - `apps/find-by-voice/main.js`: `import { applyLook }` and one `applyLook();`
    first in the browser bootstrap; `OFFLINE_VERSION` "13" -> "14". Nothing else.
    The file must not contain the string `localStorage` (AC-FV-32).
  - `apps/find-by-voice/shell-manifest.json`: `../../kit/look/look.js` added,
    `version` "13" -> "14". `index.html`, `ui.js`, `mic.js`, guidance, `kit/hear`,
    `kit/speak`, `kit/see`, `kit/offline` are not touched.
  - Needs task 9 of the landing-page spec (the module).
  - Tests: `tests/look.test.js` (shared). Unchanged and must stay green:
    `find-by-voice-dom`, `-a11y`, `-lights-out`, `-headset-note`, `-heard-line`,
    `-privacy`, `-speech-wait`, `offline-apps`, `offline-update`, `pages-workflow`.
  - Browser part (team step): AC-FV-105. axe-core in both looks at 1280×720 and
    360×640, screenshots of all four and of a Lights Out search, a stored "b" after
    reload, forced colours, reduced motion.
  - Open until `npm test` has been run and is green; not ticked by the run that
    wrote the code, because that run could not execute the tests.
  - → REQ-FV-69, REQ-FV-70, AC-FV-98 – AC-FV-105
