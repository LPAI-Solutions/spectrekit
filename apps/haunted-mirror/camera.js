/**
 * apps/haunted-mirror/camera.js — camera init wrapper (task 3).
 *
 * Sequence (design.md §7 step 6):
 *   1. getUserMedia({ video: { facingMode: { ideal: 'environment' } } })
 *   2. load the basic model via kit/see/basic (pipeline injected by main.js —
 *      the transformers.js import lives in the app, never in kit/ or here)
 *   3. see.init({ stream, runBasic, createVideoElement: () => preview })
 *
 * The stream is assigned to the #preview <video> element and passed to
 * kit/see init() as a pre-opened stream, so kit/see never calls
 * getUserMedia itself. camera.js does not read frames (privacy invariant,
 * design.md §9).
 *
 * Rejections use the error keys of design.md §6:
 *   { code: 'camera-denied' | 'no-camera' | 'model-failed', message }
 *
 * → REQ-HM-6, REQ-HM-7, REQ-HM-8, AC-HM-6, AC-HM-7, AC-HM-8
 */

import * as see from '../../kit/see/index.js';
import {
  init as basicInit,
  run as basicRun,
  _reset as basicReset,
} from '../../kit/see/basic.js';
import { createTransformersLoader } from '../../kit/see/transformers-loader.js';
import { BASIC_MODEL } from '../../kit/config.js';

// ─── Error helpers ────────────────────────────────────────────────────────────

/**
 * Map a getUserMedia rejection to a CameraError.
 * NotAllowedError (and aliases) → 'camera-denied';
 * NotFoundError (and aliases) → 'no-camera';
 * anything unknown → 'camera-denied' (the actionable reload-and-allow path).
 *
 * @param {Error & {name?: string}} err
 * @returns {{code: string, message: string}}
 */
function toCameraError(err) {
  const name = err?.name;
  if (
    name === 'NotAllowedError'
    || name === 'PermissionDeniedError'
    || name === 'SecurityError'
  ) {
    return {
      code: 'camera-denied',
      message:
        'Camera access was denied. Please allow camera access and reload the page.',
    };
  }
  if (
    name === 'NotFoundError'
    || name === 'DevicesNotFoundError'
    || name === 'OverconstrainedError'
  ) {
    return {
      code: 'no-camera',
      message: 'No camera was found on this device.',
    };
  }
  return {
    code: 'camera-denied',
    message:
      'Camera access was denied. Please allow camera access and reload the page.',
  };
}

/** Release every track of a stream (used when init fails after the grant). */
function stopStream(stream) {
  if (!stream || typeof stream.getTracks !== 'function') return;
  for (const track of stream.getTracks()) track.stop();
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Request camera access and initialise kit/see.
 *
 * `caps` is the kit/detect Capabilities object (kept for the later detail
 * opt-in; not used for the basic path).
 *
 * `config` (extends design.md §3.2 CameraConfig):
 *   wasmPaths      — base path of the self-hosted ONNX WASM files
 *   basicModelUrl — model id (defaults to kit/config BASIC_MODEL.id)
 *   pipeline      — the transformers.js `pipeline` function, injected by
 *                   main.js from the self-hosted copy
 *   RawImage       — the transformers.js `RawImage` class, injected by
 *                   main.js (F1: required to convert video frames)
 *   createCanvas   — canvas factory override (tests)
 *   runBasic       — direct runBasic injection (tests; skips model load)
 *   getUserMedia   — getUserMedia override (tests)
 *   videoEl        — the preview <video> element (defaults to #preview)
 *   eventTarget    — see:result target (defaults to globalThis/window)
 *   requestFrame   — frame scheduler override (tests)
 *
 * @param {{ gpuReady: boolean }} caps
 * @param {object} config
 * @returns {Promise<void>} resolves when the stream is live and kit/see is ready
 */
export async function init(caps, config = {}) {
  void caps; // used by the detail opt-in (task 6), not the basic path

  const gum =
    typeof config.getUserMedia === 'function'
      ? config.getUserMedia
      : globalThis.navigator?.mediaDevices?.getUserMedia?.bind(
          globalThis.navigator.mediaDevices,
        );

  if (typeof gum !== 'function') {
    return Promise.reject({
      code: 'no-camera',
      message: 'No camera was found on this device.',
    });
  }

  // ── 1. Camera grant (rear camera preferred, REQ-HM-6 / AC-HM-6) ───────────
  let stream;
  try {
    stream = await gum({ video: { facingMode: { ideal: 'environment' } } });
  } catch (err) {
    throw toCameraError(err);
  }

  // ── 2. Basic model (or an injected runBasic, e.g. in tests) ───────────────
  let runBasic = config.runBasic ?? null;

  if (!runBasic) {
    if (typeof config.pipeline !== 'function') {
      stopStream(stream);
      throw {
        code: 'model-failed',
        message: 'The vision model failed to load. Please reload the page.',
      };
    }

    // F1: the browser path needs the transformers.js RawImage class so the
    // loader can convert video frames before the pipeline call. Without
    // it every frame would fail ("Unsupported input type: object"), so
    // refuse at loader creation — never silently pass the raw element.
    if (typeof config.RawImage !== 'function'
        || typeof config.RawImage.fromCanvas !== 'function') {
      stopStream(stream);
      console.error(
        'camera.js: config.RawImage (the transformers.js RawImage class '
          + 'with static fromCanvas) is required on the browser path — F1',
      );
      throw {
        code: 'model-failed',
        message: 'The vision model failed to load. Please reload the page.',
      };
    }

    // F8: tell the app the download starts, so it can say so. The
    // promise returned by init() resolves only once the model is ready.
    const loadingTarget =
      config.eventTarget
      ?? (typeof globalThis.addEventListener === 'function' ? globalThis : null);
    if (typeof loadingTarget?.dispatchEvent === 'function'
        && typeof globalThis.CustomEvent === 'function') {
      loadingTarget.dispatchEvent(new globalThis.CustomEvent('see:model-loading'));
    }

    try {
      await basicInit({
        modelUrl: config.basicModelUrl ?? BASIC_MODEL.id,
        wasmPaths: config.wasmPaths,
        loadModel: createTransformersLoader(config.pipeline, {
          RawImage: config.RawImage,
          createCanvas: config.createCanvas,
        }),
        threshold: BASIC_MODEL.threshold,
        dtype: BASIC_MODEL.dtype,
      });
    } catch (err) {
      stopStream(stream);
      console.error('camera.js: basic model load failed —', err);
      throw {
        code: 'model-failed',
        message: 'The vision model failed to load. Please reload the page.',
      };
    }

    runBasic = basicRun;
  }

  // ── 3. Preview element + kit/see init (stream handed over, not re-opened) ─
  const videoEl =
    config.videoEl
    ?? (typeof globalThis.document?.getElementById === 'function'
        ? globalThis.document.getElementById('preview')
        : null);

  // Assign the stream to the preview <video> (REQ-HM-7 / AC-HM-7);
  // kit/see re-attaches it via createVideoElement.
  if (videoEl && typeof videoEl === 'object' && 'srcObject' in videoEl) {
    videoEl.srcObject = stream;
  }

  // Event target: injected, else globalThis only when it is a real
  // EventTarget (browsers; Node's globalThis has no addEventListener).
  const defaultTarget =
    typeof globalThis.addEventListener === 'function'
      ? globalThis
      : undefined;

  try {
    await see.init({
      stream,
      runBasic,
      createVideoElement: () => videoEl,
      eventTarget: config.eventTarget ?? defaultTarget,
      requestFrame: config.requestFrame,
    });
  } catch (err) {
    stopStream(stream);
    throw err;
  }
}

/**
 * Start the kit/see inference loop (thin pass-through so main.js does not
 * import kit/see directly beyond camera.js's wiring).
 * @returns {void}
 */
export function start() {
  see.start();
}

/**
 * Stop the inference loop and release the camera.
 * @returns {void}
 */
export function stop() {
  see.stop();
}

/** True when the camera points at the user (kit/see/facing.js). */
export function facesUser() {
  return see.facesUser();
}

/** The user's choice, or null for none. */
export function setFacesUser(choice) {
  see.setFacesUser(choice);
}

/**
 * Reset module state (basic detector cache). Test hook.
 * @internal
 */
export function _reset() {
  basicReset();
  see._reset();
}
