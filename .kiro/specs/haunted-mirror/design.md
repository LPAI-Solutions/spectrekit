# haunted-mirror — Design

Plain ES modules, no bundler, no framework. The app composes kit blocks; it
does not talk to models directly. All kit modules are imported by name from
`../../kit/`; their internals are not repeated here.

---

## 1. Module Map

```
apps/haunted-mirror/
├── index.html          # single HTML page; all structure is here
├── main.js             # app entry point: wires kit blocks, handles events
├── ui.js               # DOM helpers: update aria-live, badge, button states
├── camera.js           # camera init wrapper: getUserMedia → kit/see init
├── counter-panel.js    # network counter panel: polls kit/net, updates DOM
└── styles.css          # layout and visual styles only; no logic
```

Kit blocks consumed (not modified):

```
kit/detect/index.js
kit/see/index.js
kit/see/sentence.js
kit/speak/index.js
kit/net/index.js
```

---

## 2. Data Shapes

### 2.1 App state (module-level in `main.js`, never persisted)

```js
/**
 * @typedef {Object} AppState
 * @property {'loading'|'ready'|'describing'} phase
 * @property {'basic'|'detail'} mode
 * @property {boolean} speakEnabled        - mirrors Speak results toggle
 * @property {string|null} lastError       - error key: 'camera-denied'|'no-camera'|'model-failed'|'timeout'|'frames-failing'|null
 * @property {boolean} detailAvailable     - true when gpuReady and detail not yet loaded
 * @property {boolean} detailLoading       - true while detail model download is in progress
 */
```

### 2.2 UI update payload (passed from `main.js` to `ui.js`)

```js
/**
 * @typedef {Object} UIUpdate
 * @property {string}  [result]          - sentence to show in aria-live region
 * @property {string}  [error]           - error message to show and speak
 * @property {'loading'|'ready'|'describing'} [phase]
 * @property {'basic'|'detail'} [mode]
 * @property {number}  [detailProgress]  - 0–100, present during detail load
 * @property {string}  [detailPhase]     - phase label from kit:progress
 */
```

### 2.3 Counter snapshot (produced by `counter-panel.js` from `kit/net`)

```js
/**
 * @typedef {Object} CounterSnapshot
 * @property {number}                requestCount
 * @property {number}                totalBytes
 * @property {Record<string,number>} byOrigin
 */
```

---

## 3. Module Interfaces

### 3.1 `apps/haunted-mirror/main.js`

Entry point; called with no arguments by `index.html` via `<script type="module">`.

```js
// No exported API — this is the app root.
// Sequence:
//   1. kit/net install()
//   2. detect()
//   3. camera.init()     (on first Describe activation, not at page load)
//   4. kit/see init()    (inside camera.init)
//   5. kit/hear is NOT used by haunted-mirror
//   6. kit/speak init()
//   7. counter-panel.start()
//   8. wire Describe button, Speak toggle, Detail button, keyboard handlers
```

### 3.2 `apps/haunted-mirror/camera.js`

```js
/**
 * Request camera access and initialise kit/see.
 * Resolves when the camera stream is live and kit/see is ready.
 * Rejects with a CameraError on permission denied or no-camera.
 * @param {import('../../kit/detect/index.js').Capabilities} caps
 * @param {CameraConfig} config
 * @returns {Promise<void>}
 */
export async function init(caps, config) {}

/**
 * @typedef {Object} CameraConfig
 * @property {string} wasmPaths
 * @property {string} basicModelUrl
 * @property {string} detailModelUrl
 */

/**
 * @typedef {Object} CameraError
 * @property {'camera-denied'|'no-camera'} code
 * @property {string} message
 */
```

### 3.3 `apps/haunted-mirror/ui.js`

```js
/**
 * Apply a UIUpdate to the DOM.
 * All DOM mutations go through this function; main.js never touches the DOM directly.
 * @param {import('./main.js').UIUpdate} update
 */
export function applyUpdate(update) {}

/**
 * Register the Describe button's click/keydown handlers.
 * @param {() => void} onDescribe  - called when Enter, Space, or click fires
 */
export function bindDescribeButton(onDescribe) {}

/**
 * Register the Speak Results toggle's change handler.
 * @param {(enabled: boolean) => void} onChange
 */
export function bindSpeakToggle(onChange) {}

/**
 * Register the Detail button's click handler.
 * @param {() => void} onDetailRequest
 */
export function bindDetailButton(onDetailRequest) {}

/**
 * Read the persisted Speak Results toggle state from sessionStorage.
 * Returns true (on) if no persisted value exists.
 * @returns {boolean}
 */
export function readSpeakToggleState() {}

/**
 * Persist the Speak Results toggle state to sessionStorage.
 * @param {boolean} enabled
 */
export function writeSpeakToggleState(enabled) {}
```

### 3.4 `apps/haunted-mirror/counter-panel.js`

```js
/**
 * Start polling kit/net and updating the counter panel DOM every second.
 * Idempotent — safe to call once.
 */
export function start() {}

/**
 * Stop polling (used in tests to prevent timer leaks).
 */
export function stop() {}
```

---

## 4. HTML Structure (skeleton)

```html
<body>
  <header>
    <h1>Haunted Mirror</h1>
    <p class="safety-text">
      Not a mobility aid. Do not use it to identify medication or cross streets.
    </p>
  </header>

  <main>
    <!-- Camera explanation text — present before getUserMedia -->
    <p id="camera-explainer">...</p>

    <!-- Live camera preview -->
    <video id="preview" autoplay playsinline aria-hidden="true"></video>

    <!-- Mode badge — aria-live polite -->
    <p id="mode-badge" aria-live="polite">
      Basic mode: names 80 common objects and their side.
    </p>

    <!-- Primary describe button -->
    <button id="describe-btn" autofocus>Describe</button>

    <!-- Detail opt-in button (rendered only when gpuReady) -->
    <button id="detail-btn" hidden>Detail (223 MB)</button>
    <div id="detail-progress" hidden aria-live="polite"></div>

    <!-- Result / error region -->
    <p id="result-region" aria-live="assertive" aria-atomic="true"></p>

    <!-- Speak results toggle -->
    <label>
      <input type="checkbox" id="speak-toggle" checked>
      Speak results
    </label>
  </main>

  <aside id="counter-panel" aria-label="Network counter">
    <span id="counter-label">Since load: 0 requests</span>
    <dl id="counter-origins"></dl>
  </aside>
</body>
```

The `safety-text` element has no dynamic classes and no `hidden` attribute;
it is structurally present in every state.

---

## 5. Event Wiring

```
user clicks / Enter / Space
  └─► onDescribe()
        ├─ if phase !== 'ready': return
        ├─ clear lastError (an explicit retry may announce again)
        ├─ applyUpdate({ phase: 'describing' })   → disables button, aria-busy
        ├─ if model not ready: announce "Loading the vision model. The first
        │    time takes up to a minute."; then "Still loading." at most
        │    every 10 s until kit/see reports ready (no timeout yet)
        ├─ model ready → start the 10 s cycle timeout
        ├─ await one see:result event (or timeout)
        ├─ detections empty → sentence = "I do not see anything I know. Try
        │    pointing the camera somewhere else."
        │    else sentence = buildSentence(detections)
        ├─ applyUpdate({ result: sentence, phase: 'ready' })
        │    → enables button, clears aria-busy, focuses Describe
        └─ if speakEnabled: speak(sentence)

window 'kit:progress' (block: 'see:detail')
  └─► applyUpdate({ detailProgress, detailPhase })

onDescribe(), detail model loaded (kit/see isDetailLoaded())   [REQ-HM-45]
  ├─ kit/see describeDetail() takes the current preview frame itself,
  │    Florence-2 writes the sentence (main.js never reads pixels)
  ├─ every 10 s without an answer: "Still describing." (shown, spoken)
  ├─ success: kit/see dispatches 'see:result' { mode: 'detail', description }
  │    └─► applyUpdate({ mode: 'detail' }) + Detail button removed
  │    then applyUpdate({ result: description, phase: 'ready' }), speak once
  └─ Florence-2 error, or no answer after 60 s: continue as in basic mode
       (kit/see returns the basic detections of the same frame, or the app
       waits for the basic loop); mode and badge stay basic, console log only

window 'see:result' (mode: 'detail')
  └─► applyUpdate({ mode: 'detail' })      (a basic wait ignores detail results)

camera.init() rejects, model load fails, cycle timeout, or window 'see:error'
  └─► applyUpdate({ error: errorMessage, phase: 'ready' })
        │    → enables button, clears aria-busy, focuses Describe
        └─ speak(errorMessage)   [exactly once per error event]
```

Every cycle end (result, nothing recognised, error, timeout) goes through
`applyUpdate({ phase: 'ready' })`, which is the single place that enables
Describe, clears `aria-busy` and moves the focus to Describe.

`kit/see` stops its loop after 5 failing frames in a row, waits with
back-off, and dispatches `see:error`. A successful frame resets the count.

---

## 6. Error Handling

| Failure | `lastError` key | Message shown and spoken |
|---|---|---|
| Camera permission denied | `'camera-denied'` | "Camera access was denied. Please allow camera access and reload the page." |
| No camera device | `'no-camera'` | "No camera was found on this device." |
| Basic model load failed | `'model-failed'` | "The vision model failed to load. Please reload the page." |
| Detail model load failed | — | Silent in UI; mode badge stays at "Basic mode…"; error logged to console |
| No local speech voice (`getVoiceName()` is `null`) | — | Shown once in the result region at start-up, not spoken: "No voice found on this device. Results are shown as text." |
| Detail describe failed or no answer after 60 s | — | Silent in UI; the cycle continues in basic mode (REQ-HM-46); error logged to console |
| Cycle timeout (10 s after model ready; 30 s for the first wait after the first model load, REQ-HM-44) | `'timeout'` | "Nothing came back from the camera. Please press Describe to try again." |
| 5 failing frames in a row (`see:error`) | `'frames-failing'` | Message text set in the implementation; announced once |

After every error in this table (except the silent detail failure) the app
returns to phase `ready`: Describe is enabled, not `aria-busy`, and focused.
Nothing in `phase` blocks a retry, so no reload is needed.

Error handler is guarded by `if (state.lastError) return` so a repeated
rejection does not produce a second announcement or speech call (satisfies
P-HM-1, P-HM-2). `lastError` is cleared when the user presses Describe
again, so an explicit retry can announce a new error.

---

## 7. Loading Order

```
1. kit/net install()                           (synchronous, before any fetch)
2. detect()                                    (parallel probes)
3. kit/speak init()                            (loads local voices; none: text only)
4. counter-panel.start()                       (starts 1-second poll)
5. Render initial UI; Describe button enabled
   — camera NOT opened yet

On first Describe activation:
6. camera.init() → kit/see init()              (opens camera, loads basic model)
7. First see:result → buildSentence → speak
8. [optional] kit/see loadDetail() if user clicks "Detail (223 MB)"
```

Camera is opened lazily (on first user gesture) so the browser permission
prompt is contextual and not surprising on page load.

---

## 8. Correctness Properties

Mirrors requirements.md §Correctness Properties; maps to implementation
touchpoints.

| # | Property | Implementation guarantee |
|---|---|---|
| P-HM-1 | Each error state → exactly one aria-live announcement | `lastError` guard in error handler |
| P-HM-2 | Each error state → exactly one `speak()` call | Same guard; speak called once inside the guarded block |
| P-HM-3 | Describe button never enabled while `aria-busy="true"` | `applyUpdate` sets both atomically; re-enable only on `phase: 'ready'`, which also moves the focus to Describe |
| P-HM-4 | Safety text always in DOM | Static HTML; no code path removes or hides it |
| P-HM-5 | Counter display equals `getTotals().requestCount` | `counter-panel.js` reads `getTotals()` and writes directly to DOM without caching |

---

## 9. Privacy Invariants

- `camera.js` passes the `MediaStream` to `kit/see init()`; it does not read
  frames itself.
- `main.js` reads `see:result` detail events (Detection arrays); it never
  accesses `ImageData` or canvas pixels.
- `sessionStorage` stores one boolean key (`speakEnabled`); no frames, no
  audio, no transcripts.
- `kit/net` is installed before any `fetch`; the counter panel makes all
  network activity visible.
- No `<img src>`, `<script src>`, or `<link href>` in `index.html` points to
  third-party origins.

---

## 10. Offline Use (REQ-HM-41 – REQ-HM-43)

Finding F10 of the browser check: no worker is registered, no manifest
exists, and the page does not load with the network off.

```
apps/haunted-mirror/
├── sw.js                  # import '../../kit/offline/sw.js';  (one line, no logic)
├── shell-manifest.json    # { "version": "1", "shellUrls": [ ... ] }
└── main.js                # registerOfflineWorker() after createApp()
```

**Why a worker per app.** A service worker controls pages under the folder it
is served from. `kit/offline/sw.js` would only control `/kit/offline/`, and a
plain static host cannot send `Service-Worker-Allowed`. `apps/haunted-mirror/sw.js`
controls `/apps/haunted-mirror/`. Once a page is controlled, its sub-resource
requests (`../../kit/...`, `../../vendor/...`, `../../onnx-wasm/...`) go
through the worker whatever their path, so the shell list can name files
outside the app folder.

**Manifest.** The kit worker loads `shell-manifest.json` next to the worker
(`self.location`, which is the app's `sw.js`). `shellUrls` are written
relative to the worker, so the JSON does not depend on the host or the
sub-path. `kit/offline/sw-core.js` compares absolute URL strings
(`shellUrls.includes(request.url)`), so the kit worker resolves each entry
with `new URL(entry, self.location.href).href` after loading the manifest.
The list contains:

- `./` and `./index.html` (a navigation to the folder has no file name),
  `./styles.css`, `./main.js`, `./camera.js`, `./ui.js`, `./counter-panel.js`
- every kit module in the static import graph of `main.js`: `kit/boot.js`,
  `kit/config.js`, `kit/net/{index,allowlist,model-env}.js`,
  `kit/detect/index.js`, `kit/see/{index,side,basic,detail,sentence,spoken-names,transformers-loader}.js`,
  `kit/speak/index.js`
- `../../vendor/transformers.js/transformers.module.js` and the four files
  `npm run vendor` writes to `onnx-wasm/`
  (`ort-wasm-simd-threaded{,.asyncify}.{mjs,wasm}`)
- `./shell-manifest.json` itself, so a restarted worker can read it from the
  cache while the network is off

The dynamic imports in `kit/boot.js` (`_defaults()`) are not used: the app
passes its own `blocks`. `main.js` imports transformers.js dynamically from
the constant `TRANSFORMERS_SRC`; that file is listed explicitly.

**Version.** `version` in the manifest names the cache
(`spectrekit-shell-v<version>`). `main.js` passes the same value to
`registerOffline` (`?v=`), so a new version produces a new worker URL. A
test keeps the two equal. Bump both whenever a listed file changes.

**Registration.** `registerOfflineWorker()` in `main.js` calls
`registerOfflineSafely({ version })` from `kit/offline/register.js` (shared by
both apps; it passes `swUrl: './sw.js'` to `registerOffline` and logs and
ignores any failure). It is not called at start-up:
the browser bootstrap hands a deferred registration to `createApp()`, which
runs it after the first result or after an idle delay (section 12), so the
download cannot delay or compete with the first Describe. The helper catches everything; `registerOffline` already
returns `null` without `navigator.serviceWorker`.

**Models.** The worker never caches model files (see `sw-core.js`).
transformers.js stores them in CacheStorage (`env.useBrowserCache`).
`loadTransformersModule()` in `main.js` calls
`configureModelEnv(env, { offline: !navigator.onLine })` on every call, so
both the basic path (`browserCameraConfig`) and the Detail path
(`defaultLoadDetail`) are configured, and a change of the online state
between two loads is picked up.

**Kit change.** Two defects in `kit/offline/sw.js` had to be fixed for this to
work: `shellUrls` were used as written (relative entries never matched), and
the worker kept its state only in variables set during `install`, so a worker
that the browser stopped and restarted answered nothing from the cache.
The kit worker now resolves the URLs and restores its state from the cached
manifest.

**Privacy.** Only same-origin requests are added. The worker's own downloads
are same-origin and not counted by the page's `kit/net` counter, which
wraps the page's `fetch`.

**Team step.** Real offline reload in Chrome: serve, visit once online, press
Describe once (models cached), network off, reload.

---

## 11. Detail Describe wiring (REQ-HM-45, REQ-HM-46)

Review finding: `main.js` loaded Florence-2 (`defaultLoadDetail` →
`detailKit.init` → `seeMod.loadDetail`), but the see loop only dispatched
`mode: 'basic'` and `describeDetail()` had no caller.

**Choice: per press, not per loop frame.** The two options were (a) the loop
runs Florence-2 on every frame once the model is loaded, or (b) `main.js` asks
`kit/see` for one description per Describe press. (b) is used:

- Florence-2 takes seconds per frame (median 5.4 s on an Intel MacBook Pro),
  basic mode takes about a second. A loop that waits for Florence-2 would
  slow every cycle and keep the GPU busy while nobody asked.
- The Describe cycle, the "Still describing." every 10 s and the fallback to
  basic mode are per-press rules; they fit one awaited call, not a stream.
- Privacy (§9) holds: `describeDetail()` without an argument takes the live
  `<video>` inside `kit/see`; `main.js` only receives the text.
- The kit still sends the result event (core REQ-10): `describeDetail()`
  dispatches `see:result` `{ detections: [], description, mode: 'detail' }`.
  The badge switch stays on that event (`onSeeResultMode`), so it works for
  any caller. A basic wait ignores events with mode `detail`.

Parts:

- `kit/see/index.js`: `isDetailLoaded()` (loaded and `gpuReady`);
  `describeDetail(imageLike = live video)` returns
  `{ description, mode: 'detail' }` or, on a Florence-2 failure,
  `{ detections (with side), mode: 'basic' }`.
- `kit/see/transformers-loader.js`: `createFlorenceLoader` takes the
  transformers.js `RawImage` class (and an optional `createCanvas`) and turns the
  video frame into a RawImage before the processor, as the basic loader does
  (F1). Without `RawImage` a video element fails loudly.
- `main.js`: after the camera is ready, `isDetailLoaded()` selects
  `describeWithDetail()`, which waits in 10 s steps ("Still describing."), up to
  `DETAIL_CYCLE_TIMEOUT_MS` (60 s, an upper bound, not a measurement). A `null`
  result sends the cycle through the unchanged basic wait. `defaultLoadDetail`
  passes `RawImage` and accepts an injected `loadTransformers` (tests).
- Event name: the progress block is `see:detail` everywhere (code and specs);
  `main.js` no longer accepts `see-detail`.
- Shell: `kit/see/*.js` and `main.js` changed, so `OFFLINE_VERSION` and the
  manifest `version` are `"4"` (Haunted Mirror) and `"5"` (Find by Voice, which
  caches the same kit files). (Clean-up run: shell files changed again, now
  `"5"` and `"6"`.)

Known limit: the badge and the Detail button change on the first detail
sentence, not when the download ends (AC-HM-18). Not yet seen in a real browser.

---

## 12. First Visit (REQ-HM-44)

Finding F12 of the browser check: on a first visit the model load and the
worker's download of the shell files (about 42 MB) ran at the same time, and
the first frame after the model was ready took longer than the 10 s cycle
limit.

**Longer first limit.** `waitForOutcome(limitMs)` in `main.js` waits in steps
of 10 s. After every step short of `limitMs` it shows and speaks "Still
loading."; when `limitMs` is used up it returns the timeout, which the existing
`failCycle('timeout', …)` path announces. `FIRST_CYCLE_TIMEOUT_MS` is 30 s,
three times the normal `CYCLE_TIMEOUT_MS`: it covers the first frame that ran
past 10 s in Chrome with room to spare, and a real camera fault is still
reported within half a minute. The longer limit is used once: the app notes
that `camera.init` dispatched `see:model-loading` (a real download or load)
and that no load had finished before; the next `waitForOutcome` then gets 30 s
and the flag is cleared whatever the outcome. A retry after that timeout, and
every later cycle, uses 10 s. A camera that never announces a load (the
camera already open, tests) keeps 10 s. Because the steps are 10 s long, the
user never waits longer than 10 s without a message.

**Deferred worker.** `createDeferredRegistration` in `kit/offline/register.js`
holds the registration back. `createApp({ offline })` calls `hold()` when a
cycle starts, `trigger()` after the first result (sentence or "nothing
recognised") and `release()` when a cycle ends in an error. The browser
bootstrap calls `arm()` once `createApp()` has settled: a 30 s idle timer that
registers the worker if no cycle has started. The registration runs once and
is wrapped so that a throwing or rejecting `register` is logged and ignored
(`registerOfflineWorker()` itself never throws).

**Shell version.** `main.js` and the manifest changed, and the worker serves
the shell from its cache first, so `OFFLINE_VERSION` and `version` in
`shell-manifest.json` are now both `"3"` (a test keeps them equal).


---

## 15. The Look of the Landing Page (REQ-HM-48, REQ-HM-49)

Requirements: REQ-HM-48, REQ-HM-49. Shared module: landing-page design,
"Version 3". Files changed: `styles.css`, `shell-manifest.json`, two lines and
one constant in `main.js`. `index.html` and every other file are not touched.

### 15.1 Custom properties

`body` carries look "a", `body[data-look="b"]` overrides it, as on the landing
page. The values are the ones of `index.html` (landing-page design, "Looks");
only the properties the app uses are copied:

| Property | Look a | Look b |
|---|---|---|
| `--bg` | `#120c1f` | `#2b1950` |
| `--ink` | `#f4efff` | `#ffffff` |
| `--muted` | `#d9cff0` | `#f1e8ff` |
| `--accent` | `#ff9a3c` | `#ffb347` |
| `--focus` | `#ffd98a` | `#ffe29a` |
| `--card` | `#1f1533` | `#3b2470` |
| `--edge` | `#7d66b0` | `#8d6ad6` |
| `--title-font` | serif stack | rounded stack |
| `--title-glow`, `--title-spacing` | as landing page | as landing page |
| `--card-radius` | 16px | 22px |

Without `data-look` (before `applyLook`, no JavaScript, or storage unavailable)
the page is in look "a": it is the rule on plain `body`.

### 15.2 Rules

| Element | Look |
|---|---|
| `:root` | `color-scheme: dark`; system font stack as before |
| `body` | `--bg` background, `--ink` text, 1.125rem, column of 42rem as before |
| `h1` | `--title-font`, `--title-spacing`, `--title-glow`, same size as the landing page |
| `#safety-text` | bold (as before), `--ink`, 0.25rem `--accent` bar on the left |
| `#camera-explainer`, `#detail-progress` | `--muted` |
| `#mode-badge` | card style (`--card`, 2 px `--edge`, `--card-radius`), `--ink`, `width: fit-content` |
| `button` | card style, `--ink`, `min-height: 3rem`, 1.25rem bold, margin right and below; `:hover` border `--accent`; `:disabled` dashed border and `--muted`, no opacity |
| `input[type="checkbox"]`, `label` | 1.5rem box (WCAG 2.2 target size), `accent-color: --accent`, label `--ink` |
| `#counter-panel` | card style, `--ink`, 0.9rem as before |
| `#preview` | `background: #000` as before, `--edge` border and `--card-radius` |
| `:focus-visible` | `outline: 3px solid var(--focus)`, offset 2px, on `button`, checkbox and `#counter-panel` |

No rule sets `display` on a button or on a paragraph, so the `hidden` attribute of
`#detail-btn` and `#detail-progress` keeps working. No rule sets `opacity`, so
disabled and busy buttons keep 7:1 text. There is no `animation`, `transition` or
`@keyframes`.

### 15.3 Contrast, calculated

`--ink` on `--bg` / `--card`: look a about 16.7 / 15.4, look b 15.5 / 12.6.
`--muted` on `--bg` / `--card`: look a 12.9 / 11.3, look b 13.0 / 10.5. Smallest
value 10.5:1, so the 7:1 floor has room. Focus ring against `--bg` and `--card`
is at least 3:1 (landing-page tests check the same values). The tests recompute
all of this from the values.

### 15.4 Forced colours

`@media (forced-colors: active)` sets `body` to `Canvas` / `CanvasText`, the
muted texts to `CanvasText`, buttons to `ButtonFace` / `ButtonText` with a
`ButtonText` border, disabled buttons to `GrayText`, cards to `Canvas` with a
`ButtonText` border, and every focus ring to `Highlight`. Borders stay: they are
the only thing that shows a card's edge when the background colour is replaced.
The preview keeps its black background rule.

### 15.5 Applying the look and the shell

`main.js` gets `import { applyLook } from '../../kit/look/look.js';` next to the
other kit imports and `applyLook();` as the first statement inside
`if (typeof window !== 'undefined') { … }`, before `createDeferredRegistration`.
Node tests import `main.js` without a `window`, so the call never runs there.
`../../kit/look/look.js` joins `shellUrls` (after `../../kit/config.js`), and
`OFFLINE_VERSION` and `version` go from "7" to "8".

Alternatives considered: (a) an inline module script in `index.html` would run
earlier but changes the page, which REQ-HM-48 point 9 keeps as it is; (b) a
shared `look.css` would need a second stylesheet link in each page. Both are
possible later if the first-frame flash of REQ-HM-49 turns out to matter.

### 15.6 Tests

`tests/look.test.js` (new, shared with Find by Voice and the landing page): the
look function and `applyLook`; the CSS rules above for this app, with the contrast
computed from the values; parity with `index.html`; `main.js` and manifest
wiring. The existing DOM, a11y, safety and offline tests run unchanged.

**Cache prefix (F15, spectrekit-core REQ-42).** `shell-manifest.json` gets `"cachePrefix": "spectrekit-hm-shell-v"` and `version` `"9"` (was `"8"`), so this app's worker no longer deletes the shell cache of Find by Voice or the landing page. The one change in the app's JavaScript is the constant `OFFLINE_VERSION` in `main.js`, now `'9'` so that it equals the manifest (team decision, 3 Dec; the earlier text here said the app's JavaScript does not change, which was wrong). Nothing else in `main.js` changes.
