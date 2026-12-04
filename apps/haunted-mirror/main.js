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
import { bindFacingToggle } from '../../kit/see/facing.js';
import { buildSentence } from '../../kit/see/sentence.js';
import * as detailKit from '../../kit/see/detail.js';
import { createFlorenceLoader } from '../../kit/see/transformers-loader.js';
import { configureModelEnv } from '../../kit/net/model-env.js';
import {
  registerOfflineSafely,
  createDeferredRegistration,
  OFFLINE_SW_URL,
} from '../../kit/offline/register.js';
import { applyLook } from '../../kit/look/look.js';

import * as camera from './camera.js';
import * as ui from './ui.js';
import * as counterPanel from './counter-panel.js';

// ─── Self-hosted transformers.js (browser only) ─────────────────────────────
//
// No CDN: the app loads its own copy of transformers.js from the site's
// origin. The file is copied by npm run vendor (scripts/vendor.mjs); until
// then the describe cycle fails with 'model-failed', which the error path
// announces (draft status, see README).

const TRANSFORMERS_SRC = '../../vendor/transformers.js/transformers.module.js';

/** Spec: never silent for more than 10 seconds. */
const CYCLE_TIMEOUT_MS = 10000;

/**
 * F12: limit for the first wait after the vision model has finished
 * loading. On a first visit the first frame can take longer than 10 s
 * (measured: the model took about 13 s to load, then the first frame ran
 * past 10 s while the page was still busy). 30 s is three times the normal
 * limit: it covers the slow first frame seen in Chrome with room to spare,
 * and is still short enough for a real camera fault to be reported. The
 * user hears "Still loading." every 10 s of it. Later cycles use
 * CYCLE_TIMEOUT_MS.
 */
export const FIRST_CYCLE_TIMEOUT_MS = 30000;

/** Error key → message shown and spoken (design.md §6). */
const ERROR_MESSAGES = {
  'camera-denied':
    'Camera access was denied. Please allow camera access and reload the page.',
  'no-camera': 'No camera was found on this device.',
  'model-failed':
    'The vision model failed to load. Please reload the page.',
};

const TIMEOUT_MESSAGE =
  'Nothing came back from the camera. Please press Describe to try again.';
const MODEL_LOADING_MESSAGE =
  'Loading the vision model. The first time takes up to a minute.';
const MODEL_STILL_LOADING_MESSAGE = 'Still loading.';
const FRAMES_FAILING_MESSAGE =
  'The camera picture could not be read. Please press Describe to try again.';
const NOTHING_SEEN_MESSAGE =
  'I do not see anything I know. Try pointing the camera somewhere else.';
const STILL_DESCRIBING_MESSAGE = 'Still describing.';

/** Shown once in the result region when the device has no local voice. */
export const NO_VOICE_MESSAGE =
  'No voice found on this device. Results are shown as text.';

/**
 * Limit for one Detail inference (Florence-2 on WebGPU). The user hears
 * "Still describing." every CYCLE_TIMEOUT_MS of it. When the limit is used
 * up the cycle falls back to basic mode. 60 s is twice the first-wait limit
 * of the basic model; it is a safe upper bound, not a measurement (median
 * seen so far: 5.4 s on an Intel MacBook Pro, REQ-HM-45).
 */
export const DETAIL_CYCLE_TIMEOUT_MS = 60000;

/**
 * Import the self-hosted transformers.js and set its env for the current
 * online/offline state (REQ-HM-43). Used by the basic and the Detail path;
 * the flag is read on every call, so a model loaded after the network went
 * away does not wait for Hugging Face.
 */
async function loadTransformersModule() {
  try {
    const mod = await import(TRANSFORMERS_SRC);
    if (mod?.env) {
      configureModelEnv(mod.env, { offline: !globalThis.navigator?.onLine });
      // Here, not only on the camera path: transformers.js starts with a CDN
      // as wasmPaths, and Detail can be pressed before the first Describe.
      const wasm = mod.env.backends?.onnx?.wasm;
      if (wasm) wasm.wasmPaths = new URL('../../onnx-wasm/', import.meta.url).href;
    }
    return mod;
  } catch (err) {
    console.error('main.js: self-hosted transformers.js not available —', err);
    return null;
  }
}

// ─── Offline use (REQ-HM-42) ────────────────────────────────────────────────

/** Same value as "version" in shell-manifest.json (tests keep them equal). */
export const OFFLINE_VERSION = '11';

/** The app's own worker, relative to the page. */
export { OFFLINE_SW_URL };

/**
 * Register the app's service worker (never throws, never rejects).
 *
 * @param {{ register?: Function, navigatorImpl?: object }} [opts] test hooks
 * @returns {Promise<object|null>}
 */
export function registerOfflineWorker(opts = {}) {
  return registerOfflineSafely({ ...opts, version: OFFLINE_VERSION });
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
    blocks: {
      net,
      detect: { detect: () => detectKit.detect({ camera: false }) },
      speak: speakKit,
    },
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
 *   loadTransformers – async () → transformers.js module (default: the
 *                   self-hosted copy); tests inject Florence stubs here
 *   createCanvas  – canvas factory for the Detail frame conversion (tests)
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
  // F12: deferred offline registration (arm/hold/release/trigger); optional.
  const offline = deps.offline ?? null;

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
  // REQ-21: without a local voice nothing is spoken; say so once, in text.
  if (speakMod.getVoiceName?.() === null) {
    uiMod.applyUpdate({ result: NO_VOICE_MESSAGE });
  }

  // REQ-HM-3 / AC-HM-1: Describe is the default focus target.
  docRef?.getElementById?.('describe-btn')?.focus?.();

  // ── Step 8: wiring ───────────────────────────────────────────────────────
  // REQ-HM-20 / REQ-HM-23: reveal Detail only with WebGPU, else remove it.
  // Must run before bindDetailButton.
  uiMod.setDetailAvailable?.(Boolean(state.capabilities?.gpuReady));
  uiMod.bindDescribeButton(onDescribe);
  uiMod.bindSpeakToggle(onSpeakToggle);
  const facingToggle = bindFacingToggle({ document: docRef, camera: cameraMod, storage: deps.storage });
  uiMod.bindDetailButton(onDetailRequest);

  seeTarget.addEventListener('kit:progress', onKitProgress);
  seeTarget.addEventListener('see:result', onSeeResultMode);

  // ── Describe cycle (REQ-HM-4, REQ-HM-5, REQ-HM-9 … REQ-HM-13) ────────────

  /**
   * Wait for the outcome of one cycle: the next 'see:result', a
   * 'see:error', or the timeout, whichever comes first. Never waits for
   * ever (spec: never silent for more than 10 seconds).
   *
   * The wait is a chain of 10 s steps. After each step short of `limitMs`
   * the user hears "Still loading." (only the first wait after the model
   * has loaded runs longer than one step, see FIRST_CYCLE_TIMEOUT_MS); the
   * camera error is only reported when `limitMs` is used up.
   * @param {number} limitMs CYCLE_TIMEOUT_MS or FIRST_CYCLE_TIMEOUT_MS
   * @returns {Promise<{type: 'result'|'error'|'timeout', detail?: object}>}
   */
  function waitForOutcome(limitMs) {
    const setTimer = deps.setTimeout ?? globalThis.setTimeout;
    const clearTimer = deps.clearTimeout ?? globalThis.clearTimeout;
    return new Promise((resolve) => {
      let timer = null;
      let waited = 0;
      let done = false;
      const finish = (outcome) => {
        done = true;
        seeTarget.removeEventListener('see:result', onResult);
        seeTarget.removeEventListener('see:error', onError);
        clearTimer(timer);
        resolve(outcome);
      };
      // A Detail result belongs to the detail path (describeWithDetail);
      // only basic results end a basic wait.
      const onResult = (ev) => {
        if (ev?.detail?.mode === 'detail') return;
        finish({ type: 'result', detail: ev?.detail ?? {} });
      };
      const onError = (ev) => finish({ type: 'error', detail: ev?.detail ?? {} });
      const arm = () => {
        timer = setTimer(onStep, CYCLE_TIMEOUT_MS);
        timer?.unref?.(); // a pending cycle must not keep Node alive
      };
      const onStep = () => {
        if (done) return;
        waited += CYCLE_TIMEOUT_MS;
        if (waited >= limitMs) {
          finish({ type: 'timeout' });
          return;
        }
        uiMod.applyUpdate({ result: MODEL_STILL_LOADING_MESSAGE });
        if (state.speakEnabled) speakMod.speak(MODEL_STILL_LOADING_MESSAGE);
        arm();
      };
      seeTarget.addEventListener('see:result', onResult);
      seeTarget.addEventListener('see:error', onError);
      arm();
    });
  }

  // F12: the first wait after the first model load gets the longer limit.
  let visionLoadSeen = false;   // 'see:model-loading' came during this init
  let visionLoaded = false;     // a model load has finished in this session
  let firstWaitPending = false; // next waitForOutcome is the first one

  /**
   * F8: while the basic model downloads (camera.init is pending), tell
   * the user. camera.js dispatches 'see:model-loading' right before the
   * download starts. The loading message is shown (and spoken when
   * speaking is on) once; "Still loading." follows every 10 s until
   * stop() is called, so the user is never silent for longer than 10 s.
   * The 10 s cycle timeout (waitForOutcome) only starts after
   * camera.init has resolved, i.e. once the model is ready.
   * @returns {() => void} stop function
   */
  function watchModelLoading() {
    const setTimer = deps.setTimeout ?? globalThis.setTimeout;
    const clearTimer = deps.clearTimeout ?? globalThis.clearTimeout;
    let timer = null;
    let started = false;
    let stopped = false;

    const say = (text) => {
      uiMod.applyUpdate({ result: text });
      if (state.speakEnabled) speakMod.speak(text);
    };
    const schedule = () => {
      timer = setTimer(() => {
        if (stopped) return;
        say(MODEL_STILL_LOADING_MESSAGE);
        schedule();
      }, CYCLE_TIMEOUT_MS);
      timer?.unref?.();
    };
    const onLoading = () => {
      visionLoadSeen = true;
      if (started || stopped) return;
      started = true;
      say(MODEL_LOADING_MESSAGE);
      schedule();
    };

    seeTarget.addEventListener('see:model-loading', onLoading);
    return () => {
      stopped = true;
      seeTarget.removeEventListener('see:model-loading', onLoading);
      if (timer !== null) clearTimer(timer);
    };
  }

  /**
   * Detail path of one cycle (REQ-HM-45). kit/see takes the frame itself
   * (this module never touches pixels) and runs Florence-2; on success it
   * dispatches 'see:result' with mode 'detail', which switches the badge
   * (onSeeResultMode). Florence can take several seconds, so the user hears
   * "Still describing." every 10 s, and after DETAIL_CYCLE_TIMEOUT_MS the
   * wait ends.
   *
   * @returns {Promise<string|null>} the sentence to show and speak, or null
   *   when the app has to continue in basic mode (detail failed, ran out of
   *   time, or kit/see could not read the frame)
   */
  function describeWithDetail() {
    const setTimer = deps.setTimeout ?? globalThis.setTimeout;
    const clearTimer = deps.clearTimeout ?? globalThis.clearTimeout;
    return new Promise((resolve) => {
      let timer = null;
      let waited = 0;
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        clearTimer(timer);
        resolve(value);
      };
      const arm = () => {
        timer = setTimer(onStep, CYCLE_TIMEOUT_MS);
        timer?.unref?.(); // a pending cycle must not keep Node alive
      };
      const onStep = () => {
        if (done) return;
        waited += CYCLE_TIMEOUT_MS;
        if (waited >= DETAIL_CYCLE_TIMEOUT_MS) {
          console.error('main.js: detail description timed out, using basic mode');
          finish(null);
          return;
        }
        uiMod.applyUpdate({ result: STILL_DESCRIBING_MESSAGE });
        if (state.speakEnabled) speakMod.speak(STILL_DESCRIBING_MESSAGE);
        arm();
      };

      Promise.resolve()
        .then(() => seeMod.describeDetail())
        .then((res) => {
          if (res?.mode === 'detail' && typeof res.description === 'string'
              && res.description !== '') {
            finish(res.description);
          } else if (Array.isArray(res?.detections)) {
            // kit/see fell back to basic mode for this frame (detail failed).
            finish(build(res.detections) || NOTHING_SEEN_MESSAGE);
          } else {
            finish(null);
          }
        })
        .catch((err) => {
          console.error('main.js: detail description failed, using basic mode —', err);
          finish(null);
        });
      arm();
    });
  }

  /** Put focus back on Describe at the end of a cycle (never during one). */
  function focusDescribe() {
    docRef?.getElementById?.('describe-btn')?.focus?.();
  }

  async function onDescribe() {
    // Gate: one cycle at a time; nothing before the app is ready.
    // Together with applyUpdate's atomic disabled/aria-busy handling this
    // guarantees P-HM-3 (never enabled while aria-busy).
    if (state.phase !== 'ready') return;

    state.phase = 'describing';
    state.describeCycles += 1;
    state.lastError = null; // each cycle starts clean; a press retries
    uiMod.applyUpdate({ phase: 'describing' });
    offline?.hold?.(); // F12: no worker download in the middle of a cycle

    try {
      // Camera is opened lazily, on the first activation (REQ-HM-6).
      // After a camera failure cameraReady is still false, so a retry
      // initialises the camera again.
      if (!state.cameraReady) {
        const stopWatching = watchModelLoading();
        try {
          const cameraConfig =
            deps.cameraConfig ?? (await browserCameraConfig(seeTarget));
          await cameraMod.init(state.capabilities, {
            ...cameraConfig,
            eventTarget: cameraConfig.eventTarget ?? seeTarget,
          });
          state.cameraReady = true;
          facingToggle.sync();
          // F12: the model has just finished loading for the first time.
          if (visionLoadSeen && !visionLoaded) firstWaitPending = true;
          if (visionLoadSeen) visionLoaded = true;
          visionLoadSeen = false;
        } finally {
          stopWatching();
        }
      }

      // Detail path (REQ-HM-45): once the Florence-2 model is loaded, a
      // press is answered by kit/see describeDetail() on the current frame.
      // null means it failed or ran out of time: continue with basic mode.
      let text = null;
      if (seeMod.isDetailLoaded?.()) text = await describeWithDetail();

      if (text === null) {
        // Listen before starting the loop so no event is missed. start() is
        // idempotent; it also restarts a loop that stopped after
        // 'see:error' (frames-failing).
        const limitMs = firstWaitPending ? FIRST_CYCLE_TIMEOUT_MS : CYCLE_TIMEOUT_MS;
        firstWaitPending = false; // only the first wait gets the longer limit
        const outcome = waitForOutcome(limitMs);
        cameraMod.start?.();

        const { type, detail } = await outcome;
        if (type === 'error') {
          failCycle(detail?.code, detail?.message ?? FRAMES_FAILING_MESSAGE);
          return;
        }
        if (type === 'timeout') {
          failCycle('timeout', TIMEOUT_MESSAGE);
          return;
        }

        const detections = Array.isArray(detail?.detections)
          ? detail.detections
          : [];
        // F7: kit/see/sentence.js returns '' for no detections; the app
        // turns that into a clear message.
        text = build(detections) || NOTHING_SEEN_MESSAGE;
      }

      state.phase = 'ready';
      uiMod.applyUpdate({ result: text, phase: 'ready' });

      // REQ-HM-11 / AC-HM-11: speak exactly once per cycle, only when the
      // Speak results toggle is on (AC-HM-12 covers the off case).
      if (state.speakEnabled) speakMod.speak(text);
      // F9: Describe was disabled during the cycle, so the browser dropped
      // its focus; give it back now that the button is enabled again.
      focusDescribe();
      // F12: the first result is in; now the offline worker may download.
      offline?.trigger?.();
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
    const transformers = await (deps.loadTransformers ?? loadTransformersModule)();
    if (!transformers?.Florence2ForConditionalGeneration || !transformers?.AutoProcessor) {
      throw new Error('transformers.js (self-hosted copy) is not available');
    }
    await detailKit.init({
      capabilities: state.capabilities,
      loadFlorence: createFlorenceLoader({
        Florence2ForConditionalGeneration:
          transformers.Florence2ForConditionalGeneration,
        AutoProcessor: transformers.AutoProcessor,
        // Camera frames are <video> elements; the processor needs RawImage.
        RawImage: transformers.RawImage,
        createCanvas: deps.createCanvas,
      }),
    });
    seeMod.loadDetail({ capabilities: state.capabilities, detail: detailKit });
  }

  // ── kit:progress (detail download; REQ-HM-21) ────────────────────────────

  function onKitProgress(ev) {
    const d = ev?.detail ?? {};
    // kit/see/detail.js emits block 'see:detail' (spec name, core design §2.3).
    if (d.block !== 'see:detail') return;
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

  // ── Error path (REQ-HM-27 … REQ-HM-30, design §6) ─────────────────────────

  /**
   * End a failed cycle: show and speak the message once, enable Describe
   * again (not aria-busy) and put focus back on it so the next press
   * retries (F3). Guarded: while state.lastError is set (one error event
   * per cycle) a repeated call announces nothing more (P-HM-1, P-HM-2).
   * The next Describe press clears lastError, so an explicit retry may
   * announce again.
   */
  function failCycle(code, message) {
    if (state.lastError) return;
    state.lastError = code ?? 'unknown';
    state.phase = 'ready';
    uiMod.applyUpdate({ error: message, phase: 'ready' });
    if (state.speakEnabled) speakMod.speak(message);
    focusDescribe();
    offline?.release?.(); // F12: no result; the idle timer may run again
  }

  /**
   * Announce a cycle error. Camera and model errors arrive from camera.js
   * as { code, message }; the code picks the message so the three states
   * stay distinct. Anything unmapped is reported as a model failure.
   */
  function handleError(err) {
    const code = ERROR_MESSAGES[err?.code] ? err.code : 'model-failed';
    failCycle(code, ERROR_MESSAGES[code]);
  }

  return {
    state,
    handleError,
    onDescribe,
    onSpeakToggle,
    onDetailRequest,
    describeCycles: () => state.describeCycles,
  };
}

// ─── Browser bootstrap ───────────────────────────────────────────────────────
// Node (tests) has no window, so importing this module never boots.

if (typeof window !== 'undefined') {
  // The stored look of the landing page, read once (REQ-HM-49).
  applyLook();
  // F12: the worker is registered after the first result, or after an idle
  // delay; never during the first model load or the first frame.
  const offline = createDeferredRegistration({
    register: () => registerOfflineWorker(),
  });
  createApp({ offline })
    .catch((err) => {
      console.error('haunted-mirror: boot failed —', err);
    })
    // After the page has started; not awaited, so it never delays Describe.
    .then(() => { offline.arm(); });
}
