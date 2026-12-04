/**
 * apps/find-by-voice/main.js — entry point and state machine (task 6).
 *
 * Loading sequence (design §9):
 *   1. kit/net install()   ┐
 *   2. detect()             ├ via kit/boot with needs: ['speak']
 *   3. kit/speak init()     ┘
 *   4. counter-panel.start()
 *   5. render the initial UI (Find enabled and focused). Camera and
 *      microphone are opened lazily on the first Find activation.
 *
 * State machine (design §3.4 / §5):
 *   ready → listening → (confirming | searching) → ready
 *
 * - listening: speak the prompt, wait until the voice has really finished
 *   (speech-wait.js, REQ-FV-64), then kit/hear listenOnce(); matchClass() decides.
 * - confirming: "Did you mean <name>?", answered by voice (yes/no) or key
 *   (Y/N).
 * - searching: search-loop.js. The first find is announced, side changes
 *   follow (at most every 2 s) until the user cancels.
 * - Escape cancels in every phase. The voice words "stop", "cancel" and
 *   "quit" cancel too: they are plain words, not COCO classes, so they are
 *   handled here and not by the matcher.
 *
 * Every spoken message is also written to the aria-live region; with the
 * Speak results toggle off only the aria-live region is updated.
 *
 * Lessons from the Haunted Mirror browser check (F1, F3, F7, F8, F9):
 *   - frames reach the detector as RawImage (camera.js, createTransformersLoader);
 *   - failing frames (see:error) are announced once;
 *   - the user is never without a message for more than 10 s: loading
 *     messages during the first model download, "Still looking." during the
 *     search; the search timeout starts only when the model is ready;
 *   - after every cycle Find is enabled, not aria-busy and focused;
 *   - when nothing is found, the app says so.
 *
 * Testability: createApp(deps) takes every collaborator as an injectable
 * dependency; the bootstrap at the bottom runs createApp() in a browser.
 *
 * Lights Out (design §15): an optional search with the screen off. The
 * layer, the events that remove it and the settings it overrides are
 * described in lights-out.js and the spec; here only the wiring lives
 * (startFind, lightsEvent, teardown, the centred report).
 *
 * → REQ-FV-4, REQ-FV-5, REQ-FV-13, REQ-FV-17, REQ-FV-24, REQ-FV-27,
 *   REQ-FV-28, REQ-FV-30, REQ-FV-34, REQ-FV-35, REQ-FV-38, REQ-FV-41 – 44,
 *   REQ-FV-55 – 62, REQ-FV-64
 */

import { boot } from '../../kit/boot.js';
import * as net from '../../kit/net/index.js';
import * as detectKit from '../../kit/detect/index.js';
import * as speakKit from '../../kit/speak/index.js';
import * as hearKit from '../../kit/hear/index.js';
import { spokenName as kitSpokenName } from '../../kit/see/spoken-names.js';
import { configureModelEnv } from '../../kit/net/model-env.js';
import {
  registerOfflineSafely,
  createDeferredRegistration,
  OFFLINE_SW_URL,
} from '../../kit/offline/register.js';
import { applyLook } from '../../kit/look/look.js';

import * as camera from './camera.js';
import * as mic from './mic.js';
import * as ui from './ui.js';
import * as counterPanel from './counter-panel.js';
import { matchClass as defaultMatchClass, COCO_CLASSES } from './matcher.js';
import { buildDirectionMessage as defaultBuildDirection } from './direction.js';
import { search as defaultSearch } from './search-loop.js';
import { paramsFor as defaultParamsFor } from './guidance.js';
import { GuidancePlayer } from './guidance-player.js';
import {
  initialLightsState,
  reduceLights,
  planLightsSettings,
} from './lights-out.js';
import { formatHeardLine, parseDiagSwitch } from './heard-line.js';
import { formatDiagLine } from './diag-line.js';
import { createSpeechWaiter } from './speech-wait.js';
import { bindFacingToggle } from '../../kit/see/facing.js';

// ─── Self-hosted transformers.js (browser only) ─────────────────────────────
// Both paths are made by npm run vendor (scripts/vendor.mjs).

const TRANSFORMERS_SRC = '../../vendor/transformers.js/transformers.module.js';

/** Spec: never silent for more than 10 seconds. */
const STATUS_INTERVAL_MS = 10000;
const LISTEN_MAX_MS = 5000;
// Team change 4 Dec, outside Kiro, with our AI assistant: kit/see builds the vision model again for every
// search, from the browser's cache. Once it has loaded on this page, the
// loading message comes only when that takes longer than this.
const RELOAD_MESSAGE_MS = 3000;
const CONFIRM_LISTEN_MS = 3000;
const CANCEL_LISTEN_MS = 2500;
const CANCEL_LISTEN_PAUSE_MS = 250;
/** Listens per Find cycle: the prompt and one automatic retry (REQ-FV-52). */
const MAX_LISTENS = 2;
const CLASS_SET = new Set(COCO_CLASSES);
/** The guiding sound stays on this long after the last frame with the object. */
const GUIDANCE_GRACE_MS = 1000;
/** kit/speak topic of the sentences that say where the object is. */
const DIRECTION = 'direction';

// ─── Messages ───────────────────────────────────────────────────────────────

export const MESSAGES = Object.freeze({
  // REQ-FV-50 / REQ-FV-52: no example that is itself a valid command, so even
  // a recording of the app's own voice matches no object (REQ-FV-64).
  // Team fix 3 Dec (outside Kiro, with our AI assistant): a clear start word at the end, so people know
  // when the microphone listens. 'Start now.' matches no object.
  prompt: 'What are you looking for? Say it in a short sentence, like: find my, and then the thing. Start now.',
  promptShort: 'What are you looking for? Start now.',
  retry: 'I did not catch that. Say it again, like: find my, and then the thing. Start now.',
  unknown: 'I do not know that one.',
  // Team fix 3 Dec (outside Kiro, with our AI assistant): every listen came back empty, so 'I do not
  // know that one.' would blame the word instead of the microphone or the
  // speech recognition.
  heardNothing: 'I heard nothing. Check the microphone, or choose the object from the list.',
  // Team fixes 3 Dec (outside Kiro, with our AI assistant): said while the speech recognition works, and
  // when Enter is pressed on the object list before an object was picked.
  oneMoment: 'One moment.',
  listHint: 'Use the arrow keys to pick an object, then press Enter.',
  tooLong: 'Please say it in a short sentence, for example: find my cup.',
  declined: 'Okay. Press Find to try again.',
  stopped: 'Stopped.',
  modelLoading:
    'Loading the vision model. The first time takes up to a minute.',
  speechLoading:
    'Loading the speech model. The first time takes up to a minute.',
  stillLoading: 'Still loading.',
  stillLooking: 'Still looking.',
  framesFailing:
    'The camera picture could not be read. Please press Find to try again.',
  listenFailed: 'Listening failed. Please press Find to try again.',
  centred: 'Right in front of you.',
  lightsOut: 'Lights out. Listen for the sound and the directions. Press Escape to stop.',
  lightsSettings: 'Speech and guiding sound are on for this search.',
  lightsOn: 'Lights on.',
});

/** Shown once in the result region when the device has no local voice. */
export const NO_VOICE_MESSAGE =
  'No voice found on this device. Results are shown as text.';

/** Error key → message shown and spoken (design §8; mic and camera differ). */
export const ERROR_MESSAGES = Object.freeze({
  'camera-denied':
    'Camera access was denied. Please allow camera access and reload the page.',
  'mic-denied':
    'Microphone access was denied. Please allow microphone access and reload the page.',
  'no-camera': 'No camera was found on this device.',
  'no-mic': 'No microphone was found on this device.',
  'model-failed': 'The vision model failed to load. Please reload the page.',
  'frames-failing': MESSAGES.framesFailing,
  'listen-failed': MESSAGES.listenFailed,
});

// ─── Voice words (pure) ─────────────────────────────────────────────────────

const CANCEL_WORDS = new Set(['stop', 'cancel', 'quit']);
const YES_WORDS = new Set(['yes', 'yeah', 'yep', 'yup', 'sure', 'correct', 'ok', 'okay']);
const NO_WORDS = new Set(['no', 'nope', 'nah']);

function words(text) {
  if (typeof text !== 'string') return [];
  return text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
}

/**
 * The transcript of one listen, '' when nothing was said.
 *
 * Team fix 4 Dec, outside Kiro, with our AI assistant: Whisper tiny.en writes "you" for silence and for
 * plain noise (measured on three samples and on a silent microphone). So
 * "you" on its own counts as nothing heard, and the app points to the
 * microphone instead of saying "I do not know that one.". Only that final message depends on it: the "I heard: …" line still
 * shows the transcript as it is.
 *
 * @param {{ text?: string }|null|undefined} heard
 * @returns {string}
 */
export function heardText(heard) {
  const text = typeof heard?.text === 'string' ? heard.text.trim() : '';
  return /^you[.!?]*$/i.test(text) ? '' : text;
}

/**
 * True for an utterance that is only a cancel word ("stop", "Cancel.",
 * "quit please"). "stop sign" is a class name and is not a cancel.
 * @param {string} text
 */
export function isCancelWord(text) {
  const w = words(text).filter((t) => t !== 'please');
  return w.length === 1 && CANCEL_WORDS.has(w[0]);
}

/**
 * Parse a spoken answer. The first yes/no word wins; anything else is
 * treated as 'no' by the caller.
 * @param {string} text
 * @returns {'yes'|'no'|null}
 */
export function parseYesNo(text) {
  for (const w of words(text)) {
    if (YES_WORDS.has(w)) return 'yes';
    if (NO_WORDS.has(w)) return 'no';
  }
  return null;
}

// ─── Object list (pure) ─────────────────────────────────────────────────────

/**
 * The 80 entries of the object list: raw label and spoken name, sorted
 * alphabetically by spoken name. The spoken names come from
 * kit/see/spoken-names.js (the app has no table of its own).
 *
 * @param {(label: string) => string} [spokenName]
 * @returns {{cls: string, name: string}[]}
 */
export function buildObjectChoices(spokenName = kitSpokenName) {
  return COCO_CLASSES
    .map((cls) => ({ cls, name: spokenName(cls) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

// ─── Browser-only helpers ───────────────────────────────────────────────────

let _transformers; // undefined = not tried yet; null = not available

/**
 * Import the self-hosted transformers.js once and set its env for the
 * current online/offline state on EVERY call (REQ-FV-48): the camera path
 * and the microphone path may run minutes apart, and the network can go
 * away in between.
 */
async function loadTransformers() {
  if (_transformers === undefined) {
    try {
      _transformers = await import(TRANSFORMERS_SRC);
    } catch (err) {
      console.error('main.js: self-hosted transformers.js not available —', err);
      _transformers = null;
    }
  }
  const mod = _transformers;
  if (mod?.env) {
    configureModelEnv(mod.env, { offline: !globalThis.navigator?.onLine });
    const wasm = mod.env.backends?.onnx?.wasm;
    if (wasm) wasm.wasmPaths = new URL('../../onnx-wasm/', import.meta.url).href;
  }
  return mod;
}

// ─── Offline use (REQ-FV-47) ────────────────────────────────────────────────

/** Same value as "version" in shell-manifest.json (tests keep them equal). */
export const OFFLINE_VERSION = '17';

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

async function browserCameraConfig(eventTarget) {
  const t = await loadTransformers();
  return {
    eventTarget,
    wasmPaths: new URL('../../onnx-wasm/', import.meta.url).href,
    pipeline: t?.pipeline ?? null,
    RawImage: t?.RawImage ?? null,
  };
}

async function browserMicConfig(eventTarget) {
  const t = await loadTransformers();
  return { eventTarget, pipeline: t?.pipeline ?? null };
}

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

// ─── createApp ──────────────────────────────────────────────────────────────

/**
 * Wire the app. Every dependency is injectable for the Node tests.
 *
 * @param {object} [deps]
 *   boot, camera, mic, hear, speak, counterPanel, ui, matchClass, search,
 *   buildDirectionMessage, spokenName, document, eventTarget, cameraConfig,
 *   micConfig, speakConfig, setTimeout, clearTimeout
 * @returns {Promise<object>}
 */
export async function createApp(deps = {}) {
  const uiMod = deps.ui ?? ui;
  const cameraMod = deps.camera ?? camera;
  const micMod = deps.mic ?? mic;
  const hearMod = deps.hear ?? hearKit;
  const speakMod = deps.speak ?? speakKit;
  const counterMod = deps.counterPanel ?? counterPanel;
  const match = deps.matchClass ?? defaultMatchClass;
  const searchFn = deps.search ?? defaultSearch;
  const buildDirection = deps.buildDirectionMessage ?? defaultBuildDirection;
  const toSpoken = deps.spokenName ?? kitSpokenName;
  const paramsFor = deps.paramsFor ?? defaultParamsFor;
  const nowMs = deps.now ?? (() => Date.now());
  const docRef = deps.document ?? (typeof document !== 'undefined' ? document : null);
  const setTimer = deps.setTimeout ?? globalThis.setTimeout.bind(globalThis);
  const clearTimer = deps.clearTimeout ?? globalThis.clearTimeout.bind(globalThis);

  // REQ-FV-64: the microphone opens only after the app's own speech has ended.
  const speechWaiter = createSpeechWaiter({
    getSpeak: () => speakMod,
    setTimer,
    clearTimer,
    warn: deps.warn,
  });
  // REQ-FV-65: the page address is read once, here. With ?diag=1 the "I heard"
  // line ends with the two numbers of the listen. Nothing is stored.
  const diagOn = parseDiagSwitch(deps.locationSearch ?? globalThis.location?.search);

  const eventTarget =
    deps.cameraConfig?.eventTarget
    ?? deps.eventTarget
    ?? (typeof globalThis.addEventListener === 'function' ? globalThis : new EventTarget());

  const state = {
    phase: 'loading',
    speakEnabled: true,
    guidanceEnabled: true,
    targetClass: null,
    targetSpokenName: null,
    lastError: null,
    lastReportedSide: null,
    lastReportedAt: null,
    cameraReady: false,
    micReady: false,
    cycles: 0,
    capabilities: { gpuReady: false, localVoicesAvailable: false, facingMode: null },
  };

  let cycle = 0; // incremented by every start and every cancel
  let searchHandle = null;
  let confirmResolve = null;
  const tickers = new Set();
  let cameraInit = null;
  let micInit = null;
  let guidancePlayer = deps.guidancePlayer ?? null; // otherwise created on first use
  let guidanceCleanup = null;

  // Lights Out: the layer state (lights-out.js) and, while the search
  // overrides the user's settings, the settings to put back.
  let lights = initialLightsState();
  let lightsSaved = null; // { speak, guidance } or null
  // F12: deferred offline registration (arm/hold/release/trigger); optional.
  const offline = deps.offline ?? null;

  // F12: until the first frame has been read after the first vision model
  // load, the search ticker says "Still loading." (the first frame can be
  // slow while the page is busy). Find has no 10 s camera limit: its search
  // timeout is 60 s and starts only after the model is ready, so no limit
  // needs to grow here.
  let visionLoadSeen = false;    // 'see:model-loading' came during this init
  let visionLoaded = false;      // a vision load has finished in this session
  let firstFramePending = false; // loaded, but no frame has come yet
  let promptGiven = false;       // the long question has been said to its end
  eventTarget.addEventListener('see:result', () => { firstFramePending = false; });

  // ── Boot (steps 1–5) ───────────────────────────────────────────────────────
  uiMod.applyUpdate({ phase: 'loading', mode: 'basic' });

  const bootResult = await (deps.boot ?? defaultBoot)({
    needs: ['speak'],
    eventTarget,
    speakConfig: deps.speakConfig,
  });
  if (bootResult?.capabilities) state.capabilities = bootResult.capabilities;

  counterMod.start?.();

  state.speakEnabled = uiMod.readSpeakToggleState();
  uiMod.setSpeakToggleChecked?.(state.speakEnabled);
  speakMod.setEnabled?.(state.speakEnabled);
  state.guidanceEnabled = uiMod.readGuidanceToggleState?.() ?? true;

  state.phase = 'ready';
  uiMod.applyUpdate({ phase: 'ready', mode: 'basic' });
  // REQ-21: without a local voice nothing is spoken; say so once, in text.
  if (speakMod.getVoiceName?.() === null) {
    uiMod.applyUpdate({ result: NO_VOICE_MESSAGE });
  }
  focusFind();

  uiMod.bindFindButton(onFind);
  uiMod.bindLightsOutButton?.(onLightsOut);
  uiMod.bindStopButton?.(() => { cancelCycle(); });
  uiMod.bindButtonActivation?.(onAnyButton);
  uiMod.populateObjectList?.(buildObjectChoices(toSpoken));
  uiMod.bindObjectList?.(onChoose, () => say(MESSAGES.listHint));
  uiMod.bindSpeakToggle(onSpeakToggle);
  const facingToggle = bindFacingToggle({ document: docRef, camera: cameraMod, storage: deps.storage });
  uiMod.bindGuidanceToggle?.(onGuidanceToggle);
  docRef?.addEventListener?.('keydown', onKeyDown);

  // ── Output ─────────────────────────────────────────────────────────────────

  /** Write to the aria-live region and speak (when Speak results is on). */
  function say(text, extra = {}, speech = undefined) {
    uiMod.applyUpdate({ result: text, ...extra });
    speakNow(text, speech);
  }

  /**
   * Hand text to kit/speak when Speak results is on, and note that the next
   * listen has to wait for it (REQ-FV-64). Without a local voice nothing is
   * played, so there is nothing to wait for.
   */
  function speakNow(text, speech) {
    if (!state.speakEnabled) return;
    speakMod.speak(text, speech);
    if (speakMod.getVoiceName?.() !== null) speechWaiter.markSpoken();
  }

  function focusFind() {
    docRef?.getElementById?.('find-btn')?.focus?.();
  }

  /**
   * Show what a listen heard when it matched nothing (REQ-FV-65). Shown only:
   * not spoken, not stored, not logged. `text` is the trimmed transcript.
   */
  function showHeard(result, text) {
    const numbers = diagOn
      ? { durationS: result?.durationS, peakPct: result?.peakPct }
      : null;
    uiMod.setHeardLine?.(formatHeardLine(text, numbers));
  }

  // With ?diag=1: one line with what the app sees and says. Shown only.
  let diag = {};
  let lastPictureAt = null;
  function showDiag(changes) {
    if (!diagOn) return;
    diag = { ...diag, ...changes };
    uiMod.setDiagLine?.(formatDiagLine({
      ...diag,
      mirrored: cameraMod.facesUser?.() ?? false,
      reported: cameraMod.reportedFacing?.() ?? null,
    }));
  }
  if (diagOn) {
    eventTarget.addEventListener('see:result', () => {
      const t = nowMs();
      const gapMs = lastPictureAt === null ? null : t - lastPictureAt;
      lastPictureAt = t;
      if (gapMs !== null) showDiag({ gapMs, maxGapMs: Math.max(diag.maxGapMs ?? 0, gapMs) });
    });
  }

  /**
   * Options for a spoken direction: a newer one replaces those that still
   * wait in the queue, so the app never says a side it no longer relies on.
   */
  function directionSpeech(side, keep = false) {
    return { topic: DIRECTION, keep, onStart: () => showDiag({ said: side }) };
  }

  function clearHeard() {
    uiMod.setHeardLine?.('');
  }

  function unref(t) {
    t?.unref?.();
    return t;
  }

  /**
   * Repeat `text` every STATUS_INTERVAL_MS until stop() (10 s rule).
   * `text` may be a function, read each time, for a message that changes.
   */
  function startTicker(text) {
    let timer = null;
    let stopped = false;
    const schedule = () => {
      timer = unref(setTimer(() => {
        if (stopped) return;
        say(typeof text === 'function' ? text() : text);
        schedule();
      }, STATUS_INTERVAL_MS));
    };
    schedule();
    const handle = {
      stop() {
        stopped = true;
        if (timer !== null) clearTimer(timer);
        timer = null;
        tickers.delete(handle);
      },
    };
    tickers.add(handle);
    return handle;
  }

  /** Say `text` once after `ms`, unless stopped before (a cycle end stops it). */
  function startOnce(text, ms) {
    const handle = {
      stop() {
        clearTimer(timer);
        tickers.delete(handle);
      },
    };
    const timer = unref(setTimer(() => {
      tickers.delete(handle);
      say(text);
    }, ms));
    tickers.add(handle);
    return handle;
  }

  /**
   * While camera or speech model download (init pending): say that it is
   * loading, then "Still loading." every 10 s. The search timeout does not
   * run yet; it starts in search().
   */
  function watchModelLoading() {
    let ticker = null;
    let late = null;
    let stopped = false;
    const onEvent = (text) => () => {
      if (stopped) return;
      say(text);
      ticker?.stop();
      ticker = startTicker(MESSAGES.stillLoading);
    };
    const onSee = () => {
      visionLoadSeen = true;
      if (!visionLoaded) {
        onEvent(MESSAGES.modelLoading)();
        return;
      }
      if (stopped) return;
      ticker?.stop();
      ticker = startTicker(MESSAGES.stillLoading);
      late = startOnce(MESSAGES.modelLoading, RELOAD_MESSAGE_MS);
    };
    const onHear = onEvent(MESSAGES.speechLoading);
    eventTarget.addEventListener('see:model-loading', onSee);
    eventTarget.addEventListener('hear:model-loading', onHear);
    return () => {
      stopped = true;
      eventTarget.removeEventListener('see:model-loading', onSee);
      eventTarget.removeEventListener('hear:model-loading', onHear);
      ticker?.stop();
      late?.stop();
    };
  }

  function sleep(ms) {
    return new Promise((resolve) => unref(setTimer(resolve, ms)));
  }

  /**
   * Wait until the app's own voice has really finished, so the microphone
   * does not record it (REQ-FV-64): the end event, then a pause. Used before
   * every listen that follows speech.
   */
  function waitForOwnVoice() {
    return speechWaiter.waitForOwnVoice();
  }

  // ── Lazy device init ───────────────────────────────────────────────────────

  function ensureCamera() {
    if (state.cameraReady) return Promise.resolve();
    if (!cameraInit) {
      cameraInit = (async () => {
        const cfg = deps.cameraConfig ?? (await browserCameraConfig(eventTarget));
        await cameraMod.init(state.capabilities, {
          ...cfg,
          eventTarget: cfg.eventTarget ?? eventTarget,
        });
        state.cameraReady = true;
        facingToggle.sync();
        // F12: the vision model has just finished loading for the first time.
        if (visionLoadSeen && !visionLoaded) firstFramePending = true;
        if (visionLoadSeen) visionLoaded = true;
        visionLoadSeen = false;
      })().finally(() => { cameraInit = null; });
    }
    return cameraInit;
  }

  function ensureMic() {
    if (state.micReady) return Promise.resolve();
    if (!micInit) {
      micInit = (async () => {
        const cfg = deps.micConfig ?? (await browserMicConfig(eventTarget));
        await micMod.init({ ...cfg, eventTarget: cfg.eventTarget ?? eventTarget });
        state.micReady = true;
      })().finally(() => { micInit = null; });
    }
    return micInit;
  }

  /** Release the camera between searches (kit/see stop() closes the stream). */
  function releaseCamera() {
    try { cameraMod.stop?.(); } catch (err) { console.error('main.js: camera stop —', err); }
    state.cameraReady = false;
  }

  function stopMic() {
    try {
      const p = micMod.stop?.();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (err) {
      console.error('main.js: mic stop —', err);
    }
  }

  /**
   * Stop everything a cycle started. `event` is why it ends, for Lights Out:
   * the screen comes back first. The user's settings are restored by the
   * caller after its last message (restoreLightsSettings).
   */
  function teardown(event, { keepCamera = false } = {}) {
    lightsEvent(event);
    searchHandle?.cancel?.();
    searchHandle = null;
    guidanceCleanup?.();
    guidanceCleanup = null;
    for (const t of [...tickers]) t.stop();
    stopMic();
    // Team fix 3 Dec: a list choice during a cycle keeps the camera, which
    // the next search needs at once; stopping it while it was still starting
    // made that search fail with "Listening failed." (seen in Chrome).
    if (!keepCamera) releaseCamera();
  }

  // ── Cycle ends ─────────────────────────────────────────────────────────────

  /**
   * End a cycle with a message. Find is enabled again, not aria-busy, and
   * focused (F9). "Nothing found" and every other outcome go through here.
   */
  function endCycle(message) {
    teardown('timeout');
    state.phase = 'ready';
    state.targetClass = null;
    state.targetSpokenName = null;
    say(message, { phase: 'ready' });
    restoreLightsSettings();
    focusFind();
    offline?.trigger?.(); // F12: a cycle has finished; the worker may download
  }

  /**
   * Announce a failed cycle once. Guarded by state.lastError; the next Find
   * press clears it, so an explicit retry may announce again.
   * Find stays usable (F3): the message says what to do.
   */
  function failCycle(code, message) {
    if (state.lastError) return;
    state.lastError = code;
    cycle += 1;
    teardown('error');
    state.phase = 'ready';
    state.targetClass = null;
    state.targetSpokenName = null;
    uiMod.applyUpdate({ error: message, phase: 'error' });
    speakNow(message);
    restoreLightsSettings();
    focusFind();
    offline?.release?.(); // F12: no finished cycle; the idle timer may run again
  }

  /**
   * Map a rejection from camera.js, mic.js or kit/hear to a message.
   * camera.js and mic.js both use code 'model-failed' and carry their own
   * message, which names the right model.
   */
  function handleError(err) {
    const code = ERROR_MESSAGES[err?.code] ? err.code : 'listen-failed';
    const message = code === 'model-failed' && typeof err?.message === 'string'
      ? err.message
      : ERROR_MESSAGES[code];
    failCycle(code, message);
  }

  /** Cancel at any phase: no error, back to ready. */
  function cancelCycle() {
    if (state.phase === 'ready' || state.phase === 'loading') return false;
    cycle += 1;
    confirmResolve?.('cancel');
    teardown('escape');
    speakMod.cancel?.();
    state.phase = 'ready';
    state.targetClass = null;
    state.targetSpokenName = null;
    say(MESSAGES.stopped, { phase: 'ready' });
    restoreLightsSettings();
    focusFind();
    offline?.release?.(); // a stop is not a result; the idle timer may run again
    return true;
  }

  /**
   * End the running cycle like cancelCycle(), but silently and without
   * moving the focus: the caller starts the next cycle at once (a list
   * choice while the app is busy).
   */
  function switchCycleQuietly() {
    if (state.phase === 'ready' || state.phase === 'loading') return;
    cycle += 1;
    confirmResolve?.('cancel');
    teardown('escape', { keepCamera: true });
    speakMod.cancel?.();
    state.phase = 'ready';
    state.targetClass = null;
    state.targetSpokenName = null;
    restoreLightsSettings();
    offline?.release?.();
  }

  // ── Keyboard ───────────────────────────────────────────────────────────────

  function onKeyDown(ev) {
    const key = typeof ev?.key === 'string' ? ev.key.toLowerCase() : '';
    if (key === 'escape') {
      cancelCycle();
      return;
    }
    if (confirmResolve && (key === 'y' || key === 'n')) {
      confirmResolve(key === 'y' ? 'yes' : 'no');
    }
  }

  function onSpeakToggle(enabled) {
    state.speakEnabled = Boolean(enabled);
    // During a Lights Out override the user's last choice is what comes back.
    if (lightsSaved) lightsSaved.speak = state.speakEnabled;
    speakMod.setEnabled?.(state.speakEnabled);
    if (!guidanceActive()) guidancePlayer?.stop();
  }

  function onGuidanceToggle(enabled) {
    state.guidanceEnabled = Boolean(enabled);
    if (lightsSaved) lightsSaved.guidance = state.guidanceEnabled;
    if (!guidanceActive()) guidancePlayer?.stop();
  }

  // ── Lights Out (design §15) ────────────────────────────────────────────────

  /** Apply an event to the layer state; touch the page only when it changes. */
  function lightsEvent(event) {
    const next = reduceLights(lights, event);
    const changed = next.shown !== lights.shown;
    lights = next;
    if (changed) uiMod.setLightsOutLayer?.(lights.shown);
  }

  /**
   * Lights Out needs speech and the guiding sound (the screen comes back when
   * the sound reports the centred object). When either is off, turn both on
   * for this search; the checkboxes and sessionStorage are not touched.
   * @returns {boolean} true when the settings were overridden
   */
  function applyLightsSettings() {
    const user = { speak: state.speakEnabled, guidance: state.guidanceEnabled };
    const plan = planLightsSettings(user);
    if (!plan.overridden) return false;
    lightsSaved = user;
    state.speakEnabled = plan.effective.speak;
    state.guidanceEnabled = plan.effective.guidance;
    speakMod.setEnabled?.(state.speakEnabled);
    return true;
  }

  /**
   * Put the user's settings back (no-op when nothing was overridden). Called
   * after the last message of the cycle has been handed to speech: turning
   * speech off cancels the utterance in progress (kit/speak setEnabled), so
   * that last step waits until the message has been spoken.
   */
  function restoreLightsSettings() {
    if (!lightsSaved) return;
    const saved = lightsSaved;
    lightsSaved = null;
    state.speakEnabled = saved.speak;
    state.guidanceEnabled = saved.guidance;
    if (!guidanceActive()) guidancePlayer?.stop();
    if (saved.speak) {
      speakMod.setEnabled?.(true);
      return;
    }
    // state.speakEnabled is already false, so the app says nothing more aloud.
    // Turning speech off cuts the utterance in progress, so wait for its end.
    void speechWaiter.untilSpeechEnds().then(() => {
      if (!state.speakEnabled) speakMod.setEnabled?.(false);
    });
  }

  /** The user activated a button: the screen comes back, the search goes on. */
  function onAnyButton() {
    if (lights.shown) lightsEvent('button');
  }

  /** The target is centred: screen back, then "Lights on." */
  function onCentredReport() {
    if (!lights.shown) return;
    lightsEvent('centred');
    say(MESSAGES.lightsOn);
  }

  // ── Guiding sound (task 8) ─────────────────────────────────────────────────

  /** Both "Guiding sound" and "Speak results" must be on. */
  function guidanceActive() {
    return state.guidanceEnabled && state.speakEnabled;
  }

  function getGuidancePlayer() {
    if (guidancePlayer) return guidancePlayer;
    if (typeof (globalThis.AudioContext ?? globalThis.webkitAudioContext) === 'function') {
      guidancePlayer = new GuidancePlayer();
    }
    return guidancePlayer;
  }

  /**
   * While searching, follow every frame: sound from the side of the object,
   * beat faster as it gets central and larger, final tone and "Right in
   * front of you." when centred. Silent when the object is not in view
   * (after a short grace so one missed frame does not cut the sound).
   */
  function startGuidance(token, targetClass) {
    let lastSeenAt = null;

    const onResult = (ev) => {
      if (token !== cycle || state.phase !== 'searching') return;
      const player = guidanceActive() ? getGuidancePlayer() : null;
      if (!player) return;

      let best = null;
      for (const d of ev?.detail?.detections ?? []) {
        if (d?.label !== targetClass || !d.box) continue;
        if (best === null || (d.score ?? 0) > (best.score ?? 0)) best = d;
      }

      if (best) {
        lastSeenAt = nowMs();
        let params = paramsFor(best.box, cameraMod.facesUser?.() ?? false);
        // "Right in front of you." only when the stable side is the middle,
        // so it never contradicts the spoken side (search-loop.js has seen
        // this picture already).
        const stable = searchHandle?.currentSide?.();
        if (params?.centred && stable !== undefined && stable !== 'center') {
          params = { ...params, centred: false };
        }
        if (player.update(params)) {
          // It adds to "Cup, in front of you." and replaces any other side.
          say(MESSAGES.centred, {}, directionSpeech('center', state.lastReportedSide === 'center'));
          onCentredReport();
        }
      } else if (lastSeenAt !== null && nowMs() - lastSeenAt >= GUIDANCE_GRACE_MS) {
        lastSeenAt = null;
        player.stop();
      }
    };

    eventTarget.addEventListener('see:result', onResult);
    guidanceCleanup = () => {
      eventTarget.removeEventListener('see:result', onResult);
      guidancePlayer?.stop();
    };
  }

  // ── Find cycle ─────────────────────────────────────────────────────────────

  /** Common start of a cycle (Find or a list choice). Returns its token. */
  function beginCycle(phase) {
    const token = (cycle += 1);
    state.phase = phase;
    state.cycles += 1;
    state.lastError = null;
    clearHeard(); // REQ-FV-65: Find, Lights Out and a list choice start here
    uiMod.applyUpdate({ phase });
    offline?.hold?.(); // F12: no worker download in the middle of a cycle
    return token;
  }

  /**
   * An entry of the object list was chosen (REQ-FV-53): the same search as
   * a spoken match, without the microphone. Only the camera is opened.
   * Team fix 3 Dec (outside Kiro, with our AI assistant): a choice while the app is busy (asking,
   * listening, confirming or already searching) is no longer dropped without
   * a word. The running cycle ends quietly (as Escape ends it, without
   * "Stopped.") and the search for the chosen object starts. While the
   * models still load at the start, the app says "Still loading." instead.
   */
  async function onChoose(cls) {
    if (!CLASS_SET.has(cls)) return;
    if (state.phase === 'loading') {
      say(MESSAGES.stillLoading);
      return;
    }
    if (state.phase !== 'ready') switchCycleQuietly();
    if (state.phase !== 'ready') return;

    // 'searching' from the start: Escape cancels while the camera loads.
    const token = beginCycle('searching');
    const stale = () => token !== cycle;
    const afterStale = () => { if (state.phase === 'ready') releaseCamera(); };

    try {
      const stopWatching = watchModelLoading();
      try {
        await ensureCamera();
      } finally {
        stopWatching();
      }
      if (stale()) return afterStale();
      startSearch(token, cls);
    } catch (err) {
      if (stale()) return afterStale();
      handleError(err);
    }
  }

  async function onFind() {
    return startFind(false);
  }

  /** Lights Out: the same search as Find, with the screen dark (REQ-FV-55). */
  async function onLightsOut() {
    return startFind(true);
  }

  /**
   * Lights Out, before anything else of the cycle: override the settings if
   * needed, say the sentence, wait until it has been spoken, then show the
   * layer. A cancel in between (Escape, Stop) bumps the cycle, so the layer
   * is never shown after it.
   */
  async function enterLightsOut(token) {
    if (applyLightsSettings()) say(MESSAGES.lightsSettings);
    say(MESSAGES.lightsOut);
    await waitForOwnVoice();
    if (token !== cycle) return;
    lightsEvent('start');
  }

  async function startFind(lightsOut) {
    if (state.phase !== 'ready') return;

    const token = beginCycle('listening');
    const stale = () => token !== cycle;

    // A cancelled cycle may leave the camera open when a pending init
    // finished late; release it unless a newer cycle is running.
    const afterStale = () => { if (state.phase === 'ready') releaseCamera(); };

    try {
      if (lightsOut) {
        await enterLightsOut(token);
        if (stale()) return afterStale();
      }

      const stopWatching = watchModelLoading();
      try {
        await ensureCamera();
        if (stale()) return afterStale();
        await ensureMic();
      } finally {
        stopWatching();
      }
      if (stale()) return afterStale();

      // At most MAX_LISTENS listens per cycle: the prompt, then one automatic
      // retry when nothing was heard or nothing matched. Both listens wait
      // until the app's own voice has finished and both accept cancel words.
      let result = null;
      let heardAnything = false;
      for (let attempt = 0; attempt < MAX_LISTENS && !result; attempt += 1) {
        // Team change 4 Dec, outside Kiro, with our AI assistant: the long question with the example once
        // per page; after it has been said to its end, the short one.
        const question = promptGiven ? MESSAGES.promptShort : MESSAGES.prompt;
        say(attempt === 0 ? question : MESSAGES.retry);
        await waitForOwnVoice();
        if (stale()) return afterStale();
        promptGiven = true;

        const heard = await hearMod.listenOnce({
          maxDurationMs: LISTEN_MAX_MS,
          onRecorded: () => { if (!stale()) say(MESSAGES.oneMoment); },
        });
        if (stale()) return afterStale();

        const text = typeof heard?.text === 'string' ? heard.text.trim() : '';
        if (heardText(heard)) heardAnything = true;
        if (isCancelWord(text)) {
          clearHeard();
          cancelCycle();
          return;
        }

        const found = text ? match(text) : null;
        if (found?.tooLong) {
          clearHeard();
          endCycle(MESSAGES.tooLong);
          return;
        }
        result = found ?? null;
        // The line describes the latest listen: a miss shows what was heard
        // (before the retry or the final message), a match clears it.
        if (result) clearHeard();
        else showHeard(heard, text);
      }
      if (!result) {
        endCycle(heardAnything ? MESSAGES.unknown : MESSAGES.heardNothing);
        return;
      }

      if (result.ambiguous) {
        state.phase = 'confirming';
        uiMod.applyUpdate({ phase: 'confirming' });
        const answer = await confirm(token, toSpoken(result.cls));
        if (stale()) return afterStale();
        if (answer !== 'yes') {
          endCycle(MESSAGES.declined);
          return;
        }
      }

      startSearch(token, result.cls);
    } catch (err) {
      if (stale()) return afterStale();
      handleError(err);
    }
  }

  /** Ask once; answer by voice (yes/no) or key (Y/N). Unclear counts as no. */
  function confirm(token, name) {
    say(`Did you mean ${name}?`);
    return new Promise((resolve) => {
      let done = false;
      const finish = (answer) => {
        if (done) return;
        done = true;
        confirmResolve = null;
        stopMic(); // ends a pending listenOnce; its result is ignored
        resolve(answer);
      };
      confirmResolve = finish;
      (async () => {
        await waitForOwnVoice();
        if (done || token !== cycle) return;
        const heard = await hearMod.listenOnce({ maxDurationMs: CONFIRM_LISTEN_MS });
        if (done || token !== cycle) return;
        finish(parseYesNo(heard?.text) ?? 'no');
      })().catch((err) => {
        console.error('main.js: confirm listen failed —', err);
        finish('no');
      });
    });
  }

  function startSearch(token, targetClass) {
    state.phase = 'searching';
    state.targetClass = targetClass;
    state.targetSpokenName = toSpoken(targetClass);
    state.lastReportedSide = null;
    state.lastReportedAt = null;
    uiMod.applyUpdate({ phase: 'searching' });
    say(`Looking for ${state.targetSpokenName}.`);
    diag = {};
    lastPictureAt = null;

    let ticker = startTicker(
      () => (firstFramePending ? MESSAGES.stillLoading : MESSAGES.stillLooking),
    );

    // The search timeout starts here, after camera and model are ready.
    searchHandle = searchFn({
      targetClass,
      eventTarget: deps.searchEventTarget ?? eventTarget,
      facesUser: cameraMod.facesUser,
      isAnnouncing: () => speakMod.isTopicActive?.(DIRECTION) ?? false,
      onSight: diagOn ? showDiag : undefined,
      onFound({ side, box }) {
        if (token !== cycle) return;
        ticker?.stop();
        ticker = null;
        const msg = buildDirection(state.targetSpokenName, side, box);
        state.lastReportedSide = side;
        state.lastReportedAt = Date.now();
        // The size note is shown, not spoken.
        uiMod.applyUpdate({ result: msg.note ? `${msg.text} ${msg.note}` : msg.text });
        speakNow(msg.text, directionSpeech(side));
        offline?.trigger?.(); // F12: first find; the worker may download now
      },
      onTimeout(message) {
        if (token !== cycle) return;
        endCycle(message);
      },
      onError() {
        // see:error: frames keep failing. Announce once, back to ready.
        if (token !== cycle) return;
        failCycle('frames-failing', MESSAGES.framesFailing);
      },
    });

    cameraMod.start?.();
    startGuidance(token, targetClass);
    // Voice cancel needs the microphone. A list choice does not open it, so
    // it is only watched when an earlier Find already did; otherwise
    // Escape cancels.
    if (state.micReady) void watchVoiceCancel(token);
  }

  /** Voice cancel while searching: "stop", "cancel", "quit". */
  async function watchVoiceCancel(token) {
    while (token === cycle && state.phase === 'searching') {
      await sleep(CANCEL_LISTEN_PAUSE_MS);
      if (token !== cycle) return;
      await waitForOwnVoice();
      if (token !== cycle) return;
      let heard;
      try {
        heard = await hearMod.listenOnce({ maxDurationMs: CANCEL_LISTEN_MS });
      } catch (err) {
        console.error('main.js: voice cancel listen failed —', err);
        return;
      }
      if (token !== cycle) return;
      if (isCancelWord(heard?.text)) {
        cancelCycle();
        return;
      }
    }
  }

  return {
    state,
    onFind,
    onLightsOut,
    onChoose,
    onSpeakToggle,
    handleError,
    cancelCycle,
    cycles: () => state.cycles,
  };
}

// ─── Browser bootstrap ─────────────────────────────────────────────────────
// Node (tests) has no window, so importing this module never boots.

if (typeof window !== 'undefined') {
  // The stored look of the landing page, read once (REQ-FV-70).
  applyLook();
  // F12: the worker is registered after the first finished cycle, or after
  // an idle delay; never during the first model load or the first frame.
  const offline = createDeferredRegistration({
    register: () => registerOfflineWorker(),
  });
  createApp({ offline })
    .catch((err) => {
      console.error('find-by-voice: boot failed —', err);
    })
    // After the page has started; not awaited, so it never delays Find.
    .then(() => { offline.arm(); });
}
