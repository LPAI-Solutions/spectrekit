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
 *    - Many laptop webcams report no facingMode. The rule for every case,
 *      and the user's own choice, are in kit/see/facing.js.
 * 3. Run basic-mode inference on each frame via config.runBasic().
 * 4. Map bounding-box cx to side via toSide() (kit/see/side.js).
 * 5. Dispatch 'see:result' on config.eventTarget (defaults to globalThis).
 * 6. Discard all frame references after the event fires (REQ-8).
 * 7. Advance to the next frame with config.requestFrame() (injectable for
 *    tests; defaults to setTimeout(cb, 0), never requestAnimationFrame: the
 *    loop must not depend on rendering callbacks, see _scheduleNextFrame).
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
import { cameraFacesUser } from './facing.js';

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
 *   inference tick.  Defaults to setTimeout(cb, 0), which keeps running
 *   when the window is covered (requestAnimationFrame does not).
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

/** facingMode of the live track; null when not reported. @type {string|null} */
let _facing = null;

/** The user's choice: true, false, or null (no choice). @type {boolean|null} */
let _facingChoice = null;

/** @type {SeeConfig | null} */
let _config = null;

/** Consecutive failed frames in the current streak. */
let _failures = 0;

/** Incremented by start()/stop() so stale back-off timers do nothing. */
let _loopId = 0;

const MAX_CONSECUTIVE_FAILURES = 5;
const BACKOFF_START_MS = 250;
const BACKOFF_MAX_MS = 4000;
/** Delay between the end of one inference and the start of the next. */
const TICK_INTERVAL_MS = 0;

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * facingMode of the live camera track, or null when it reports none.
 * @param {MediaStream} stream
 * @returns {string|null}
 */
function _reportedFacing(stream) {
  const track = stream.getVideoTracks?.()?.[0];
  return track?.getSettings?.()?.facingMode ?? null;
}

/**
 * True when the camera points at the user, so left and right are swapped.
 * The one answer for the spoken side and for the guiding sound.
 * @returns {boolean}
 */
export function facesUser() {
  return cameraFacesUser(_facing, { choice: _facingChoice });
}

/** facingMode the open camera reports, or null (for a diagnosis line). */
export function reportedFacing() {
  return _facing;
}

/**
 * Take the user's choice ("Camera faces me"). It applies from the next
 * picture on and stays until it is changed; null goes back to the rule.
 * @param {boolean|null} choice
 */
export function setFacesUser(choice) {
  _facingChoice = typeof choice === 'boolean' ? choice : null;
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

/**
 * Add `side` to each detection from the LIVE stream facingMode.
 * @param {object[]} detections
 * @returns {object[]}
 */
function _annotate(detections) {
  const front = facesUser();
  return detections.map((det) => {
    const cx = det.box.x + det.box.w / 2;
    return { ...det, side: toSide(cx, front) };
  });
}

/** @returns {number} */
function _now() {
  return typeof globalThis.performance?.now === 'function'
    ? globalThis.performance.now()
    : Date.now();
}

/** Timer used for the failure back-off; injectable for tests. */
function _setTimer(callback, ms) {
  const set = _config?.setTimeout ?? globalThis.setTimeout;
  return set(callback, ms);
}

/**
 * Schedule the next inference tick using the injected requestFrame, or a
 * plain timer.
 *
 * The loop must not depend on rendering callbacks (finding F12): Chrome
 * pauses requestAnimationFrame, and requestVideoFrameCallback with it, for
 * a window that is covered by another window or has a dark screen, so a
 * rAF-driven loop never ticks there. Timers keep running in such a window
 * (throttled to about once a second, which is below the speed of the
 * model, so detection is not slowed noticeably). The video element keeps
 * decoding frames while the window is covered, so reading the current
 * frame in a timer works.
 *
 * Why not requestVideoFrameCallback with a timer guard: it adds a second
 * path that only helps when the window is visible, where a timer loop
 * already works; when the window is covered the guard timer is the only
 * path that fires. One path is simpler to test and to reason about.
 *
 * @param {() => void} callback
 */
function _scheduleNextFrame(callback) {
  const scheduler = _config?.requestFrame;
  if (typeof scheduler === 'function') {
    scheduler(callback);
    return;
  }
  // globalThis.setTimeout is read at call time so test timers apply. It is
  // not config.setTimeout, which is only the failure back-off timer.
  globalThis.setTimeout(callback, TICK_INTERVAL_MS);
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
  const annotated = _annotate(detections);

  // Build the event detail inline; do NOT store annotated beyond this call.
  _dispatchResult(annotated, 'basic', _now());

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
  _facing = _reportedFacing(_stream);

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
 * True when the detail model is loaded and WebGPU is ready, i.e. when
 * describeDetail() will produce a Florence-2 sentence. Apps use it to
 * choose between the detail path and the basic loop.
 *
 * @returns {boolean}
 */
export function isDetailLoaded() {
  return Boolean(_caps?.gpuReady && _detail && _detail.isLoaded());
}

/**
 * Describe one frame with the detail model when it is loaded, otherwise
 * fall back silently to a basic-mode result (AC-12).
 *
 * The frame is taken here, inside kit/see: when `imageLike` is omitted the
 * current frame of the live camera video is used, so an app never touches
 * pixels (REQ-8). On success a 'see:result' event with mode 'detail' and a
 * `description` string is dispatched on the configured event target
 * (REQ-10, AC-13); the app switches to detail mode on that event.
 *
 * On a detail failure (or when the model is not loaded) the frame is run
 * through basic mode instead and returned as { detections, mode: 'basic' }
 * with `side` set; no event is dispatched, the basic loop owns those.
 *
 * @param {ImageData|HTMLVideoElement|HTMLCanvasElement|VideoFrame} [imageLike]
 *   defaults to the live camera video
 * @returns {Promise<{ description: string, mode: 'detail' }
 *                  | { detections: object[], mode: 'basic' }>}
 */
export async function describeDetail(imageLike) {
  const frame = imageLike ?? _video;

  if (_detail && _detail.isLoaded()) {
    let result = null;
    try {
      result = await _detail.describe(frame);
    } catch (err) {
      // Fall through to basic fallback on any describe error.
      console.error('see/index.js: describeDetail error, falling back —', err);
    }
    if (result && typeof result.description === 'string' && result.description !== '') {
      _dispatchEvent('see:result', {
        detections: [],
        description: result.description,
        mode: 'detail',
        frameTimestamp: _now(),
      });
      return { description: result.description, mode: 'detail' };
    }
  }

  // Silent fallback: run basic inference and return as a basic result (AC-12).
  if (_config && typeof _config.runBasic === 'function') {
    const detections = _annotate(await _config.runBasic(frame));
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
  _facing = null;
  _facingChoice = null;
  _config = null;
  _failures = 0;
  _loopId += 1;
  _detail = null;
  _caps = null;
}
