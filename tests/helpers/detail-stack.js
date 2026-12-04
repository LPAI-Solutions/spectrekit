/**
 * tests/helpers/detail-stack.js — shared fixture for the Detail path tests.
 *
 * Everything is real except the Florence-2 model and the browser:
 *   real  apps/haunted-mirror/main.js + ui.js, kit/see/index.js (loop,
 *         describeDetail, events), kit/see/detail.js, createFlorenceLoader
 *   fake  the transformers.js classes (Florence2ForConditionalGeneration,
 *         AutoProcessor, RawImage), the <video>, the canvas, the DOM,
 *         the camera stream, the basic detector (runBasic)
 *
 * Not a test file (tests run as tests/*.test.js).
 */

import { createApp } from '../../apps/haunted-mirror/main.js';
import * as ui from '../../apps/haunted-mirror/ui.js';
import * as see from '../../kit/see/index.js';
import * as detailKit from '../../kit/see/detail.js';
import { buildSentence } from '../../kit/see/sentence.js';

export const CAPTION = 'A red cup on a wooden table.';

/** One raw basic detection: a cup on the left of the picture. */
export const CUP = {
  label: 'cup',
  score: 0.9,
  box: { x: 0.05, y: 0.6, w: 0.2, h: 0.3 },
};
export const CUP_SENTENCE = 'A cup. To your left.';

export const flush = () => new Promise((r) => setTimeout(r, 0));

/** Wait (event-loop turns) until `cond()` is true; fail after `tries`. */
export async function settle(cond, tries = 100) {
  for (let i = 0; i < tries; i += 1) {
    if (cond()) return;
    await flush();
  }
  throw new Error('settle: condition not reached');
}

// ─── DOM fake (mirrors index.html) ───────────────────────────────────────────

class FakeElement {
  constructor(tag, id, attrs = {}) {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.textContent = '';
    this.checked = false;
    this._attrs = new Map(Object.entries(attrs));
    this._listeners = new Map();
  }
  setAttribute(n, v) { this._attrs.set(n, String(v)); }
  getAttribute(n) { return this._attrs.has(n) ? this._attrs.get(n) : null; }
  removeAttribute(n) { this._attrs.delete(n); }
  hasAttribute(n) { return this._attrs.has(n); }
  get hidden() { return this._attrs.has('hidden'); }
  addEventListener(t, cb) {
    if (!this._listeners.has(t)) this._listeners.set(t, []);
    this._listeners.get(t).push(cb);
  }
  removeEventListener() {}
  click() { for (const cb of this._listeners.get('click') ?? []) cb({ type: 'click' }); }
  focus() {}
}

export function makeDoc() {
  const elements = [
    new FakeElement('button', 'describe-btn'),
    new FakeElement('button', 'detail-btn', { hidden: '' }),
    new FakeElement('p', 'detail-progress', { hidden: '' }),
    new FakeElement('p', 'mode-badge'),
    new FakeElement('p', 'result-region'),
    new FakeElement('p', 'safety-text'),
    new FakeElement('input', 'speak-toggle'),
  ];
  const byId = new Map(elements.map((e) => [e.id, e]));
  for (const e of elements) e.remove = () => byId.delete(e.id);
  return { getElementById: (id) => byId.get(id) ?? null };
}

// ─── Fake timers for the 10 s steps ──────────────────────────────────────────

export function makeFakeTimers() {
  const timers = [];
  return {
    setTimeout(fn, ms) {
      const t = { fn, ms, cleared: false, fired: false, unref() {} };
      timers.push(t);
      return t;
    },
    clearTimeout(t) { if (t) t.cleared = true; },
    pending: () => timers.filter((t) => !t.cleared && !t.fired),
    fireNext() {
      const t = timers.find((x) => !x.cleared && !x.fired);
      if (!t) throw new Error('no pending timer');
      t.fired = true;
      t.fn();
      return t.ms;
    },
  };
}

// ─── Fake transformers.js (Florence-2 only) ──────────────────────────────────

/** A promise that the test resolves by hand (a slow Florence inference). */
export function makeGate() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

/**
 * @param {{ caption?: string, failGenerate?: boolean, gate?: {promise: Promise} }} [opts]
 */
export function makeFakeTransformers({ caption = CAPTION, failGenerate = false, gate = null } = {}) {
  const calls = { processed: [], sizes: [], drawn: [], fromCanvas: 0, generate: 0 };

  class RawImage {
    constructor(width, height) { this.width = width; this.height = height; }
    get size() { return [this.width, this.height]; }
    static fromCanvas(canvas) {
      calls.fromCanvas += 1;
      return new RawImage(canvas.width, canvas.height);
    }
  }

  const processor = Object.assign(
    async (image) => { calls.processed.push(image); return { pixel_values: 'x' }; },
    {
      construct_prompts: (task) => ({ task }),
      batch_decode: () => ['<s>tokens</s>'],
      post_process_generation: (_text, task, size) => {
        calls.sizes.push(size);
        return { [task]: caption };
      },
    },
  );

  class AutoProcessor {
    static async from_pretrained() { return processor; }
  }
  class Florence2ForConditionalGeneration {
    static async from_pretrained() {
      return {
        async generate() {
          calls.generate += 1;
          if (failGenerate) throw new Error('stub: generate failed');
          if (gate) await gate.promise;
          return ['ids'];
        },
      };
    }
  }

  const createCanvas = () => ({
    width: 0,
    height: 0,
    getContext: () => ({ drawImage(img) { calls.drawn.push(img); } }),
  });

  return {
    transformers: { Florence2ForConditionalGeneration, AutoProcessor, RawImage },
    createCanvas,
    calls,
  };
}

// ─── Camera pieces ───────────────────────────────────────────────────────────

export function makeVideo() {
  return {
    srcObject: null,
    videoWidth: 640,
    videoHeight: 480,
    play() { return Promise.resolve(); },
    pause() {},
  };
}

export function makeStream() {
  const track = { stop() {}, getSettings: () => ({ facingMode: 'environment' }) };
  return { getVideoTracks: () => [track], getTracks: () => [track] };
}

// ─── The app ─────────────────────────────────────────────────────────────────

/**
 * Build the real app on the real kit/see with only Florence faked.
 *
 * The camera stub runs the REAL kit/see init/start (loop included); the
 * loop's next tick is parked until the next camera.start().
 *
 * @param {object} [opts]
 * @param {boolean} [opts.gpuReady=true]
 * @param {object}  [opts.florence]   options for makeFakeTransformers
 * @param {object}  [opts.timers]     makeFakeTimers() to drive the 10 s steps
 * @param {object}  [opts.doc]        DOM fake (default makeDoc())
 * @param {object[]} [opts.raw]       detections runBasic returns
 */
export async function makeDetailApp({
  gpuReady = true,
  florence = {},
  timers = null,
  doc = makeDoc(),
  raw = [CUP],
} = {}) {
  ui._setDocument(doc);
  ui._setSessionStorage({ getItem: () => null, setItem() {} });
  const eventTarget = new EventTarget();
  const fake = makeFakeTransformers(florence);
  const video = makeVideo();
  const spoken = [];
  const basicFrames = [];

  // One basic frame per camera.start(): the loop's next tick is parked
  // until the app starts the camera again (Describe press), so every press
  // that uses basic mode gets exactly one real result and nothing runs on.
  let parked = null;
  const camera = {
    initCalls: 0,
    async init(_caps, config) {
      camera.initCalls += 1;
      await see.init({
        stream: makeStream(),
        createVideoElement: () => video,
        runBasic: async (frame) => { basicFrames.push(frame); return raw; },
        eventTarget: config.eventTarget,
        requestFrame: (cb) => { parked = cb; },
      });
    },
    start() {
      see.start();
      const tick = parked;
      parked = null;
      if (tick) setTimeout(tick, 0).unref?.();
    },
    stop() { see.stop(); },
  };

  const app = await createApp({
    boot: async () => ({
      capabilities: { gpuReady, localVoicesAvailable: true, facingMode: null },
    }),
    camera,
    speak: { speak(t) { spoken.push(t); }, setEnabled() {} },
    counterPanel: { start() {}, stop() {} },
    ui,
    buildSentence,
    eventTarget,
    document: doc,
    cameraConfig: { eventTarget },
    loadTransformers: async () => fake.transformers,
    createCanvas: fake.createCanvas,
    ...(timers ? { setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout } : {}),
  });

  const describeBtn = doc.getElementById('describe-btn');
  const text = () => doc.getElementById('result-region').textContent;
  const badge = () => doc.getElementById('mode-badge').textContent;
  const idle = () => !describeBtn.hasAttribute('disabled');

  /** Press Describe and wait until the cycle has ended. */
  async function describePress() {
    describeBtn.click();
    await flush();
    await settle(idle);
  }

  /** Press Detail and wait until the Florence model is loaded. */
  async function loadDetailModel() {
    doc.getElementById('detail-btn').click();
    await settle(() => detailKit.isLoaded());
  }

  return {
    app, doc, eventTarget, fake, video, spoken, basicFrames, camera,
    text, badge, idle, describePress, loadDetailModel,
  };
}

/** Reset every module the fixture touched. Call in afterEach / finally. */
export function resetDetailStack() {
  see.stop();
  see._reset();
  detailKit._reset();
  ui._reset();
}
