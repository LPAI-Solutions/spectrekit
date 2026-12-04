# spectrekit-core — Requirements

EARS notation is used throughout.  
Acceptance criteria are numbered **AC-N** and referenced in tasks.md.

---

## 1. Capability Detection (`kit/detect/`)

**REQ-1** While the page is loading, the system SHALL detect WebGPU availability by testing `navigator.gpu` and `adapter.features.has('shader-f16')`, then expose the result as a boolean `gpuReady`.

**REQ-2** While the page is loading, the system SHALL enumerate speech synthesis voices after the `voiceschanged` event and expose `localVoicesAvailable` as true when at least one voice has `localService: true`.

**REQ-3** While the user grants camera permission, the system SHALL report the resolved `facingMode` ('user' or 'environment') so downstream modules can apply the correct side mapping.

**Acceptance criteria**

- AC-1: When `navigator.gpu` is absent or `shader-f16` is not in the adapter feature set, `gpuReady` is `false`.
- AC-2: When `navigator.gpu` is present and `shader-f16` is present, `gpuReady` is `true`.
- AC-3: When `getVoices()` returns no entry with `localService: true`, `localVoicesAvailable` is `false`.
- AC-4: When at least one voice has `localService: true`, `localVoicesAvailable` is `true`.
- AC-5: The resolved `facingMode` matches the constraint accepted by `getUserMedia`.

---

## 2. See — Basic Mode (`kit/see/`)

**REQ-4** When the see block is initialised, the system SHALL load D-FINE small (`onnx-community/dfine_s_coco-ONNX`, dtype `q8`, score threshold 0.5) via the transformers.js object-detection pipeline on WASM using self-hosted `wasmPaths`; this model SHALL be the first model loaded. For slow devices, D-FINE nano (`onnx-community/dfine_n_coco-ONNX`, dtype `fp32`, score threshold 0.3) is a one-line alternative (change `BASIC_MODEL` in `kit/config.js`); no automatic switching occurs.

**REQ-5** While basic mode is running, the system SHALL run inference on each video frame and emit a result event containing an array of detections, where each detection has `label`, `score`, `box` (`{x,y,w,h}` as fractions of frame dimensions), and `side` (`'left'|'center'|'right'`).

**REQ-6** When deriving `side`, the system SHALL apply the threshold rule: box-centre-x < 1/3 → `'left'`; 1/3–2/3 → `'center'`; > 2/3 → `'right'`. **Team note, 4 Dec 2026 (outside Kiro, with our AI assistant):** the centre was 0.4–0.6 in Kiro's version.

**REQ-7** When `facingMode` is `'user'`, the system SHALL swap `'left'` and `'right'` in the output so directions are from the user's point of view.

**REQ-8** The system SHALL never store or transmit video frames; inference results SHALL be discarded after the result event is dispatched.

**Acceptance criteria**

- AC-6: A result event is emitted for each processed frame and contains at least `label`, `score`, `box`, and `side`.
- AC-7: When box-centre-x is 0.2, `side` is `'left'` for environment camera and `'right'` for user (front) camera.
- AC-8: When box-centre-x is 0.5, `side` is `'center'` for both facing modes.
- AC-9: When box-centre-x is 0.8, `side` is `'right'` for environment camera and `'left'` for user camera.
- AC-10: `score` is in the range [0, 1].
- AC-11: No network request is made after WASM and model files are cached (net counter stays at zero).

**REQ-40** (browser finding F12) The see loop SHALL NOT depend on rendering callbacks. The system SHALL schedule each inference tick with a timer (`setTimeout`), not with `requestAnimationFrame` or `requestVideoFrameCallback`, so that detection continues while the window is covered by another window or the screen is dark (Chrome pauses rendering callbacks then). The failure back-off (REQ-5 loop: 250 ms doubling to 4 s, stop after 5 failed frames) SHALL be unchanged. No other loop in `kit/` or `apps/` SHALL be driven by a rendering callback.

**Acceptance criteria (REQ-40)**

- AC-53: With `requestAnimationFrame` present but never calling back, the see loop still dispatches `see:result` events, and `requestAnimationFrame` is never called.
- AC-54: With no `requestFrame` injected, the loop dispatches one `see:result` per completed inference and none after `stop()`; an injected `requestFrame` is still used when given.
- AC-55: The failure back-off is unchanged: attempts 1–5, delays 250 / 500 / 1000 / 2000 ms, then one `see:error` and a stopped loop.

---

## 3. See — Detail Mode (`kit/see/`)

**REQ-9** When `gpuReady` is `true`, the system SHALL offer a 'Detail (184 MB)' opt-in that loads Florence-2-base-ft q4f16 via transformers.js v4 on WebGPU in the background.

**REQ-10** When detail mode is active and the app asks for a description of a frame (`describeDetail()`), the system SHALL emit a `see:result` event with `mode: 'detail'` and a `description` string (a full sentence from Florence-2). The basic loop keeps emitting `mode: 'basic'` results with detections; it does not run Florence-2 per frame (Florence-2 takes seconds per frame; haunted-mirror design §11). When Florence-2 fails, `describeDetail()` returns the basic detections of the same frame instead and emits no detail event.

**REQ-11** When `gpuReady` is `false`, the system SHALL remain in basic mode silently without emitting an error.

**REQ-12** While the detail model is loading, the system SHALL emit `progress` events with `{phase: string, loaded: number, total: number}` so the UI can show a progress indicator.

**Acceptance criteria**

- AC-12: When `gpuReady` is `false`, detail mode is never activated and no Florence-2 load is attempted.
- AC-13: When detail mode is active, the `see:result` event of `describeDetail()` has `mode: 'detail'` and a non-empty `description` field (tested through the real `kit/see` path in `tests/haunted-mirror-detail.test.js`).
- AC-14: `progress` events are emitted at least once per 10 MB of model data downloaded.
- AC-15: The detail model loads silently in the background and does not block the first basic-mode result.

---

## 4. Sentence Builder (`kit/see/sentence.js`)

**REQ-13** When a detection array is provided, the system SHALL produce a single English sentence of at most two objects, ordering by proximity (smallest box-centre distance from bottom of frame, i.e. largest y+h value) then by score descending as a tie-breaker.

**REQ-14** When producing a sentence, the system SHALL use the article "An" before labels whose first character is a vowel (a, e, i, o, u, case-insensitive) and "A" otherwise. For side `'center'` the system SHALL use "in front of you" instead of "to your center". The resulting forms are: one object → `'A <label>. To your <side>.'` / `'An <label>. In front of you.'`; two objects → `'A <label> to your <side> and a <label> to your <side>.'` with matching article and side-phrase for each object.

**REQ-15** When the detection array is empty, the system SHALL return the empty string `''`.

**Acceptance criteria**

- AC-16: Given three detections, the sentence contains exactly two object references.
- AC-17: Given one detection, the sentence matches the form `'A <label>. To your <side>.'` for consonant-initial labels and non-center sides, `'An <label>. To your <side>.'` for vowel-initial labels and non-center sides, and `'An <label>. In front of you.'` / `'A <label>. In front of you.'` for side `'center'`.
- AC-17a: The article "An" is used when the label's first character is a, e, i, o, or u (case-insensitive); "A" is used otherwise.
- AC-17b: The phrase "in front of you" is used instead of "to your center" whenever side is `'center'`; the phrase "to your center" never appears in any output.
- AC-18: Given zero detections, the sentence is `''`.
- AC-19: The function is pure and synchronous (no I/O, no state).
- AC-20: The sentence never exceeds 120 characters.

---

## 5. Hear (`kit/hear/`)

**REQ-16** When the hear block is initialised, the system SHALL attempt to load Moonshine tiny int8; if that fails, it SHALL fall back to Whisper tiny.en and log the failure reason to the console only.

**REQ-17** When `listenOnce()` is called, the system SHALL record one short phrase, transcribe it on-device, and resolve with `{text: string, startMs: number, endMs: number}`. An empty transcript resolves with `text: ''`, not an error. (Continuous segment mode, `onSegment` and the `hear:segment` event were removed in the clean-up run: no live app used them; they were written for the cancelled Grandma's Tapes.)

**REQ-18** (removed in the clean-up run) The `modelName` getter, `getModelName()` and `isReady()` had no user in a live app. Which model was loaded is checked in the tests through the loader calls.

**REQ-19** The system SHALL never send audio data to a remote endpoint under any circumstances.

**Acceptance criteria**

- AC-21: When Moonshine loads successfully, only the Moonshine tiny int8 model is requested from the loader.
- AC-22: When Moonshine fails to load, Whisper tiny.en is loaded as the fallback and the failure is logged to the console.
- AC-23: Each `listenOnce()` result carries `text`, `startMs`, and `endMs`.
- AC-24: `startMs < endMs` for every `listenOnce()` result.
- AC-25: No outgoing network request is made after model files are cached.

---

## 6. Speak (`kit/speak/`)

**REQ-20** When `speak(text)` is called and a local voice is available, the system SHALL use `speechSynthesis` restricted to voices where `localService: true`.

**REQ-21** When no local voice is available, the system SHALL NOT speak and SHALL NOT call any remote TTS API; `getVoiceName()` returns `null`. The apps then show the results as text and say so once in the result region: "No voice found on this device. Results are shown as text." (The Kokoro-82M fallback was removed in the clean-up run: no app passed a loader, so it was dead code.)

**REQ-22** The system SHALL maintain an utterance queue with a maximum depth of 2; when the queue is full, the oldest pending utterance SHALL be cancelled before the new one is enqueued.

**REQ-23** When the 'Speak results' toggle is `false`, the system SHALL produce no audio output even when `speak()` is called.

**REQ-24** When `cancel()` is called, the system SHALL stop the current utterance and clear the queue immediately.

**Acceptance criteria**

- AC-26: When `localVoicesAvailable` is `true`, the voice used has `localService: true`.
- AC-27: When `localVoicesAvailable` is `false`, `getVoiceName()` is `null`, `speak()` creates no utterance, and the apps write "No voice found on this device. Results are shown as text." to the result region once.
- AC-28: When three `speak()` calls are made in rapid succession, only two utterances are queued.
- AC-29: When the toggle is `false`, `isSpeaking()` returns `false` immediately after `speak()`.
- AC-30: After `cancel()`, `isSpeaking()` returns `false` and the queue length is 0.

---

## 7. Network Counter (`kit/net/`)

**REQ-25** The system SHALL wrap the global `fetch` function to intercept every outgoing request, recording `origin`, `url`, `bytes` (response `Content-Length` or measured body size), and `timestamp`.

**REQ-26** The system SHALL expose `getTotals()` returning `{requestCount: number, totalBytes: number, byOrigin: Record<string, number>}`.

**REQ-27** The system SHALL declare a static allow-list of permitted origins (Hugging Face model CDN and the app's own origin); the counter SHALL flag any request not on the allow-list.

**REQ-28** When the network counter is queried after models are cached and the app is running offline, `requestCount` SHALL be 0.

**Acceptance criteria**

- AC-31: `getTotals().totalBytes` equals the sum of all recorded per-request bytes.
- AC-32: `getTotals().requestCount` equals the number of recorded requests.
- AC-33: `byOrigin['huggingface.co']` reflects only requests to that origin.
- AC-34: A request to an origin not on the allow-list sets a `violations` counter ≥ 1.
- AC-35: After model cache is warm and the app is loaded offline, `getTotals().requestCount` is 0.

---

## 8. Offline (`kit/net/`, service worker)

**REQ-29** When the service worker is installed, it SHALL precache the app shell (HTML, CSS, entry JS, self-hosted WASM files).

**REQ-30** When a model is downloaded for the first time, it SHALL be stored in the browser Cache API under a versioned cache name.

**REQ-31** When the app loads with no network connection and all models are cached, all features SHALL be available without any network request.

**Acceptance criteria**

- AC-36: After first load and model download, disabling the network and reloading the page results in a fully functional app.
- AC-37: The service worker responds to `fetch` events for the app shell from the cache without hitting the network.
- AC-38: Cached model files are served from CacheStorage, not re-downloaded (net counter stays at 0 after warm cache).

**REQ-35** When the app is offline and `configureModelEnv` is called with `offline: true`, the system SHALL set `env.allowRemoteModels = false` and `env.allowLocalModels = true` (the only valid offline pair for transformers.js) and SHALL set `env.localModelPath` to `LOCAL_MODEL_PREFIX` so that any sidecar-file probes transformers.js issues are routed through the controlled fetch wrapper rather than the real network.

**REQ-36** When `configureModelEnv` installs the offline fetch wrapper, the wrapper SHALL intercept any request whose URL path starts with `LOCAL_MODEL_PREFIX` and return a synthetic `Response(null, { status: 404 })` without calling the underlying fetch; all other URLs SHALL be forwarded to the underlying fetch unchanged. This ensures that optional sidecar files absent from D-FINE (e.g. `tokenizer_config.json`) generate zero real network requests, keeping the network counter at zero after model caching.

**REQ-37** `configureModelEnv` SHALL be idempotent: calling it a second time with the same `offline` value SHALL apply the same configuration flags without installing an additional wrapper layer around an already-installed wrapper. The function SHALL never modify `env.useBrowserCache`.

**Acceptance criteria**

- AC-42: When `configureModelEnv(env, { offline: true })` is called, `env.allowRemoteModels` is `false`, `env.allowLocalModels` is `true`, and `env.localModelPath` equals `LOCAL_MODEL_PREFIX`.
- AC-43: When the offline wrapper intercepts a URL whose path starts with `LOCAL_MODEL_PREFIX`, it returns a `Response` with `status: 404` and the underlying `baseFetch` is not called (call count remains 0).
- AC-44: When the offline wrapper receives a URL that does not start with `LOCAL_MODEL_PREFIX`, it calls `baseFetch` exactly once and returns its result.
- AC-45: Calling `configureModelEnv(env, { offline: true })` twice installs the same wrapper function (reference-equal); the second call does not add a second wrapping layer.
- AC-46: For any string appended to `LOCAL_MODEL_PREFIX` as a URL path, `baseFetch` is never called (property test with fast-check).

**REQ-39** (browser finding F11) The network counter SHALL count only real network requests. The service worker SHALL mark every response it answers from the shell cache with the header `x-spectrekit-from-cache: 1` (a copy of the cached response; status, status text, other headers and body unchanged). `kit/net` SHALL NOT record a request, and SHALL NOT measure its bytes, when the response carries that mark, and SHALL still return the response unchanged to the caller. A shell-cache miss that goes to the network, and any other network answer, SHALL be counted as before. When the shell cache is served by a changed worker, the shell cache version SHALL be bumped together with `OFFLINE_VERSION` in both apps' `main.js`.

**Acceptance criteria (REQ-39)**

- AC-49: A response marked `x-spectrekit-from-cache: 1` leaves `requestCount`, `totalBytes`, `byOrigin` and `violations` unchanged.
- AC-50: A response without the mark is counted with its bytes, as before.
- AC-51: A shell-cache miss that the worker fetches from the network is not marked and is counted; a shell-cache hit is marked and not counted.
- AC-52: The response returned to the caller is the one the fetch produced: same status, headers and unread body.

**Property**

- P-15: For any sequence of cache hits and network answers, `requestCount` equals the number of network answers and `totalBytes` equals the sum of their bytes.

**REQ-41** (browser finding F14, 2 Dec 19:40) When the device is online, a visitor who already has an older version of an app SHALL get the current version at the latest on the next page load after the files on the server changed. The page SHALL never mix files of two versions in one load. Cause: the worker serves the shell cache-first, the version number lives in `main.js` and `shell-manifest.json`, which come from the old cache, and neither `apps/<app>/sw.js` nor `kit/offline/sw.js` changed, so the browser never installed a new worker. Mechanism (kept small):

1. On every navigation request, the worker SHALL fetch `shell-manifest.json` (next to the worker) from the network with `cache: 'no-store'` and a time limit of 3000 ms (`MANIFEST_TIMEOUT_MS`). The limit covers the manifest request only.
2. When the network manifest has a `version` that differs from the version of the shell cache the worker serves, the worker SHALL precache every file of the new manifest into a new cache named for the new version (bypassing the browser's HTTP cache, `cache: 'reload'`), then switch to that cache, then delete the older shell caches, and SHALL answer that navigation and the files it loads from the new cache.
3. When the versions are equal, the worker SHALL NOT precache and SHALL NOT delete anything.
4. When the manifest cannot be fetched in time (offline, slow network, error status, no valid manifest), or the precache of the new shell fails, the worker SHALL serve the cached version as before and SHALL NOT delete any cache; a partly filled new cache is removed.
5. Offline behaviour stays as in REQ-28, REQ-31 and REQ-39: the manifest check is made by the worker, not by the page, so it is never recorded by `kit/net`; every answer from a shell cache keeps `x-spectrekit-from-cache: 1`. Caches that do not belong to the shell (the model cache of transformers.js) are never touched.
6. Only `kit/offline/` changes. The apps' own logic does not change. `OFFLINE_VERSION` and the manifest `version` of both apps are raised by one together, so this change reaches the browsers that run the fixed worker.

**Acceptance criteria (REQ-41)**

- AC-56: With cached version "8" and a network manifest "9", a navigation is answered with the version-9 files from `spectrekit-shell-v9`, the files it loads are version 9, `spectrekit-shell-v8` is deleted, and the manifest request had `cache: 'no-store'`.
- AC-57: With equal versions there is no precache and no deletion; the only request is the manifest check.
- AC-58: When the manifest request fails, answers with an error status, returns something that is not a manifest, or takes longer than 3000 ms (not before), the cached version is served and nothing is deleted.
- AC-59: When the precache of the new version fails, the cached version is served, the half-filled new cache is removed and nothing else is deleted.
- AC-60: Offline, a reload is answered from the shell cache, every answer carries `x-spectrekit-from-cache: 1` (also after an update), and the page counter `requestCount` is 0.
- AC-61: A cache that is not a shell cache (`transformers-cache`) is not deleted by an update.
- AC-62: A request that is not a navigation causes no manifest request; two navigations at the same time cause one precache; a navigation to an address that is not in the shell (for example `?diag=1`) is checked too.
- AC-63: Both apps' `OFFLINE_VERSION` equal their manifest `version`, raised by one (Find by Voice "13", Haunted Mirror "7"); `kit/offline` has no URL in code.
- AC-64 (team step, Chrome): with a profile that runs an older version, after the files on the server changed, one reload shows the new version (the cache name and the version shown in DevTools); with the network off the reload still works and the panel shows "Since load: 0 requests". Not claimed until a person has done it.

**Property**

- P-16: For any sequence of server version changes, online loads, offline loads and worker restarts, every load is served entirely from one version, an online load is served from the newest server version, an offline load from the version cached last, and exactly one shell cache exists after each load.

**REQ-42** (finding F15, 3 Dec; found by reading the code, not yet seen in a browser) Every service worker SHALL create, switch and delete only its own shell caches. Cause: `staleCaches` deleted every cache whose name starts with `spectrekit-shell-v` except the worker's own current one, and all workers used that same prefix. Haunted Mirror and Find by Voice have different scopes and are therefore two workers in one browser profile, so the app visited second deleted the shell cache of the app visited first, and that app's offline reload failed until its next online visit. The landing page worker (REQ-LP-22) would have been a third worker with the same problem. This requirement changes the cache naming rule of REQ-29 and REQ-41: until now the name was always `spectrekit-shell-v<version>`; from now on it is `<prefix><version>`.

1. The manifest (`shell-manifest.json`) MAY carry an optional `"cachePrefix"`. A valid prefix is a string that consists only of the characters `a-z`, `0-9` and `-`, ends with `-v`, and has at least one character before that `-v` (`/^[a-z0-9-]+-v$/`). A missing value, a value that is not a string and any string that does not match SHALL be ignored, and the default prefix `spectrekit-shell-v` SHALL be used. A manifest without `cachePrefix` therefore behaves exactly as before.
2. The cache name SHALL be the prefix followed by the version. `cacheName(version)` with one argument SHALL still return `spectrekit-shell-v<version>`.
3. `staleCaches` and `handleActivate` SHALL return and delete only names that start with the worker's own prefix and are not the worker's current cache name. They SHALL NOT touch the cache of another worker, a cache with the default prefix when the worker's prefix is a different one, or a cache of transformers.js.
4. The update check of REQ-41 SHALL keep working with the prefix: the new cache is named with the prefix of the network manifest and the new version, and after the switch only older caches with that prefix are deleted.
5. When a restarted worker restores its state from the cache (no install event), it SHALL use the cached manifest that lies in the cache whose name is that manifest's own `prefix + version`; when there is more than one, it SHALL prefer a manifest with its own (non-default) prefix over one without. Reason: old caches of the former naming are left in place (item 7), and the plain `caches.match` would return the oldest one.
6. Each worker SHALL have its own prefix in its manifest: landing page `spectrekit-landing-v`, Haunted Mirror `spectrekit-hm-shell-v`, Find by Voice `spectrekit-fv-shell-v`. No prefix SHALL be the start of another, because a worker deletes every name that starts with its prefix. The manifest versions of the two apps are raised by one (Haunted Mirror 8 to 9, Find by Voice 14 to 15), so that returning visitors receive the change through the update check of REQ-41. `OFFLINE_VERSION` in the two `main.js` files is changed to the same values (`'9'` and `'15'`) so that it equals the manifest version (team decision, 3 Dec). This constant is the only change in app JavaScript; the statements "the apps' own logic does not change" (REQ-41 item 6) and "no change to app JavaScript" in earlier notes of this change are corrected by it.
7. Caches named `spectrekit-shell-v<n>` from before this change SHALL NOT be deleted by any worker. Deleting them could break the other app's offline reload until that app's own update.

**Acceptance criteria (REQ-42)**

- AC-65: `parseCachePrefix` returns a valid prefix unchanged and the default for: missing value, `null`, a number, an object, an empty string, `-v`, upper case, a space, a dot, a slash, a missing `-v` ending, a trailing newline.
- AC-66: `cacheName('9')` is `spectrekit-shell-v9`; `cacheName('9', 'spectrekit-hm-shell-v')` is `spectrekit-hm-shell-v9`; an invalid prefix gives the default name.
- AC-67: With the names of all three workers, of the legacy naming and of the model cache in one list, `staleCaches(names, current, prefix)` returns only older names of that prefix, for each of the three prefixes, never the current name, never another worker's or a legacy name.
- AC-68: `handleActivate` with a fake cache store deletes exactly what `staleCaches` returns; every other cache is still in the store afterwards.
- AC-69: A worker with a manifest that has a prefix installs into `<prefix><version>`; an update from version 9 to 10 leaves only `<prefix>10` of that prefix, the caches of the other two workers and the legacy caches unchanged; a manifest without `cachePrefix` still works as in AC-56 – AC-63.
- AC-70: A restarted worker with a legacy cache (older manifest, no prefix) and its own prefixed cache restores the prefixed one, serves it offline, and does not precache again online when the versions are equal.
- AC-71: The three manifests carry the three prefixes, all valid, none the start of another; Haunted Mirror is at least "9", Find by Voice at least "15", the landing manifest is "1".
- AC-72 (team step, Chrome): in one fresh profile visit the landing page, Haunted Mirror and Find by Voice online, in any order, then switch the network off and reload each of the three; all three reload and each app panel shows "Since load: 0 requests". DevTools Cache Storage shows one cache per worker with its own prefix. Not claimed until a person has done it.

**Property**

- P-17: For any string (or any value), `parseCachePrefix` returns a string that matches `/^[a-z0-9-]+-v$/`, and returns the input itself exactly when the input matches.
- P-18: For any list of cache names made from the three prefixes with arbitrary versions, legacy names and other names, running the activate step of each worker one after the other deletes from every worker only names of its own prefix, and never its current cache.

---

## 9. Spoken-Names Table (`kit/see/spoken-names.js`)

**REQ-38** The system SHALL provide a shared spoken-names table in
`kit/see/spoken-names.js` that maps the three D-FINE VOC-style label
spellings to natural English:
- `pottedplant` → `"potted plant"`
- `diningtable` → `"dining table"`
- `tvmonitor`   → `"TV"`

All other COCO class names pass through unchanged. The table SHALL be
exported as a frozen object `SPOKEN_NAMES` and accompanied by a pure,
synchronous helper `spokenName(label)` that returns the mapped name or
the original label string if no mapping exists.

`kit/see/sentence.js` SHALL import `spokenName` from
`kit/see/spoken-names.js` and apply it to every label before building
the spoken sentence, so that the article is chosen from the spoken name
rather than the raw label (e.g. "A TV", not "A tvmonitor").

**Acceptance criteria**

- AC-47: `spokenName('pottedplant')` returns `'potted plant'`;
  `spokenName('diningtable')` returns `'dining table'`;
  `spokenName('tvmonitor')` returns `'TV'`.
- AC-48: For every COCO class label not in the VOC-style list,
  `spokenName(label)` returns the label unchanged.

**Property**

- P-14: For all 80 D-FINE / COCO class names, `spokenName(label)` never
  returns an empty string and never returns one of the three raw
  VOC spellings (`'pottedplant'`, `'diningtable'`, `'tvmonitor'`).

---

## 10. Loading Order and Progress

**REQ-32** On a fresh profile at a 10 Mbit/s connection, the system SHALL deliver the first spoken sentence within 60 seconds of page load.

**REQ-33** The loading sequence SHALL be: (1) app shell, (2) ONNX WASM, (3) basic model, (4) first inference; detail model loads after (4) only when opted in.

**REQ-34** The system SHALL emit `kit:progress` events on `window` with `{block: string, phase: string, loaded: number, total: number}` throughout model loading so the UI can display progress without polling.

**Acceptance criteria**

- AC-39: The first basic-mode result event fires before any detail-model loading begins.
- AC-40: At least one `kit:progress` event is emitted per block during its load phase.
- AC-41: On a throttled connection (10 Mbit/s, 20 ms RTT), time-to-first-sentence is ≤ 60 s (measured in a headless browser test).
