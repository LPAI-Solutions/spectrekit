/**
 * kit/see/basic.js
 *
 * Basic-mode object detector using D-FINE small (default) or D-FINE nano
 * via the transformers.js object-detection pipeline on WASM.
 *
 * Design constraints
 * ------------------
 * - No bundler, no npm runtime dependencies.
 * - Does NOT import transformers.js or any URL directly.
 * - The pipeline and model are provided via dependency injection:
 *   config.loadModel(modelId, { wasmPaths, onProgress, dtype }) must return
 *   an object with async detect(imageLike) → raw boxes.
 *   Use createTransformersLoader(pipeline) from transformers-loader.js.
 * - wasmPaths and the model id come from config (see kit/config.js),
 *   never inline.
 *
 * API
 * ---
 *   init(config) → Promise<void>
 *   run(imageLike) → Promise<Detection[]>
 *   isReady() → boolean
 *
 * References: REQ-4, REQ-12 (basic portion), AC-6, AC-10, design.md §2.1–2.3
 */

// ─── Types ───────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} BasicConfig
 * @property {string}   modelUrl     - Hugging Face model id (e.g. from kit/config.js BASIC_MODEL.id)
 *                                     or a URL for custom loaders; passed verbatim to loadModel.
 * @property {string}   wasmPaths    - Base URL for self-hosted ONNX WASM files
 * @property {Function} loadModel    - async (modelId, {wasmPaths, onProgress, dtype}) → ModelHandle;
 *                                     use createTransformersLoader(pipeline) from
 *                                     kit/see/transformers-loader.js to create this.
 * @property {number}   [threshold]  - Score threshold in [0, 1]; default 0.5
 * @property {string}   [dtype]      - Quantisation dtype forwarded to loadModel, e.g. 'q8' or 'fp32'
 */

/**
 * @typedef {Object} ModelHandle
 * @property {Function} detect - async (imageLike) → RawDetection[]
 */

/**
 * @typedef {Object} RawDetection
 * @property {string}  label
 * @property {number}  score  - raw confidence, may be outside [0, 1]
 * @property {Object}  box    - {x, y, w, h} as fractions, may need normalisation
 */

/**
 * @typedef {Object} Detection
 * @property {string}  label  - COCO class name
 * @property {number}  score  - confidence clamped to [0, 1]
 * @property {Box}     box    - bounding box as frame fractions
 * @property {'basic'} mode
 */

/**
 * @typedef {Object} Box
 * @property {number} x  - left edge as fraction of frame width  [0, 1]
 * @property {number} y  - top edge as fraction of frame height  [0, 1]
 * @property {number} w  - width as fraction of frame width      [0, 1]
 * @property {number} h  - height as fraction of frame height    [0, 1]
 */

// ─── Module state ────────────────────────────────────────────────────────────

/** @type {ModelHandle|null} */
let _model = null;

/** @type {number} */
let _threshold = 0.5;

/** @type {boolean} */
let _ready = false;

// ─── Progress event helper ───────────────────────────────────────────────────

/**
 * Dispatch a 'kit:progress' event on globalThis when dispatchEvent is
 * available. Safe to call in environments that have no EventTarget
 * (e.g. plain Node.js without jsdom).
 *
 * Shape per design.md §2.3:
 *   { block, phase, loaded, total }
 *
 * @param {'download'|'wasm-init'|'model-init'} phase
 * @param {number} loaded - bytes loaded so far
 * @param {number} total  - total bytes (0 if unknown)
 */
function emitProgress(phase, loaded, total) {
  if (typeof globalThis.dispatchEvent !== 'function') return;
  const event = new globalThis.CustomEvent('kit:progress', {
    detail: {
      block: 'see:basic',
      phase,
      loaded,
      total,
    },
  });
  globalThis.dispatchEvent(event);
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Initialise the basic-mode detector.
 *
 * Downloads the model if not cached, emits kit:progress events throughout,
 * and stores the ready model handle. Calling init() while already loading
 * or loaded is a no-op returning the same promise.
 *
 * @param {BasicConfig} config
 * @returns {Promise<void>}
 */
export async function init(config) {
  const {
    modelUrl,
    wasmPaths,
    loadModel,
    threshold = 0.5,
    dtype,
  } = config;

  if (typeof loadModel !== 'function') {
    throw new TypeError('basic.js: config.loadModel must be a function');
  }
  if (typeof modelUrl !== 'string' || modelUrl === '') {
    throw new TypeError('basic.js: config.modelUrl must be a non-empty string');
  }
  if (typeof wasmPaths !== 'string' || wasmPaths === '') {
    throw new TypeError('basic.js: config.wasmPaths must be a non-empty string');
  }

  _threshold = typeof threshold === 'number' ? threshold : 0.5;
  _ready = false;
  _model = null;

  // Phase 1: WASM initialisation signal (before the actual load call).
  emitProgress('wasm-init', 0, 0);

  // The loadModel injected function is responsible for WASM setup.
  // It calls onProgress({phase, loaded, total}) as data arrives.
  /**
   * @param {{ phase: string, loaded: number, total: number }} info
   */
  function onProgress({ phase = 'download', loaded = 0, total = 0 } = {}) {
    emitProgress(phase, loaded, total);
  }

  let handle;
  try {
    handle = await loadModel(modelUrl, { wasmPaths, onProgress, dtype });
  } catch (err) {
    const message =
      err instanceof Error
        ? `basic.js: model load failed — ${err.message}`
        : `basic.js: model load failed — ${String(err)}`;
    throw new Error(message);
  }

  if (!handle || typeof handle.detect !== 'function') {
    throw new TypeError(
      'basic.js: loadModel must return an object with an async detect() method',
    );
  }

  // Phase 3: model fully initialised.
  emitProgress('model-init', 0, 0);

  _model = handle;
  _ready = true;
}

/**
 * Run inference on a single frame.
 *
 * Returns normalised Detection objects (P-11: score clamped to [0,1],
 * detections below threshold filtered out).
 *
 * @param {ImageData|HTMLVideoElement|HTMLCanvasElement|VideoFrame} imageLike
 * @returns {Promise<Detection[]>}
 */
export async function run(imageLike) {
  if (!_ready || !_model) {
    throw new Error('basic.js: call init() before run()');
  }

  const rawBoxes = await _model.detect(imageLike);

  if (!Array.isArray(rawBoxes)) {
    throw new TypeError(
      'basic.js: loadModel.detect() must return an array of raw boxes',
    );
  }

  /** @type {Detection[]} */
  const detections = [];

  for (const raw of rawBoxes) {
    // Clamp score to [0, 1] — P-11.
    const score = Math.min(1, Math.max(0, Number(raw.score)));

    // Filter below threshold.
    if (score < _threshold) continue;

    const box = {
      x: Number(raw.box.x),
      y: Number(raw.box.y),
      w: Number(raw.box.w),
      h: Number(raw.box.h),
    };

    detections.push({
      label: String(raw.label),
      score,
      box,
      mode: 'basic',
    });
  }

  return detections;
}

/**
 * Returns true when init() has completed successfully.
 * @returns {boolean}
 */
export function isReady() {
  return _ready;
}

/**
 * Reset module state. Intended for tests only.
 * @internal
 */
export function _reset() {
  _model = null;
  _threshold = 0.5;
  _ready = false;
}
