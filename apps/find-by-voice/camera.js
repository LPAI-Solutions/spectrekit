/**
 * apps/find-by-voice/camera.js — camera init wrapper (task 4).
 *
 * getUserMedia({ video: { facingMode: { ideal: 'environment' } } }) →
 * load the basic model → kit/see init() with the stream handed over.
 * The transformers.js `pipeline` and `RawImage` are injected by main.js
 * (self-hosted copy); frames reach the detector as RawImage via
 * createTransformersLoader. This module never reads frames.
 *
 * Rejections: { code: 'camera-denied' | 'no-camera' | 'model-failed', message }
 *
 * Dispatches 'see:model-loading' on the event target before the model
 * download starts, so main.js can say that it is loading (never silent
 * for more than 10 s).
 *
 * → REQ-FV-8, REQ-FV-9, AC-FV-8, AC-FV-9
 */

import * as see from '../../kit/see/index.js';
import {
  init as basicInit,
  run as basicRun,
  _reset as basicReset,
} from '../../kit/see/basic.js';
import { createTransformersLoader } from '../../kit/see/transformers-loader.js';
import { BASIC_MODEL } from '../../kit/config.js';

const DENIED = {
  code: 'camera-denied',
  message:
    'Camera access was denied. Please allow camera access and reload the page.',
};
const NO_CAMERA = {
  code: 'no-camera',
  message: 'No camera was found on this device.',
};
const MODEL_FAILED = {
  code: 'model-failed',
  message: 'The vision model failed to load. Please reload the page.',
};

function toCameraError(err) {
  const name = err?.name;
  if (
    name === 'NotFoundError'
    || name === 'DevicesNotFoundError'
    || name === 'OverconstrainedError'
  ) {
    return { ...NO_CAMERA };
  }
  // NotAllowedError, PermissionDeniedError, SecurityError and unknown
  // errors: the actionable allow-and-reload path.
  return { ...DENIED };
}

function stopStream(stream) {
  if (!stream || typeof stream.getTracks !== 'function') return;
  for (const track of stream.getTracks()) track.stop();
}

/**
 * Request the camera and initialise kit/see.
 *
 * config: wasmPaths, basicModelUrl, pipeline, RawImage, createCanvas,
 * runBasic (tests: skips the model load), getUserMedia (tests),
 * videoEl (default #preview), eventTarget, requestFrame (tests).
 *
 * @param {{ gpuReady?: boolean }} caps  kept for symmetry with Haunted Mirror
 * @param {object} config
 * @returns {Promise<void>}
 */
export async function init(caps, config = {}) {
  void caps;

  const gum =
    typeof config.getUserMedia === 'function'
      ? config.getUserMedia
      : globalThis.navigator?.mediaDevices?.getUserMedia?.bind(
          globalThis.navigator.mediaDevices,
        );

  if (typeof gum !== 'function') throw { ...NO_CAMERA };

  let stream;
  try {
    stream = await gum({ video: { facingMode: { ideal: 'environment' } } });
  } catch (err) {
    throw toCameraError(err);
  }

  let runBasic = config.runBasic ?? null;

  if (!runBasic) {
    if (typeof config.pipeline !== 'function') {
      stopStream(stream);
      throw { ...MODEL_FAILED };
    }
    if (typeof config.RawImage !== 'function'
        || typeof config.RawImage.fromCanvas !== 'function') {
      stopStream(stream);
      console.error(
        'camera.js: config.RawImage (transformers.js RawImage with static '
          + 'fromCanvas) is required on the browser path',
      );
      throw { ...MODEL_FAILED };
    }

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
      throw { ...MODEL_FAILED };
    }

    runBasic = basicRun;
  }

  // Track settings only (not frames): the guiding sound mirrors its pan for
  // the front camera exactly as kit/see does.
  _facingMode = stream?.getVideoTracks?.()?.[0]?.getSettings?.()?.facingMode ?? null;

  const videoEl =
    config.videoEl
    ?? (typeof globalThis.document?.getElementById === 'function'
        ? globalThis.document.getElementById('preview')
        : null);

  if (videoEl && typeof videoEl === 'object' && 'srcObject' in videoEl) {
    videoEl.srcObject = stream;
  }

  const defaultTarget =
    typeof globalThis.addEventListener === 'function' ? globalThis : undefined;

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

let _facingMode = null;

/** facingMode of the live camera track ('user', 'environment' or null). */
export function facingMode() {
  return _facingMode;
}

/** Start the kit/see inference loop. */
export function start() {
  see.start();
}

/** Stop the inference loop and release the camera. */
export function stop() {
  _facingMode = null;
  see.stop();
}

/** Reset module state. Test hook. @internal */
export function _reset() {
  basicReset();
  see._reset();
}
