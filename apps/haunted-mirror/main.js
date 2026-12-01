/**
 * apps/haunted-mirror/main.js — entry point, app wiring (task 5).
 *
 * Sequence (design.md §7):
 *   1. kit/net install()          ┐
 *   2. detect()                    ├ via kit/boot with needs: ['speak']
 *   3. kit/speak init()            ┘ (see is initialised lazily by
 *      camera.init() on the first Describe activation, never at boot)
 *   4. counter-panel.start()
 *   5. render initial UI (Describe ready, camera NOT opened yet)
 *
 * On the first Describe activation: camera.init() → see loop → one
 * see:result → buildSentence (kit/see/sentence.js, which applies
 * spokenName from kit/see/spoken-names.js) → applyUpdate({result}) →
 * speak() when the Speak results toggle is on.
 *
 * All DOM mutations go through ui.js (design §3.3); main.js only reads
 * elements for the initial focus (REQ-HM-3).
 *
 * Testability: createApp(deps) takes the kit blocks, the app modules and
 * the event target as injectable dependencies; the browser bootstrap at
 * the bottom of this file runs createApp() with the real modules.
 *
 * → REQ-HM-3, REQ-HM-4, REQ-HM-5, REQ-HM-9, REQ-HM-11, REQ-HM-12,
 *   REQ-HM-13, REQ-HM-14, REQ-HM-15, REQ-HM-21 / AC-HM-1, AC-HM-2,
 *   AC-HM-3, AC-HM-9, AC-HM-11, AC-HM-12, AC-HM-13, P-HM-3
 */

import { boot } from '../../kit/boot.js';
import * as net from '../../kit/net/index.js';
import * as detectKit from '../../kit/detect/index.js';
import * as seeKit from '../../kit/see/index.js';
import * as speakKit from '../../kit/speak/index.js';
import { buildSentence } from '../../kit/see/sentence.js';
import * as detailKit from '../../kit/see/detail.js';
import { createFlorenceLoader } from '../../kit/see/transformers-loader.js';
import { configureModelEnv } from '../../kit/net/model-env.js';

import * as camera from './camera.js';
import * as ui from './ui.js';
import * as counterPanel from './counter-panel.js';

// ─── Self-hosted transformers.js (browser only) ─────────────────────────────
//
// No CDN: the app loads its own copy of transformers.js from the site's
// origin. The file is dropped in at apps/…/../../vendor/ by the release
// packaging; until then the describe cycle fails with 'model-failed',
// which the error path announces (draft status, see README).

const TRANSFORMERS_SRC = '../../vendor/transformers.js/transformers.module.js';

async function loadTransformersModule() {
  try {
    return await import(TRANSFORMERS_SRC);
  } catch (err) {
    console.error('main.js: self-hosted transformers.js not available —', err);
    return null;
  }
}

/**
 * Build the camera.init config for the real browser run: the
 * transformers.js pipeline and RawImage class for the basic model plus
 * the self-hosted ONNX WASM path, with the model env configured for the
 * current online/offline state (kit/net/model-env.js).
 *
 * RawImage is required on the browser path: the loader draws video
 * frames onto a canvas and passes RawImage.fromCanvas(canvas) to the
 * pipeline (F1 — the pipeline rejects the raw <video> element).
 *
 * @param {EventTarget} seeTarget
 * @returns {Promise<{eventTarget: EventTarget, wasmPaths: string,
 *                    pipeline: Function|null, RawImage: Function|null}>}
 */
async function browserCameraConfig(seeTarget) {
  const wasmPaths = new URL('../../onnx-wasm/', import.meta.url).href;
  const transformers = await loadTransformersModule();
  if (transformers?.env) {
    configureModelEnv(transformers.env, {
      offline: !globalThis.navigator?.onLine,
    });
    const wasm = transformers.env.backends?.onnx?.wasm;
    if (wasm) wasm.wasmPaths = wasmPaths;
  }
  return {
    eventTarget: seeTarget,
    wasmPaths,
    pipeline: transformers?.pipeline ?? null,
    RawImage: transformers?.RawImage ?? null,
  };
}

/**
 * Default boot: kit/boot with the real net/detect/speak blocks.
 * needs: ['speak'] — see is wired lazily via camera.init (design §7),
 * hear is not used by Haunted Mirror.
 * @param {object} cfg
 */
function defaultBoot(cfg) {
  return boot({
    ...cfg,
    blocks: { net, detect: detectKit, speak: speakKit },
  });
}

// ─── createApp ────────────────────────────────────────────────────────────────

/**
 * Wire the app. All dependencies are injectable for the Node tests.
 *
 * @param {object} [deps]
 *   boot          – async (cfg) → { capabilities } (default: kit/boot)
 *   camera        – camera module or stub (default: ./camera.js)
 *   speak         – kit/speak module or stub
 *   see           – kit/see module or stub
 *   counterPanel  – counter-panel module or stub
 *   ui            – ui module (default: ./ui.js)
 *   buildSentence – sentence builder (default: kit/see/sentence.js)
 *   document      – DOM (default: the browser document)
 *   eventTarget   – target for see:result / kit:progress (default: window)
 *   cameraConfig  – extra config forwarded to camera.init (tests)
 *   loadDetail    – detail loader (default: the browser Florence-2 flow)
 *   speakConfig   – forwarded to boot for kit/speak init
 * @returns {Promise<{state: object, onDescribe: Function,
 *                     onSpeakToggle: Function, onDetailRequest: Function,
 *                     describeCycles: () => number}>}
 */
export async function createApp(deps = {}) {
  const uiMod = deps.ui ?? ui;
  const cameraMod = deps.camera ?? camera;
  const speakMod = deps.speak ?? speakKit;
  const seeMod = deps.see ?? seeKit;
  const counterMod = deps.counterPanel ?? counterPanel;
  const build = deps.buildSentence ?? buildSentence;
  const docRef =
    deps.document ?? (typeof document !== 'undefined' ? document : null);

  // The event target kit/see dispatches 'see:result' on. When a
  // cameraConfig carries its own target (tests), that one wins.
  const seeTarget =
    deps.cameraConfig?.eventTarget
    ?? deps.eventTarget
    ?? (typeof globalThis.addEventListener === 'function'
        ? globalThis
        : new EventTarget());

  /** @type {import('./main.js').AppState} */
  const state = {
    phase: 'loading',
    mode: 'basic',
    speakEnabled: true,
    lastError: null,
    cameraReady: false,
    detailLoading: false,
    describeCycles: 0,
    capabilities: {
      gpuReady: false,
      localVoicesAvailable: false,
      facingMode: null,
    },
  };

  // ── Steps 1–3: net install → detect → speak init (kit/boot) ───────────────
  uiMod.applyUpdate({ phase: 'loading', mode: 'basic' });

  const bootFn = deps.boot ?? defaultBoot;
  const bootResult = await bootFn({
    needs: ['speak'],
    eventTarget: seeTarget,
    speakConfig: deps.speakConfig,
  });
  if (bootResult?.capabilities) state.capabilities = bootResult.capabilities;

  // ── Step 4: counter panel ────────────────────────────────────────────────
  counterMod.start?.();

  // ── Step 5: initial UI; camera NOT opened yet ─────────────────────────────
  state.speakEnabled = uiMod.readSpeakToggleState();
  if (typeof uiMod.setSpeakToggleChecked === 'function') {
    uiMod.setSpeakToggleChecked(state.speakEnabled);
  }
  speakMod.setEnabled?.(state.speakEnabled);

  state.phase = 'ready';
  uiMod.applyUpdate({ phase: 'ready', mode: 'basic' });

  // REQ-HM-3 / AC-HM-1: Describe is the default focus target.
  docRef?.getElementById?.('describe-btn')?.focus?.();

  // ── Step 8: wiring ───────────────────────────────────────────────────────
  uiMod.bindDescribeButton(onDescribe);
  uiMod.bindSpeakToggle(onSpeakToggle);
  uiMod.bindDetailButton(onDetailRequest);

  seeTarget.addEventListener('kit:progress', onKitProgress);
  seeTarget.addEventListener('see:result', onSeeResultMode);

  // ── Describe cycle (REQ-HM-4, REQ-HM-5, REQ-HM-9 … REQ-HM-13) ────────────

  /**
   * Resolve with the detail of the next event of `type` on `target`.
   * @param {EventTarget} target
   * @param {string} type
   * @returns {Promise<object>}
   */
  function once(target, type) {
    return new Promise((resolve) => {
      const handler = (ev) => {
        target.removeEventListener(type, handler);
        resolve(ev?.detail ?? {});
      };
      target.addEventListener(type, handler);
    });
  }

  async function onDescribe() {
    // Gate: one cycle at a time; nothing before the app is ready.
    // Together with applyUpdate's atomic disabled/aria-busy handling this
    // guarantees P-HM-3 (never enabled while aria-busy).
    if (state.phase !== 'ready') return;

    state.phase = 'describing';
    state.describeCycles += 1;
    uiMod.applyUpdate({ phase: 'describing' });

    try {
      // Camera is opened lazily, on the first activation (REQ-HM-6).
      if (!state.cameraReady) {
        const cameraConfig =
          deps.cameraConfig ?? (await browserCameraConfig(seeTarget));
        await cameraMod.init(state.capabilities, {
          ...cameraConfig,
          eventTarget: cameraConfig.eventTarget ?? seeTarget,
        });
        state.cameraReady = true;
        cameraMod.start?.();
      }

      const detail = await once(seeTarget, 'see:result');
      const detections = Array.isArray(detail?.detections)
        ? detail.detections
        : [];
      const sentence = build(detections);

      state.phase = 'ready';
      uiMod.applyUpdate({ result: sentence, phase: 'ready' });

      // REQ-HM-11 / AC-HM-11: speak exactly once per cycle, only when the
      // Speak results toggle is on (AC-HM-12 covers the off case).
      if (state.speakEnabled) speakMod.speak(sentence);
    } catch (err) {
      handleError(err);
    }
  }

  // ── Speak toggle (REQ-HM-14, REQ-HM-15) ──────────────────────────────────

  function onSpeakToggle(enabled) {
    state.speakEnabled = Boolean(enabled);
    speakMod.setEnabled?.(state.speakEnabled);
  }

  // ── Detail opt-in (REQ-HM-21, REQ-HM-22) ─────────────────────────────────

  let detailRequested = false;

  async function onDetailRequest() {
    if (detailRequested || state.mode === 'detail') return;
    if (!state.capabilities?.gpuReady) return; // REQ-HM-23: WebGPU only
    detailRequested = true;
    state.detailLoading = true;
    uiMod.applyUpdate({ detailProgress: 0, detailPhase: 'loading' });
    try {
      const load = deps.loadDetail ?? defaultLoadDetail;
      await load({ capabilities: state.capabilities, see: seeMod });
    } catch (err) {
      detailRequested = false;
      state.detailLoading = false;
      console.error('main.js: detail model load failed —', err);
      // Detail failures are silent in the UI (design §6); the badge stays
      // at basic mode and the error is logged to the console.
    }
  }

  /**
   * Real-browser detail flow: init kit/see/detail with a Florence-2
   * loader built from the self-hosted transformers.js copy, then hand
   * it to kit/see loadDetail() (fire-and-forget, never awaited).
   */
  async function defaultLoadDetail() {
    const transformers = await loadTransformersModule();
    if (!transformers?.pipeline) {
      throw new Error('transformers.js (self-hosted copy) is not available');
    }
    await detailKit.init({
      capabilities: state.capabilities,
      loadFlorence: createFlorenceLoader({
        Florence2ForConditionalGeneration:
          transformers.Florence2ForConditionalGeneration,
        AutoProcessor: transformers.AutoProcessor,
      }),
    });
    seeMod.loadDetail({ capabilities: state.capabilities, detail: detailKit });
  }

  // ── kit:progress (detail download; REQ-HM-21) ────────────────────────────

  function onKitProgress(ev) {
    const d = ev?.detail ?? {};
    // kit/see/detail.js emits block 'see-detail'; the spec text uses
    // 'see:detail'. Accept both so either wiring satisfies AC-HM-23.
    if (d.block !== 'see:detail' && d.block !== 'see-detail') return;
    const loaded = Number(d.loaded) || 0;
    const total = Number(d.total) || 0;
    let pct = 0;
    if (total > 0) pct = Math.min(100, Math.round((loaded / total) * 100));
    else if (d.phase === 'model-init') pct = 100;
    uiMod.applyUpdate({
      detailProgress: pct,
      detailPhase: String(d.phase ?? 'loading'),
    });
  }

  // ── detail completion: first see:result in detail mode (design §5) ──────

  function onSeeResultMode(ev) {
    const d = ev?.detail;
    if (d?.mode === 'detail' && state.mode !== 'detail') {
      state.mode = 'detail';
      state.detailLoading = false;
      uiMod.applyUpdate({ mode: 'detail' });
      if (typeof uiMod.hideDetailButton === 'function') {
        uiMod.hideDetailButton();
      }
    }
  }

  // ── Error path (guarded; full mapping is task 7) ──────────────────────────

  /**
   * Announce a fatal error exactly once (P-HM-1, P-HM-2). The camera
   * errors arrive pre-mapped from camera.js with code and message.
   */
  function handleError(err) {
    if (state.lastError) return;
    state.lastError = err?.code ?? 'unknown';
    const message =
      err?.message ?? 'The vision model failed to load. Please reload the page.';
    state.phase = 'error';
    uiMod.applyUpdate({ error: message, phase: 'error' });
    if (state.speakEnabled) speakMod.speak(message);
  }

  return {
    state,
    onDescribe,
    onSpeakToggle,
    onDetailRequest,
    describeCycles: () => state.describeCycles,
  };
}

// ─── Browser bootstrap ───────────────────────────────────────────────────────
// Node (tests) has no window, so importing this module never boots.

if (typeof window !== 'undefined') {
  createApp().catch((err) => {
    console.error('haunted-mirror: boot failed —', err);
  });
}
