/**
 * kit/hear/index.js
 *
 * Orchestration layer for the hear block: microphone recording +
 * transcription, primary model Whisper tiny.en, fallback
 * Moonshine tiny int8 (see HEAR_MODELS in kit/config.js).
 *
 * Public API
 * ----------
 *   init(config)  — load primary model, fall back on failure (console-only
 *                   logging of the failure reason), store recorder + clock
 *   stop()        — finalise a pending listenOnce() and release the
 *                   recorder buffer
 *   listenOnce({ maxDurationMs = 5000 }) → Promise<{ text, startMs, endMs,
 *                 durationS, peakPct }>
 *                 — one short phrase: record, stop at maxDurationMs or on
 *                   stop(), transcribe, resolve. Empty transcript resolves
 *                   with text '' (never an error). durationS (seconds, one
 *                   decimal) and peakPct (whole percent, 0 – 100) are
 *                   measured from the recording (measureSamples).
 *
 * Injection (testability, same pattern as kit/see):
 *   config.pipeline   — transformers.js `pipeline` function; the real app
 *                      passes the one from '@huggingface/transformers'
 *   config.loadModel  — a pre-built loader (takes precedence; what tests stub)
 *   config.recorder   — { start(): Promise<void>, stop(): Promise<Float32Array> }
 *                      defaults to createMicRecorder() in a browser
 *   config.now / setTimeout / clearTimeout — clock and timers (fake in tests)
 *   config.eventTarget — target for 'kit:progress' events
 *   config.models     — override HEAR_MODELS (used by tests)
 *
 * Audio never leaves the device: samples exist only in memory, are handed
 * to the transcriber and discarded (REQ-19). No network beyond the model
 * download; after the stubbed/cached model is loaded the net counter stays
 * at zero (AC-25).
 *
 * REQ-16, REQ-17, REQ-19 / AC-21 – AC-25.
 */

import { HEAR_MODELS } from '../config.js';
import { createAsrLoader } from './asr-loader.js';
import { createMicRecorder } from './mic-recorder.js';

// ─── Module state ─────────────────────────────────────────────────────────────

/** @type {object|null} normalised config (always has loadModel) */
let _config = null;

/** @type {{ transcribe(Float32Array): Promise<{ text: string }> }|null} */
let _transcriber = null;

/** @type {object|null} pending listenOnce bookkeeping */
let _listenPending = null;

// ─── Clock helpers ─────────────────────────────────────────────────────────────

function _now() {
  const now = _config?.now;
  return typeof now === 'function' ? now() : Date.now();
}

function _schedule(fn, ms) {
  const st = _config?.setTimeout ?? globalThis.setTimeout;
  return st(fn, ms);
}

function _cancel(id) {
  if (id === null || id === undefined) return;
  const ct = _config?.clearTimeout ?? globalThis.clearTimeout;
  ct(id);
}

// ─── Event helpers ─────────────────────────────────────────────────────────────

/**
 * Dispatch a 'kit:progress' event with the hear block name.
 * Best effort: skipped when no CustomEvent is available (Node tests
 * that do not install the stub).
 *
 * @param {{ phase: string, loaded: number, total: number }} payload
 */
function _dispatchProgress(payload) {
  const target = _config?.eventTarget ?? globalThis;
  if (typeof target?.dispatchEvent !== 'function') return;
  const CustomEventCtor = globalThis.CustomEvent;
  if (typeof CustomEventCtor !== 'function') return;
  target.dispatchEvent(new CustomEventCtor('kit:progress', {
    detail: { block: 'hear', ...payload },
  }));
}

// ─── Transcription helper ─────────────────────────────────────────────────────

/**
 * Transcribe samples; an empty or failed transcription yields '' so
 * callers always get a text string (never an error) — REQ-17.
 *
 * @param {Float32Array} samples
 * @returns {Promise<string>}
 */
async function _transcribe(samples) {
  try {
    const { text } = await _transcriber.transcribe(samples);
    return typeof text === 'string' ? text : '';
  } catch (err) {
    console.error('kit/hear: transcription error —', err);
    return '';
  }
}

// ─── Measuring a recording ────────────────────────────────────────────────────

/** Sample rate of what the recorder returns (interface: mono 16 kHz). */
const SAMPLE_RATE = 16000;

/**
 * Two numbers about one recording, from the samples listenOnce() already
 * holds (REQ-FV-65): its length in seconds with one decimal, and the peak
 * absolute sample value as a whole percent (0 – 100). They tell "no sound
 * arrived" from "too quiet" from "misheard". One pass, no new audio
 * processing; the samples are not kept.
 *
 * A NaN sample is ignored; an infinite one counts as full scale.
 *
 * @param {ArrayLike<number>} samples
 * @returns {{ durationS: number, peakPct: number }}
 */
export function measureSamples(samples) {
  const n = samples?.length ?? 0;
  let peak = 0;
  for (let i = 0; i < n; i += 1) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a; // false for NaN
  }
  return {
    durationS: Math.round((n / SAMPLE_RATE) * 10) / 10,
    peakPct: Math.min(100, Math.round(peak * 100)),
  };
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Initialise the hear block: load the primary ASR model (Whisper
 * tiny.en), and on failure log the reason to the console only and fall
 * back to Moonshine tiny int8.
 *
 * @param {object} config — see module header for the injection points.
 * @returns {Promise<void>}
 * @throws {TypeError} when neither config.loadModel nor config.pipeline
 *   is a function.
 */
export async function init(config = {}) {
  let loader;
  if (typeof config?.loadModel === 'function') {
    loader = config.loadModel;
  } else if (typeof config?.pipeline === 'function') {
    loader = createAsrLoader(config.pipeline);
  } else {
    throw new TypeError(
      'kit/hear: init requires config.loadModel or config.pipeline',
    );
  }

  _config = {
    ...config,
    loadModel: loader,
  };

  const recorder = config.recorder ??
    (typeof globalThis.AudioContext === 'function'
      ? createMicRecorder()
      : null);
  _config.recorder = recorder;

  const models = config.models ?? HEAR_MODELS;

  const load = (model) =>
    loader(model.id, {
      device: 'wasm',
      dtype: model.dtype,
      onProgress: _dispatchProgress,
    });

  try {
    _transcriber = await load(models.primary);
  } catch (err) {
    const reason = err instanceof Error
      ? `${err.name}: ${err.message}`
      : String(err);
    // Failure reason: console only (AC-22).
    console.warn(
      `[kit/hear] primary model ${models.primary.id} failed (${reason}); ` +
        `falling back to ${models.fallback.id}`,
    );
    _transcriber = await load(models.fallback);
  }
}

/**
 * Finalise a pending listenOnce() and release the recorder buffer.
 *
 * @returns {Promise<void>}
 */
export async function stop() {
  if (_listenPending) {
    await _listenPending.finalize();
    return;
  }
  const recorder = _config?.recorder;
  if (recorder && typeof recorder.stop === 'function') {
    try {
      await recorder.stop();
    } catch (err) {
      console.error('kit/hear: recorder stop error —', err);
    }
  }
}

/**
 * Record one short phrase and resolve with its transcript.
 *
 * Records, stops at maxDurationMs or on stop(), transcribes, resolves.
 * An empty transcript resolves with text '' (not an error). durationS and
 * peakPct describe the recording as a whole (see measureSamples); both are 0
 * for an empty recording.
 *
 * onRecorded (team fix 3 Dec, outside Kiro, with our AI assistant): called once when the recording has
 * stopped and before the transcription starts, so the app can say that it
 * is working; an error in it is ignored.
 *
 * @param {{ maxDurationMs?: number, onRecorded?: Function }} [options]
 * @returns {Promise<{ text: string, startMs: number, endMs: number,
 *   durationS: number, peakPct: number }>}
 */
export function listenOnce({ maxDurationMs = 5000, onRecorded } = {}) {
  if (!_transcriber) {
    return Promise.reject(
      new Error('kit/hear: call init() before listenOnce()'),
    );
  }
  const recorder = _config?.recorder;
  if (!recorder || typeof recorder.start !== 'function') {
    return Promise.reject(
      new TypeError('kit/hear: listenOnce() needs config.recorder (start/stop)'),
    );
  }
  if (_listenPending) {
    return Promise.reject(
      new Error('kit/hear: a listenOnce() is already pending'),
    );
  }

  const startMs = _now();
  let timer = null;

  let resolveOuter;
  const promise = new Promise((resolve) => { resolveOuter = resolve; });

  const pending = { done: false };
  pending.finalize = async function finalize() {
    if (pending.done) return;
    pending.done = true;
    if (timer !== null) _cancel(timer);
    timer = null;
    _listenPending = null;

    let samples = new Float32Array(0);
    try {
      samples = await recorder.stop();
    } catch (err) {
      console.error('kit/hear: recorder stop error —', err);
    }
    const endMs = Math.max(_now(), startMs + 1); // startMs < endMs
    // Two numbers about the recording, taken before the samples are dropped.
    const { durationS, peakPct } = measureSamples(samples);
    if (typeof onRecorded === 'function') {
      try { onRecorded({ durationS, peakPct }); } catch { /* the listen goes on */ }
    }
    const text = await _transcribe(samples);
    resolveOuter({ text, startMs, endMs, durationS, peakPct });
  };

  _listenPending = pending;

  (async () => {
    try {
      await recorder.start();
    } catch (err) {
      console.error('kit/hear: recorder start error —', err);
    }
    if (pending.done) return;
    timer = _schedule(() => { void pending.finalize(); }, maxDurationMs);
  })();

  return promise;
}

/**
 * Reset all module state (test hook, same convention as kit/see).
 */
export function _reset() {
  _config = null;
  _transcriber = null;
  _listenPending = null;
}
