# spectrekit-core — Design

Plain ES modules, no bundler, no framework. Every block is an async module
with `init()` / `start()` / `stop()` and communicates via dispatched events
or returned values. No shared mutable state crosses block boundaries.

---

## 1. Module Map

```
kit/
├── detect/
│   └── index.js          # capability detection (REQ-1 – REQ-3)
├── see/
│   ├── index.js          # camera + orchestration (REQ-4 – REQ-12)
│   ├── basic.js          # D-FINE small (default) / D-FINE nano runner via transformers.js WASM
│   ├── detail.js         # Florence-2 runner
│   ├── side.js           # side mapping + front-camera mirror (REQ-6 – REQ-7)
│   └── sentence.js       # sentence builder (REQ-13 – REQ-15)
├── hear/
│   └── index.js          # microphone + transcription (REQ-16 – REQ-19)
├── speak/
│   └── index.js          # local speech synthesis (REQ-20 – REQ-24)
└── net/
    ├── index.js          # fetch wrapper + counter (REQ-25 – REQ-28)
    ├── allowlist.js      # permitted origins (REQ-27)
    └── model-env.js      # transformers.js env online/offline config + synthetic-404 wrapper (REQ-35 – REQ-37)
```

Service worker lives at the repo root (`sw.js`), not inside `kit/`; it is
app-shell code, not a kit block.

---

## 2. Data Shapes

### 2.1 Detection (emitted by `kit/see/`)

```js
/**
 * @typedef {Object} Detection
 * @property {string}  label        - COCO class name or Florence sentence word
 * @property {number}  score        - confidence in [0, 1]
 * @property {Box}     box          - bounding box as frame fractions
 * @property {'left'|'center'|'right'} side - from user's point of view
 * @property {'basic'|'detail'}     mode
 * @property {string}  [description] - full sentence from Florence-2 (detail only)
 */

/**
 * @typedef {Object} Box
 * @property {number} x  - left edge as fraction of frame width
 * @property {number} y  - top edge as fraction of frame height
 * @property {number} w  - width as fraction of frame width
 * @property {number} h  - height as fraction of frame height
 */
```

### 2.2 See result event

```js
// window or EventTarget
new CustomEvent('see:result', {
  detail: {
    detections: Detection[],  // sorted by proximity then score
    mode: 'basic' | 'detail',
    frameTimestamp: DOMHighResTimeStamp,
    description?: string,     // mode 'detail' only: Florence-2 sentence;
                              // detections is [] then (sent by describeDetail())
  }
})
```

### 2.3 Progress event

```js
new CustomEvent('kit:progress', {
  detail: {
    block: 'see:basic' | 'see:detail' | 'hear',
    phase: 'download' | 'wasm-init' | 'model-init',
    loaded: number,   // bytes
    total:  number,   // bytes; 0 if unknown
  }
})
```

### 2.4 Hear result

`listenOnce()` resolves with this object (there is no 'hear:segment' event):

```js
{
  text:    string,
  startMs: number,
  endMs:   number,
}
```

### 2.5 Net record (internal)

```js
/**
 * @typedef {Object} NetRecord
 * @property {string} url
 * @property {string} origin
 * @property {number} bytes
 * @property {number} timestamp  - Date.now()
 * @property {boolean} allowed   - true when origin is on allow-list
 */
```

### 2.6 Net totals (public)

```js
/**
 * @typedef {Object} NetTotals
 * @property {number}                requestCount
 * @property {number}                totalBytes
 * @property {Record<string,number>} byOrigin
 * @property {number}                violations  - requests to non-allowed origins
 */
```

---

## 3. Module Interfaces

### 3.1 `kit/detect/index.js`

```js
/**
 * Run all capability checks.
 * Safe to call multiple times; result is memoised.
 * @returns {Promise<Capabilities>}
 */
export async function detect() {}

/**
 * @typedef {Object} Capabilities
 * @property {boolean} gpuReady              - WebGPU + shader-f16 available
 * @property {boolean} localVoicesAvailable  - ≥1 speechSynthesis localService voice
 * @property {'user'|'environment'|null} facingMode - null before camera grant
 */
```

### 3.2 `kit/see/index.js`

```js
/**
 * @param {SeeConfig} config
 * @returns {Promise<void>}
 */
export async function init(config) {}

/** Start the inference loop. Dispatches 'see:result' on window. */
export function start() {}

/** Stop the inference loop and release camera. */
export function stop() {}

/**
 * Load detail model in background.
 * No-op if gpuReady is false. Dispatches 'kit:progress' events.
 * @returns {Promise<void>}
 */
export async function loadDetail() {}

/**
 * True when Florence-2 is loaded and gpuReady, so describeDetail() will
 * return a detail sentence.
 * @returns {boolean}
 */
export function isDetailLoaded() {}

/**
 * Describe one frame (default: the live camera video, taken inside kit/see)
 * with Florence-2. On success dispatches 'see:result' with mode 'detail' and
 * a description. On failure returns { detections (with side), mode: 'basic' }
 * from the basic model and dispatches nothing.
 * @param {ImageLike} [imageLike]
 * @returns {Promise<{description: string, mode: 'detail'} | {detections: Detection[], mode: 'basic'}>}
 */
export async function describeDetail(imageLike) {}

/**
 * @typedef {Object} SeeConfig
 * @property {Capabilities}  capabilities
 * @property {string}        wasmPaths      - base URL for ONNX WASM files
 * @property {string}        basicModelUrl
 * @property {string}        detailModelUrl
 * @property {MediaStream}   [stream]       - optional pre-opened stream
 */
```

### 3.3 `kit/see/side.js`

```js
/**
 * Map a normalised box-centre-x to a side string.
 * @param {number} cx          - box centre x as fraction of frame width [0,1]
 * @param {boolean} isFrontCamera
 * @returns {'left'|'center'|'right'}
 */
export function toSide(cx, isFrontCamera) {}
```

Thresholds: `< 1/3` → `'left'`; `1/3–2/3` → `'center'`; `> 2/3` → `'right'` (team note, 4 Dec 2026: 0.4 and 0.6 in Kiro's version).  
When `isFrontCamera` is `true`, swap `'left'` and `'right'`.

### 3.4 `kit/see/sentence.js`

```js
/**
 * Build a short English sentence from a detection array.
 * Pure, synchronous, deterministic.
 * @param {Detection[]} detections
 * @returns {string}
 */
export function buildSentence(detections) {}
```

Ordering rule: sort by `box.y + box.h` descending (closest to bottom of frame
first), break ties by `score` descending. Take at most 2.

Output forms:
- 0 objects → `''`
- 1 object  → `'A <label>. To your <side>.'` / `'An <label>. In front of you.'`
- 2 objects → `'A <label> to your <side> and a <label> to your <side>.'`

Article rule: use `"An"` / `"an"` when the label's first character is a vowel
(`a e i o u`, case-insensitive); use `"A"` / `"a"` otherwise.

Side-phrase rule: use `"in front of you"` when `side === 'center'`; use
`"to your <side>"` for `'left'` and `'right'`. The phrase "to your center"
must never appear in output.

### 3.5 `kit/hear/index.js`

```js
/**
 * @param {HearConfig} config
 * @returns {Promise<void>}
 */
export async function init(config) {}

/** Stop a pending listenOnce() and release the recorder buffer. */
export async function stop() {}

/**
 * Record one short phrase and transcribe it on-device (REQ-17).
 * @param {{ maxDurationMs?: number }} [options]
 * @returns {Promise<{ text: string, startMs: number, endMs: number }>}
 */
export function listenOnce(options) {}

/**
 * @typedef {Object} HearConfig
 * @property {Function} [pipeline]  - transformers.js pipeline (or `loadModel`)
 * @property {object}   [recorder]  - { start(), stop() }
 * @property {object}   [models]    - overrides HEAR_MODELS in kit/config.js
 */
```

### 3.6 `kit/speak/index.js`

```js
/**
 * @param {SpeakConfig} config
 * @returns {Promise<void>}
 */
export async function init(config) {}

/**
 * Enqueue text. No-op when 'Speak results' toggle is false.
 * @param {string} text
 * @param {SpeakOptions} [options]
 */
export function speak(text, options) {}

/** Cancel current utterance and clear queue. */
export function cancel() {}

/** @returns {boolean} */
export function isSpeaking() {}

/**
 * Name of the selected local voice, or null when the device has none
 * (then speak() does nothing and the app shows the text).
 * @returns {string|null}
 */
export function getVoiceName() {}

/**
 * @typedef {Object} SpeakConfig
 * @property {object}   [speechSynthesis]
 * @property {Function} [getVoices]
 * @property {Function} [SpeechSynthesisUtterance]
 */

/**
 * @typedef {Object} SpeakOptions
 * @property {number} [rate]
 * @property {number} [pitch]
 * @property {number} [volume]
 */
```

### 3.7 `kit/net/index.js`

```js
/**
 * Install the fetch wrapper. Idempotent; safe to call once at app start.
 * @param {NetConfig} [config]
 */
export function install(config) {}

/** @returns {NetTotals} */
export function getTotals() {}

/** Reset all counters to zero (useful for tests). */
export function reset() {}

/**
 * Header set by the service worker on answers from the shell cache.
 * install()'s fetch wrapper records nothing for a response that has
 * `x-spectrekit-from-cache: 1` and returns it unchanged (REQ-39).
 */
export const FROM_CACHE_HEADER = 'x-spectrekit-from-cache';

/**
 * @typedef {Object} NetConfig
 * @property {string[]} [extraAllowedOrigins] - merged with allowlist.js
 */
```

### 3.8 `kit/net/allowlist.js`

```js
/** Permitted origins for outgoing requests. */
export const ALLOWED_ORIGINS = [
  'https://huggingface.co',
  'https://cdn-lfs.huggingface.co',
  // app own origin resolved at runtime via location.origin
];
```

### 3.9 `kit/net/model-env.js`

```js
/** Sentinel prefix used as env.localModelPath when offline. */
export const LOCAL_MODEL_PREFIX = '/__spectrekit_no_local_models__/';

/**
 * Configure the transformers.js env object for online or offline use.
 * Idempotent; safe to call on network state changes.
 * @param {Object} env - env object from '@huggingface/transformers',
 *   injected by the app (this module never imports transformers.js)
 * @param {Object} [options]
 * @param {boolean} [options.offline=false]
 * @param {Function} [options.baseFetch] - underlying fetch; defaults to
 *   env.fetch ?? globalThis.fetch
 * @returns {Object} env
 */
export function configureModelEnv(env, options) {}
```

Offline behaviour (REQ-35 – REQ-37, measurement M5): transformers.js
refuses to run with both `allowRemoteModels` and `allowLocalModels` set
to false, so offline mode uses the pair `allowRemoteModels = false` /
`allowLocalModels = true` with `env.localModelPath = LOCAL_MODEL_PREFIX`.
transformers.js then probes for optional sidecar files (e.g.
`tokenizer_config.json` for D-FINE) under that prefix from the page's
own origin; the installed `env.fetch` wrapper answers any URL whose
path starts with `LOCAL_MODEL_PREFIX` with a synthetic
`Response(null, { status: 404 })` without calling `baseFetch`, so the
network counter stays at zero after model caching. The wrapper is
tagged so a second `configureModelEnv(env, { offline: true })` call
re-uses the same wrapper instead of stacking a new one, and
`env.useBrowserCache` is never modified.

### 3.10 Cache hits are not network requests (REQ-39, finding F11)

`kit/net` wraps `fetch` in the page, but the service worker answers shell
files from CacheStorage after the wrapper has run, so the wrapper cannot
tell the two apart from the URL alone. Measured in Chrome with the network
off: the page counter showed 1 request, 26861777 bytes for
`onnx-wasm/ort-wasm-simd-threaded.asyncify.wasm`, served from the cache.

Chosen mechanism: `handleFetch` in `kit/offline/sw-core.js` returns
`markFromCache(cached)` for a cache hit, a new `Response` with the cached
body, status, status text and headers plus `x-spectrekit-from-cache: 1`.
`kit/net/index.js` checks the header right after `originalFetch` resolves
and, when it is `'1'`, returns the response without recording or measuring
it. A cache miss is fetched from the network and returned unmarked, so it
is counted.

Why not `PerformanceResourceTiming` (`transferSize === 0` with
`workerStart > 0`): it is only readable after the response ends and in
batches, it depends on browser details (cache entries from the HTTP cache
also have `transferSize 0`, Timing-Allow-Origin rules, Safari support for
`workerStart`), and node cannot test it. The header is set by our own code
in one place, is readable in every browser for same-origin responses, and is
tested in node. The constant exists in both `kit/net/index.js` and
`kit/offline/sw-core.js` (the blocks do not import each other); a test
keeps the two equal.

The worker file changed and `kit/net/index.js` is part of the cached shell,
so the shell cache version is bumped (`"2"` in both `shell-manifest.json`
files and `OFFLINE_VERSION` in both `main.js` files; the register URL `?v=`
changes with it and old shell caches are deleted on activate).

### 3.11 The loop must not depend on rendering callbacks (REQ-40, finding F12)

Measured by the team on 1 Dec (Chrome on the Mac, fresh profile, test window
behind another app): in every failed first visit the camera delivered frames
(readyState 4, currentTime advancing, track live) and the model had loaded,
but no `see:result` ever came. `kit/see/index.js` scheduled each tick with
`requestAnimationFrame`, which Chrome pauses for a covered window. With
occluded-window throttling off, 4 of 4 runs worked; with it on, 3 of 5
failed. Blind users often have the window covered or the screen dark
(VoiceOver screen curtain), so the loop must keep running there.

Chosen mechanism: `_scheduleNextFrame` uses `config.requestFrame` when a test
injects one, otherwise `globalThis.setTimeout(callback, 0)`. The next tick is
scheduled after the current inference has finished and been dispatched, so
there is never more than one inference in flight and the timer loop does not
spin. In a covered window Chrome throttles timers to about one per second;
that is below the speed of the model (median 1.34 s per picture), so the loop
is not slowed noticeably. The failure back-off is unchanged and still uses
`config.setTimeout`.

Why not `video.requestVideoFrameCallback` with a timer guard: it is a
rendering callback too and is paused in the same window, so the guard timer
would be the only path that fires there. In a visible window the plain timer
loop already works. One path is simpler to test and to reason about.

Other loops, checked by reading the JS files in `kit/` and `apps/` that
schedule work: none uses `requestAnimationFrame` or
`requestVideoFrameCallback`. The Find by Voice search loop (`search-loop.js`)
reacts to `see:result` events and uses `setTimeout` for its timeout. The
guiding sound (`guidance-player.js`) beats with `setTimeout`. Both counter
panels poll with `setInterval`. The microphone recorder is driven by audio
callbacks (`onaudioprocess`), which the browser keeps running. They need no
change.

Rule for new code: no loop that must keep running in a covered window may be
driven by `requestAnimationFrame` or `requestVideoFrameCallback`.

The shell files changed (`kit/see/index.js` is in both manifests), so the
shell version is bumped together with `OFFLINE_VERSION` in both apps
(Haunted Mirror `6`, Find by Voice `7`).

### 3.12 A returning visitor gets the current version (REQ-41, finding F14)

Measured by the team: after the files on the server were updated to offline
version 9, a profile that had version 8 still ran version 8. The worker
answers `main.js` and `shell-manifest.json` from the old cache, so the
version number the page sees never changes, and the worker script and its
imports did not change, so the browser never installs a new worker.

Chosen mechanism: the worker asks the network for the manifest on every
navigation. Two new functions in `kit/offline/sw-core.js`, `sw.js` keeps the
state:

```js
export const MANIFEST_TIMEOUT_MS = 3000;

/** Network manifest or null (never throws). cache: 'no-store', 3 s limit. */
export async function fetchNetworkManifest({ fetchImpl, manifestUrl, timeoutMs, setTimer, clearTimer }) {}

/**
 * null when nothing changes. Otherwise the new shell is precached under
 * cacheName(version) and { version, name, shellUrls } is returned. A failed
 * precache removes the new cache and returns null.
 */
export async function updateShellIfChanged({ caches, fetchImpl, manifestUrl, currentVersion, toShellUrls, timeoutMs, setTimer, clearTimer }) {}
```

In `sw.js` the fetch handler, for a request with `mode === 'navigate'` and a
known state, awaits one shared check (`_checkForUpdate`). If it returns a new
shell, the handler sets `_version`, `_currentCacheName` and `_shellUrls`, then
runs the existing `handleActivate` to delete the older shell caches, then
answers through `handleFetch` as before, which now reads the new cache. The
order is precache, switch, delete: a failure at any step before the switch
leaves the old cache in use and intact. One shared promise means two
navigations at once cause one precache.

Why every navigation and not only shell URLs: Find by Voice is also opened as
`?diag=1`. That address is not in the shell list, so the HTML would come from
the network while `main.js` came from the cache. Checking every navigation
makes the shell current before the page asks for its files, so the page and
its files are of one version.

Why `cache: 'reload'` for the precache: a static host sends `max-age`, and
`fetch` in a worker uses the HTTP cache. Without `reload`, the "new" cache
could be filled with the old files, which is the mix the requirement forbids.

Why not the alternatives:

- Stale-while-revalidate (serve the old shell, update in the background):
  the visitor gets the new version one load later than REQ-41 allows.
- Network-first for the whole shell: every online load downloads the shell
  again, and a slow network delays the page. The manifest is one small file
  with a 3 s limit.
- Waiting for the browser's own worker update: it depends on the worker
  script changing, which is the cause of F14.
- `skipWaiting` plus a page reload message: needs changes in the apps, which
  REQ-41 rules out, and reloads a page under the user's hands.

No registration change is needed. `updateViaCache: 'none'` in `register.js`
would only make the browser notice a changed worker script sooner; the check
above does not depend on it. This release changes `kit/offline/sw.js`, so
browsers install the fixed worker through the browser's normal update check;
the version bump (Haunted Mirror `7`, Find by Voice `13`) renames the cache
and the `?v=` of the register URL as before.

The worker's `self.fetch` is not the page's `fetch`. `kit/net` wraps only the
page, so the manifest check is never counted, online or offline (REQ-28).

Known limits, not changed here:

- The update blocks the navigation until the new shell is cached. The shell is
  about 42 MB on a first visit (measured, F10), so an update on a slow
  connection can take as long as a first visit. The 3 s limit covers only the
  manifest request.
- A page that was loaded before the switch and stays open in another tab can
  load a later file (for example the lazily imported transformers.js) from the
  new cache, because the old cache is deleted. Reloading that tab fixes it.
- Both apps have their own worker and cache, so each checks its own manifest.
  (Until REQ-42 the two caches shared one name prefix and deleted each other,
  see §3.13.)

### 3.13 One cache prefix per worker (REQ-42, finding F15)

Found by reading `kit/offline/sw-core.js`, not yet seen in a browser (the
team's checks used fresh profiles, one app at a time). `staleCaches` returned
every name that starts with `spectrekit-shell-v` and is not the worker's own
current name, and `handleActivate` deleted them. Haunted Mirror and Find by
Voice are two workers (different folders, different scopes) that live in one
profile and shared that prefix. Visiting the second app activated its worker,
which deleted the first app's cache; the first app's next offline reload then
found no shell. The update check of REQ-41 ends in the same `handleActivate`,
so it had the same effect. The landing page worker (landing-page REQ-LP-22)
would have been a third worker on the same prefix.

Chosen mechanism (team decision, 3 Dec): each manifest MAY name its prefix.

```js
export const DEFAULT_CACHE_PREFIX = 'spectrekit-shell-v';

/** The prefix if it is a string of [a-z0-9-] that ends with "-v" (and has a stem), else the default. */
export function parseCachePrefix(value) {}

/** prefix + version; one argument gives the old name. */
export function cacheName(version, prefix = DEFAULT_CACHE_PREFIX) {}

/** Only names that start with prefix and are not currentName. */
export function staleCaches(allNames, currentName, prefix = DEFAULT_CACHE_PREFIX) {}

export async function handleActivate({ caches, currentName, prefix }) {}

/** Prefix that cacheName(version, prefix) was built with. */
export function prefixOfCacheName(name, version) {}

/** Of the cached manifests, the one to restore a restarted worker from. */
export function chooseCachedManifest(candidates) {}
```

`sw.js` keeps one more state variable, `_prefix`, set from the manifest in
`_applyManifest` (install and restore). Every call of `cacheName`,
`handleActivate` and the update check passes it. `updateShellIfChanged` names
the new cache with the prefix of the network manifest; `sw.js` then sets
`_prefix` from the new cache name with `prefixOfCacheName`, so the return value
of `updateShellIfChanged` keeps its shape.

Why a validated string and not "anything": the prefix decides which caches a
worker deletes. A manifest is a file the site serves, but a typo such as an
empty prefix would make a worker delete every cache that starts with nothing,
including the model cache. The pattern `/^[a-z0-9-]+-v$/` rules out the empty
string, upper case, separators and anything that is not a cache-name-safe
word; an invalid value is not an error, it falls back to the default, so a
manifest from before this change keeps working.

Restore after a restart. The worker used `caches.match(manifestUrl)`, which
searches all caches in creation order. With the legacy caches left in place
(below), that would return the old manifest of the former naming (for example
version 8 in `spectrekit-shell-v8`) before the new one, the worker would serve
the old cache, and online it would precache the current version again at every
restart of the worker (about 42 MB). So `sw.js` opens each cache, reads the
manifest from it, and keeps only the manifests that lie in the cache named
`prefix + version` of their own values (what install writes). Of those it
takes one with its own prefix before one without. With no candidate it falls
back to the network as before.

Prefixes (manifest of each worker):

| Worker | Manifest | `cachePrefix` | Version |
|---|---|---|---|
| landing page (root) | `shell-manifest.json` | `spectrekit-landing-v` | `1` |
| Haunted Mirror | `apps/haunted-mirror/shell-manifest.json` | `spectrekit-hm-shell-v` | `9` (was 8) |
| Find by Voice | `apps/find-by-voice/shell-manifest.json` | `spectrekit-fv-shell-v` | `15` (was 14) |

`OFFLINE_VERSION` in each app's `main.js` is set to the manifest version
(`'9'`, `'15'`). It is the only change in app JavaScript; an earlier note said
the app JavaScript stays unchanged, which was wrong because
`tests/offline-apps.test.js` requires the two values to be equal.

A worker deletes every name that starts with its prefix, so no prefix may be
the start of another (a test checks the three, and a fork must keep the rule).
The model cache `transformers-cache` and any cache that does not start with
the worker's own prefix are never touched.

Honest limits:

- Caches of the former naming (`spectrekit-shell-v<n>`) are left in place.
  Deleting them from a new worker could break the other app offline until its
  own update. They are not a few MB: each is a full app shell, about 42 MB
  (measured, F10), up to one per app and possibly one more per app from the
  update visit below. A later release can delete the `spectrekit-shell-v*`
  names once the new workers have been out long enough; this one does not.
- The update visit of a returning visitor (by reading the code, not measured). Their browser still runs the
  worker from before this change. On the first navigation after the release
  that worker sees the raised manifest version, precaches the new shell into
  a cache of the old naming (`spectrekit-shell-v9`, `spectrekit-shell-v15`),
  switches to it and deletes the other old-naming caches, which can include
  the other app's. The browser meanwhile installs the new worker (its script
  changed), which downloads the shell a second time into the prefixed cache.
  So that one visit downloads the shell twice and leaves one old-naming cache
  behind, and the other app's offline reload can fail until that app has been
  opened online once. Without the version bump the old worker would do
  nothing and the new worker would download once; the bump was a team
  decision. It happens once per app and profile.
- An old-naming cache can only be removed by the new code; the old worker
  cannot be changed.
- A prefix is a rule for deleting, not a permission system. Two workers that
  are given the same prefix in their manifests would delete each other again.
- The root worker (landing page) has the scope of the whole site. Its update
  check (REQ-41) runs for every navigation it controls, so the first
  navigation from the landing page into an app that has no worker yet asks
  for the landing manifest once (3 s limit; it is the worker's own request,
  so the counter does not see it). Once the app's own worker is registered,
  the more specific scope of the app wins and the root worker is out of the
  way.

---

## 4. Error Handling

| Failure | Behaviour |
|---|---|
| WebGPU absent or shader-f16 missing | `gpuReady = false`; detail mode silently unavailable |
| Florence-2 load throws | stays in basic mode; logs error to console |
| Moonshine load throws | falls back to Whisper; logs reason to console |
| No local speech voice | `speak()` does nothing, `getVoiceName()` is `null`; the apps show the text and say once: "No voice found on this device. Results are shown as text." |
| Camera permission denied | `see.init()` rejects; caller shows a user-visible message |
| Microphone permission denied | `hear.init()` rejects; caller shows a user-visible message |
| Request to non-allowed origin | recorded in `violations`; logged to console; not blocked (observability only) |
| Service worker install fails | page works online without offline caching; console warning |

No block throws uncaught errors into `window.onerror`. All async init paths
resolve/reject cleanly. Fallback paths are silent in the UI; details go to
the console only.

---

## 5. Loading Order

```
1. kit/net install (synchronous, before any fetch)
2. detect() — parallel:
   a. navigator.gpu probe
   b. speechSynthesis.getVoices() (after voiceschanged)
3. kit/see/basic.js init  ← ONNX WASM + basic model  (emits kit:progress)
4. kit/hear/index.js init ← Moonshine (or Whisper)   (emits kit:progress)
5. kit/speak/index.js init ← local voice (none: text only)
6. First see:result fires → buildSentence → speak
7. kit/see/detail.js init [ONLY if gpuReady && user opted in] (background)
```

Steps 3–5 start in parallel. Step 6 fires as soon as step 3 and 5 are
ready. Step 7 never blocks step 6.

---

## 6. Correctness Properties (for property-based tests with fast-check)

The following properties hold for all valid inputs and are suitable for
`fast-check` arbitraries. Each maps to acceptance criteria in requirements.md.

| # | Property | fast-check strategy |
|---|---|---|
| P-1 | `buildSentence(dets)` contains at most 2 object references for any input array | `fc.array(detectionArb)` |
| P-2 | `buildSentence([])` is always `''` | constant |
| P-3 | `buildSentence` output length ≤ 120 characters for any ≤10 detections | `fc.array(detectionArb, {maxLength:10})` |
| P-12 | `buildSentence` output never contains the substring `"to your center"` for any input | `fc.array(detectionArb)` |
| P-13 | `buildSentence` output never contains `" a "` or starts with `"A "` immediately before a vowel-initial label | `fc.array(detectionArb)` with vowel-initial labels |
| P-4 | `toSide(cx, false)` for cx in [0, 1/3) is always `'left'` | `fc.float({min:0, max:0.3333})` |
| P-5 | `toSide(cx, false)` for cx in (2/3, 1] is always `'right'` | `fc.float({min:0.6667, max:1})` |
| P-6 | `toSide(cx, true)` mirrors `toSide(cx, false)`: left↔right, center unchanged | `fc.float({min:0, max:1})` |
| P-7 | `getTotals().totalBytes` equals `sum(records[*].bytes)` at all times | `fc.array(fc.nat())` applied as simulated requests |
| P-8 | `getTotals().requestCount` equals `records.length` | same |
| P-9 | queue depth never exceeds 2 pending utterances after any sequence of `speak()` calls | `fc.array(fc.string(), {maxLength:20})` |
| P-10 | after `cancel()`, `isSpeaking()` is `false` and queue length is 0, regardless of prior state | arbitrary prior call sequence |
| P-11 | a `Detection` with `score` outside [0, 1] is rejected or clamped before emission | `fc.float({min:-1, max:2})` |
| P-15 | for any mix of marked (cache) and unmarked (network) responses, `requestCount` equals the number of unmarked ones and `totalBytes` their byte sum | `fc.array(fc.record({fromCache: fc.boolean(), bytes: fc.nat()}))` |
| P-16 | for any sequence of server version changes, online loads, offline loads and worker restarts, every load is served from one version; online loads from the newest, offline loads from the last cached version; one shell cache remains (REQ-41) | `fc.array(fc.constantFrom('deploy','online','offline','restart'))` on the real `sw.js` with a fake `caches` and server |

---

## 7. Privacy Invariants

These are enforced by design, not by tests alone.

- Video frames are `ImageData` objects local to the inference call; they are
  never assigned to module-level variables or passed outside `kit/see/`.
- Audio buffers are released after each inference call in `kit/hear/`.
- `kit/net/` wraps `fetch` but does not log request bodies or response bodies.
- No `localStorage`, `IndexedDB`, or `sessionStorage` usage in any kit block.
- All model storage is `CacheStorage` keyed by URL; no personal data is
  co-located.
