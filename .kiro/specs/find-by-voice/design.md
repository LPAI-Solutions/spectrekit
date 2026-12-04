# find-by-voice — Design

Plain ES modules, no bundler, no framework. The app composes kit blocks
imported from `../../kit/`; it never talks to models directly. All logic that
can be pure is pure, so it runs under `node --test` with fast-check without a
browser.

---

## 1. Module Map

```
apps/find-by-voice/
├── index.html          # single HTML page; all structure is here
├── main.js             # app entry: wires kit blocks, state machine
├── ui.js               # DOM helpers: aria-live, button states, badge
├── camera.js           # camera init wrapper: getUserMedia → kit/see init
├── mic.js              # microphone init wrapper: getUserMedia → kit/hear init
├── matcher.js          # PURE: transcript → {class, confidence, alternatives} | null
├── direction.js        # PURE: (targetSpokenName, side, box) → message + optional size cue
├── search-loop.js      # rate-limited inference loop, side-change tracking, timeout
├── counter-panel.js    # network counter panel (same as haunted-mirror)
└── styles.css          # layout and visual styles only; no logic
```

Kit blocks consumed (not modified, not reimplemented):

```
kit/detect/index.js
kit/see/index.js
kit/see/side.js
kit/see/spoken-names.js     # [kit change, see §6]
kit/hear/index.js
kit/speak/index.js
kit/net/index.js
kit/config.js               # class list source of truth
```

---

## 2. Data Shapes

### 2.1 App state (module-level in `main.js`, never persisted)

```js
/**
 * @typedef {Object} AppState
 * @property {'loading'|'ready'|'listening'|'confirming'|'searching'|'error'} phase
 * @property {boolean} speakEnabled        - mirrors Speak results toggle
 * @property {string|null} targetClass    - raw COCO label, e.g. 'pottedplant'
 * @property {string|null} targetSpokenName - spoken form, e.g. 'potted plant'
 * @property {string|null} lastError      - 'camera-denied'|'mic-denied'|'model-failed'|null
 * @property {string|null} lastReportedSide
 * @property {number|null}  lastReportedAt - ms timestamp
 */
```

### 2.2 Matcher result (pure, `matcher.js`)

```js
/**
 * @typedef {Object} MatchResult
 * @property {string}  cls          - canonical COCO class name (raw label string)
 * @property {number}   score        - similarity score in [0, 1]
 * @property {Array}    alternatives - [{cls, score}] runner-ups, sorted desc
 * @property {boolean} ambiguous    - true when top two scores are within
 *                                      AMBIGUITY_TOLERANCE of each other
 */
```

### 2.3 Direction message (pure, `direction.js`)

```js
/**
 * @typedef {Object} DirectionMessage
 * @property {string} text  - e.g. 'Potted plant, to your left.'
 * @property {string} [sizeCue] - 'close' | 'far' | undefined (optional, from
 *                                box area fraction only; NEVER a distance)
 */
```

### 2.4 Guiding sound parameters (pure, `guidance.js`, optional task 8)

```js
/**
 * @typedef {Object|null} GuidanceParams
 * @property {number} pan         - [-1, 1]; sign matches side
 * @property {number} beatIntervalMs - decreases as box gets more central and larger
 * @property {boolean} centred     - true when centred and large (final tone)
 */
```

---

## 3. Module Interfaces

### 3.1 `apps/find-by-voice/matcher.js` (PURE)

```js
/** Filler words stripped from the transcript before matching. */
export const FILLER_WORDS = [
  'find', 'my', 'the', 'a', 'an', 'where', 'is', 'are',
  'look', 'for', 'show', 'me', 'please', 'can', 'you', 'i', 'want',
];

/**
 * Fixed alias table: alternative spoken names → canonical COCO class.
 * At minimum: mug→cup, phone→cell phone, mobile→cell phone, couch→sofa,
 * telly→tv, television→tv, 'tv monitor'→tv. Targets are raw detector
 * labels (D-FINE spells the class 'sofa', not 'couch').
 */
export const ALIASES = { /* ... */ };

/**
 * The 80 canonical COCO class names, imported from kit/config.js.
 */
export const COCO_CLASSES = [/* imported */];

/**
 * Match a transcript against the 80 class names and aliases.
 * Tolerates mis-heard words via normalised edit distance and
 * sound-alike comparison (metaphone or double-metaphone on tokens).
 * Pure, synchronous, no I/O.
 * @param {string} transcript
 * @returns {MatchResult|{tooLong: true}|null} null when no candidate exceeds
 *   MIN_SCORE; { tooLong: true } when more than 6 words remain after the
 *   filler words are dropped (REQ-FV-45)
 */
export function matchClass(transcript) {}
```

**Why the similarity scoring exists.** The team measured Moonshine tiny
at 29.5% word error rate on ten read sentences, non-native English speaker,
laptop microphone (2026-11-30). A blind exact match against 80 class names
would fail on most real utterances. The matcher therefore:

1. Lower-cases, strips punctuation, tokenises.
2. Drops filler words (FILLER_WORDS).
3. Strips a trailing plural "s" from each token.
4. Maps tokens through ALIASES.
5. Scores each remaining token against all 80 class names and alias keys
   using normalised Levenshtein distance plus a sound-alike (metaphone)
   comparison, taking the maximum of the two scores.
6. Returns the best candidate, runner-ups, and an ambiguity flag when the
   top two scores are within `AMBIGUITY_TOLERANCE` (default 0.15) of each
   other AND the top score is below 1 (not an exact class or alias match),
   so equal scores are always ambiguous.

Constants (pure, exported): `MIN_SCORE = 0.45`, `AMBIGUITY_TOLERANCE = 0.15`.

**Why the app invites a short sentence.** Single words are harder for speech
recognition than short sentences: a one-word utterance gives the model no
context. The prompt "Say what you are looking for" and the UI hint both ask
for a short phrase ("find my cup") rather than a bare word. No text in the
app promises accurate dictation.

### 3.2 `apps/find-by-voice/direction.js` (PURE)

```js
/**
 * Build the direction message for a found object.
 * Pure, synchronous.
 * @param {string} targetSpokenName - from the spoken-names table (§6)
 * @param {'left'|'center'|'right'} side - from kit/see/side.js
 * @param {Box|null} [box]          - bounding box, frame fractions
 * @returns {DirectionMessage}
 */
export function buildDirectionMessage(targetSpokenName, side, box) {}
```

Output forms:
- `'<Name>, to your left.'`
- `'<Name>, in front of you.'`
- `'<Name>, to your right.'`

The side mapping itself is delegated to `kit/see/side.js` (thresholds
1/3 and 2/3; 0.4 / 0.6 until the team change of 4 Dec 2026). The direction depends only on where the box lies in the picture.
**This is not a depth or distance measurement**, and the app never reports
metres or navigation guidance. The optional size cue (box area fraction ≥
0.25 → "close", < 0.05 → "far") uses only how much of the picture the box
covers; the UI note states: "'Close' means the object is large in the
picture, not that a distance has been measured." This is not a distance
measurement.

### 3.3 `apps/find-by-voice/search-loop.js`

```js
/**
 * Run the search for a target class.
 * - Samples kit/see basic results at most 2 per second (MIN_INTERVAL_MS = 500).
 * - Stops as soon as the target is detected and the direction has been spoken.
 * - After the first find, reports side changes at most every 2 s.
 * - Times out after SEARCH_TIMEOUT_MS (default 60000) with the message
 *   "I could not see it yet. Try turning slowly."
 * - Cancelled by cancel() (Escape or voice "stop").
 *
 * @param {SearchConfig} config
 * @returns {Promise<void>} resolves when found, timed out, or cancelled
 */
export function search(config) {}
```

Constants (exported, pure): `MIN_INTERVAL_MS = 500`,
`SIDE_REPORT_INTERVAL_MS = 2000`, `SEARCH_TIMEOUT_MS = 60000`.

The loop reads `see:result` events, filters for
`d.label === targetClass`, and calls back into `main.js` with the first
match and subsequent side changes. The label comparison uses the raw
label string (the model emits `tvmonitor`, not `tv`); the spoken message
uses the spoken name from the kit table.

### 3.4 `apps/find-by-voice/main.js` (state machine)

```
ready
  └─ Find button / Enter / Space
       └─ listening: speak "Say what you are looking for"
            ├─ hear transcript → matcher
            │    ├─ null → "I do not know that one." → ready
            │    ├─ ambiguous → confirming: "Did you mean <name>?"
            │    │     yes (voice or Y) → searching
            │    │     no (voice or N) → ready
            │    └─ match → searching
            └─ searching: search-loop for targetClass
                 ├─ found → speak direction message → keep watching side
                 │          changes (≤ every 2 s) until user acts
                 ├─ timeout (60 s) → "I could not see it yet. Try turning slowly." → ready
                 └─ Escape / voice "stop" → cancel → ready

every spoken message is also written to the aria-live region
```

### 3.5 `apps/find-by-voice/ui.js`, `camera.js`, `mic.js`, `counter-panel.js`

Same shape as the haunted-mirror modules (see that spec's design.md §3).
`mic.js` mirrors `camera.js`: `getUserMedia({ audio: true })` →
`kit/hear init()`; rejects with `{code:'mic-denied'}` on `NotAllowedError`.

### 3.6 Kit/hear one-shot transcription (KIT REQUIREMENT)

`kit/hear` first had `start()` / `stop()` and continuous `hear:segment` events
(spectrekit-core REQ-17, removed in the clean-up run: no live app used them).
Find by Voice needs a **single short phrase**. The kit exposes a one-shot call:

> `kit/hear` SHALL expose `listenOnce({maxDurationMs = 5000})` returning
> `Promise<{text: string, startMs: number, endMs: number}>` that starts
> recording, waits for the first segment (or a silence/endpointing
> boundary), stops, and resolves with the transcript.

This belongs to **kit task 9** in
`.kiro/specs/spectrekit-core/tasks.md` (kit/hear block). It is recorded
here as a requirement on the kit; no kit task is added in this spec, and
the app must not reimplement it.

---

## 4. HTML Structure (skeleton)

```html
<body>
  <header>
    <h1>Find by Voice</h1>
    <p class="safety-text">
      Not a mobility aid. Do not use it to identify medication or cross streets.
    </p>
  </header>

  <main>
    <!-- Camera/microphone explanation text — present before getUserMedia -->
    <p id="permission-explainer">...</p>

    <!-- Hint: short phrases work better; no dictation promise -->
    <p id="usage-hint">
      Say a short phrase, like "find my cup". Short phrases work better
      than single words. It knows 80 everyday objects.
    </p>

    <!-- Live camera preview -->
    <video id="preview" autoplay playsinline aria-hidden="true"></video>

    <!-- Mode badge -->
    <p id="mode-badge" aria-live="polite">
      Basic mode: finds 80 common objects and says their side.
    </p>

    <!-- Primary find button -->
    <button id="find-btn" autofocus>Find</button>

    <!-- Result / error region -->
    <p id="result-region" aria-live="assertive" aria-atomic="true"></p>

    <!-- Optional guiding sound toggle (task 8) -->
    <label>
      <input type="checkbox" id="guidance-toggle" checked>
      Guiding sound
    </label>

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
user clicks Find / Enter / Space
  └─► onFind()
        ├─ if phase !== 'ready': return
        ├─ speak("Say what you are looking for") + aria-live
        ├─ await kit/hear listenOnce()
        ├─ result = matchClass(transcript)
        │    ├─ result === null → speak "I do not know that one." → ready
        │    ├─ result.ambiguous → speak "Did you mean <spoken name>?"
        │    │     await yes/no (voice: yes/no/yeah/nope; key: Y/N)
        │    ├─ no → ready
        │    └─ yes/definite → search
        └─ search: loop see:result at ≤2 fps for targetClass
             ├─ match: msg = buildDirectionMessage(spokenName, side, box)
             │        speak(msg) + aria-live; stop loop; watch side changes
             ├─ 60 s timeout → speak "I could not see it yet. Try turning slowly." → ready
             └─ Escape / voice "stop" → cancel loop + mic → ready

see:result while watching after first find
  └─ side change AND (now - lastReportedAt ≥ 2000 ms) → speak new direction
```

---

## 6. Spoken-Names Table (KIT CHANGE, no kit task added here)

Measured fact (team, from the model's `config.json`, 2026-11-30): D-FINE's
`id2label` uses VOC-style spellings for six of the 80 classes —
`motorbike`, `aeroplane`, `sofa`, `pottedplant`, `diningtable`, `tvmonitor`.
The other 74 are the usual COCO names (e.g. `cell phone`, `hair drier`).

`kit/see/sentence.js` currently speaks the raw label, so Haunted Mirror
says "A diningtable". Requirement on the kit:

> `kit/see` SHALL provide one shared spoken-names table (a new
> `kit/see/spoken-names.js`, or a lookup in `sentence.js`) mapping raw
> labels to spoken names, used by BOTH apps. At minimum:
> `pottedplant` → "potted plant", `diningtable` → "dining table",
> `tvmonitor` → "TV", `sofa` → "couch or sofa" (pick one; the spoken value
> is a single fixed string, e.g. "couch"). `motorbike` and `aeroplane`
> are acceptable spoken forms and pass through unchanged. All other 74
> labels pass through unchanged.

This belongs to the sentence-builder work of **kit task 4** in
`.kiro/specs/spectrekit-core/tasks.md` (reopen/extend `kit/see/sentence.js`).
It is recorded here as a requirement on the kit; this spec adds no kit
task. The app imports the table from `kit/see/spoken-names.js` (or from
`sentence.js`) and never contains its own inline mapping.

The matcher's ALIASES map *spoken alternatives to the raw label* (telly →
`tvmonitor`); the spoken-names table maps *the raw label back to human
speech* (`tvmonitor` → "TV"). The two tables are separate and both live in
the kit; the alias table's canonical keys must equal the raw label strings
so the lookup round-trips.

---

## 7. Guiding Sound (OPTIONAL, task 8, droppable)

Web Audio only; no model, no download, no new dependency.

- **Stereo position**: `StereoPannerNode`, `pan = clamp((cx - 0.5) * 2, -1, 1)`
  — the sound comes from the side where the thing is. When
  `facingMode === 'user'`, pan mirrors exactly as `kit/see/side.js` does, so
  pan sign always matches the announced side.
- **Beat rate**: a short tick (oscillator envelope) repeated at
  `beatIntervalMs = f(distanceFromCentre, boxArea)` where
  `distanceFromCentre = |cx - 0.5| * 2`. Interval shrinks (faster beat) as
  the box centre nears the picture centre and as the box covers more of the
  picture. Range clamped to [150 ms, 1000 ms].
- **Final tone**: when `distanceFromCentre < 0.2` (box centre within ±10 %
  of the picture width around the centre) and box area fraction ≥ 0.06, a
  single clear tone (e.g. 880 Hz, 300 ms) then the sentence "Right in front of
  you." Reason for the numbers (team calculation, 2 Dec 2026; REQ-FV-63): a
  cup (about 100 cm²) covers about 0.08 of a laptop camera's picture at
  40 cm and 0.04 at 60 cm, so the first thresholds (0.1 and 0.25, which needs
  about 23 cm) were never reached with the cup held at a normal distance, and
  0.06 is reached at about 47 cm. "Larger in the picture" is not a distance
  measurement. The constants are `CENTRED_DISTANCE = 0.2` and
  `CENTRED_AREA = 0.06` in `guidance.js`.
- **Beat size scale**: the beat rate reaches its size maximum at a box area of
  0.25 (`BEAT_FULL_AREA`, its own constant). Before this change that number
  was shared with the centred threshold; the two are now separate so that the
  beat intervals stay exactly as they were. `POSITION_WEIGHT` and the
  150 – 1000 ms clamps are unchanged. The spoken "close" / "far" cue
  (`direction.js`, `CLOSE_AREA = 0.25`) is a different thing and is unchanged.
- **Gating**: no sound at all while the thing is not in view; the sound
  respects the "Speak results" toggle and its own "Guiding sound" toggle;
  both must be on.
- **Vibration**: `navigator.vibrate` on phones where it exists; never
  promised (iOS does not support it). Feature-detected, silently skipped.

The mapping from box to `{pan, beatIntervalMs, centred}` is a pure
function `guidance.js: paramsFor(box, facingMode)` with fast-check
properties P-FV-7, P-FV-8, P-FV-9 and P-FV-10 (centred is true exactly when
`distanceFromCentre < 0.2` and area ≥ 0.06). "Closer" may only come from box
size; the UI note says this is not a distance measurement.

Shell: `guidance.js` is in the offline shell, so `OFFLINE_VERSION` in
`main.js` and `version` in `shell-manifest.json` change together from `"8"`
to `"9"` (the worker URL gets `?v=9` from that version). No file is added.

No other task depends on this task; it can be dropped without affecting
REQ-FV-1 – REQ-FV-44 or tasks 1–7.

---

## 8. Error Handling

| Failure | `lastError` key | Message shown and spoken |
|---|---|---|
| Camera permission denied | `'camera-denied'` | "Camera access was denied. Please allow camera access and reload the page." |
| Microphone permission denied | `'mic-denied'` | "Microphone access was denied. Please allow microphone access and reload the page." |
| No camera device | `'no-camera'` | "No camera was found on this device." |
| Basic model load failed | `'model-failed'` | "The vision model failed to load. Please reload the page." |
| `listenOnce` returns empty transcript | — | Not an error; treat as "I do not know that one." path |
| No local speech voice (`getVoiceName()` is `null`) | — | Shown once in the result region at start-up, not spoken: "No voice found on this device. Results are shown as text." |

Error handler guarded by `if (state.lastError) return` so a repeated
rejection produces no second announcement (P-FV-6 analogue of P-HM-1/P-HM-2).

---

## 9. Loading Order

```
1. kit/net install()                           (before any fetch)
2. detect()                                    (parallel probes)
3. kit/speak init()                            (local voice; none: text only)
4. counter-panel.start()
5. Render initial UI; Find button enabled
   — camera and microphone NOT opened yet

On first Find activation:
6. camera.init() → kit/see init()              (camera, basic model)
7. mic.init() → kit/hear init()                (microphone, Moonshine/Whisper)
8. speak("Say what you are looking for") → listenOnce() → matchClass()
9. search() loop → direction message → speak
```

Permissions are requested on first user gesture, contextual, in the order
camera then microphone (both are explained in the explainer text before
the prompt appears).

---

## 10. Privacy Invariants

- `camera.js` and `mic.js` pass streams to `kit/see` / `kit/hear`; they
  never read frames or audio themselves.
- `main.js` reads `see:result` Detection arrays and `hear` transcripts only;
  it never accesses `ImageData`, canvas pixels, or audio buffers.
- `sessionStorage` stores one boolean key (`speakEnabled`); no frames, no
  audio, no transcripts.
- `kit/net` is installed before any `fetch`; the counter panel is always
  visible.
- No third-party URL in `index.html`, `main.js`, or any app module; no
  runtime dependency beyond the kit (fast-check is dev-only, for tests).

---

## 11. Correctness Properties (implementation mapping)

| # | Property | Implementation guarantee |
|---|---|---|
| P-FV-1 | Every class and alias maps to its class | `matcher.js` pure; `matchClass(alias)` returns the mapped canonical class |
| P-FV-2 | Case-insensitive | lower-casing before tokenising |
| P-FV-3 | Filler-insensitive | FILLER_WORDS dropped before scoring |
| P-FV-4 | Plural "s" stripped | trailing-s rule before alias lookup |
| P-FV-5 | No class word → no match | MIN_SCORE gate; score 0 when no token resembles any class |
| P-FV-6 | Direction message depends only on spoken name + side | `buildDirectionMessage` pure |
| P-FV-7 | Pan sign matches side | `paramsFor` pan = mirrored (cx−0.5)×2 |
| P-FV-8 | Beat interval decreases as box gets central and larger | monotonic clamped function of distanceFromCentre and area |
| P-FV-9 | No params when nothing in view | `paramsFor(null, _)` returns null |
| P-FV-10 | `centred` exactly when `distanceFromCentre < 0.2` and area ≥ 0.06 | `CENTRED_DISTANCE` and `CENTRED_AREA` in `guidance.js`, one comparison |

---

## 12. Offline Use (REQ-FV-46 – REQ-FV-48)

Same finding and same design as Haunted Mirror, design §10 of
`.kiro/specs/haunted-mirror/design.md` (finding F10 of the browser check).

```
apps/find-by-voice/
├── sw.js                  # import '../../kit/offline/sw.js';  (one line, no logic)
├── shell-manifest.json    # { "version": "1", "shellUrls": [ ... ] }
└── main.js                # registerOfflineWorker() after createApp()
```

- The worker lives in the app folder, so it controls `/apps/find-by-voice/`.
  A worker under `kit/offline/` would only control `/kit/offline/`, and a plain
  static host cannot send `Service-Worker-Allowed`.
- The kit worker finds `shell-manifest.json` next to the app's worker and
  resolves its relative `shellUrls` against `self.location`
  (`sw-core.js` compares absolute URLs).
- The shell list is: `./`, `./index.html`, `./styles.css`, `./main.js`,
  `./camera.js`, `./mic.js`, `./ui.js`, `./counter-panel.js`, `./matcher.js`,
  `./direction.js`, `./search-loop.js`, `./guidance.js`,
  `./guidance-player.js`; the kit modules in the static import graph of
  `main.js`: `kit/boot.js`, `kit/config.js`, `kit/net/{index,allowlist,model-env}.js`,
  `kit/detect/index.js`, `kit/see/{index,side,basic,transformers-loader,spoken-names}.js`,
  `kit/speak/index.js`, `kit/hear/{index,asr-loader,mic-recorder}.js`;
  `../../vendor/transformers.js/transformers.module.js`; the four files of
  `onnx-wasm/`; and `./shell-manifest.json`.
- Find by Voice does not import `kit/see/detail.js` or `kit/see/sentence.js`,
  so they are not listed.
- `main.js` calls `registerOfflineWorker()` after `createApp()` settles, not
  awaited, so the first Find is never delayed. The helper catches every
  error. `version` in `main.js` equals the manifest version (tested).
- `loadTransformers()` caches the imported module, but applies
  `configureModelEnv(env, { offline: !navigator.onLine })` on every call, so
  the camera path and the microphone path always see the current online
  state.
- The models stay with transformers.js (`env.useBrowserCache`); the worker
  does not cache them.
- Team step: offline reload in Chrome after one online visit and one Find.

---

## 13. First Visit (REQ-FV-49)

Finding F12 of the Haunted Mirror browser check, same design as section 11 of
`.kiro/specs/haunted-mirror/design.md`.

**No longer first limit here.** Find by Voice has no 10 s camera error. The
search timeout (`SEARCH_TIMEOUT_MS`, 60 s in `search-loop.js`) is started by
`search()`, which `main.js` calls only when the camera and the model are
ready, and it is already longer than the 30 s of Haunted Mirror. It is not
changed.

**"Still loading." until the first frame.** `main.js` notes when
`camera.init` dispatched `see:model-loading` and no vision load had finished
before; after that load `firstFramePending` is true until the first
`see:result` arrives. The search ticker (`startTicker`, every 10 s) now takes a
function for its text: it says "Still loading." while `firstFramePending`, and
"Still looking." after. In later searches (the camera is opened again for
every search, but the model is already loaded) it says "Still looking." from
the start. The ticker is the 10 s rule: the user is never without a message
for more than 10 s.

**Deferred worker.** Same `createDeferredRegistration` as in Haunted Mirror
(`kit/offline/register.js`). `createApp({ offline })` calls `hold()` when Find
is pressed, `trigger()` at the first find and at every normal cycle end
(`endCycle`: "I do not know that one.", too long, declined, search timeout),
and `release()` after an error (`failCycle`) or a stop (`cancelCycle`). The
bootstrap calls `arm()` after `createApp()` settled (30 s idle timer).

**Shell version.** `OFFLINE_VERSION` and `version` in `shell-manifest.json`
are both `"3"`.

---

## 14. Spoken Path for Blind Users (REQ-FV-50 – REQ-FV-54)

Measured by the team on 1 Dec 2026 with moonshine-tiny on the target Mac:
single object words were heard as nothing in 10 of 20 cases and right in 6 of
20; a sentence had 1 error in 11 words. So the app asks for a sentence, asks
again once instead of giving up, and offers a list that needs neither voice
nor typing.

### 14.1 Messages (`main.js`, `MESSAGES`)

| Key | Text |
|---|---|
| `prompt` | What are you looking for? Say it in a short sentence, like: find my, and then the thing. |
| `retry` | I did not catch that. Say it again, like: find my, and then the thing. |
| `tooLong` | Please say it in a short sentence, for example: find my cup. |
| `unknown` | I do not know that one. (unchanged) |

(`prompt` and `retry` were changed on 2 Dec 2026, see §17: their old example
"find my cup" was a valid command and was heard back from the loudspeaker.
`tooLong` ends the cycle without a listen and keeps its example.)

### 14.2 Listen loop

```
onFind
  attempt 0: say(prompt)   ┐ wait until the voice has really finished
  attempt 1: say(retry)    ┘ (waitForOwnVoice, §17) then listenOnce(5 s)
     cancel word          -> cancelCycle ("Stopped.")
     text empty           -> match is not called; next attempt
     match(text) == null  -> next attempt
     match.tooLong        -> endCycle(tooLong)           (one listen)
     match                -> leave the loop
  no result after MAX_LISTENS = 2 -> endCycle(unknown)   (Find enabled, focused)
  result.ambiguous -> confirm "Did you mean <name>?" (as before)
  otherwise        -> startSearch
```

`MAX_LISTENS` is a constant, so the property "at most two listens per cycle"
holds by construction and is tested over generated sequences.

### 14.3 Object list

`index.html` (after the result region, before Guiding sound):

```html
<p id="object-list-label">Or choose what to look for</p>
<p id="object-list-hint">...</p>
<ul id="object-list" role="listbox" tabindex="0"
    aria-labelledby="object-list-label" aria-describedby="object-list-hint"
    aria-disabled="false"></ul>
```

Pattern: ARIA listbox with `aria-activedescendant` (one Tab stop; the active
option is named by the attribute; `aria-selected` marks it). A native
`<select>` was rejected: in Chrome on Windows an arrow key on a closed select
changes the value and fires `change`, so the first arrow press would start a
search. Roving focus (`tabindex` on each option) was not used because the
options are made by script and the static page, and its Tab-order test, would
then have no Tab stop.

- `main.js` `buildObjectChoices(spokenName)` (pure, exported): the 80 entries
  `{cls, name}` from `COCO_CLASSES`, named by `kit/see/spoken-names.js`, sorted
  by `localeCompare` on the name. The app has no name table of its own.
- `ui.js` `populateObjectList(entries)` makes the `li role="option"` elements
  (`data-class` holds the raw label); `bindObjectList(onChoose)` handles
  ArrowUp/ArrowDown/Home/End (clamped, no wrap), Enter and Space (choose the
  active option) and click (choose the option clicked; this is what a screen
  reader's activate gesture sends). Both do nothing when the page has no
  list, so the other tests' DOM fakes are unaffected.
- `ui.js` `applyUpdate` sets `aria-disabled` on the list with the same phases
  that disable Find. The list stays a Tab stop.
- `main.js` `onChoose(cls)`: ignored unless `phase === 'ready'` and `cls` is one
  of the 80; otherwise `beginCycle('searching')` (so Escape works while the
  camera loads), `ensureCamera()` only, `startSearch(token, cls)`. The
  microphone is not opened. Voice cancel (`watchVoiceCancel`) runs only when an
  earlier Find has opened the microphone; otherwise Escape is the way to cancel.
  This is a known limit for touch-only use and is listed in the browser check.
- `beginCycle(phase)` is the start shared by `onFind` and `onChoose`.

### 14.4 Matcher (REQ-FV-54)

Measured transcripts and what changed:

| Transcript | Cause | Change |
|---|---|---|
| "Where's the coach?" | "coach" is not "couch" by edit distance (alias keys are exact or sound only) and the sound code of both is "k", too short to compare | `HEARD_AS`: `coach` -> sofa |
| "Where is my cell for?" | "phone" became the filler "for"; "cell" alone is 5 edits from "cell phone" | `HEARD_AS`: `cell` -> cell phone |
| "Where is the bordered plan?" | "plan" has the same sound code as the alias "plane": aeroplane 0.85 | `plan` added to `COMMON_WORDS` (matches exactly only, so no sound match); the span "borderedplan" then reaches pottedplant at 0.5 (6 edits of 12) |
| "Fint and I." | no class within range | none; `null` makes the app ask again |

Rules changed: one new table, one new word.

1. `HEARD_AS` (exported): measured mis-hearings -> class. Entries are matched
   **exactly only**, never by edit distance or sound. A sound match would be
   unsafe for a short key: "cell" has the code "sl", which "sail", "seal",
   "slow" and "silly" share. An exact entry has score 1, so it is never
   ambiguous and never loses to a fuzzy score.
2. `plan` in `COMMON_WORDS`. Common words only match a class name or alias
   exactly, which removes the sound match to "plane".

Why this adds no false hit: a new exact key can only fire when the speaker
says exactly that word ("coach", "cell", and their plurals). `COMMON_WORDS`
can only remove matches. The tests run both over the 80 spoken names (each
gives its own class, alone and in a request) and over every word of
`COMMON_WORDS` (alone and in a request: nothing matches), and over a common
word next to a class name (the class does not change). Known side effect:
a British speaker who says "coach" for a bus gets sofa; and "plan" said for
"plant" now asks again instead of giving aeroplane.

### 14.5 Shell version

`index.html` and `styles.css` are in the offline shell, so `OFFLINE_VERSION`
in `main.js` and `version` in `shell-manifest.json` both change from "3" to
"4". No file is added to or removed from `shellUrls`. (Clean-up run: shell
files changed again, `"6"`.)

---

## 15. Lights Out (REQ-FV-55 – REQ-FV-62)

An optional way to search with the screen off. The user finds the object by
the spoken directions and the guiding sound; the page shows nothing while it
runs. The point it makes: the app never needed the screen. It is described in
the UI and in this spec by what it does, never as imitating another person's
experience.

### 15.1 Page

```html
<button id="find-btn" ...>Find</button>
<button id="lights-out-btn" type="button" aria-describedby="lights-out-hint">Lights Out</button>
<button id="stop-btn" type="button" disabled>Stop</button>
<p id="lights-out-hint">Lights Out: search with the screen off. ...</p>
...
<div id="lights-out-layer" aria-hidden="true" data-on="false"></div>
<script type="module" src="main.js"></script>
```

- The layer is the last element of `<body>`, a sibling of header, main and the
  counter panel. It wraps nothing and has no `tabindex`, so no element is
  inside it and none is made `aria-hidden` or `inert`. The result region
  (`aria-live="assertive"`), the buttons, the list, the toggles and the safety
  text stay in the accessibility tree. The layer is `aria-hidden="true"` in
  the static HTML at all times; script changes only `data-on`.
- Dark and light are the same element with `data-on="true"` / `"false"`
  (opacity and visibility in CSS), not an element created and removed. A
  removed element could not fade out. "Removed" in REQ-FV-58 means
  `data-on="false"` and `visibility: hidden`.
- `pointer-events: none`: the layer is visual only and never takes a click or
  touch away from the page.
- CSS: `position: fixed; inset: 0; background: #000; z-index: 1000`;
  `transition: opacity 250ms linear` (250 ms is under the 300 ms limit);
  `@media (prefers-reduced-motion: reduce)` sets `transition: none`. A
  `:focus-visible` outline (3px, `#005fcc`) is set for `button`.
- Tab order: Find, Lights Out, object list, Guiding sound, Speak results,
  counter panel. Stop is disabled and so not a Tab stop, except while a cycle
  listens, confirms or searches. `ui.applyUpdate` disables Lights Out with the
  same phases as Find and enables Stop with `listening`, `confirming` and
  `searching`.
- Stop was added because Escape does not exist on a touch screen with a
  screen reader, and because P-FV-LO-3 names it. It calls `cancelCycle`,
  the same function as Escape.

### 15.2 `lights-out.js` (pure, no imports)

```
reduceLights(state, event) -> state     state = { shown, running }
  start                  running ? same : { shown: true, running: true }
  detection              same
  centred, button        { ...state, shown: false }     // search goes on
  timeout, escape, error { shown: false, running: false }
planLightsSettings({ speak, guidance }) -> { overridden, effective }
  speak && guidance  -> { overridden: false, effective: user }
  otherwise          -> { overridden: true,  effective: { speak: true, guidance: true } }
```

`main.js` keeps one `lights` state and changes it only through
`lightsEvent(name)`, which calls `reduceLights` and, when `shown` changed,
`ui.setLightsOutLayer(shown)`. So P-FV-LO-1 holds by construction on the model
and is tested again through `main.js`.

### 15.3 `main.js`

Flow of `startFind({ lightsOut })` (Find is `startFind({ lightsOut: false })`;
nothing changes for it):

```
onLightsOut (phase must be 'ready')
  beginCycle('listening')                         Escape and Stop work from here on
  applyLightsSettings()                           override when speech or sound is off
    overridden -> say("Speech and guiding sound are on for this search.")
  say("Lights out. Listen for the sound and the directions. Press Escape to stop.")
  waitForOwnVoice()                               until the speech has really ended (§17)
  stale? -> stop (cancelled meanwhile; teardown has restored everything)
  lightsEvent('start')                            the layer shows
  ... the same listen / retry / confirm / search code as Find ...
```

Events and where they come from:

| Event | Source | Layer | Cycle | "Lights on." |
|---|---|---|---|---|
| start | after the sentence | shown | running | no |
| detection | `onFound` (first find, side change) | unchanged | running | no |
| centred | guiding player reports the final tone, after `say("Right in front of you.")` | removed | running | yes, after the final message |
| button | click on any `<button>` that is not disabled (one listener on `document`, `ui.bindButtonActivation`) | removed | running | no |
| timeout | `endCycle` (60 s, "I do not know that one.", too long, declined) | removed | ended | no |
| escape | `cancelCycle` (Escape, "stop", Stop button) | removed | ended | no |
| error | `failCycle` | removed | ended | no |

`teardown(event)` is the one place where a cycle ends: it calls
`lightsEvent(event)` first, then stops the search, sounds, timers,
microphone and camera as before. The caller (`endCycle`, `failCycle`,
`cancelCycle`) says its last message and only then calls
`restoreLightsSettings()`. The error text is written after `teardown`, so the
screen is back when the message appears. "Lights on." is spoken only when the
layer was shown at the moment of the centred event, so a second centred report
in the same search says nothing.

**Settings override.** The final tone, and so the centred event, needs both
speech and the guiding sound (`guidanceActive()`). If either is off the search
could never bring the screen back, so Lights Out turns both on for this
search. `applyLightsSettings()` saves `{ speak, guidance }`, sets
`state.speakEnabled` and `state.guidanceEnabled`, and calls
`speak.setEnabled(true)`. It does not touch the checkboxes or
`sessionStorage` (`ui.js` writes storage only from the checkbox's own change
event). `restoreLightsSettings()` puts the saved values back after the last
message of the cycle has been handed to speech. When the saved speech value is
off, `state.speakEnabled` is set to off at once (the app says nothing more
aloud) but `speak.setEnabled(false)` waits until the speech has ended
(`untilSpeechEnds()`, §17), because
`setEnabled(false)` cancels the utterance in progress and would cut that last
message. When the user flips a checkbox
during the search, `onSpeakToggle` / `onGuidanceToggle` also update the saved
value, so the user's last explicit choice is what comes back.

**Order of the two notes.** With an override, the note comes first and the
sentence second; both go through `say()`, so both are spoken (queue of 2) and
the result region ends with the Lights Out sentence. A live region that
announces only its last text may skip the note; the note is the shorter
sentence and is not needed to use the app.

**Known limits.** (1) Without a local voice nothing is spoken (REQ-21 of the
core spec), so a dark screen would give only the guiding sound and the live
region; a user without a screen reader should not use Lights Out then. The
app does not block it. (2) Without Web Audio the guiding player is `null`,
the centred event cannot happen, and the user ends the search with Escape,
Stop or the timeout. (3) The layer covers the visible safety text and the
network counter; they stay in the accessibility tree and return with the
screen.

### 15.4 Shell

A file is added (`lights-out.js`), so `OFFLINE_VERSION` in `main.js` and
`version` in `shell-manifest.json` change together from `"7"` to `"8"`, and
`./lights-out.js` is added to `shellUrls`. No other file is added.

### 15.5 Tests (`tests/find-by-voice-lights-out.test.js`)

Real path: `createApp` with the real `ui.js`, `search-loop.js`,
`guidance.js`, `guidance-player.js` (fake AudioContext) and the real keyboard
and button bindings on purpose-built DOM fakes. Only camera, microphone, hear
and speech are test doubles, as in the other Find by Voice tests. Events are
made by what the user or the device does: a click or key on the button,
`see:result` events with boxes, the search timer firing, Escape, a click on a
button, a camera error. No handler is called directly.

P-FV-LO-3 runs on the real `index.html` (parsed) and real `ui.js`.


---

## 16. What the App Heard, and the Microphone Window (REQ-FV-65, REQ-FV-67)

Why: in the team listening test (2 Dec 21:10) nobody could tell from the page
whether the microphone heard nothing, the wrong words, or the app's own voice.
Two changes: the app shows the heard text (with two measured numbers on
request), and the recorder makes sure its audio context is running.

### 16.1 `kit/hear/index.js`: the two numbers

`measureSamples(samples) -> { durationS, peakPct }` is a new pure export.

- `durationS = round(samples.length / 16000 * 10) / 10` (one decimal). 16000
  is the rate the recorder interface already promises ("mono 16 kHz").
- `peakPct = min(100, round(max |sample| * 100))`. A `NaN` sample is ignored
  (a comparison with `NaN` is false); an infinite one counts as 100.
- An empty recording gives `{ durationS: 0, peakPct: 0 }`.

`listenOnce` resolves with `{ text, startMs, endMs, durationS, peakPct }`.
`finalize()` already holds the samples returned by `recorder.stop()`; it calls
`measureSamples` on them before it transcribes. One pass over an array that
exists anyway: no resampling, no filtering, no copy. The samples are still
discarded after transcription (REQ-FV-12); only two numbers leave the module.
A failed `recorder.stop()` gives the empty array and so 0 and 0.

### 16.2 `kit/hear/mic-recorder.js`: resume in `start()`

```
start()
  stream, ctx and the node graph as before
  if ctx.state !== 'running'          // 'suspended' or 'interrupted'
    await resumeContext()             // before the buffer is cleared
  buffer = []                         // recording begins
```

`resumeContext()` calls `ctx.resume()` (skipped when the context has no
`resume`), races it against a timer (`resumeTimeoutMs`, default 2000, option
for tests) and swallows a rejection or a throw. Reason for the timer: in
Chrome the promise of `resume()` stays pending while the page has had no user
gesture. Without a limit that case would turn "records silence" into "never
starts listening", which is worse. After the limit the recording attempt goes
on as before. The timer is cleared in every case. The `resume()` call in
`stop()` stays; it is harmless.

Open question for the browser check (AC-FV-83): whether Chrome and Safari
resume the context here. The page has had the Find click, which gives sticky
user activation in Chrome; Safari wants a gesture closer in time. The numbers
of REQ-FV-65 are how a tester finds out.

### 16.3 `heard-line.js` (new, pure, no imports)

```
HEARD_PREFIX    = 'I heard: '
HEARD_NOTHING   = 'I heard: nothing.'
HEARD_MAX_CHARS = 80
parseDiagSwitch(search) -> boolean       // URLSearchParams(search).get('diag') === '1'
formatHeardLine(transcript, measured|null) -> string
```

- `transcript` blank (empty or white space only) -> `HEARD_NOTHING`.
- Otherwise `HEARD_PREFIX + t`, where `t` is the transcript, or its first 80
  code points followed by `…` when it has more than 80. Code points
  (`Array.from`), so a cut never splits a surrogate pair. Exactly 80 is not cut.
- `measured` is `null` without the switch. With it, the line ends with
  `" (" + S.toFixed(1) + " s of sound, level " + L + " %)"`. A missing or
  non-finite value counts as 0; `L` is rounded and clamped to 0 – 100.
- The module has no DOM, storage, console or network code, so P-FV-12 runs on
  it directly. It is a new file because `ui.js` is DOM code and `main.js`
  is wiring; the shell manifest lists it (16.6).

### 16.4 Page and `ui.js`

```html
<p id="result-region" aria-live="assertive" aria-atomic="true"></p>
<p id="heard-line"></p>
```

`#heard-line` is a sibling directly after the result region, so it is not
inside the live region and has no live attribute: the line is read when the
user goes to it (browse mode, VoiceOver cursor), not on every update. It is
not a Tab stop, so the Tab order is unchanged. No new style is needed. The
safety text, the other elements and all existing ids are untouched.

`ui.setHeardLine(text)` sets `textContent` on `#heard-line` (`''` clears it)
and does nothing when the element is absent. It never uses `innerHTML`, so a
transcript such as `<b>cup</b>` appears literally.

### 16.5 `main.js`

- `createApp` reads the switch once: `diagOn = parseDiagSwitch(deps.locationSearch
  ?? globalThis.location?.search)`. The name `locationSearch` is used because
  `deps.search` is already the search loop. Nothing is stored.
- After every listen of the Find loop, with `text` the trimmed transcript:

```
cancel word                    clearHeard(); cancelCycle()
text is too long (REQ-FV-45)   clearHeard(); endCycle(tooLong)
match is a class (or ambiguous) clearHeard()
no match / empty text          setHeardLine(formatHeardLine(text, diagOn ? {durationS, peakPct} : null))
```

  The no-match case is the one that leads to the retry (first listen) or to
  "I do not know that one." (second listen). The second listen replaces the
  line of the first, so the line always describes the latest listen. A listen
  that matches clears it, so "I heard: nothing." never stands next to
  "Looking for cup." The confirmation listen (`confirm`) is not changed.
- `beginCycle` clears the line. Find, Lights Out and a list choice all start
  through `beginCycle`, so the three clear points of REQ-FV-65 are one line.
- `say()`, the messages and the speech calls are not changed. The line is not
  passed to `kit/speak`, `console`, storage or the network.

### 16.6 Shell

A file is added (`heard-line.js`), so `OFFLINE_VERSION` in `main.js` and
`version` in `shell-manifest.json` change together from `"9"` to `"10"`, and
`./heard-line.js` is added to `shellUrls` (after `./lights-out.js`). `kit/hear`
files are already in the shell. Haunted Mirror, the landing page and the rest
of the kit are not touched.

### 16.7 Tests

- `tests/hear-diagnostics.test.js` (new): `measureSamples` examples and
  property; `listenOnce` with a fake recorder (32000 samples at 16 kHz, peak
  0.25 -> 2.0 / 25; empty -> 0 / 0; peak 3 -> 100; `stop()` path); the real
  `createMicRecorder` with a fake `AudioContext` that starts suspended and
  delivers samples only after `resume()` (red before REQ-FV-67), already
  running (no `resume()` call), a rejected, a throwing and a never-settling
  `resume()`.
- `tests/find-by-voice-heard-line.test.js` (new): `heard-line.js` examples and
  P-FV-12; the app through `createApp` with the real `ui.js` on purpose-built
  DOM fakes (as `tests/find-by-voice-main.test.js`): lines with and without
  the switch, retry and final, clear points, spoken messages equal with and
  without the line, no `sessionStorage` writes, literal `<b>`; static checks on
  `index.html` and the source of the new code.
- `tests/offline-apps.test.js` runs unchanged (manifest covers the import graph
  of `main.js`, versions equal).

### 16.8 Known limits

- The numbers describe the recording as a whole. One loud click gives a high
  peak even when speech is quiet; `level` is a peak, not loudness.
- The numbers are measured after resampling to 16 kHz, so a peak between two
  samples of the original can read slightly lower.
- The line shows what the speech model returned, not what the person said. It
  shows nothing about the app's own voice being picked up, except that a
  transcript of the app's own prompt is easy to recognise in it.
- Anyone who can edit the address bar can switch the numbers on; they contain
  no personal data (a duration and a percentage).


---

## 17. Not Hearing Its Own Voice (REQ-FV-64)

Why: in the team listening test (2 Dec 21:10) the microphone opened after at
most `SILENCE_MAX_MS = 4000` ms, while the prompt (about 5 s with a normal
voice) was still playing, and recorded "... find my cup" from the
loudspeaker. The old helper `waitForSilence()` polled `speak.isSpeaking()`
every 100 ms and gave up after 4 s. All earlier tests used a silent speech stub
whose utterances ended at once.

### 17.1 `kit/speak`

Two additions; the existing API and its tests are unchanged.

- `whenIdle() -> Promise<void>`: resolves when nothing is playing or queued:
  `_speaking` is false, the queue is empty, no current utterance is held, and
  the browser's own `speechSynthesis.speaking` is false. If the end event
  comes while `speaking` is still true, the kit looks again every 50 ms
  instead of resolving early. `cancel()`, `setEnabled(false)`, `init()` and
  `_reset()` resolve every waiting promise. It has no time limit of its own.
- `pendingChars() -> number`: characters of the playing utterance and of the
  queued ones, for the app's limit.
- `_current` holds the utterance handed to `speechSynthesis.speak()` until its
  `end` or `error` event, so Chrome cannot garbage-collect it before `onend`
  fires. A late event of a cancelled utterance (Chrome reports it after the
  next utterance has started) does not clear `_current` of the new one, so it
  cannot make the kit look idle too early. The drain of the queue itself is
  unchanged.

### 17.2 `speech-wait.js` (new, no DOM, no imports)

```
createSpeechWaiter({ getSpeak, setTimer, clearTimer, warn })
  markSpoken()          the app handed text to kit/speak: the next listen waits
  untilSpeechEnds()     'idle' when whenIdle() resolves, 'limit' when the
                        emergency timer fires first
  waitForOwnVoice()     while markSpoken since the last wait:
                          clear the mark, untilSpeechEnds();
                          'limit' -> one warning, return (no pause)
                          'idle'  -> wait 300 ms, look again
emergencyLimitMs(chars) = 1500 + 120 * chars        (about 8 characters/s)
```

- The limit is sized when the wait starts, from `pendingChars()` (the text
  playing and queued at that moment), through the app's injectable timers, so
  the tests drive it with a fake clock. It is never a fixed number.
- The pause of 300 ms covers the room echo after the end event. It is
  applied once the kit reports idle; after an emergency limit there is none.
- A message handed over during the wait or during the pause sets the mark
  again, so the wait goes on until that message has ended too.
- With no `whenIdle` (a test double, or a kit build without it) the wait
  returns at once. With "Speak results" off or no local voice nothing is
  marked, so nothing is waited for.
- `warn` defaults to `console.warn`. It is called once per wait that hits the
  limit.

### 17.3 `main.js`

- `speakNow(text)` is the one place that hands text to `kit/speak` (`say`,
  the direction message, an error message); it calls `markSpoken()` unless
  speech is off or there is no local voice.
- `waitForOwnVoice()` replaces `waitForSilence()` at four places: the Lights
  Out start (before the layer is shown), the Find loop (prompt and retry),
  `confirm()` and `watchVoiceCancel()`. `restoreLightsSettings()` uses
  `untilSpeechEnds()` (it only needs the end of the last message).
- `SILENCE_POLL_MS` and `SILENCE_MAX_MS` are gone.
- `createApp` takes an optional `deps.warn` for the tests.

### 17.4 Messages

`MESSAGES.prompt` and `MESSAGES.retry` (table in §14.1) have no example that
is itself a command. The real matcher gives no class for the two whole texts
(both have 11 words after the filler words are dropped, more than `MAX_WORDS =
6`, so the result is `{ tooLong: true }`, which has no `cls`) and none for any
tail of them, which is what a microphone that opens late records (the tests
repeat this against the real matcher). Known limit: a short window from the
start or middle of the retry text that holds the word "catch" ("I did not
catch that. Say it", up to 6 words) would match `cat` (0.60, edit distance 2
by calculation). A tail never holds it: a tail that starts at "catch" has
9 words and is too long. That was also true of the earlier retry text.

### 17.5 Shell

A file is added (`speech-wait.js`), so `OFFLINE_VERSION` in `main.js` and
`version` in `shell-manifest.json` change together from `"10"` to `"11"`, and
`./speech-wait.js` is added to `shellUrls` (after `./heard-line.js`). Haunted
Mirror, the landing page and the rest of the kit are not touched.

### 17.6 Tests

- `tests/speak-idle.test.js` (new): `whenIdle()` and `pendingChars()` with a
  speechSynthesis stub whose end event the test fires.
- `tests/find-by-voice-speech-wait.test.js` (new): the real `main.js`, `ui.js`
  and `kit/speak` on a fake speechSynthesis whose utterances take time on a
  fake clock; first listen, retry, confirmation, voice cancel, Lights Out and
  the emergency limit; `createSpeechWaiter` and `emergencyLimitMs`; P-FV-11;
  the two new texts against the real matcher.
- `tests/find-by-voice-main.test.js` and `tests/find-by-voice-lights-out.test.js`:
  the texts and the three tests that polled `isSpeaking` now use `whenIdle`.
- Test durations are kept inside the emergency limit for the text they carry
  (a 17-character message cannot take 6 s: that is a voice below 3 characters
  per second, which the limit does not claim to cover). The prompt and the
  retry take the full 6 s.


---

## 20. The Look of the Landing Page (REQ-FV-69, REQ-FV-70)

Requirements: REQ-FV-69, REQ-FV-70. Shared module: landing-page design,
"Version 3". Files changed: `styles.css`, `shell-manifest.json`, two lines and
one constant in `main.js`. `index.html`, `ui.js`, `mic.js`, `guidance*.js`,
`lights-out.js`, `heard-line.js`, `speech-wait.js` and `kit/hear`, `kit/speak`,
`kit/see`, `kit/offline` are not touched.

### 20.1 Custom properties

Same table as Haunted Mirror §15.1 (the values of the landing page, subset for
apps), on `body` (look a) and `body[data-look="b"]` (look b). Without `data-look`
the page is in look "a".

### 20.2 Rules

| Element | Look |
|---|---|
| `:root` | `color-scheme: dark`; system font stack and `line-height` as before |
| `body` | `--bg` background, `--ink` text, 1.125rem, column of 42rem as before |
| `h1` | `--title-font`, `--title-spacing`, `--title-glow` |
| `#safety-text` | bold (as before), `--ink`, 0.25rem `--accent` bar on the left |
| `#permission-explainer`, `#usage-hint`, `#lights-out-hint`, `#object-list-hint`, `#guidance-note`, `#headset-note`, `#heard-line` | `--muted` |
| `#mode-badge`, `#counter-panel` | card style (`--card`, 2 px `--edge`, `--card-radius`), `--ink` |
| `button` | card style, `--ink`, `min-height: 3rem`, 1.25rem bold, margin right and below; `:hover` border `--accent`; `:disabled` dashed border and `--muted`, no opacity (Stop is disabled most of the time) |
| `input[type="checkbox"]`, `label` | 1.5rem box, `accent-color: --accent`, label `--ink` |
| `#object-list` | card style, `--ink`, scroll as before; `[aria-disabled="true"]` dashed border and `--muted` instead of `opacity: 0.6`; options `0.4rem 0.75rem` as before; `[aria-selected="true"]` is `--bg` on `--accent`, bold |
| `#preview` | `background: #000` as before, `--edge` border and `--card-radius` |
| `#lights-out-layer` and its `prefers-reduced-motion: reduce` rule | exactly as they are (REQ-FV-56): `#000`, fixed, 250 ms fade |
| `:focus-visible` | `outline: 3px solid var(--focus)`, offset 2px, on `button` (own rule, as the existing test expects), `input[type="checkbox"]`, `#counter-panel`; `#object-list:focus` keeps its selector and gets the same outline |

`#object-list:focus` stays `:focus` (not `:focus-visible`) as in the current file,
so a click on the list also shows the ring. The `button:focus-visible` rule is a
rule of its own with `outline: 3px solid`, which is what
`tests/find-by-voice-lights-out.test.js` checks; the colour changes from the fixed
`#005fcc` to `var(--focus)`.

No rule sets `display` on a button or paragraph, no rule sets `opacity` except
the layer's own, and nothing is animated.

### 20.3 Contrast, calculated

Pairs: `--ink` and `--muted` on `--bg` and `--card` (smallest 10.5:1, as in
Haunted Mirror §15.3) and `--bg` on `--accent` for the chosen list entry: look a
9.0:1, look b 8.7:1. All are at least 7:1. The tests recompute them.

### 20.4 Forced colours

As Haunted Mirror §15.4, plus: `#object-list` is `Canvas` with a `ButtonText`
border, the chosen entry is `Highlight` / `HighlightText`, and the three focus
rings and `#object-list:focus` use `Highlight`. The Lights Out layer and the
preview keep their rules: under forced colours the browser may replace their
black background, which is how the layer behaves today and is not changed here.

### 20.5 Applying the look and the shell

`main.js` imports `applyLook` and calls it first in the browser bootstrap, before
`createDeferredRegistration`, exactly as in Haunted Mirror §15.5. The FV privacy
test rejects the string `localStorage` in any app `.js` file, so the call is
`applyLook()` with no argument: the module reads the storage, `main.js` does not
mention it. `../../kit/look/look.js` joins `shellUrls`; `OFFLINE_VERSION` and
`version` go from "13" to "14".

### 20.6 Tests

`tests/look.test.js` (new, shared): the CSS rules above for this app, contrast from
the values, parity with `index.html`, `main.js` and manifest wiring, and a check
that the layer rules and the page are untouched. Unchanged and must stay green:
`find-by-voice-dom`, `-a11y`, `-lights-out`, `-headset-note`, `-heard-line`,
`-privacy`, `offline-apps`, `offline-update`.

**Cache prefix (F15, spectrekit-core REQ-42).** `shell-manifest.json` gets `"cachePrefix": "spectrekit-fv-shell-v"` and `version` `"15"` (was `"14"`), so this app's worker no longer deletes the shell cache of Haunted Mirror or the landing page. The one change in the app's JavaScript is the constant `OFFLINE_VERSION` in `main.js`, now `'15'` so that it equals the manifest (team decision, 3 Dec; the earlier text here said the app's JavaScript does not change, which was wrong). Nothing else in `main.js` changes.
