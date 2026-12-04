/**
 * tests/haunted-mirror-errors.test.js
 *
 * Task 7 — error states in apps/haunted-mirror/main.js: camera-denied,
 * no-camera and model-failed each give one announcement in the result
 * (aria-live) region and one speak() call; a repeated error in the same
 * cycle announces nothing more; an explicit retry may announce again.
 *
 * Browser fixes F3 and F9 stay: after an error Describe is enabled, not
 * aria-busy and focused (phase ready, not a dead error phase).
 * Purpose-built fakes only; no jsdom.
 * → REQ-HM-27 … REQ-HM-30 / AC-HM-28 … AC-HM-31, P-HM-1, P-HM-2
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { createApp } from '../apps/haunted-mirror/main.js';
import * as ui from '../apps/haunted-mirror/ui.js';
import { buildSentence } from '../kit/see/sentence.js';

class FakeEvent {
  constructor(type) { this.type = type; this.key = ''; }
  preventDefault() {}
}

class FakeElement {
  constructor(id) {
    this.id = id;
    this.checked = false;
    this.focused = false;
    this.writes = 0; // number of textContent assignments
    this._text = '';
    this._attrs = new Map();
    this._listeners = new Map();
  }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); this.writes += 1; }
  get disabled() { return this._attrs.has('disabled'); }
  setAttribute(n, v) { this._attrs.set(n, String(v)); }
  getAttribute(n) { return this._attrs.has(n) ? this._attrs.get(n) : null; }
  removeAttribute(n) { this._attrs.delete(n); }
  addEventListener(t, cb) {
    if (!this._listeners.has(t)) this._listeners.set(t, []);
    this._listeners.get(t).push(cb);
  }
  focus() { this.focused = true; }
  click() { for (const cb of this._listeners.get('click') ?? []) cb(new FakeEvent('click')); }
}

function makeDoc() {
  const byId = new Map(
    ['describe-btn', 'result-region', 'mode-badge', 'speak-toggle', 'detail-progress']
      .map((id) => [id, new FakeElement(id)]),
  );
  return { getElementById: (id) => byId.get(id) ?? null };
}

const storage = {
  map: new Map(),
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; },
  setItem(k, v) { this.map.set(k, String(v)); },
};

const flush = () => new Promise((r) => setTimeout(r, 0));

const MESSAGES = {
  'camera-denied':
    'Camera access was denied. Please allow camera access and reload the page.',
  'no-camera': 'No camera was found on this device.',
  'model-failed': 'The vision model failed to load. Please reload the page.',
};

async function makeApp(failWith) {
  const doc = makeDoc();
  storage.map.clear();
  ui._setDocument(doc);
  ui._setSessionStorage(storage);
  const eventTarget = new EventTarget();
  const speak = {
    spoken: [],
    speak(t) { speak.spoken.push(t); },
    setEnabled() {},
  };
  const cam = {
    initCalls: 0,
    failWith,
    async init() {
      cam.initCalls += 1;
      if (cam.failWith) throw cam.failWith;
    },
    start() {},
  };
  const app = await createApp({
    boot: async () => ({
      capabilities: { gpuReady: false, localVoicesAvailable: true, facingMode: null },
    }),
    camera: cam,
    speak,
    counterPanel: { start() {} },
    ui,
    buildSentence,
    eventTarget,
    document: doc,
    cameraConfig: { eventTarget },
  });
  return { app, doc, speak, cam, eventTarget };
}

afterEach(() => ui._reset());

describe('error states (REQ-HM-27 … REQ-HM-29)', () => {
  it('camera-denied: text in the live region, speak() once, Describe enabled and focused', async () => {
    const { doc, speak } = await makeApp({ code: 'camera-denied', message: 'x' });
    const btn = doc.getElementById('describe-btn');
    btn.focused = false;
    btn.click();
    await flush();

    const region = doc.getElementById('result-region');
    assert.equal(region.textContent, MESSAGES['camera-denied']);
    assert.deepEqual(speak.spoken, [MESSAGES['camera-denied']]);
    // F3 / F9 kept: not a dead error phase.
    assert.equal(btn.disabled, false);
    assert.equal(btn.getAttribute('aria-busy'), 'false');
    assert.equal(btn.focused, true);
  });

  it('no-camera text differs from camera-denied and is spoken once', async () => {
    const { doc, speak } = await makeApp({ code: 'no-camera', message: 'x' });
    doc.getElementById('describe-btn').click();
    await flush();
    assert.equal(doc.getElementById('result-region').textContent, MESSAGES['no-camera']);
    assert.notEqual(MESSAGES['no-camera'], MESSAGES['camera-denied']);
    assert.deepEqual(speak.spoken, [MESSAGES['no-camera']]);
  });

  it('model-failed: text shown, speak() once, Describe enabled', async () => {
    const { doc, speak } = await makeApp({ code: 'model-failed', message: 'x' });
    const btn = doc.getElementById('describe-btn');
    btn.click();
    await flush();
    assert.equal(doc.getElementById('result-region').textContent, MESSAGES['model-failed']);
    assert.deepEqual(speak.spoken, [MESSAGES['model-failed']]);
    assert.equal(btn.disabled, false);
  });

  it('an unknown thrown error is reported as model-failed', async () => {
    const { doc } = await makeApp(new Error('boom'));
    doc.getElementById('describe-btn').click();
    await flush();
    assert.equal(doc.getElementById('result-region').textContent, MESSAGES['model-failed']);
  });
});

describe('one announcement per error (REQ-HM-30)', () => {
  it('a second call of the error handler does not speak or write again', async () => {
    const { app, doc, speak } = await makeApp(null);
    const region = doc.getElementById('result-region');
    const before = region.writes;
    app.handleError({ code: 'camera-denied' });
    app.handleError({ code: 'camera-denied' });
    assert.equal(speak.spoken.length, 1);
    assert.equal(region.writes - before, 1);
  });

  it('an explicit retry (Describe pressed again) may announce again', async () => {
    const { doc, speak } = await makeApp({ code: 'camera-denied', message: 'x' });
    const btn = doc.getElementById('describe-btn');
    btn.click();
    await flush();
    btn.click();
    await flush();
    assert.equal(speak.spoken.length, 2);
  });

  it('speaking off: the message is shown, not spoken', async () => {
    const { app, doc, speak } = await makeApp(null);
    app.onSpeakToggle(false);
    app.handleError({ code: 'no-camera' });
    assert.equal(doc.getElementById('result-region').textContent, MESSAGES['no-camera']);
    assert.equal(speak.spoken.length, 0);
  });

  it('P-HM-1 / P-HM-2: any error, called N times → one announcement, one speak()', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('camera-denied', 'no-camera', 'model-failed'),
        fc.integer({ min: 1, max: 10 }),
        async (code, n) => {
          const { app, doc, speak } = await makeApp(null);
          const region = doc.getElementById('result-region');
          const before = region.writes;
          for (let i = 0; i < n; i += 1) app.handleError({ code });
          assert.equal(region.writes - before, 1);
          assert.equal(region.textContent, MESSAGES[code]);
          assert.deepEqual(speak.spoken, [MESSAGES[code]]);
          assert.equal(doc.getElementById('describe-btn').disabled, false);
        },
      ),
      { numRuns: 30 },
    );
  });
});
