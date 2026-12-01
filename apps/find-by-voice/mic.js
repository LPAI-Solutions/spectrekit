/**
 * apps/find-by-voice/mic.js — microphone init wrapper (task 4).
 *
 * getUserMedia({ audio: true }) → kit/hear init(). The granted stream is
 * handed to kit/hear's recorder (createMicRecorder with the stream
 * injected), so the browser asks for permission once. This module never
 * reads audio samples.
 *
 * The transformers.js `pipeline` is injected by main.js (self-hosted
 * copy). Dispatches 'hear:model-loading' before the speech model download
 * so main.js can say that it is loading.
 *
 * Rejections: { code: 'mic-denied' | 'no-mic' | 'model-failed', message }
 *
 * → REQ-FV-10, AC-FV-35
 */

import * as hear from '../../kit/hear/index.js';
import { createMicRecorder } from '../../kit/hear/mic-recorder.js';

const DENIED = {
  code: 'mic-denied',
  message:
    'Microphone access was denied. Please allow microphone access and reload the page.',
};
const NO_MIC = {
  code: 'no-mic',
  message: 'No microphone was found on this device.',
};
const MODEL_FAILED = {
  code: 'model-failed',
  message: 'The speech model failed to load. Please reload the page.',
};

function toMicError(err) {
  const name = err?.name;
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return { ...NO_MIC };
  }
  return { ...DENIED };
}

function stopStream(stream) {
  if (!stream || typeof stream.getTracks !== 'function') return;
  for (const track of stream.getTracks()) track.stop();
}

/**
 * Request the microphone and initialise kit/hear.
 *
 * config: pipeline (transformers.js), getUserMedia (tests), recorder
 * (tests: skips the stream hand-over), loadModel (tests), eventTarget,
 * plus any other kit/hear init option (now, setTimeout, models, ...).
 *
 * @param {object} config
 * @returns {Promise<void>}
 */
export async function init(config = {}) {
  const gum =
    typeof config.getUserMedia === 'function'
      ? config.getUserMedia
      : globalThis.navigator?.mediaDevices?.getUserMedia?.bind(
          globalThis.navigator.mediaDevices,
        );

  if (typeof gum !== 'function') throw { ...NO_MIC };

  let stream;
  try {
    stream = await gum({ audio: true });
  } catch (err) {
    throw toMicError(err);
  }

  const { getUserMedia: _gum, ...hearConfig } = config;
  void _gum;

  if (!hearConfig.recorder) {
    hearConfig.recorder = createMicRecorder({
      getUserMedia: () => Promise.resolve(stream),
    });
  }

  const target =
    config.eventTarget
    ?? (typeof globalThis.addEventListener === 'function' ? globalThis : null);
  if (typeof target?.dispatchEvent === 'function'
      && typeof globalThis.CustomEvent === 'function') {
    target.dispatchEvent(new globalThis.CustomEvent('hear:model-loading'));
  }

  try {
    await hear.init(hearConfig);
  } catch (err) {
    stopStream(stream);
    console.error('mic.js: speech model load failed —', err);
    throw { ...MODEL_FAILED };
  }
}

/** Stop any pending listening and release the recorder buffer. */
export function stop() {
  return hear.stop();
}

/** Reset kit/hear state. Test hook. @internal */
export function _reset() {
  hear._reset();
}
