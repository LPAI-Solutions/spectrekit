/**
 * kit/see/detail.js
 *
 * Detail-mode image captioner using Florence-2-base-ft via
 * transformers.js v4 on WebGPU. Writes a full sentence describing the
 * camera view ("A red cup on a wooden table."), unlike basic mode
 * which only names 80 COCO objects.
 *
 * Design constraints
 * ------------------
 * - No bundler, no npm runtime dependencies.
 * - Does NOT import transformers.js. The model comes via dependency
 *   injection: config.loadFlorence(modelId, { dtype, device, onProgress })
 *   must return { caption(imageLike) → Promise<string> }. Use
 *   createFlorenceLoader({ Florence2ForConditionalGeneration, AutoProcessor })
 *   from transformers-loader.js to build it in the app.
 * - Model ids and dtypes live in kit/config.js (DETAIL_MODEL), never inline.
 * - Large download (~357 MB with the working dtype mix). Loads only when
 *   the app calls loadDetail() explicitly, never on first visit.
 * - Never loads when capabilities.gpuReady is false (silent no-op,
 *   resolves). REQ-11, AC-12.
 *
 * API
 * ---
 *   init(config)          → Promise<void>   (stores config, no download)
 *   loadDetail()          → Promise<void>   (idempotent, background)
 *   describe(imageLike)   → Promise<{ description, mode: 'detail' }>
 *   isLoaded()            → boolean
 *
 * References: REQ-9, REQ-10, REQ-11, REQ-12, AC-12, AC-13, AC-14,
 *             design.md §2.3 (progress event), §5 (step 7)
 */

// ─── Types ───────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} DetailConfig
 * @property {Capabilities}       capabilities - from kit/detect/, needs .gpuReady
 * @property {Function}           loadFlorence - async (modelId,
 *   { dtype, device, onProgress }) → Promise<{ caption(imageLike) → Promise<string> }>;
 *   use createFlorenceLoader({...}) from kit/see/transformers-loader.js.
 * @property {{ id: string, dtype: Object }} [detailModel] - model descriptor;
 *   defaults to DETAIL_MODEL from kit/config.js.
 */

// ─── Module state ────────────────────────────────────────────────────────────

/** @type {{ caption: Function }|null} */
let _model = null;

/** @type {Capabilities|null} */
let _caps = null;

/** @type {Function|null} */
let _loadFlorence = null;

/** @type {{ id: string, dtype: Object }|null} */
let _modelSpec = null;

/** @type {Promise<void>|null} */
let _loading = null;

// ─── Progress event helper ───────────────────────────────────────────────────

/**
 * Dispatch a 'kit:progress' event on globalThis when dispatchEvent is
 * available. Safe in plain Node.js (no EventTarget).
 *
 * Shape per design.md §2.3: { block, phase, loaded, total }.
 *
 * @param {'download'|'wasm-init'|'model-init'} phase
 * @param {number} loaded - bytes
 * @param {number} total  - bytes (0 if unknown)
 */
function emitProgress(phase, loaded, total) {
  if (typeof globalThis.dispatchEvent !== 'function') return;
  const event = new globalThis.CustomEvent('kit:progress', {
    detail: {
      block: 'see:detail',
      phase,
      loaded,
      total,
    },
  });
  globalThis.dispatchEvent(event);
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Initialise the detail-mode block. Stores configuration; does not
 * download anything (the ~357 MB model loads only when the app calls
 * loadDetail() explicitly).
 *
 * @param {DetailConfig} config
 * @returns {Promise<void>}
 */
export async function init(config) {
  const { capabilities, loadFlorence, detailModel } = config;

  if (!capabilities || typeof capabilities !== 'object') {
    throw new TypeError('detail.js: config.capabilities must be an object');
  }
  if (typeof loadFlorence !== 'function') {
    throw new TypeError('detail.js: config.loadFlorence must be a function');
  }
  if (detailModel !== undefined) {
    if (!detailModel || typeof detailModel !== 'object') {
      throw new TypeError('detail.js: config.detailModel must be an object when provided');
    }
    if (typeof detailModel.id !== 'string' || detailModel.id === '') {
      throw new TypeError('detail.js: config.detailModel.id must be a non-empty string');
    }
    if (!detailModel.dtype || typeof detailModel.dtype !== 'object') {
      throw new TypeError('detail.js: config.detailModel.dtype must be an object');
    }
  }

  _caps = { ...capabilities };
  _loadFlorence = loadFlorence;
  _modelSpec = detailModel || null;
  // Do not touch _model/_loading here: init can run before or after a
  // load; a completed load stays valid.
}

/**
 * Load the Florence-2 detail model. Never called automatically — the
 * app calls this when the user clicks the "Detail" button.
 *
 * Idempotent: concurrent and sequential repeat calls share one load
 * promise; the loader is invoked at most once.
 *
 * Silent no-op (resolves, no network) when gpuReady is false. REQ-11, AC-12.
 *
 * @returns {Promise<void>} rejects with a clear message on load failure
 */
export async function loadDetail() {
  // Guard: gpuReady false → never attempt the load. AC-12.
  if (!_caps || !_caps.gpuReady) return;

  // Idempotence: in-flight or completed load is shared. The assignment
  // happens before any await so concurrent callers both get the same
  // promise even if they enter before the first microtask yields.
  if (_loading) return _loading;

  _loading = _doLoad();
  return _loading;
}

/**
 * Internal: perform the actual load. Called only once per loadDetail()
 * series. On failure, _loading is reset so a retry is possible.
 * @returns {Promise<void>}
 */
async function _doLoad() {
  const model = _modelSpec || (await import('../config.js')).DETAIL_MODEL;

  try {
    emitProgress('download', 0, 0);

    const handle = await _loadFlorence(model.id, {
      dtype: model.dtype,
      device: 'webgpu',
      onProgress({ phase = 'download', loaded = 0, total = 0 } = {}) {
        emitProgress(phase, loaded, total);
      },
    });

    if (!handle || typeof handle.caption !== 'function') {
      throw new TypeError(
        'detail.js: loadFlorence must return an object with a caption() method',
      );
    }

    _model = handle;
    emitProgress('model-init', 0, 0);
  } catch (err) {
    // Reset so the app can retry (e.g. user clicks Detail again).
    _loading = null;
    const message =
      err instanceof Error
        ? `detail.js: detail model load failed — ${err.message}`
        : `detail.js: detail model load failed — ${String(err)}`;
    throw new Error(message, { cause: err });
  }
}

/**
 * Describe a single frame with Florence-2.
 *
 * @param {ImageData|HTMLVideoElement|HTMLCanvasElement|VideoFrame} imageLike
 * @returns {Promise<{ description: string, mode: 'detail' }>}
 *   rejects with a clear message when the model is not loaded.
 */
export async function describe(imageLike) {
  if (!_model) {
    throw new Error(
      'detail.js: detail model not loaded — call loadDetail() (and init()) first',
    );
  }

  const description = await _model.caption(imageLike);

  if (typeof description !== 'string' || description === '') {
    throw new Error('detail.js: caption() must return a non-empty string');
  }

  return { description, mode: 'detail' };
}

/**
 * True when the Florence-2 model is loaded and describe() is available.
 * @returns {boolean}
 */
export function isLoaded() {
  return _model !== null;
}

/**
 * Reset module state. Intended for tests only.
 * @internal
 */
export function _reset() {
  _model = null;
  _caps = null;
  _loadFlorence = null;
  _modelSpec = null;
  _loading = null;
}
