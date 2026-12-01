/**
 * kit/hear/index.js
 *
 * Orchestration layer for the hear block: microphone recording +
 * transcription, primary model Moonshine tiny int8, fallback
 * Whisper tiny.en.
 *
 * Public API
 * ----------
 *   init(config)  — load primary model, fall back on failure (console-only
 *                   logging of the failure reason), store recorder + clock
 *   start()       — continuous mode: repeatedly record a segment, transcribe
 *                   it, and emit it to onSegment listeners
 *   stop()        — stop the continuous loop; also finalises a pending
 *                   listenOnce()
 *   onSegment(cb) — subscribe to { text, startMs, endMs } segments
 *                   (returns an unsubscribe function); segments are also
 *                   dispatched as 'hear:segment' CustomEvents
 *   listenOnce({ maxDurationMs = 5000 }) → Promise<{ text, startMs, endMs }>
 *                 — one short phrase: record, stop at maxDurationMs or on
 *                   stop(), transcribe, resolve. Empty transcript resolves
 *                   with text '' (never an error).
 *   getModelName() — 'moonshine-tiny-int8' or 'whisper-tiny.en'
 *   isReady()      — true once a model is loaded
 *
 * Injection (testability, same pattern as kit/see):
 *   config.pipeline   — transformers.js `pipeline` function; the real app
 *                      passes the one from '@huggingface/transformers'
 *   config.loadModel  — a pre-built loader (takes precedence; what tests stub)
 *   config.recorder   — { start(): Promise<void>, stop(): Promise<Float32Array> }
 *                      defaults to createMicRecorder() in a browser
 *   config.now / setTimeout / clearTimeout — clock and timers (fake in tests)
 *   config.eventTarget — target for 'hear:segment' / 'kit:progress' events
 *   config.models     — override HEAR_MODELS (used by tests)
 *   config.segmentDurationMs — continuous chunk length (default 3000)
 *
 * Audio never leaves the device: samples exist only in memory, are handed
 * to the transcriber and discarded (REQ-19). No network beyond the model
 * download; after the stubbed/cached model is loaded the net counter stays
 * at zero (AC-25).
 *
 * REQ-16, REQ-17, REQ-18, REQ-19 / AC-21 – AC-25.
 */

import { HEAR_MODELS } from '../config.js';
import { createAsrLoader } from './asr-loader.js';
import { createMicRecorder } from './mic-recorder.js';

// ─── Module state ─────────────────────────────────────────────────────────────

/** @type {object|null} normalised config (always has loadModel) */
let _config = null;

/** @type {{ transcribe(Float32Array): Promise<{ text: string }> }|null} */
let _transcriber = null;

/** @type {string|null} modelName of the loaded model */
let _modelName = null;

/** @type {boolean} */
let _running = false;

/** @type {*} id returned by the injected setTimeout for the current chunk */
let _chunkTimer = null;

/** @type {Set<Function>} */
const _listeners = new Set();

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

/**
 * Notify every onSegment listener and dispatch 'hear:segment'.
 *
 * @param {{ text: string, startMs: number, endMs: number }} segment
 */
function _emit(segment) {
  for (const cb of _listeners) {
    try {
      cb(segment);
    } catch (err) {
      console.error('kit/hear: onSegment listener error —', err);
    }
  }
  const target = _config?.eventTarget ?? globalThis;
  if (typeof target?.dispatchEvent !== 'function') return;
  const CustomEventCtor = globalThis.CustomEvent;
  if (typeof CustomEventCtor !== 'function') return;
  target.dispatchEvent(new CustomEventCtor('hear:segment', {
    detail: segment,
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

// ─── Continuous segments ──────────────────────────────────────────────────────

/**
 * Record one segment of config.segmentDurationMs, transcribe, emit,
 * and recurse while running. Uses the injected timer so tests can
 * drive it with a fake clock.
 */
async function _runSegment() {
  if (!_running) return;

  const startMs = _now();
  await _config.recorder.start();
  if (!_running) return; // stop() arrived while opening the mic

  _chunkTimer = _schedule(() => {
    void _finishChunk(startMs);
  }, _config.segmentDurationMs);
}

async function _finishChunk(startMs) {
  _chunkTimer = null;
  if (!_running) return;

  const samples = await _config.recorder.stop();
  const endMs = Math.max(_now(), startMs + 1); // AC-23: startMs < endMs
  const text = await _transcribe(samples);
  _emit({ text, startMs, endMs });

  if (_running) _runSegment();
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Initialise the hear block: load the primary ASR model (Moonshine tiny
 * int8), and on failure log the reason to the console only and fall back
 * to Whisper tiny.en.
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
    segmentDurationMs: 3000,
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
    _modelName = models.primary.name;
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
    _modelName = models.fallback.name;
  }
}

/**
 * Subscribe to segments.
 *
 * @param {Function} cb - receives { text, startMs, endMs }
 * @returns {() => void} unsubscribe
 */
export function onSegment(cb) {
  if (typeof cb !== 'function') {
    throw new TypeError('kit/hear: onSegment callback must be a function');
  }
  _listeners.add(cb);
  return () => _listeners.delete(cb);
}

/** True once a model has been loaded. */
export function isReady() {
  return _transcriber !== null;
}

/**
 * modelName of the loaded model: 'moonshine-tiny-int8' (AC-21) or
 * 'whisper-tiny.en' (AC-22).
 *
 * @returns {string|null}
 */
export function getModelName() {
  return _modelName;
}

/**
 * Start continuous segment mode. Requires init() and a recorder.
 * Idempotent.
 */
export function start() {
  if (!_transcriber) {
    throw new Error('kit/hear: call init() before start()');
  }
  if (!_config?.recorder) {
    throw new TypeError(
      'kit/hear: start() needs config.recorder (start/stop)',
    );
  }
  if (_running) return;
  _running = true;
  _runSegment();
}

/**
 * Stop the continuous loop, finalise a pending listenOnce(), and release
 * the recorder buffer. After stop() resolves no further segments fire.
 *
 * @returns {Promise<void>}
 */
export async function stop() {
  _running = false;
  if (_chunkTimer !== null) {
    _cancel(_chunkTimer);
    _chunkTimer = null;
  }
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
 * An empty transcript resolves with text '' (not an error).
 *
 * @param {{ maxDurationMs?: number }} [options]
 * @returns {Promise<{ text: string, startMs: number, endMs: number }>}
 */
export function listenOnce({ maxDurationMs = 5000 } = {}) {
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
    const text = await _transcribe(samples);
    resolveOuter({ text, startMs, endMs });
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
  _modelName = null;
  _running = false;
  _chunkTimer = null;
  _listenPending = null;
  _listeners.clear();
}
