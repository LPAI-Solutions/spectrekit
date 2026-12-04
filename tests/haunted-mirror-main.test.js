/**
 * tests/haunted-mirror-main.test.js
 *
 * Task 5 — apps/haunted-mirror/main.js: boot sequence (net install →
 * detect → speak init → counter-panel.start → ready UI), lazy camera,
 * one describe cycle per activation (Enter / Space / click, no
 * double-fire), Speak toggle gating speak(), and the Detail wiring.
 *
 * All browser objects (document, getUserMedia, sessionStorage) are
 * purpose-built fakes; the kit blocks are stubs. No jsdom.
 * → REQ-HM-3, REQ-HM-4, REQ-HM-5, REQ-HM-9, REQ-HM-11, REQ-HM-12,
 *   REQ-HM-13, REQ-HM-15, REQ-HM-21 / AC-HM-1, AC-HM-2, AC-HM-3,
 *   AC-HM-9, AC-HM-10, AC-HM-11, AC-HM-12, AC-HM-13, P-HM-3
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { createApp, FIRST_CYCLE_TIMEOUT_MS } from '../apps/haunted-mirror/main.js';
import * as ui from '../apps/haunted-mirror/ui.js';
import { buildSentence } from '../kit/see/sentence.js';
import { createDeferredRegistration } from '../kit/offline/register.js';

// ─── CustomEvent shim (older Node versions lack the global) ─────────────────

if (typeof globalThis.CustomEvent !== 'function') {
  globalThis.CustomEvent = class CustomEvent extends globalThis.Event {
    constructor(type, init = {}) {
      super(type);
      this.detail = init.detail ?? null;
    }
  };
}

// ─── Purpose-built DOM fake ───────────────────────────────────────────────────

class FakeEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.key = init.key ?? '';
    this.defaultPrevented = false;
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
}

class FakeElement {
  constructor(tag, id = null) {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.children = [];
    this.textContent = '';
    this.checked = false;
    this.focused = false;
    this._attrs = new Map();
    this._listeners = new Map();
  }
  setAttribute(name, value) { this._attrs.set(name, String(value)); }
  getAttribute(name) { return this._attrs.has(name) ? this._attrs.get(name) : null; }
  removeAttribute(name) { this._attrs.delete(name); }
  hasAttribute(name) { return this._attrs.has(name); }

  get disabled() { return this._attrs.has('disabled'); }
  set disabled(v) { if (v) this._attrs.set('disabled', ''); else this._attrs.delete('disabled'); }

  get hidden() { return this._attrs.has('hidden'); }
  set hidden(v) { if (v) this._attrs.set('hidden', ''); else this._attrs.delete('hidden'); }

  addEventListener(type, cb) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(cb);
  }
  removeEventListener(type, cb) {
    const list = this._listeners.get(type) ?? [];
    const i = list.indexOf(cb);
    if (i >= 0) list.splice(i, 1);
  }
  dispatchEvent(ev) {
    for (const cb of this._listeners.get(ev.type) ?? []) cb(ev);
    return true;
  }
  focus() { this.focused = true; }

  click() { this.dispatchEvent(new FakeEvent('click')); }
  keyDown(key) { this.dispatchEvent(new FakeEvent('keydown', { key })); }
  change() { this.dispatchEvent(new FakeEvent('change')); }
}

class FakeDocument {
  constructor(elements) {
    this._byId = new Map(elements.map((e) => [e.id, e]));
    for (const e of elements) e.remove = () => this._byId.delete(e.id);
  }
  getElementById(id) { return this._byId.get(id) ?? null; }
}

function makeDoc() {
  return new FakeDocument([
    new FakeElement('button', 'describe-btn'),
    new FakeElement('button', 'detail-btn'),
    new FakeElement('p', 'detail-progress'),
    new FakeElement('p', 'mode-badge'),
    new FakeElement('p', 'result-region'),
    new FakeElement('p', 'safety-text'),
    new FakeElement('input', 'speak-toggle'),
  ]);
}

class FakeStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}

// ─── Kit / app stubs ─────────────────────────────────────────────────────────

function makeBootStub(caps, order = []) {
  const boot = async (cfg) => {
    boot.calls.push(cfg);
    order.push('boot');
    return { capabilities: caps, failed: [], skipped: [] };
  };
  boot.calls = [];
  return boot;
}

function makeCameraStub() {
  const cam = {
    initCalls: 0,
    started: 0,
    lastConfig: null,
    async init(caps, config) {
      cam.initCalls += 1;
      cam.lastConfig = config;
    },
    start() { cam.started += 1; },
    stop() {},
  };
  return cam;
}

function makeSpeakStub() {
  const s = {
    spoken: [],
    enabled: true,
    init: async () => {},
    speak(text) { s.spoken.push(text); },
    setEnabled(v) { s.enabled = Boolean(v); },
    cancel() {},
  };
  return s;
}

function makeCounterStub(order = []) {
  const c = {
    startCalls: 0,
    start() { c.startCalls += 1; order.push('counter'); },
    stop() {},
  };
  return c;
}

function makeLoadDetailStub() {
  const l = { calls: 0, async load() { l.calls += 1; } };
  return l;
}

// ─── Fixture ─────────────────────────────────────────────────────────────────

const flush = () => new Promise((r) => setTimeout(r, 0));

function detection(label, side, box) {
  return {
    label,
    score: 0.9,
    box: box ?? { x: 0.05, y: 0.6, w: 0.2, h: 0.3 },
    side,
  };
}

function fireResult(target, detections, mode = 'basic') {
  target.dispatchEvent(new CustomEvent('see:result', {
    detail: { detections, mode, frameTimestamp: 0 },
  }));
}

/**
 * Build one fully wired app on a fresh fake DOM.
 * opts: capabilities, speakEnabled (persisted), loadDetail (stub).
 */
async function makeApp(opts = {}) {
  const doc = makeDoc();
  const storage = new FakeStorage();
  if (opts.speakEnabled !== undefined) {
    storage.map.set('speakEnabled', String(opts.speakEnabled));
  }
  ui._setDocument(doc);
  ui._setSessionStorage(storage);

  const eventTarget = new EventTarget();
  const order = [];
  const caps = opts.capabilities ?? {
    gpuReady: false,
    localVoicesAvailable: true,
    facingMode: null,
  };
  const boot = makeBootStub(caps, order);
  const cam = opts.camera ?? makeCameraStub();
  const speak = makeSpeakStub();
  const counter = makeCounterStub(order);
  const loadDetail = opts.loadDetail ?? makeLoadDetailStub();

  const app = await createApp({
    boot,
    camera: cam,
    speak,
    counterPanel: counter,
    ui,
    buildSentence: buildSentence,
    eventTarget,
    document: doc,
    cameraConfig: { eventTarget },
    loadDetail: loadDetail.load,
    offline: opts.offline,
    ...(opts.setTimeout ? { setTimeout: opts.setTimeout, clearTimeout: opts.clearTimeout } : {}),
  });

  return { app, doc, eventTarget, boot, cam, speak, counter, loadDetail, order };
}

afterEach(() => {
  ui._reset();
});

// ─── Boot sequence and initial UI ────────────────────────────────────────────

describe('main.js — boot sequence', () => {
  it('boots through kit/boot with needs ["speak"] only (see/hear lazy or unused)', async () => {
    const { boot } = await makeApp();
    assert.equal(boot.calls.length, 1);
    assert.deepEqual(boot.calls[0].needs, ['speak']);
  });

  it('starts the counter panel after boot (order: boot → counter)', async () => {
    const { counter, order } = await makeApp();
    assert.equal(counter.startCalls, 1);
    assert.deepEqual(order, ['boot', 'counter']);
  });

  it('renders the ready UI: Describe enabled and not busy, basic badge', async () => {
    const { doc } = await makeApp();
    const btn = doc.getElementById('describe-btn');
    assert.equal(btn.disabled, false);
    assert.equal(btn.getAttribute('aria-busy'), 'false');
    assert.equal(
      doc.getElementById('mode-badge').textContent,
      'Basic mode: names 80 common objects and their side.',
    );
  });

  it('gives the Describe button focus on load (AC-HM-1, REQ-HM-3)', async () => {
    const { doc } = await makeApp();
    assert.equal(doc.getElementById('describe-btn').focused, true);
  });

  it('does not open the camera before the first Describe (lazy camera)', async () => {
    const { cam } = await makeApp();
    assert.equal(cam.initCalls, 0);
    assert.equal(cam.started, 0);
  });
});

// ─── Describe cycle ──────────────────────────────────────────────────────────

describe('main.js — describe cycle', () => {
  it('Enter while focused fires exactly one describe cycle (AC-HM-2, AC-HM-3)', async () => {
    const { app, doc, eventTarget, cam, speak } = await makeApp();
    const btn = doc.getElementById('describe-btn');

    btn.keyDown('Enter');
    btn.click(); // synthetic click a keyboard press still emits
    await flush();

    assert.equal(app.describeCycles(), 1, 'one cycle, not two');
    assert.equal(cam.initCalls, 1, 'camera opened lazily, once');

    // While awaiting the result the button is disabled and busy (AC-HM-10).
    assert.equal(btn.disabled, true);
    assert.equal(btn.getAttribute('aria-busy'), 'true');

    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();

    assert.equal(btn.disabled, false, 're-enabled after inference (AC-HM-13)');
    assert.equal(btn.getAttribute('aria-busy'), 'false');
    assert.equal(
      doc.getElementById('result-region').textContent,
      'A cup. To your left.',
    );
    assert.deepEqual(speak.spoken, ['A cup. To your left.']);
  });

  it('Space while focused fires exactly one describe cycle (AC-HM-3)', async () => {
    const { app, doc, eventTarget } = await makeApp();
    const btn = doc.getElementById('describe-btn');
    btn.keyDown(' ');
    btn.click(); // synthetic click from Space keyup
    await flush();
    assert.equal(app.describeCycles(), 1);
    fireResult(eventTarget, [detection('chair', 'center', { x: 0.4, y: 0.1, w: 0.2, h: 0.2 })]);
    await flush();
    assert.equal(
      doc.getElementById('result-region').textContent,
      'A chair. In front of you.',
    );
  });

  it('a plain click fires exactly one describe cycle', async () => {
    const { app, doc, eventTarget } = await makeApp();
    doc.getElementById('describe-btn').click();
    await flush();
    assert.equal(app.describeCycles(), 1);
    fireResult(eventTarget, [detection('cup', 'right', { x: 0.7, y: 0.2, w: 0.2, h: 0.3 })]);
    await flush();
    assert.equal(
      doc.getElementById('result-region').textContent,
      'A cup. To your right.',
    );
  });

  it('builds a two-object sentence via kit/see/sentence.js (AC-HM-9)', async () => {
    const { doc, eventTarget, speak } = await makeApp();
    doc.getElementById('describe-btn').click();
    await flush();
    fireResult(eventTarget, [
      detection('cup', 'left', { x: 0.05, y: 0.6, w: 0.2, h: 0.3 }),
      detection('chair', 'center', { x: 0.4, y: 0.1, w: 0.2, h: 0.2 }),
    ]);
    await flush();
    const sentence =
      'A cup to your left and a chair in front of you.';
    assert.equal(doc.getElementById('result-region').textContent, sentence);
    assert.deepEqual(speak.spoken, [sentence], 'speak called exactly once (AC-HM-11)');
  });

  it('a second activation while describing is ignored (one cycle at a time)', async () => {
    const { app, doc, eventTarget, cam } = await makeApp();
    const btn = doc.getElementById('describe-btn');
    btn.keyDown('Enter');
    btn.click();
    btn.keyDown(' ');
    btn.click();
    await flush();
    assert.equal(app.describeCycles(), 1);
    assert.equal(cam.initCalls, 1);

    fireResult(eventTarget, []);
    await flush();
    btn.click(); // camera already ready: no second camera.init
    await flush();
    assert.equal(app.describeCycles(), 2);
    assert.equal(cam.initCalls, 1, 'camera.init runs only on the first activation');
    fireResult(eventTarget, []);
    await flush();
  });
});

// ─── Speak toggle ────────────────────────────────────────────────────────────

describe('main.js — Speak results toggle', () => {
  it('toggle off: no speak() after a describe cycle (AC-HM-12)', async () => {
    const { doc, eventTarget, speak } = await makeApp();
    const toggle = doc.getElementById('speak-toggle');
    toggle.checked = false;
    toggle.change();
    assert.equal(speak.enabled, false, 'kit/speak setEnabled(false) (REQ-HM-15)');

    doc.getElementById('describe-btn').click();
    await flush();
    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assert.equal(speak.spoken.length, 0, 'no audio when the toggle is off');
    assert.equal(
      doc.getElementById('result-region').textContent,
      'A cup. To your left.',
      'the sentence is still displayed',
    );
  });

  it('toggling back on resumes audio on the next cycle (AC-HM-15)', async () => {
    const { doc, eventTarget, speak } = await makeApp();
    const toggle = doc.getElementById('speak-toggle');
    const btn = doc.getElementById('describe-btn');

    toggle.checked = false;
    toggle.change();
    btn.click();
    await flush();
    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assert.equal(speak.spoken.length, 0);

    toggle.checked = true;
    toggle.change();
    assert.equal(speak.enabled, true);

    btn.click();
    await flush();
    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assert.deepEqual(speak.spoken, ['A cup. To your left.']);
  });

  it('a persisted off state is applied at load (REQ-HM-16)', async () => {
    const { doc, eventTarget, speak } =
      await makeApp({ speakEnabled: false });
    assert.equal(doc.getElementById('speak-toggle').checked, false);
    doc.getElementById('describe-btn').click();
    await flush();
    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assert.equal(speak.spoken.length, 0);
  });
});

// ─── Detail wiring ───────────────────────────────────────────────────────────

describe('main.js — Detail opt-in wiring', () => {
  it('is a no-op without WebGPU: the Detail button is not in the DOM (REQ-HM-23)', async () => {
    const { doc, loadDetail } = await makeApp({
      capabilities: { gpuReady: false, localVoicesAvailable: true, facingMode: null },
    });
    assert.equal(doc.getElementById('detail-btn'), null);
    assert.equal(loadDetail.calls, 0);
  });

  it('clicking Detail calls the loader once (REQ-HM-21)', async () => {
    const { doc, loadDetail } = await makeApp({
      capabilities: { gpuReady: true, localVoicesAvailable: true, facingMode: null },
    });
    const btn = doc.getElementById('detail-btn');
    btn.click();
    await flush();
    assert.equal(loadDetail.calls, 1);
    btn.click(); // idempotent while a load is in flight / done
    await flush();
    assert.equal(loadDetail.calls, 1);
  });

  it('shows progress from kit:progress events', async () => {
    const { doc, eventTarget } = await makeApp({
      capabilities: { gpuReady: true, localVoicesAvailable: true, facingMode: null },
    });
    doc.getElementById('detail-btn').click();
    await flush();

    eventTarget.dispatchEvent(new CustomEvent('kit:progress', {
      detail: { block: 'see:detail', phase: 'download', loaded: 50, total: 100 },
    }));
    const progress = doc.getElementById('detail-progress');
    assert.ok(progress.textContent.includes('50%'), progress.textContent);
    // The switch to detail mode (badge, button removal) is covered through
    // the real kit/see path in tests/haunted-mirror-detail.test.js.
  });

  it('a late detail see:result (after the detail timeout, real kit behaviour) does not end a basic wait', async () => {
    const { doc, eventTarget, speak } = await makeApp();
    doc.getElementById('describe-btn').click();
    await flush();
    fireResult(eventTarget, [], 'detail');
    await flush();
    assert.equal(doc.getElementById('describe-btn').disabled, true, 'still waiting for a basic result');
    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assert.deepEqual(speak.spoken, ['A cup. To your left.']);
  });
});

// ─── Property P-HM-3 ─────────────────────────────────────────────────────────

describe('main.js — P-HM-3', () => {
  it('the Describe button is never enabled while aria-busy="true"', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.constantFrom('enter', 'space', 'click', 'result', 'wait'),
          { maxLength: 30 },
        ),
        async (commands) => {
          const { doc, eventTarget } = await makeApp();
          const btn = doc.getElementById('describe-btn');
          for (const cmd of commands) {
            if (cmd === 'enter') btn.keyDown('Enter');
            else if (cmd === 'space') btn.keyDown(' ');
            else if (cmd === 'click') btn.click();
            else if (cmd === 'result') fireResult(eventTarget, [detection('cup', 'left')]);
            await flush();
            const busy = btn.getAttribute('aria-busy') === 'true';
            assert.ok(
              !(busy && btn.disabled === false),
              `after "${cmd}": enabled while aria-busy`,
            );
          }
        },
      ),
      { numRuns: 25 },
    );
  });
});

// ─── F3: errors and timeouts never leave Describe disabled ───────────────────

/**
 * Fake timer: captures callbacks and delays; fire() runs the latest.
 * pending() is the number of timers that were set and neither cleared nor fired.
 */
function makeFakeTimer() {
  const active = new Set();
  const t = {
    delays: [],
    cbs: [],
    cleared: 0,
    setTimeout(cb, ms) {
      t.delays.push(ms);
      t.cbs.push(cb);
      active.add(t.cbs.length);
      return t.cbs.length;
    },
    clearTimeout(id) { t.cleared += 1; active.delete(id); },
    fire() {
      active.delete(t.cbs.length);
      t.cbs[t.cbs.length - 1]();
    },
    pending() { return active.size; },
  };
  return t;
}

function fireSeeError(target, code, message) {
  target.dispatchEvent(new CustomEvent('see:error', { detail: { code, message } }));
}

describe('main.js — F3 error recovery', () => {
  it('model-load error: Describe enabled, focus on Describe, second press starts a new cycle', async () => {
    const cam = makeCameraStub();
    let fail = true;
    cam.init = async () => {
      cam.initCalls += 1;
      if (fail) {
        throw { code: 'model-failed', message: 'The vision model failed to load. Please reload the page.' };
      }
    };
    const { app, doc, eventTarget, speak } = await makeApp({ camera: cam });
    const btn = doc.getElementById('describe-btn');
    btn.focused = false;

    btn.click();
    await flush();

    assert.equal(btn.disabled, false);
    assert.equal(btn.getAttribute('aria-busy'), 'false');
    assert.equal(btn.focused, true, 'focus back on Describe');
    assert.equal(
      doc.getElementById('result-region').textContent,
      'The vision model failed to load. Please reload the page.',
    );
    assert.deepEqual(speak.spoken, ['The vision model failed to load. Please reload the page.']);

    fail = false;
    btn.click();
    await flush();
    assert.equal(app.describeCycles(), 2, 'second press starts a new cycle');
    assert.equal(cam.initCalls, 2, 'camera init is retried');
    assert.equal(app.state.lastError, null, 'lastError cleared for the new cycle');

    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assert.equal(doc.getElementById('result-region').textContent, 'A cup. To your left.');
  });

  it('see:error during a cycle: message shown and spoken, Describe enabled, focus restored', async () => {
    const { app, doc, eventTarget, speak, cam } = await makeApp();
    const btn = doc.getElementById('describe-btn');
    btn.focused = false;
    btn.click();
    await flush();
    assert.equal(btn.disabled, true);

    const msg = 'The camera picture could not be read. Please press Describe to try again.';
    fireSeeError(eventTarget, 'frames-failing', msg);
    await flush();

    assert.equal(btn.disabled, false);
    assert.equal(btn.getAttribute('aria-busy'), 'false');
    assert.equal(btn.focused, true);
    assert.equal(doc.getElementById('result-region').textContent, msg);
    assert.deepEqual(speak.spoken, [msg]);

    btn.click();
    await flush();
    assert.equal(app.describeCycles(), 2);
    assert.equal(cam.initCalls, 1, 'camera stays initialised');
    assert.equal(cam.started, 2, 'loop is (re)started on the retry');
  });

  it('no event within the timeout: timeout message, Describe enabled, focus restored', async () => {
    const timer = makeFakeTimer();
    const { doc, speak } = await makeApp({
      setTimeout: timer.setTimeout,
      clearTimeout: timer.clearTimeout,
    });
    const btn = doc.getElementById('describe-btn');
    btn.focused = false;
    btn.click();
    await flush();
    assert.equal(btn.disabled, true);
    assert.deepEqual(timer.delays, [10000]);

    timer.fire();
    await flush();

    const msg = 'Nothing came back from the camera. Please press Describe to try again.';
    assert.equal(btn.disabled, false);
    assert.equal(btn.getAttribute('aria-busy'), 'false');
    assert.equal(btn.focused, true);
    assert.equal(doc.getElementById('result-region').textContent, msg);
    assert.deepEqual(speak.spoken, [msg]);
  });

  it('timeout message is not spoken when speaking is off', async () => {
    const timer = makeFakeTimer();
    const { doc, speak } = await makeApp({
      speakEnabled: false,
      setTimeout: timer.setTimeout,
      clearTimeout: timer.clearTimeout,
    });
    doc.getElementById('describe-btn').click();
    await flush();
    timer.fire();
    await flush();
    assert.equal(speak.spoken.length, 0);
    assert.ok(doc.getElementById('result-region').textContent.startsWith('Nothing came back'));
  });

  it('a result clears the timeout', async () => {
    const timer = makeFakeTimer();
    const { doc, eventTarget } = await makeApp({
      setTimeout: timer.setTimeout,
      clearTimeout: timer.clearTimeout,
    });
    doc.getElementById('describe-btn').click();
    await flush();
    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assert.equal(timer.cleared, 1);
  });
});

// ─── F7: nothing recognised ──────────────────────────────────────────────────

describe('main.js — F7 empty result', () => {
  const NOTHING = 'I do not see anything I know. Try pointing the camera somewhere else.';

  it('zero detections: message shown and spoken once', async () => {
    const { doc, eventTarget, speak } = await makeApp();
    doc.getElementById('describe-btn').click();
    await flush();
    fireResult(eventTarget, []);
    await flush();
    assert.equal(doc.getElementById('result-region').textContent, NOTHING);
    assert.deepEqual(speak.spoken, [NOTHING]);
    assert.equal(doc.getElementById('describe-btn').disabled, false);
  });

  it('zero detections with speaking off: shown, not spoken', async () => {
    const { doc, eventTarget, speak } = await makeApp({ speakEnabled: false });
    doc.getElementById('describe-btn').click();
    await flush();
    fireResult(eventTarget, []);
    await flush();
    assert.equal(doc.getElementById('result-region').textContent, NOTHING);
    assert.equal(speak.spoken.length, 0);
  });
});

// ─── F8: model download longer than the cycle timeout ────────────────────────

const LOADING =
  'Loading the vision model. The first time takes up to a minute.';
const TIMEOUT_MSG =
  'Nothing came back from the camera. Please press Describe to try again.';

/**
 * Camera stub whose init() announces the download on the event target
 * (as camera.js does) and then waits until release() is called.
 */
function makeLoadingCamera(eventTarget) {
  const cam = makeCameraStub();
  let release;
  let reject;
  const gate = new Promise((res, rej) => { release = res; reject = rej; });
  cam.init = async () => {
    cam.initCalls += 1;
    eventTarget.dispatchEvent(new CustomEvent('see:model-loading'));
    await gate;
  };
  cam.release = release;
  cam.fail = reject;
  return cam;
}

/** makeApp with a loading camera built on the app's own event target. */
async function makeLoadingApp(opts = {}) {
  const timer = makeFakeTimer();
  const eventTarget = new EventTarget();
  const cam = makeLoadingCamera(eventTarget);
  const doc = makeDoc();
  const storage = new FakeStorage();
  if (opts.speakEnabled !== undefined) {
    storage.map.set('speakEnabled', String(opts.speakEnabled));
  }
  ui._setDocument(doc);
  ui._setSessionStorage(storage);
  const speak = makeSpeakStub();
  const app = await createApp({
    boot: makeBootStub({ gpuReady: false, localVoicesAvailable: true, facingMode: null }),
    camera: cam,
    speak,
    counterPanel: makeCounterStub(),
    ui,
    buildSentence,
    eventTarget,
    document: doc,
    cameraConfig: { eventTarget },
    setTimeout: timer.setTimeout,
    clearTimeout: timer.clearTimeout,
    offline: opts.offline,
  });
  return { app, doc, eventTarget, cam, speak, timer };
}

describe('main.js — F8 model loading', () => {
  it('while loading: message shown and spoken once, no timeout message after 10 s, "Still loading." every 10 s', async () => {
    const { doc, cam, speak, timer } = await makeLoadingApp();
    const btn = doc.getElementById('describe-btn');
    const region = doc.getElementById('result-region');

    btn.click();
    await flush();
    assert.equal(region.textContent, LOADING);
    assert.deepEqual(speak.spoken, [LOADING]);
    assert.deepEqual(timer.delays, [10000], 'only the "still loading" timer, no cycle timeout yet');
    assert.equal(cam.started, 0, 'loop not started while loading');

    timer.fire(); // 10 s pass
    await flush();
    assert.equal(region.textContent, 'Still loading.');
    assert.deepEqual(speak.spoken, [LOADING, 'Still loading.']);
    assert.ok(!region.textContent.startsWith('Nothing came back'));
    assert.equal(btn.disabled, true, 'still in the cycle');

    timer.fire(); // another 10 s
    await flush();
    assert.deepEqual(speak.spoken, [LOADING, 'Still loading.', 'Still loading.']);
    assert.deepEqual(timer.delays, [10000, 10000, 10000]);
  });

  it('speaking off: loading messages are shown, not spoken', async () => {
    const { doc, speak, timer } = await makeLoadingApp({ speakEnabled: false });
    doc.getElementById('describe-btn').click();
    await flush();
    timer.fire();
    await flush();
    assert.equal(doc.getElementById('result-region').textContent, 'Still loading.');
    assert.equal(speak.spoken.length, 0);
  });

  it('model ready, then see:result: normal sentence; loading timer cleared', async () => {
    const { doc, eventTarget, cam, speak, timer } = await makeLoadingApp();
    doc.getElementById('describe-btn').click();
    await flush();

    cam.release();
    await flush();
    assert.equal(cam.started, 1);
    assert.deepEqual(timer.delays, [10000, 10000], 'loading timer, then the cycle timeout');
    assert.equal(timer.cleared >= 1, true, 'loading timer cleared on ready');

    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assert.equal(doc.getElementById('result-region').textContent, 'A cup. To your left.');
    assert.deepEqual(speak.spoken, [LOADING, 'A cup. To your left.']);
  });

  it('model ready but no frame: first wait is 30 s, "Still loading." at 10 s and 20 s, camera error only at 30 s (F12)', async () => {
    const { doc, cam, speak, timer } = await makeLoadingApp();
    const btn = doc.getElementById('describe-btn');
    const region = doc.getElementById('result-region');
    btn.click();
    await flush();
    cam.release();
    await flush();
    assert.equal(FIRST_CYCLE_TIMEOUT_MS, 30000);

    timer.fire(); // 10 s after the model is ready
    await flush();
    assert.equal(region.textContent, 'Still loading.');
    assert.equal(btn.disabled, true, 'still in the cycle, no camera error');
    assert.notEqual(region.textContent, TIMEOUT_MSG);

    timer.fire(); // 20 s
    await flush();
    assert.equal(region.textContent, 'Still loading.');
    assert.equal(btn.disabled, true);
    assert.deepEqual(speak.spoken, [LOADING, 'Still loading.', 'Still loading.']);

    timer.fire(); // 30 s: now the camera error
    await flush();
    assert.equal(region.textContent, TIMEOUT_MSG);
    assert.deepEqual(speak.spoken, [LOADING, 'Still loading.', 'Still loading.', TIMEOUT_MSG]);
    assert.equal(btn.disabled, false);
    assert.deepEqual(timer.delays, [10000, 10000, 10000, 10000], 'every step is 10 s: never silent longer');
  });

  it('a frame at 25 s still gives the sentence, with no camera error (F12)', async () => {
    const { doc, eventTarget, cam, speak, timer } = await makeLoadingApp();
    doc.getElementById('describe-btn').click();
    await flush();
    cam.release();
    await flush();
    timer.fire();
    timer.fire();
    await flush();
    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assert.equal(doc.getElementById('result-region').textContent, 'A cup. To your left.');
    assert.deepEqual(speak.spoken, [LOADING, 'Still loading.', 'Still loading.', 'A cup. To your left.']);
  });

  it('the second cycle (and a retry after the long timeout) still times out at 10 s (F12)', async () => {
    const { doc, eventTarget, cam, speak, timer } = await makeLoadingApp();
    const btn = doc.getElementById('describe-btn');
    const region = doc.getElementById('result-region');
    btn.click();
    await flush();
    cam.release();
    await flush();
    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    const spokenBefore = speak.spoken.length;

    btn.click(); // second cycle: the camera is ready, no new model load
    await flush();
    assert.equal(cam.initCalls, 1);
    timer.fire(); // 10 s
    await flush();
    assert.equal(region.textContent, TIMEOUT_MSG, 'camera error at 10 s, no "Still loading."');
    assert.deepEqual(speak.spoken.slice(spokenBefore), [TIMEOUT_MSG]);
    assert.equal(btn.disabled, false);
  });

  it('after the long first wait has timed out, the retry also uses 10 s (F12)', async () => {
    const { doc, cam, speak, timer } = await makeLoadingApp();
    const btn = doc.getElementById('describe-btn');
    btn.click();
    await flush();
    cam.release();
    await flush();
    timer.fire();
    timer.fire();
    timer.fire(); // 30 s: error
    await flush();
    const spokenBefore = speak.spoken.length;

    btn.click();
    await flush();
    timer.fire();
    await flush();
    assert.equal(doc.getElementById('result-region').textContent, TIMEOUT_MSG);
    assert.deepEqual(speak.spoken.slice(spokenBefore), [TIMEOUT_MSG]);
  });

  it('a camera that sends no loading event keeps the 10 s limit on the first cycle', async () => {
    const timer = makeFakeTimer();
    const { doc } = await makeApp({ setTimeout: timer.setTimeout, clearTimeout: timer.clearTimeout });
    doc.getElementById('describe-btn').click();
    await flush();
    timer.fire();
    await flush();
    assert.equal(doc.getElementById('result-region').textContent, TIMEOUT_MSG);
  });

  it('a stale "still loading" timer does nothing after the model is ready', async () => {
    const { doc, cam, timer } = await makeLoadingApp();
    doc.getElementById('describe-btn').click();
    await flush();
    const loadingTimerCb = timer.cbs[0];
    cam.release();
    await flush();
    loadingTimerCb();
    assert.notEqual(doc.getElementById('result-region').textContent, 'Still loading.');
  });

  it('loading fails: the model-failed path applies and the loading timer stops', async () => {
    const { doc, cam, speak, timer } = await makeLoadingApp();
    const btn = doc.getElementById('describe-btn');
    btn.click();
    await flush();
    const loadingTimerCb = timer.cbs[0];
    cam.fail({ code: 'model-failed', message: 'The vision model failed to load. Please reload the page.' });
    await flush();

    const msg = 'The vision model failed to load. Please reload the page.';
    assert.equal(doc.getElementById('result-region').textContent, msg);
    assert.deepEqual(speak.spoken, [LOADING, msg]);
    assert.equal(btn.disabled, false);

    loadingTimerCb(); // stale callback must not overwrite the error
    assert.equal(doc.getElementById('result-region').textContent, msg);
  });
});

// ─── F9: focus returns to Describe after every cycle ─────────────────────────

/**
 * Make the fake document record document.activeElement like a browser:
 * focus() on an enabled element sets it, disabling the focused element
 * clears it (the browser falls back to the body).
 */
function trackActiveElement(doc) {
  doc.activeElement = null;
  for (const id of ['describe-btn']) {
    const el = doc.getElementById(id);
    const origSet = el.setAttribute.bind(el);
    el.setAttribute = (name, value) => {
      origSet(name, value);
      if (name === 'disabled' && doc.activeElement === el) doc.activeElement = null;
    };
    el.focus = () => {
      el.focused = true;
      if (!el.disabled) doc.activeElement = el;
    };
  }
  doc.activeElement = doc.getElementById('describe-btn'); // focus on load
}

describe('main.js — F9 focus after the cycle', () => {
  function assertReadyAndFocused(doc, label) {
    const btn = doc.getElementById('describe-btn');
    assert.equal(btn.disabled, false, `${label}: enabled`);
    assert.notEqual(btn.getAttribute('aria-busy'), 'true', `${label}: not busy`);
    assert.equal(doc.activeElement, btn, `${label}: focus on Describe`);
  }

  it('normal result: Describe enabled, not busy, focused; no focus move while running', async () => {
    const { doc, eventTarget } = await makeApp();
    trackActiveElement(doc);
    const btn = doc.getElementById('describe-btn');

    btn.click();
    await flush();
    assert.equal(btn.disabled, true);
    assert.equal(doc.activeElement, null, 'focus is not moved during the cycle');

    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assertReadyAndFocused(doc, 'normal result');
  });

  it('nothing recognised: Describe enabled, not busy, focused', async () => {
    const { doc, eventTarget } = await makeApp();
    trackActiveElement(doc);
    doc.getElementById('describe-btn').click();
    await flush();
    fireResult(eventTarget, []);
    await flush();
    assertReadyAndFocused(doc, 'nothing recognised');
  });

  it('error and timeout: Describe enabled, not busy, focused', async () => {
    const timer = makeFakeTimer();
    const { doc, eventTarget } = await makeApp({
      setTimeout: timer.setTimeout,
      clearTimeout: timer.clearTimeout,
    });
    trackActiveElement(doc);
    const btn = doc.getElementById('describe-btn');

    btn.click();
    await flush();
    fireSeeError(eventTarget, 'frames-failing', 'The camera picture could not be read. Please press Describe to try again.');
    await flush();
    assertReadyAndFocused(doc, 'error');

    btn.click();
    await flush();
    assert.equal(doc.activeElement, null);
    timer.fire();
    await flush();
    assertReadyAndFocused(doc, 'timeout');
  });
});

// ─── F12: the offline worker is registered after the first result ───────────

/** A deferred registration on fake timers; `registered` counts register() calls. */
function makeOffline(registerImpl) {
  const idle = makeFakeTimer();
  const registered = [];
  const offline = createDeferredRegistration({
    register: async () => {
      registered.push('register');
      return registerImpl?.();
    },
    setTimeout: idle.setTimeout,
    clearTimeout: idle.clearTimeout,
  });
  return { offline, idle, registered };
}

describe('main.js — F12 deferred offline registration', () => {
  it('no registration before the first result; registered after it, once', async () => {
    const { offline, registered } = makeOffline();
    const { doc, eventTarget } = await makeApp({ offline });
    offline.arm(); // what the bootstrap does after createApp()
    const btn = doc.getElementById('describe-btn');

    btn.click();
    await flush();
    assert.deepEqual(registered, [], 'not while the first cycle runs');

    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assert.deepEqual(registered, ['register'], 'after the first sentence');

    btn.click();
    await flush();
    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assert.deepEqual(registered, ['register'], 'still once');
  });

  it('an empty result ("nothing recognised") also counts as the first result', async () => {
    const { offline, registered } = makeOffline();
    const { doc, eventTarget } = await makeApp({ offline });
    offline.arm();
    doc.getElementById('describe-btn').click();
    await flush();
    fireResult(eventTarget, []);
    await flush();
    assert.deepEqual(registered, ['register']);
  });

  it('while a cycle runs the idle timer is stopped; the worker does not start in the middle of the model load', async () => {
    const { offline, idle, registered } = makeOffline();
    const { doc } = await makeApp({ offline });
    offline.arm();
    assert.equal(idle.pending(), 1);

    doc.getElementById('describe-btn').click();
    await flush();
    assert.equal(idle.pending(), 0, 'idle timer held during the cycle');
    assert.deepEqual(registered, []);
  });

  it('no cycle at all: registered after the idle delay', async () => {
    const { offline, idle, registered } = makeOffline();
    await makeApp({ offline });
    offline.arm();
    assert.deepEqual(idle.delays, [30000]);
    assert.deepEqual(registered, []);
    idle.fire();
    assert.deepEqual(registered, ['register']);
  });

  it('a failed cycle (no result) does not register; the idle timer runs again', async () => {
    const { offline, idle, registered } = makeOffline();
    const { doc } = await makeApp({
      offline,
      camera: { async init() { throw { code: 'camera-denied', message: 'x' }; }, start() {}, stop() {} },
    });
    offline.arm();
    doc.getElementById('describe-btn').click();
    await flush();
    assert.deepEqual(registered, []);
    assert.equal(idle.pending(), 1, 'idle timer re-armed after the failure');
    idle.fire();
    assert.deepEqual(registered, ['register']);
  });

  it('a registration that fails does not change the cycle', async (t) => {
    t.mock.method(console, 'warn', () => {});
    const { offline, registered } = makeOffline(() => { throw new Error('SecurityError'); });
    const { doc, eventTarget, speak } = await makeApp({ offline });
    offline.arm();
    doc.getElementById('describe-btn').click();
    await flush();
    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assert.deepEqual(registered, ['register']);
    assert.equal(doc.getElementById('result-region').textContent, 'A cup. To your left.');
    assert.deepEqual(speak.spoken, ['A cup. To your left.']);
    assert.equal(doc.getElementById('describe-btn').disabled, false);
  });

  it('the app works without an offline helper (tests, older callers)', async () => {
    const { doc, eventTarget } = await makeApp();
    doc.getElementById('describe-btn').click();
    await flush();
    fireResult(eventTarget, [detection('cup', 'left')]);
    await flush();
    assert.equal(doc.getElementById('result-region').textContent, 'A cup. To your left.');
  });
});
