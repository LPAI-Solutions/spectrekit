# spectrekit-core — Tasks

Each task is sized for one agent run. `→ REQ-N` / `AC-N` reference
requirements.md. Tests are included in the same run as the code.

---

- [x] 1. **Create `kit/net/` block: fetch wrapper, counter, allow-list**
  - Implement `install()`, `getTotals()`, `reset()` per design §3.7.
  - Export `ALLOWED_ORIGINS` from `allowlist.js`.
  - Include a test that wraps a stub fetch and asserts totals match recorded requests (`AC-31`, `AC-32`).
  - Include a test that a request to a non-allowed origin increments `violations` (`AC-34`).
  - → REQ-25, REQ-26, REQ-27

- [x] 2. **Create `kit/detect/` block**
  - Implement `detect()` returning `{gpuReady, localVoicesAvailable, facingMode}`.
  - Include a test with a stubbed `navigator.gpu` and `speechSynthesis.getVoices()` covering all four combinations of `gpuReady` × `localVoicesAvailable` (`AC-1`–`AC-4`).
  - Include a test that `facingMode` is derived from the `getUserMedia` result (`AC-5`).
  - → REQ-1, REQ-2, REQ-3

- [x] 3. **Create `kit/see/side.js`**
  - Implement `toSide(cx, isFrontCamera)` with thresholds 0.4 / 0.6 (team note, 4 Dec 2026: now 1/3 and 2/3, see REQ-6).
  - Property tests P-4, P-5, P-6 with fast-check.
  - Include exact-boundary tests at cx = 0.4 and cx = 0.6 (`AC-7`–`AC-9`).
  - → REQ-6, REQ-7

- [x] 4. **Create `kit/see/sentence.js`**
  - Implement `buildSentence(detections)`, pure and synchronous.
  - Property tests P-1, P-2, P-3 with fast-check.
  - Unit tests for 0, 1, 2, 3+ detections (`AC-16`–`AC-18`, `AC-20`).
  - → REQ-13, REQ-14, REQ-15

- [x] 5. **Create `kit/see/basic.js`**
  - Load D-FINE small (default: `onnx-community/dfine_s_coco-ONNX`, q8, threshold 0.5) via the transformers.js object-detection pipeline on WASM, `wasmPaths` self-hosted; D-FINE nano (`onnx-community/dfine_n_coco-ONNX`, fp32, threshold 0.3) is the one-line alternative for slow devices, no automatic switching.
  - Emit `kit:progress` events during load.
  - Test with a stub model that returns fixed boxes; assert result shape and score range (`AC-6`, `AC-10`).
  - → REQ-4, REQ-12 (basic portion)

- [x] 6. **Create `kit/see/index.js` orchestration**
  - Wire camera, basic runner, side mapping, event dispatch, and frame lifecycle.
  - Test that a result event is emitted for each processed frame with `side` applied from `facingMode` (`AC-6`–`AC-9`).
  - Test that frames are discarded after the event fires (no module-level reference to a frame object) (`REQ-8`).
  - → REQ-5, REQ-6, REQ-7, REQ-8

- [x] 7. **Create `kit/see/detail.js`**
  - Load Florence-2-base-ft q4f16 via transformers.js v4 on WebGPU, guarded by `gpuReady`.
  - Emit `kit:progress` events with `{phase, loaded, total}`.
  - Test that no load is attempted when `gpuReady` is `false` (`AC-12`).
  - Test that detail results include `description` (`AC-13`).
  - → REQ-9, REQ-10, REQ-11, REQ-12

- [x] 8. **Wire detail mode into `kit/see/index.js`**
  - Add `loadDetail()` background path; assert it does not block the first basic result (`AC-15`).
  - Assert silent fallback to basic mode when WebGPU is unavailable (`AC-12`).
  - → REQ-9, REQ-11

- [x] 9. **Create `kit/hear/` block**
  - Moonshine tiny int8 primary, Whisper tiny.en fallback, `listenOnce()` with timestamps. (Continuous segment mode, `onSegment`, `isReady`, `getModelName` and the `hear:segment` event were built here and removed in the clean-up run: no live app used them.)
  - Test that Moonshine is the model requested, and Whisper after a Moonshine failure (`AC-21`, `AC-22`).
  - Test the `listenOnce()` result shape and `startMs < endMs` (`AC-23`, `AC-24`).
  - Test that no network request occurs after models are cached (`AC-25`).
  - → REQ-16, REQ-17, REQ-19

- [x] 10. **Create `kit/speak/` block**
  - Local-voice path via `speechSynthesis` (localService only), queue/cancel, `enabled` toggle. (A Kokoro-82M fallback was built here and removed in the clean-up run: no app passed a loader. Without a local voice `speak()` does nothing and the apps show the text.)
  - Test voice selection with a stubbed `getVoices()` (`AC-26`).
  - Test that no local voice gives `getVoiceName() === null` and no utterance (`AC-27`).
  - Property tests P-9 and P-10 for queue depth and cancel.
  - Test that `enabled=false` silences output (`AC-29`).
  - → REQ-20, REQ-21, REQ-22, REQ-23, REQ-24

- [x] 11. **Create service worker and CacheStorage layer**
  - Precache app shell; versioned cache names for model files; `wasmPaths` self-hosted.
  - Test that a reload with the network disabled serves from cache (`AC-36`, `AC-37`, `AC-38`).
  - Test that the net counter shows 0 after warm cache (`AC-35`).
  - → REQ-29, REQ-30, REQ-31

- [x] 12. **Implement loading order and progress orchestration**
  - Sequence: net install → detect → basic/hear/speak in parallel → first sentence; detail opt-in last.
  - Test that the first basic result fires before any detail load begins (`AC-39`).
  - Test that `kit:progress` is emitted per block (`AC-40`).
  - Headless test with network throttling to 10 Mbit/s: time-to-first-sentence ≤ 60 s (`AC-41`).
  - → REQ-32, REQ-33, REQ-34

- [x] 13. **Create `kit/see/spoken-names.js` and use it in `sentence.js`**
  - Implement a frozen `SPOKEN_NAMES` object mapping the D-FINE VOC-style
    spellings that are not natural English — `pottedplant` → `'potted plant'`,
    `diningtable` → `'dining table'`, `tvmonitor` → `'TV'` — plus the pure
    helper `spokenName(label)` returning the mapped name or the label
    unchanged. `motorbike`, `aeroplane`, `sofa` and all other COCO labels
    pass through unchanged.
  - Import `spokenName` in `kit/see/sentence.js` and apply it to every label
    before building the sentence; the article is chosen from the spoken name
    ('A potted plant', 'A TV', 'A dining table'). No other sentence behaviour
    changes; all existing sentence tests stay green.
  - Unit tests: `spokenName` mapping and pass-through (`AC-47`, `AC-48`);
    buildSentence emits no raw `'pottedplant'`, `'diningtable'`, or
    `'tvmonitor'` (AC-FV-26 – AC-FV-28 equivalents).
  - Property test P-14 with fast-check over all 80 D-FINE labels:
    `spokenName` never returns an empty string and never returns one of the
    three raw VOC spellings; labels not in the table pass through unchanged.
  - → REQ-38 (implements the kit requirement of find-by-voice
    REQ-FV-27 – REQ-FV-30)

- [x] 14. **Do not count shell-cache answers in the network counter (browser finding F11)**
  - In `kit/offline/sw-core.js` add `FROM_CACHE_HEADER` and `markFromCache()`; `handleFetch` returns the marked copy for a shell-cache hit.
  - In `kit/net/index.js` skip recording and byte measurement for a response with `x-spectrekit-from-cache: 1`; return the response unchanged.
  - Bump the shell version to `2` in both `shell-manifest.json` files and both `main.js` `OFFLINE_VERSION`.
  - Tests in `tests/net-cache-hits.test.js`: cache hit not counted (`AC-49`), network answer counted (`AC-50`), cache miss counted (`AC-51`), response unchanged (`AC-52`), property P-15; `tests/offline-apps.test.js` reads the cache name from the manifest.
  - → REQ-39

- [x] 15. **Make the see loop independent of requestAnimationFrame (browser finding F12)**
  - In `kit/see/index.js` `_scheduleNextFrame` uses the injected `requestFrame`, otherwise `globalThis.setTimeout(cb, 0)`; `requestAnimationFrame` is never used. Back-off unchanged.
  - Checked `requestAnimationFrame` / `requestVideoFrameCallback` in the JS files of `kit/` and `apps/` (Find by Voice `search-loop.js`, `guidance-player.js`, both counter panels, mic recorder): no other rendering-callback loop; no change needed.
  - Bump the shell version to `6` (Haunted Mirror) and `7` (Find by Voice) in both `shell-manifest.json` files and both `main.js` `OFFLINE_VERSION`.
  - Tests in `tests/see-timer-loop.test.js` with fake timers: rAF present but never calling back still gives results (`AC-53`), normal case and injected `requestFrame` unchanged (`AC-54`), back-off unchanged (`AC-55`).
  - → REQ-40

- [ ] 16. **A returning visitor gets the current version (browser finding F14)**
  - Spec first (done): REQ-41, AC-56 – AC-64, P-16 in `requirements.md`; design §3.12.
  - Tests first, red against the old `kit/offline`, in `tests/offline-update.test.js`: fake `caches` and server with cached "8" and network "9" → navigation answered from the new cache with version-9 files, old cache deleted (`AC-56`); equal → no precache (`AC-57`); manifest fails, error status, no manifest, or longer than 3 s → cached version, nothing deleted (`AC-58`); precache fails → cached version, new cache removed (`AC-59`); offline → counter 0 and header `x-spectrekit-from-cache` on every shell answer (`AC-60`); model cache untouched (`AC-61`); non-navigation, parallel and `?diag=1` navigations (`AC-62`); versions raised, no URL in code (`AC-63`); property P-16 with fast-check.
  - In `kit/offline/sw-core.js` add `MANIFEST_TIMEOUT_MS`, `fetchNetworkManifest()` and `updateShellIfChanged()`.
  - In `kit/offline/sw.js` check for an update on every navigation (one shared check), then switch state and delete old shell caches.
  - Bump the shell version to `13` (Find by Voice) and `7` (Haunted Mirror) in both `shell-manifest.json` files and both `main.js` `OFFLINE_VERSION`. No change to `register.js`, to the apps' logic or to `kit/net`.
  - Team step `AC-64` in Chrome is open.
  - Not ticked: the tests were written but not run (no shell in the session that wrote them). Tick only after `npm test` is green, and the new file has been seen red against the old `kit/offline` first.
  - → REQ-41

- [x] 17. **Each worker deletes only its own shell caches (browser finding F15)**
  - Order of work: requirements (REQ-42, AC-65 – AC-72, P-17, P-18), design §3.13, this task, tests (red first), code.
  - In `kit/offline/sw-core.js` add `DEFAULT_CACHE_PREFIX`, `parseCachePrefix()`, `prefixOfCacheName()`, `chooseCachedManifest()`; `cacheName(version, prefix)`, `staleCaches(names, current, prefix)` and `handleActivate({ caches, currentName, prefix })` take the prefix (default `spectrekit-shell-v`, so every call with the old arguments is unchanged); `updateShellIfChanged` names the new cache with the prefix of the network manifest.
  - In `kit/offline/sw.js` keep `_prefix`, pass it to `cacheName` and `handleActivate`, restore from the cached manifest chosen by `chooseCachedManifest`, and set `_prefix` after an update.
  - `cachePrefix` in the manifests: `spectrekit-hm-shell-v` and version `9` (Haunted Mirror), `spectrekit-fv-shell-v` and version `15` (Find by Voice). The landing manifest is task 10 of the landing-page spec. App JavaScript changes in exactly one place (team decision, 3 Dec, replacing the earlier "no change to app JavaScript"): the constant `OFFLINE_VERSION` in `apps/haunted-mirror/main.js` is `'9'` and in `apps/find-by-voice/main.js` it is `'15'`, equal to the manifests. Nothing else in app JavaScript. Old `spectrekit-shell-v<n>` caches are left alone (design §3.13, honest limits).
  - Tests in `tests/offline-prefix.test.js`: prefix parsing (`AC-65`, P-17), names (`AC-66`), `staleCaches` with the names of all three workers (`AC-67`), `handleActivate` with a fake store (`AC-68`, P-18), the worker with a prefix, an update and untouched other caches (`AC-69`), restore with a legacy cache present (`AC-70`), the three manifests (`AC-71`). Two existing tests of `tests/offline-apps.test.js` and one of `tests/pages-workflow.test.js` change on purpose (the cache name now has the app prefix; the workflow copies two more files).
  - Open: `AC-72` in Chrome (team step). Not ticked: the run that wrote the tests and the code could not execute them (no shell). Tick only after `npm test` is green 10 times and `tests/offline-prefix.test.js` has been seen red against the old `kit/offline`.
  - Conflict resolved (team decision, 3 Dec): `OFFLINE_VERSION` in both `main.js` must equal the manifest `version` (`tests/offline-apps.test.js`), so the constant was changed in each `main.js` (one line each, `'9'` and `'15'`). The check was not relaxed.
  - Regression test for F15 in `tests/offline-prefix.test.js`: the three REAL manifest files of the repository (root, Haunted Mirror, Find by Voice), their `cachePrefix` and `version`, each worker installed and activated in one shared fake cache store, in all six orders; afterwards all three current caches exist. The same scenario with the old naming (manifests without `cachePrefix`, versions 8 and 14) shows that the second activation deletes the first app's cache. It documents the bug.
  - `tests/landing-offline.test.js`, AC-LP-25: the `register` arguments come from a vm context (another realm), so `assert.deepEqual` failed on reference equality of the prototypes. The test now compares them realm-independently (the JSON of the arguments and field by field). `index.html` is unchanged and the test checks as much as before.
  - → REQ-42
  - Team, 3 Dec: `npm test` 10 of 10 green (1247 tests); browser check as in landing-page task 10: the three shell caches survive each other in one profile. Not checked: the change-over from old cache names. Ticked by the team.
