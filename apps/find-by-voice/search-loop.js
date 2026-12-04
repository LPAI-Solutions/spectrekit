/**
 * apps/find-by-voice/search-loop.js — rate-limited search loop (task 5).
 *
 * Listens to 'see:result' events from kit/see and looks for the target
 * class. The rate limit (at most 2 frames per second) is enforced here, not
 * in kit/see (REQ-FV-20). Frames in between are dropped unread.
 *
 * Phases of one search:
 *   1. Searching: until the target has a stable side (below). A timer of
 *      SEARCH_TIMEOUT_MS runs. It is started by search(), which main.js
 *      calls only after the camera and model are ready, so model download
 *      time never counts against the user.
 *   2. Found: the first stable side is reported through onFound({ first: true }).
 *      The search timer is cleared and the search itself is finished, so
 *      the returned promise resolves with { outcome: 'found' }. The loop
 *      keeps watching for side changes until cancel() is called, and
 *      reports a new side at most every SIDE_REPORT_INTERVAL_MS
 *      (onFound({ first: false })). If the object leaves the picture the
 *      loop stays silent (REQ-FV-22).
 *
 * Stable side (team change 4 Dec 2026, outside Kiro, with our AI assistant): a side
 * counts when STABLE_FRAMES processed pictures in a row show it; one picture
 * without the target in between is forgiven, two start over. With
 * config.facesUser the borders have some play (kit/see/side.js
 * toSideWithMargin). Before, one picture was enough, so an object that was
 * still moving, or one wrong picture, was announced.
 * While an announcement of the old side is still waiting or playing
 * (config.isAnnouncing), a new stable side is reported at once, without the
 * 2 s pause: the caller replaces what waits.
 *
 * Outcomes: 'found' | 'timeout' | 'cancelled' | 'error'.
 * 'error' comes from a 'see:error' event (frames failing); onError is
 * called once, so the caller can announce it once.
 *
 * The loop only reads Detection arrays (label, side, box). It never sees
 * pixels. Direction comes from the box position only; it is not a distance.
 *
 * → REQ-FV-20 – REQ-FV-24, AC-FV-19, AC-FV-22 – AC-FV-25
 */

import { toSideWithMargin } from '../../kit/see/side.js';

export const MIN_INTERVAL_MS = 500;
export const SIDE_REPORT_INTERVAL_MS = 2000;
export const SEARCH_TIMEOUT_MS = 60000;
/** Pictures in a row that must show the same side. */
export const STABLE_FRAMES = 2;
/** Pictures in a row without the target after which the side is unknown. */
const MISSES_TO_FORGET = 2;

export const TIMEOUT_MESSAGE = 'I could not see it yet. Try turning slowly.';

/**
 * @typedef {Object} SearchConfig
 * @property {string} targetClass  raw detector label, e.g. 'pottedplant'
 * @property {Function} onFound    ({ side, box, detection, first }) => void
 * @property {Function} [onTimeout]  (message) => void
 * @property {Function} [onError]    ({ code, message }) => void
 * @property {Function} [onFrame]    () => void; called for each frame that
 *                                   passes the rate limit (tests, status)
 * @property {Function} [onSight]    ({ cx, side, stable }) => void; every
 *                                   processed frame, for the diagnosis line
 * @property {() => boolean} [facesUser]    camera points at the user
 * @property {() => boolean} [isAnnouncing] a direction is waiting or playing
 * @property {number} [stableFrames]        default STABLE_FRAMES
 * @property {EventTarget} [eventTarget]  default globalThis
 * @property {Function} [now]            () => ms, default performance.now
 * @property {Function} [setTimeout]     default globalThis.setTimeout
 * @property {Function} [clearTimeout]   default globalThis.clearTimeout
 * @property {number} [timeoutMs]        default SEARCH_TIMEOUT_MS
 * @property {number} [minIntervalMs]    default MIN_INTERVAL_MS (never below it)
 * @property {number} [sideReportIntervalMs] default SIDE_REPORT_INTERVAL_MS
 */

function defaultNow() {
  return typeof globalThis.performance?.now === 'function'
    ? globalThis.performance.now()
    : Date.now();
}

/**
 * Best detection of the target in one frame (highest score), or null.
 * @param {object[]} detections
 * @param {string} targetClass
 */
function pickTarget(detections, targetClass) {
  if (!Array.isArray(detections)) return null;
  let best = null;
  for (const d of detections) {
    if (!d || d.label !== targetClass) continue;
    if (!d.box || typeof d.side !== 'string') continue;
    if (best === null || (d.score ?? 0) > (best.score ?? 0)) best = d;
  }
  return best;
}

/**
 * Start a search for config.targetClass.
 *
 * Returns a promise with added methods cancel() and currentSide() (the
 * stable side, or null while it is not known). The promise resolves
 * (never rejects) with { outcome }. After 'found', side-change watching
 * continues until cancel() is called.
 *
 * @param {SearchConfig} config
 * @returns {Promise<{outcome: 'found'|'timeout'|'cancelled'|'error'}> & { cancel: () => void, currentSide: () => ('left'|'center'|'right'|null) }}
 */
export function search(config) {
  const {
    targetClass,
    onFound,
    onTimeout,
    onError,
    onFrame,
    onSight,
    facesUser,
    isAnnouncing,
  } = config ?? {};

  if (typeof targetClass !== 'string' || targetClass === '') {
    throw new TypeError('search: config.targetClass must be a non-empty string');
  }
  if (typeof onFound !== 'function') {
    throw new TypeError('search: config.onFound must be a function');
  }

  const target = config.eventTarget ?? globalThis;
  const now = config.now ?? defaultNow;
  const setTimer = config.setTimeout ?? globalThis.setTimeout.bind(globalThis);
  const clearTimer = config.clearTimeout ?? globalThis.clearTimeout.bind(globalThis);
  const timeoutMs = config.timeoutMs ?? SEARCH_TIMEOUT_MS;
  // The rate limit may be made slower, never faster than 2 fps.
  const minInterval = Math.max(MIN_INTERVAL_MS, config.minIntervalMs ?? MIN_INTERVAL_MS);
  const sideInterval = config.sideReportIntervalMs ?? SIDE_REPORT_INTERVAL_MS;

  const stableFrames = config.stableFrames ?? STABLE_FRAMES;

  let finished = false; // listeners removed, nothing more will be called
  let found = false;
  let lastFrameAt = null;
  let lastSide = null;    // side reported last
  let stable = null;      // side that counts now
  let candidate = null;   // side of the latest pictures
  let inARow = 0;
  let misses = 0;
  let lastReportedAt = null;
  let timer = null;
  let resolveFn;

  const promise = new Promise((resolve) => {
    resolveFn = resolve;
  });

  function detach() {
    target.removeEventListener('see:result', onResult);
    target.removeEventListener('see:error', onSeeError);
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  }

  function finish(outcome) {
    if (finished) return;
    finished = true;
    detach();
    resolveFn({ outcome });
  }

  /** Take one picture into account. @returns the side in this picture */
  function observe(hit) {
    if (hit === null) {
      misses += 1;
      if (misses >= MISSES_TO_FORGET) {
        stable = null;
        candidate = null;
        inARow = 0;
      }
      onSight?.({ cx: null, side: null, stable });
      return null;
    }
    misses = 0;
    const cx = hit.box.x + hit.box.w / 2;
    const side = typeof facesUser === 'function'
      ? toSideWithMargin(cx, facesUser(), stable ?? candidate)
      : hit.side;
    inARow = side === candidate ? inARow + 1 : 1;
    candidate = side;
    if (inARow >= stableFrames) stable = side;
    onSight?.({ cx, side, stable });
    return side;
  }

  function onResult(event) {
    if (finished) return;

    const t = now();
    if (lastFrameAt !== null && t - lastFrameAt < minInterval) return;
    lastFrameAt = t;
    if (typeof onFrame === 'function') onFrame();

    const hit = pickTarget(event?.detail?.detections, targetClass);
    const side = observe(hit);
    if (side === null || side !== stable) return;

    if (!found) {
      found = true;
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      lastSide = side;
      lastReportedAt = t;
      // Resolve first so the caller sees 'found' before any later callback.
      resolveFn({ outcome: 'found' });
      onFound({ side, box: hit.box, detection: hit, first: true });
      return;
    }

    if (side !== lastSide && (t - lastReportedAt >= sideInterval || isAnnouncing?.())) {
      lastSide = side;
      lastReportedAt = t;
      onFound({ side, box: hit.box, detection: hit, first: false });
    }
  }

  function onSeeError(event) {
    if (finished) return;
    const detail = event?.detail ?? {};
    const error = {
      code: detail.code ?? 'frames-failing',
      message: detail.message ?? 'The camera picture could not be read.',
    };
    finish('error');
    if (typeof onError === 'function') onError(error);
  }

  target.addEventListener('see:result', onResult);
  target.addEventListener('see:error', onSeeError);

  timer = setTimer(() => {
    timer = null;
    if (finished || found) return;
    finish('timeout');
    if (typeof onTimeout === 'function') onTimeout(TIMEOUT_MESSAGE);
  }, timeoutMs);

  promise.currentSide = () => stable;

  promise.cancel = () => {
    if (finished) return;
    // After 'found' the promise is already resolved; only stop watching.
    finished = true;
    detach();
    resolveFn({ outcome: 'cancelled' });
  };

  return promise;
}
