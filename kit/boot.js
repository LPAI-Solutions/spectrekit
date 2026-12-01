/**
 * kit/boot.js
 *
 * Loading order and progress orchestration for SpectreKit.
 *
 * Sequence (REQ-32, REQ-33, REQ-34):
 *   1. net.install()   — wrap fetch, start the counter.  Always first.
 *   2. detect()        — capability probes (GPU, voices, camera).
 *   3. see.init() + hear.init() + speak.init() in parallel, gated by
 *      config.needs.  A failing block (e.g. hear without a microphone)
 *      is reported in the result and does NOT stop the others.
 *   4. First basic 'see:result' → config.onFirstResult(detail).
 *
 * Detail mode is never started by boot (REQ-33, AC-39).  The app calls
 * the exported loadDetail() explicitly, after the user opts in.
 *
 * AC-41 (time-to-first-sentence ≤ 60 s at 10 Mbit/s): measured by the team
 * in a real throttled browser, as in the Tor-1 measurements; no synthetic
 * timer test covers it.
 *
 * Injection
 * ---------
 * config.blocks = { net, detect, see, hear, speak } — real modules are the
 * defaults; Node tests pass stubs.  Only the methods boot calls are needed:
 *   net    : { install(config?) }
 *   detect : { detect() → Promise<Capabilities> }
 *   see    : { init(config), start(), [loadDetail(cfg)] }
 *   hear   : { init(config) }
 *   speak  : { init(config) }
 *
 * The real see block requires config.runBasic (kit/see/basic.js).  When
 * boot runs with the real blocks, it wires the basic runner itself from
 * config.loadModel (the transformers.js object-detection loader built with
 * createTransformersLoader) and config.wasmPaths.  Stubbed runs pass
 * their own seeConfig.runBasic or none.
 *
 * REQ-32, REQ-33, REQ-34 / AC-39, AC-40.
 */

import { BASIC_MODEL } from './config.js';

// ─── Default real block imports (lazy) ───────────────────────────────────────

let _real = null;

async function _defaults() {
  if (!_real) {
    const [net, detect, see, hear, speak, basic] = await Promise.all([
      import('./net/index.js'),
      import('./detect/index.js'),
      import('./see/index.js'),
      import('./hear/index.js'),
      import('./speak/index.js'),
      import('./see/basic.js'),
    ]);
    _real = { net, detect, see, hear, speak, basic };
  }
  return _real;
}

// ─── Progress helpers ─────────────────────────────────────────────────────────

/**
 * Dispatch a 'kit:progress' CustomEvent on the target.
 * Best effort: skipped when dispatchEvent or CustomEvent is unavailable
 * (e.g. plain Node without a shim).
 */
function _emitProgress(target, detail) {
  if (!target || typeof target.dispatchEvent !== 'function') return;
  const Ctor = globalThis.CustomEvent;
  if (typeof Ctor !== 'function') return;
  target.dispatchEvent(new Ctor('kit:progress', { detail }));
}

// ─── Boot ────────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} BootConfig
 * @property {string[]}   [needs]        - 'see' | 'hear' | 'speak';
 *   default all three.  Haunted Mirror: ['see','speak'].
 * @property {Function}   [onFirstResult]- called once with the first
 *   'see:result' event detail.
 * @property {EventTarget} [eventTarget] - target for 'kit:progress' and the
 *   see:result listener.  Defaults to globalThis when it has dispatchEvent.
 * @property {object}     [blocks]       - injected block modules (stubs).
 * @property {object}     [seeConfig]    - forwarded to see.init()
 *   (real runs: runBasic/stream; stub runs: eventTarget, runBasic, ...).
 * @property {object}     [hearConfig]   - forwarded to hear.init().
 * @property {object}     [speakConfig] - forwarded to speak.init().
 * @property {Function}   [loadModel]   - real-run only: transformers.js
 *   object-detection loader; boot wires it into kit/see/basic.js.
 * @property {string}     [wasmPaths]   - self-hosted ONNX WASM base URL.
 */

/**
 * Run the boot sequence.
 *
 * @param {BootConfig} [config={}]
 * @returns {Promise<{ capabilities: object, failed: string[], skipped: string[] }>}
 */
export async function boot(config = {}) {
  const needs = config.needs ?? ['see', 'hear', 'speak'];

  // Event target for progress + the first-result listener.
  const target = config.eventTarget
    ?? (typeof globalThis.dispatchEvent === 'function' ? globalThis : null);

  // ── 1. Resolve blocks (injected stubs or lazy real defaults) ─────────────
  let blocks;
  if (config.blocks) {
    blocks = config.blocks;
  } else {
    blocks = await _defaults();
  }
  const { net, detect, see, hear, speak } = blocks;

  // ── 2. net.install() — first, before any fetch can happen ────────────────
  _emitProgress(target, { block: 'net', phase: 'install', loaded: 0, total: 0 });
  net.install();

  // ── 3. detect() — before any model load, so capabilities are known ───────
  _emitProgress(target, { block: 'detect', phase: 'starting', loaded: 0, total: 0 });
  const capabilities = await detect.detect();

  // ── 4. see + hear + speak init in parallel (needs-gated) ────────────────

  const failed  = [];
  const skipped = [];
  for (const b of ['see', 'hear', 'speak']) {
    if (!needs.includes(b)) skipped.push(b);
  }

  /** Run fn(); catch and record any failure so siblings continue. */
  async function _tryInit(blockName, fn) {
    _emitProgress(target, { block: blockName, phase: 'starting', loaded: 0, total: 0 });
    try {
      await fn();
    } catch (err) {
      console.warn(`[kit/boot] ${blockName} init failed — continuing without it:`, err);
      failed.push(blockName);
    }
  }

  const tasks = [];

  if (needs.includes('see')) {
    tasks.push(_tryInit('see', async () => {
      const seeConfig = { ...(config.seeConfig ?? {}) };

      // Real-run wiring: build the basic runner from the injected
      // transformers.js loader when the caller did not supply runBasic.
      if (
        typeof seeConfig.runBasic !== 'function' &&
        typeof config.loadModel === 'function' &&
        blocks.basic
      ) {
        const progress = (d) => _emitProgress(target, { block: 'see', ...d });
        await blocks.basic.init({
          modelUrl: BASIC_MODEL.id,
          dtype: BASIC_MODEL.dtype,
          threshold: BASIC_MODEL.threshold,
          wasmPaths: config.wasmPaths,
          loadModel: config.loadModel,
          onProgress: progress,
        });
        seeConfig.runBasic = (imageLike) => blocks.basic.run(imageLike);
        if (target) seeConfig.eventTarget = seeConfig.eventTarget ?? target;
      }

      // Forward the existing onProgress callbacks of see/hear (REQ-34).
      const userProgress = config.seeConfig?.onProgress;
      seeConfig.onProgress = (d) => {
        _emitProgress(target, { block: 'see', ...d });
        userProgress?.(d);
      };

      await see.init(seeConfig);
    }));
  }

  if (needs.includes('hear')) {
    tasks.push(_tryInit('hear', async () => {
      const userProgress = config.hearConfig?.onProgress;
      const hearConfig = {
        ...(config.hearConfig ?? {}),
        onProgress: (d) => {
          _emitProgress(target, { block: 'hear', ...d });
          userProgress?.(d);
        },
      };
      await hear.init(hearConfig);
    }));
  }

  if (needs.includes('speak')) {
    tasks.push(_tryInit('speak', async () => {
      // speak.init has no onProgress hook; the 'starting' event above
      // satisfies AC-40 for this block.
      await speak.init(config.speakConfig ?? {});
    }));
  }

  await Promise.all(tasks);

  // ── 5. First basic result (never detail; REQ-33, AC-39) ────────────────
  //
  // The listener is attached BEFORE see.start() so no result can be missed.

  const onFirst = typeof config.onFirstResult === 'function'
    ? config.onFirstResult
    : null;
  const resultTarget = config.seeConfig?.eventTarget ?? target;

  if (needs.includes('see') && !failed.includes('see') && onFirst
      && resultTarget && typeof resultTarget.addEventListener === 'function') {
    const once = (ev) => {
      resultTarget.removeEventListener('see:result', once);
      onFirst(ev.detail ?? ev);
    };
    resultTarget.addEventListener('see:result', once);
  }

  if (needs.includes('see') && !failed.includes('see')) {
    try {
      see.start();
    } catch (err) {
      console.warn('[kit/boot] see.start() failed:', err);
      failed.push('see:start');
    }
  }

  return { capabilities, failed, skipped };
}

// ─── Detail opt-in (never called by boot) ─────────────────────────────────────

/**
 * Explicit detail-mode load (REQ-33, AC-39).  Call this only after the
 * user opts in and boot() has resolved; it delegates to the see block's
 * loadDetail(), which guards on capabilities.gpuReady (AC-12).
 *
 * @param {{
 *   capabilities: { gpuReady: boolean },
 *   detail: { loadDetail: Function, describe: Function, isLoaded: Function },
 *   blocks?: { see: { loadDetail: Function } },
 * }} detailConfig
 */
export function loadDetail(detailConfig) {
  const see = detailConfig?.blocks?.see ?? _real?.see;
  if (!see || typeof see.loadDetail !== 'function') {
    console.warn('[kit/boot] loadDetail: see block not available');
    return;
  }
  see.loadDetail({
    capabilities: detailConfig.capabilities,
    detail: detailConfig.detail,
  });
}
