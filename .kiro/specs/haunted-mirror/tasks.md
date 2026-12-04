# haunted-mirror — Tasks

Each task is sized for one agent run. `→ REQ-HM-N` / `AC-HM-N` reference
requirements.md. `→ P-HM-N` reference correctness properties. Tests are
included in the same run as the code. Kit modules are imported from
`../../kit/`; do not reimplement them.

---

- [x] 1. **Create `index.html` page skeleton**
  - Implement the full HTML structure from design.md §4: `<h1>`, safety text,
    camera explainer, `<video>`, mode badge, Describe button, Detail button
    (hidden), result region, Speak toggle, counter panel.
  - Safety text must be static and outside any conditional rendering path.
  - Add `<script type="module" src="main.js">`.
  - Test (DOM snapshot): safety text is present; Describe is a `<button>`;
    result region has `aria-live="assertive"`; mode badge has
    `aria-live="polite"`.
  - → REQ-HM-1, REQ-HM-2, REQ-HM-5, REQ-HM-10, REQ-HM-19, REQ-HM-31,
    REQ-HM-32, AC-HM-5, AC-HM-33, AC-HM-34

- [x] 2. **Create `ui.js`: DOM helpers and Speak toggle persistence**
  - Implement `applyUpdate(update)` covering all phases: loading, ready,
    describing, error.
  - Implement `bindDescribeButton`, `bindSpeakToggle`, `bindDetailButton`.
  - Implement `readSpeakToggleState` / `writeSpeakToggleState` using
    `sessionStorage`.
  - Test: `applyUpdate({phase:'describing'})` sets `disabled` and
    `aria-busy="true"` on the Describe button; `applyUpdate({phase:'ready'})`
    clears both.
  - Test: `readSpeakToggleState` returns `true` when no key is present.
  - Test: `writeSpeakToggleState(false)` followed by `readSpeakToggleState`
    returns `false`.
  - → REQ-HM-3, REQ-HM-12, REQ-HM-13, REQ-HM-16, AC-HM-10, AC-HM-16

- [x] 3. **Create `camera.js`: camera init wrapper**
  - Call `getUserMedia({ video: { facingMode: { ideal: 'environment' } } })`.
  - On success, pass the stream to `kit/see init()` and assign it to the
    `<video>` element.
  - On `NotAllowedError` → reject with `{code:'camera-denied'}`.
  - On `NotFoundError` → reject with `{code:'no-camera'}`.
  - Test with a stubbed `getUserMedia`: success path attaches stream to video;
    `NotAllowedError` rejects with `code:'camera-denied'`; `NotFoundError`
    rejects with `code:'no-camera'`.
  - → REQ-HM-6, REQ-HM-7, REQ-HM-8, AC-HM-6, AC-HM-7, AC-HM-8

- [x] 4. **Create `counter-panel.js`: network counter display**
  - Poll `kit/net getTotals()` every 1 s via `setInterval`.
  - Render: when `requestCount === 0`, show "Since load: 0 requests"; when
    `requestCount > 0`, show count, total bytes, and per-origin breakdown.
  - Export `start()` and `stop()` (stop clears the interval).
  - Test: calling `start()` with a stubbed `getTotals()` returning count=0
    sets the label to "Since load: 0 requests".
  - Test: after `getTotals()` returns count=2, label no longer shows "0 requests"
    and origin breakdown reflects `byOrigin`.
  - → REQ-HM-24, REQ-HM-25, REQ-HM-26, AC-HM-25, AC-HM-26, AC-HM-27

- [x] 5. **Create `main.js`: entry point, app wiring, keyboard handlers**
  - Sequence: `kit/net install` → `detect()` → `kit/speak init()` →
    `counter-panel.start()` → render initial UI.
  - Camera opened lazily on first Describe activation (call `camera.init()`).
  - Wire Describe button via `ui.bindDescribeButton`: on activation, run one
    describe cycle (gate on phase=ready; set describing; await `see:result`;
    build sentence; `applyUpdate({result})`; speak if enabled).
  - Wire Speak toggle: on change, update `speakEnabled` state and call
    `kit/speak` with new enabled value.
  - Wire Detail button: on click, call `kit/see loadDetail()`; listen to
    `kit:progress` events; on completion hide button and update mode badge.
  - Wire keyboard: Enter/Space on Describe button (delegated via `keydown` on
    the button itself); ensure no double-fire when button is focused and Enter
    triggers both `click` and `keydown`.
  - Test: pressing Enter while Describe is focused fires exactly one describe
    cycle.
  - Test: pressing Space while Describe is focused fires exactly one describe
    cycle.
  - Test: Speak toggle off → `kit/speak speak()` not called after describe.
  - Property test P-HM-3: Describe button is never enabled while `aria-busy`.
  - → REQ-HM-3, REQ-HM-4, REQ-HM-5, REQ-HM-9, REQ-HM-11, REQ-HM-12,
    REQ-HM-13, REQ-HM-14, REQ-HM-15, REQ-HM-21, AC-HM-1, AC-HM-2, AC-HM-3,
    AC-HM-9, AC-HM-11, AC-HM-12, AC-HM-13

- [x] 6. **Mode badge and Detail opt-in UI**
  - `applyUpdate({mode:'basic'})` sets badge text to exactly
    "Basic mode: names 80 common objects and their side."
  - `applyUpdate({mode:'detail'})` sets badge to "Detail mode (WebGPU)".
  - When `gpuReady` is `true`, reveal the Detail button; when `gpuReady` is
    `false`, the Detail button must not exist in the DOM.
  - During detail load, show the progress indicator with `detailProgress`% and
    `detailPhase` text.
  - After detail load, remove the Detail button from the DOM.
  - Test: `gpuReady=false` → Detail button absent from DOM.
  - Test: `gpuReady=true` → Detail button present; click calls
    `kit/see loadDetail()` once.
  - Test: `applyUpdate({mode:'detail'})` sets badge text exactly.
  - Test: after a `kit:progress` event with `{block:'see:detail', loaded:50,
    total:100}`, progress indicator shows 50%.
  - → REQ-HM-17, REQ-HM-18, REQ-HM-19, REQ-HM-20, REQ-HM-21, REQ-HM-22,
    REQ-HM-23, AC-HM-17, AC-HM-18, AC-HM-19, AC-HM-20, AC-HM-21, AC-HM-22,
    AC-HM-23, AC-HM-24

- [x] 7. **Error state handling**
  - In `main.js`, handle `camera.init()` rejection by calling
    `applyUpdate({error: message, phase:'ready'})` and then `kit/speak speak(message)`.
    (Adapted: browser fixes F3/F9 keep the app in phase `ready`, not a dead
    `error` phase. After an error, Describe is enabled, not `aria-busy` and
    focused, so the user can retry without reloading. This replaces "Describe
    stays disabled until reload" of REQ-HM-27 / AC-HM-32.)
  - Guard with `if (state.lastError) return` to prevent duplicate announcements.
    `lastError` is cleared when the user presses Describe again, so an
    explicit retry may announce again (REQ-HM-30).
  - Map `code:'camera-denied'` and `code:'no-camera'` to distinct messages.
  - Handle `kit/see` model-load failure (catch from `camera.init()`) →
    `'model-failed'` error state. A `see:error` event during a cycle is the
    frames-failing message of F2, not a model failure.
  - Test: camera-denied fires `applyUpdate` with error message and sets
    `aria-live` region content; `speak()` called once; Describe enabled and focused.
  - Test: calling the same error handler a second time does not call `speak()`
    again.
  - Test: no-camera message is distinct from camera-denied message.
  - Property test P-HM-1 & P-HM-2: error handler called N times → exactly one
    announcement and one `speak()` call.
  - → REQ-HM-27, REQ-HM-28, REQ-HM-29, REQ-HM-30, AC-HM-28, AC-HM-29,
    AC-HM-30, AC-HM-31, AC-HM-32

- [x] 8. **Safety text invariant and static-content test**
  - Add a test that walks every reachable app state (loading, ready, describing,
    error, detail-loading, detail-ready) and asserts the safety text element is
    present and not hidden in the DOM. (Adapted: browser fixes F3/F9 keep the
    app in phase `ready` after an error, so "error" means the state after a
    failed cycle, with the message in the result region.)
  - Property test P-HM-4: apply arbitrary state sequences; safety text is always
    in `document.body`.
  - Node covers: static checks on `index.html`/`styles.css`/scripts, and the
    runtime walk with a purpose-built DOM fake
    (`tests/haunted-mirror-safety.test.js`). Rendered visibility and contrast
    of the safety text in a real browser is a team step in the browser check.
  - → REQ-HM-31, REQ-HM-32, AC-HM-33, AC-HM-34, P-HM-4

- [x] 9. **Accessibility audit and keyboard navigation test**
  - (Adapted: axe-core is a new package and needs a real browser, so it is
    not added. The axe-core audit in each major state, zero critical/serious
    violations, the browser's computed accessibility tree and colour contrast
    are a team step in the browser check.)
  - Node test (`tests/haunted-mirror-a11y.test.js`): Tab sequence computed
    from the real `index.html` after the real `ui.js` updates, for each major
    state: Describe, Detail button (when present), Speak toggle, counter
    panel. The counter panel gets `tabindex="0"` so Tab reaches it. Describe
    is skipped only while loading/describing; after an error the app is in
    phase `ready` and Describe is a Tab stop again (F3/F9).
  - Node test: every interactive element has an accessible name (aria-label,
    label[for] or content), no positive tabindex, none inside `aria-hidden`.
  - → REQ-HM-33, REQ-HM-34, REQ-HM-35, AC-HM-35, AC-HM-36, AC-HM-37

- [x] 10. **Privacy and network counter integration test**
  - (Adapted: a real warmed CacheStorage and a real page reload need a real
    browser, so they are a team step in the browser check: warm the cache,
    reload with the network off, read the panel, expect "Since load: 0
    requests" and 0 requests in the browser's network log.)
  - Node test (`tests/haunted-mirror-privacy.test.js`) with the real
    `kit/net` counter and the real `counter-panel.js`, a fake `fetch` under
    the wrapper and a fake DOM: a warm start (nothing fetched) gives
    `getTotals().requestCount` 0 and the label "Since load: 0 requests"; the
    shipped `index.html` already carries that label; after a cold download
    the panel is non-zero and a fresh counter (`reset()`) shows zero again.
  - Property test P-HM-5: after N simulated model fetches, panel count equals
    `getTotals().requestCount`, and the per-origin bytes add up to the total.
  - Static check: `index.html` and `styles.css` reference no URL outside
    `kit/net/allowlist.js`.
  - → REQ-HM-8, REQ-HM-26, AC-HM-25, P-HM-5

- [x] 11. **Offline use (finding F10)**
  - Add `apps/haunted-mirror/sw.js` (re-uses `kit/offline/sw.js` with
    `import '../../kit/offline/sw.js';`, no copied logic) and
    `apps/haunted-mirror/shell-manifest.json` (`version` and `shellUrls`
    relative to the worker: own html/js/css, every kit module of the static
    import graph of `main.js`, the self-hosted transformers.js, the four
    `onnx-wasm/` files, the manifest itself).
  - `main.js`: export `registerOfflineWorker()` (calls `registerOfflineSafely`
    from `kit/offline/register.js`, which calls `registerOffline` with
    `swUrl: './sw.js'` and the manifest version; never throws); the browser bootstrap runs it after `createApp()`
    has settled, not awaited.
  - `main.js`: `loadTransformersModule()` applies
    `configureModelEnv(env, { offline: !navigator.onLine })` on every call, so
    the basic and the Detail path are both configured.
  - Fix in `kit/offline/sw.js` (kit change): resolve `shellUrls` against
    `self.location`; restore state from the cached manifest after a worker
    restart.
  - Tests in `tests/offline-apps.test.js` (shared with Find by Voice): every
    manifest path exists (vendor files checked against `scripts/vendor.mjs`),
    the manifest covers the static import graph, `sw.js` imports the kit
    worker, `main.js` calls `registerOffline` with the app's worker, a
    failing registration does not break start-up, the kit worker precaches
    and serves resolved URLs, also after a restart.
  - Done when the code and the Node tests exist. The offline reload in Chrome
    (worker activated, page loads with the network off, Describe works with
    the cached model, "Since load: 0 requests") is a team step in the browser
    check, not part of this task.
  - → REQ-HM-41, REQ-HM-42, REQ-HM-43, AC-HM-46, AC-HM-47, AC-HM-48,
    AC-HM-49, AC-HM-50

- [x] 12. **First visit (finding F12)**
  - `main.js`: the first wait for a result after the first vision-model load
    gets `FIRST_CYCLE_TIMEOUT_MS` (30 s) instead of 10 s; `waitForOutcome`
    waits in 10 s steps and says "Still loading." after each step short of the
    limit; the camera error comes only when the limit is used up. The retry
    after that timeout and every later cycle keep 10 s.
  - `kit/offline/register.js`: add `createDeferredRegistration` (idle delay
    30 s; `arm`, `hold`, `release`, `trigger`; registers once; never throws).
    `main.js` calls `hold()` at the start of a cycle, `trigger()` after the
    first result, `release()` after a failed cycle; the bootstrap calls
    `arm()` after `createApp()` settled. Registration never blocks start-up.
  - `OFFLINE_VERSION` in `main.js` and `version` in `shell-manifest.json`
    both changed from `"2"` to `"3"` (the shell files changed).
  - Tests (`tests/haunted-mirror-main.test.js`, `tests/offline-deferred.test.js`,
    `tests/offline-apps.test.js`, fake timers): the first cycle after a model
    load says "Still loading." at 10 s and 20 s and reports the camera error at
    30 s; a frame before that gives the sentence; the second cycle and a retry
    time out at 10 s; no registration before the first result, one after it;
    idle registration with no cycle; a failed cycle does not register; a
    failing registration is harmless.
  - Done when the code and the Node tests exist. Re-running the first visit in
    Chrome (fresh profile, 3 runs, 10 Mbit/s) is a team step in the browser
    check, not part of this task.
  - → REQ-HM-44, AC-HM-51, AC-HM-52

- [x] 13. **Detail Describe end to end (code review of 2026-12-01)**
  - Found by a read-only code review (not yet seen in a browser): the Detail
    button loaded Florence-2, but nothing called `describeDetail()`, so no
    detail sentence and no mode switch could happen; the tests passed because
    they sent a `see:result` with mode `detail` that the kit never sends.
  - `kit/see/index.js`: add `isDetailLoaded()`; `describeDetail(imageLike?)`
    takes the live video by default, dispatches `see:result` with mode
    `detail` and `description` on success, and on failure returns the basic
    detections of the same frame (with `side`).
  - `kit/see/transformers-loader.js`: `createFlorenceLoader` converts the
    video frame to a RawImage (`RawImage`, optional `createCanvas`).
  - `kit/see/detail.js`: progress block is `see:detail` (as in the specs);
    `main.js` accepts only that name.
  - `main.js`: when `isDetailLoaded()`, a press calls `describeDetail()`;
    "Still describing." every 10 s; failure or 60 s without an answer
    continues in basic mode; a basic wait ignores detail results;
    `defaultLoadDetail` passes `RawImage`; new dep `loadTransformers` (tests).
    Why per press and not per loop frame: design §11.
  - Shell files changed: `OFFLINE_VERSION` and manifest `version` 3 → 4
    (Haunted Mirror) and 4 → 5 (Find by Voice).
  - Tests: `tests/haunted-mirror-detail.test.js` with `tests/helpers/detail-stack.js`
    (real main.js, kit/see, detail.js and createFlorenceLoader; only the
    Florence-2 classes, DOM, video and detector are stubs). The fake-event
    tests in `haunted-mirror-mode.test.js`, `haunted-mirror-main.test.js` and
    `haunted-mirror-safety.test.js` were removed or rewritten onto the real path.
  - Done when the code, the Node tests and the spec text exist. Detail mode in
    Chrome with WebGPU (real Florence-2, real frame, "Still describing." timing)
    is a team step in the browser check.
  - → REQ-HM-18, REQ-HM-22, REQ-HM-45, REQ-HM-46, AC-HM-18, AC-HM-23,
    AC-HM-53 – AC-HM-56; core REQ-10, AC-13

- [ ] 14. **The look of the landing page (REQ-HM-48, REQ-HM-49)**
  - Why: the app showed the browser's default look next to a landing page with a
    night look. Visual only.
  - Order of work: requirements (section 15, AC-HM-58 – AC-HM-65; landing-page
    REQ-LP-20, REQ-LP-21), design (§15), this task, tests, code.
  - `apps/haunted-mirror/styles.css`: custom properties of look a on `body` and of
    look b on `body[data-look="b"]` (values of `index.html`); card style for
    buttons, mode badge, counter panel; `--title-font` for the heading; focus
    rings of 3 px in `--focus`; `button` at least 3rem high, 1.25rem text;
    disabled by dashed border, not opacity; `forced-colors: active` block; no
    animation or transition. `#preview` stays `background: #000`.
  - `apps/haunted-mirror/main.js`: `import { applyLook }` and one `applyLook();`
    first in the browser bootstrap; `OFFLINE_VERSION` "7" -> "8". Nothing else.
  - `apps/haunted-mirror/shell-manifest.json`: `../../kit/look/look.js` added,
    `version` "7" -> "8". `index.html` and every other file are not touched.
  - Needs task 9 of the landing-page spec (the module).
  - Tests: `tests/look.test.js` (shared). Unchanged and must stay green:
    `haunted-mirror-dom`, `-a11y`, `-safety`, `-privacy`, `offline-apps`,
    `offline-update`, `pages-workflow`.
  - Browser part (team step): AC-HM-65. axe-core in both looks at 1280×720 and
    360×640, screenshots of all four, a stored "b" after reload, forced colours,
    reduced motion.
  - Open until `npm test` has been run and is green; not ticked by the run that
    wrote the code, because that run could not execute the tests.
  - → REQ-HM-48, REQ-HM-49, AC-HM-58 – AC-HM-65
