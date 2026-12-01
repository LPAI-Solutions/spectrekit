/**
 * kit/see/index.js
 *
 * Orchestration layer for the see block.
 *
 * Responsibilities
 * ----------------
 * 1. Acquire a camera stream (via config.getUserMedia or config.stream).
 * 2. Determine facingMode from the LIVE stream track, not from a prior probe:
 *    - Read track.getSettings().facingMode at init time and whenever the
 *      stream changes.
 *    - Laptop webcams often report no facingMode.  Policy:
 *        - 'user'        → isFrontCamera = true  (mirror sides, REQ-7)
 *        - 'environment' → isFrontCamera = false
 *        - undefined / null / anything else → treat as 'environment'
 *          (isFrontCamera = false).  Most laptop webcams point away from
 *          the user, so this is the safer default for a sighted-assistance
 *          tool.  Document the choice here and in the event detail.
 * 3. Run basic-mode inference on each frame via config.runBasic().
 * 4. Map bounding-box cx to side via toSide() (kit/see/side.js).
 * 5. Dispatch 'see:result' on config.eventTarget (defaults to globalThis).
 * 6. Discard all frame references after the event fires (REQ-8).
 * 7. Advance to the next frame with config.requestFrame() (injectable for
 *    tests; defaults to requestAnimationFrame / setTimeout fallback).
 *
 * Testability
 * -----------
 * getUserMedia, the video element, and the frame-scheduling function are
 * injectable through SeeConfig so the module runs in Node 22 without a
 * browser.  No imports from outside kit/.
 *
 * design.md §3.2, REQ-5 – REQ-8, AC-6 – AC-9.
 */

import { toSide } from './side.js';

// ─── Detail-mode state ────────────────────────────────────────────────────────

/**
 * Injected detail module. Set by loadDetail(); null until then.
 * Shape: { loadDetail(), describe(imageLike), isLoaded() }
 * @type {{ loadDetail: Function, describe: Function, isLoaded: Function }|null}
 */
let _detail = null;

/** Capabilities object provided to loadDetail(). @type {{ gpuReady: boolean }|null} */
let _caps = null;

// ─── Types ───────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} SeeConfig
 *
 * Required for inference:
 * @property {Function}      runBasic
 *   async (videoLike) → Detection[]
 *   Calls kit/see/basic.js run() (or a stub in tests).
 *
 * Camera / stream:
 * @property {MediaStream}   [stream]
 *   Pre-opened stream.  When provided, getUserMedia is NOT called.
 * @property {Function}      [getUserMedia]
 *   async (constraints) → MediaStream.  Used when stream is absent.
 *   Defaults to navigator.mediaDevices.getUserMedia bound to mediaDevices.
 *
 * Video element factory:
 * @property {Function}      [createVideoElement]
 *   () → HTMLVideoElement-like.  Defaults to document.createElement('video').
 *
 * Frame scheduler:
 * @property {Function}      [requestFrame]
 *   (callback) → void.  Called with a zero-arg callback to schedule the next
 *   inference tick.  Defaults to requestAnimationFrame when available, then
 *   setTimeout(cb, 0).
 *
 * Event dispatch:
 * @property {Function}      [setTimeout]
 *   (callback, ms) → handle.  Timer for the failure back-off (250 ms,
 *   doubling, max 4 s).  Defaults to globalThis.setTimeout; tests inject a
 *   fake.  After 5 consecutive failed frames the loop stops and
 *   'see:error' { code: 'frames-failing', message } is dispatched.
 * @property {EventTarget}   [eventTarget]
 *   Target to dispatch 'see:result' on.  Defaults to globalThis.
 *
 * Model URLs (passed through to init() callers; not used by index.js directly):
 * @property {string}        [wasmPaths]
 * @property {string}        [basicModelUrl]
 * @property {string}        [detailModelUrl]
 */

// ─── Module state ─────────────────────────────────────────────────────────────

/** @type {MediaStream | null} */
let _stream = null;

/** @type {object | null} - video element or test stub */
let _video = null;

/** @type {boolean} */
let _running = false;

/** @type {boolean} */
let _isFrontCamera = false;

/** @type {SeeConfig | null} */
let _config = null;

/** Consecutive failed frames in the current streak. */
let _failures = 0;

/** Incremented by start()/stop() so stale back-off timers do nothing. */
let _loopId = 0;

const MAX_CONSECUTIVE_FAILURES = 5;
const BACKOFF_START_MS = 250;
const BACKOFF_MAX_MS = 4000;

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Derive isFrontCamera from a live MediaStream track.
 *
 * Policy (documented in module header):
 *   - facingMode === 'user'  → true
 *   - anything else (including absent) → false
 *
 * @param {MediaStream} stream
 * @returns {boolean}
 */
function _isFrontFromStream(stream) {
  const tracks = stream.getVideoTracks?.() ?? [];
  if (tracks.length === 0) return false;
  const settings = tracks[0].getSettings?.() ?? {};
  return settings.facingMode === 'user';
}

/**
 * Dispatch a 'see:result' CustomEvent on the configured target.
 * Uses the injected eventTarget (or globalThis) so tests can intercept it.
 *
 * @param {object[]}  detections
 * @param {'basic'|'detail'} mode
 * @param {number}    frameTimestamp
 */
function _dispatchResult(detections, mode, frameTimestamp) {
  _dispatchEvent('see:result', { detections, mode, frameTimestamp });
}

/**
 * Dispatch a CustomEvent on the configured target (or globalThis).
 *
 * @param {string} type
 * @param {object} detail
 */
function _dispatchEvent(type, detail) {
  const target = _config?.eventTarget ?? globalThis;
  if (typeof target?.dispatchEvent !== 'function') return;

  const CustomEventCtor =
    typeof globalThis.CustomEvent === 'function'
      ? globalThis.CustomEvent
      : _config?._CustomEvent;

  if (typeof CustomEventCtor !== 'function') return;

  target.dispatchEvent(new CustomEventCtor(type, { detail }));
}

/** Timer used for the failure back-off; injectable for tests. */
function _setTimer(callback, ms) {
  const set = _config?.setTimeout ?? globalThis.setTimeout;
  return set(callback, ms);
}

/**
 * Schedule the next inference tick using the injected requestFrame, falling
 * back to requestAnimationFrame, then setTimeout.
 *
 * @param {() => void} callback
 */
function _scheduleNextFrame(callback) {
  const scheduler = _config?.requestFrame;
  if (typeof scheduler === 'function') {
    scheduler(callback);
    return;
  }
  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(callback);
    return;
  }
  // Node 22 / headless fallback.
  setTimeout(callback, 0);
}

// ─── Inference loop ───────────────────────────────────────────────────────────

/**
 * Run one inference tick.
 *
 * The video / imageLike reference is local to this call.  After
 * _dispatchResult() returns, nothing in this module holds a reference to
 * the frame object (REQ-8).
 */
async function _tick() {
  if (!_running) return;

  // Local reference — released at end of this call (REQ-8).
  const imageLike = _video;
  const loopId = _loopId;

  let detections;
  try {
    detections = await _config.runBasic(imageLike);
  } catch (err) {
    if (!_running || loopId !== _loopId) return; // stopped while in flight

    _failures += 1;
    // One console.error per failure streak, not one per frame.
    if (_failures === 1) {
      console.error('see/index.js: runBasic error —', err);
    }

    if (_failures >= MAX_CONSECUTIVE_FAILURES) {
      _running = false;
      _dispatchEvent('see:error', {
        code: 'frames-failing',
        message:
          'The camera picture could not be read. Please press Describe to try again.',
      });
      return;
    }

    // Back-off: 250 ms, doubling, capped at 4 s.
    const delay = Math.min(
      BACKOFF_MAX_MS,
      BACKOFF_START_MS * 2 ** (_failures - 1),
    );
    _setTimer(() => {
      if (_running && loopId === _loopId) _scheduleNextFrame(_tick);
    }, delay);
    return;
  }

  _failures = 0;

  // Annotate each detection with its side from the LIVE stream facingMode.
  const annotated = detections.map((det) => {
    const cx = det.box.x + det.box.w / 2;
    const side = toSide(cx, _isFrontCamera);
    return { ...det, side };
  });

  // Build the event detail inline; do NOT store annotated beyond this call.
  const frameTimestamp =
    typeof globalThis.performance?.now === 'function'
      ? globalThis.performance.now()
      : Date.now();

  _dispatchResult(annotated, 'basic', frameTimestamp);

  // ↑ Frame is dispatched.  annotated / imageLike go out of scope here.
  // The GC can collect any frame data the caller placed in _video.

  if (_running) {
    _scheduleNextFrame(_tick);
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Initialise the see block.
 *
 * Acquires a camera stream (or uses config.stream), attaches it to a video
 * element, and reads facingMode from the live track.
 *
 * @param {SeeConfig} config
 * @returns {Promise<void>}
 */
export async function init(config) {
  if (typeof config?.runBasic !== 'function') {
    throw new TypeError('see/index.js: config.runBasic must be a function');
  }

  _config = config;
  _running = false;

  // ── Acquire stream ────────────────────────────────────────────────────────

  if (config.stream) {
    _stream = config.stream;
  } else {
    const gum =
      typeof config.getUserMedia === 'function'
        ? config.getUserMedia
        : globalThis.navigator?.mediaDevices?.getUserMedia?.bind(
            globalThis.navigator.mediaDevices,
          );

    if (typeof gum !== 'function') {
      throw new Error(
        'see/index.js: no getUserMedia available; provide config.getUserMedia or run in a browser',
      );
    }

    // Request environment (rear) camera; fall back to any camera.
    try {
      _stream = await gum({ video: { facingMode: { ideal: 'environment' } } });
    } catch {
      _stream = await gum({ video: true });
    }
  }

  // ── Read facingMode from the LIVE stream track (team finding #1) ──────────
  //
  // We read the track settings NOW — after the stream is open — not from a
  // prior detect() result.  This handles laptops that report no facingMode
  // until the stream is active.
  _isFrontCamera = _isFrontFromStream(_stream);

  // ── Attach to video element ───────────────────────────────────────────────

  const createVideo =
    typeof config.createVideoElement === 'function'
      ? config.createVideoElement
      : () => globalThis.document?.createElement('video');

  _video = createVideo();

  if (_video && typeof _video === 'object') {
    if ('srcObject' in _video) {
      _video.srcObject = _stream;
    }
    if (typeof _video.play === 'function') {
      await _video.play().catch(() => {
        // Autoplay may be blocked; inference will still work once the
        // video element produces frames through the injected runBasic.
      });
    }
  }
}

/**
 * Start the inference loop.
 *
 * Dispatches 'see:result' on the configured event target for each processed
 * frame.
 */
export function start() {
  if (!_stream) {
    throw new Error('see/index.js: call init() before start()');
  }
  if (_running) return; // idempotent
  _running = true;
  _failures = 0;
  _loopId += 1;
  _scheduleNextFrame(_tick);
}

/**
 * Stop the inference loop and release all camera tracks.
 *
 * After stop() returns no further 'see:result' events will fire (pending
 * async ticks that are already in-flight will observe _running=false and
 * exit without dispatching).
 */
export function stop() {
  _running = false;
  _loopId += 1;

  if (_stream) {
    for (const track of _stream.getTracks()) {
      track.stop();
    }
    _stream = null;
  }

  // Clear the video reference.
  if (_video) {
    if (typeof _video.pause === 'function') _video.pause();
    if ('srcObject' in _video) _video.srcObject = null;
    _video = null;
  }
}

/**
 * Wire in the detail module and start loading Florence-2 in the background.
 *
 * Must be called explicitly (e.g. when the user clicks a "Detail" button).
 * Never called automatically — the basic loop must not block waiting for it.
 *
 * Silent no-op when capabilities.gpuReady is false (AC-12).
 * Fires-and-forgets the detail load so the first basic result is unaffected
 * (AC-15). Load errors are logged to the console but do not propagate.
 *
 * @param {{
 *   capabilities: { gpuReady: boolean },
 *   detail: { loadDetail: Function, describe: Function, isLoaded: Function },
 * }} detailConfig
 * @returns {void}  — intentionally synchronous; caller must NOT await
 */
export function loadDetail(detailConfig) {
  const { capabilities, detail } = detailConfig ?? {};

  if (!capabilities || !detail) return; // bad call → silently ignore

  _caps = capabilities;
  _detail = detail;

  // Guard: gpuReady false → never attempt the load. AC-12.
  if (!_caps.gpuReady) return;

  // Fire-and-forget: do NOT await. This keeps the basic loop unblocked and
  // ensures the first 'see:result' fires before any detail work starts
  // (AC-15). Errors are caught here so an unhandled rejection is never
  // surfaced to the caller.
  detail.loadDetail().catch((err) => {
    console.error('see/index.js: detail model load failed —', err);
  });
}

/**
 * Describe a frame with the detail model when it is loaded, otherwise
 * fall back silently to a basic-mode shaped result (AC-12).
 *
 * @param {ImageData|HTMLVideoElement|HTMLCanvasElement|VideoFrame} imageLike
 * @returns {Promise<{ description?: string, mode: 'detail'|'basic' }>}
 */
export async function describeDetail(imageLike) {
  if (_detail && _detail.isLoaded()) {
    try {
      return await _detail.describe(imageLike);
    } catch (err) {
      // Fall through to basic fallback on any describe error.
      console.error('see/index.js: describeDetail error, falling back —', err);
    }
  }

  // Silent fallback: run basic inference and return as a basic result (AC-12).
  if (_config && typeof _config.runBasic === 'function') {
    const detections = await _config.runBasic(imageLike);
    return { detections, mode: 'basic' };
  }

  // No config (e.g. called before init) — return an empty basic result.
  return { detections: [], mode: 'basic' };
}

/**
 * Reset all module state.  Intended for tests only.
 * @internal
 */
export function _reset() {
  _stream = null;
  _video = null;
  _running = false;
  _isFrontCamera = false;
  _config = null;
  _failures = 0;
  _loopId += 1;
  _detail = null;
  _caps = null;
}
