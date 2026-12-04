/**
 * tests/haunted-mirror-mode.test.js
 *
 * Task 6 — mode badge and Detail opt-in UI (ui.js + main.js wiring).
 * Purpose-built DOM fake, no jsdom.
 * → REQ-HM-17 … REQ-HM-23 / AC-HM-17 … AC-HM-24
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { createApp } from '../apps/haunted-mirror/main.js';
import * as ui from '../apps/haunted-mirror/ui.js';
import { buildSentence } from '../kit/see/sentence.js';

if (typeof globalThis.CustomEvent !== 'function') {
  globalThis.CustomEvent = class CustomEvent extends globalThis.Event {
    constructor(type, init = {}) {
      super(type);
      this.detail = init.detail ?? null;
    }
  };
}

const BASIC = 'Basic mode: names 80 common objects and their side.';
const DETAIL = 'Detail mode (WebGPU)';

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
  click() {
    for (const cb of this._listeners.get('click') ?? []) cb({ type: 'click' });
  }
  focus() {}
}

class FakeDocument {
  constructor(elements) {
    this._byId = new Map(elements.map((e) => [e.id, e]));
    for (const e of elements) e.remove = () => this._byId.delete(e.id);
  }
  getElementById(id) { return this._byId.get(id) ?? null; }
}

/** Mirrors index.html: Detail button and progress start hidden. */
function makeDoc() {
  return new FakeDocument([
    new FakeElement('button', 'describe-btn'),
    new FakeElement('button', 'detail-btn', { hidden: '' }),
    new FakeElement('p', 'detail-progress', { hidden: '' }),
    new FakeElement('p', 'mode-badge'),
    new FakeElement('p', 'result-region'),
    new FakeElement('p', 'safety-text'),
    new FakeElement('input', 'speak-toggle'),
  ]);
}

const flush = () => new Promise((r) => setTimeout(r, 0));

async function makeApp(gpuReady) {
  const doc = makeDoc();
  ui._setDocument(doc);
  ui._setSessionStorage({ getItem: () => null, setItem() {} });
  const eventTarget = new EventTarget();
  const loadDetail = { calls: 0, async load() { loadDetail.calls += 1; } };
  const app = await createApp({
    boot: async () => ({
      capabilities: { gpuReady, localVoicesAvailable: true, facingMode: null },
    }),
    camera: { async init() {}, start() {}, stop() {} },
    speak: { speak() {}, setEnabled() {} },
    counterPanel: { start() {}, stop() {} },
    ui,
    buildSentence,
    eventTarget,
    document: doc,
    cameraConfig: { eventTarget },
    loadDetail: loadDetail.load,
  });
  return { app, doc, eventTarget, loadDetail };
}

function progress(target, detail) {
  target.dispatchEvent(new CustomEvent('kit:progress', { detail }));
}

afterEach(() => ui._reset());

describe('mode badge (applyUpdate)', () => {
  it('basic mode sets the exact badge text (AC-HM-17)', () => {
    const doc = makeDoc();
    ui._setDocument(doc);
    ui.applyUpdate({ mode: 'detail' });
    ui.applyUpdate({ mode: 'basic' });
    assert.equal(doc.getElementById('mode-badge').textContent, BASIC);
  });

  it('detail mode sets the exact badge text (AC-HM-18)', () => {
    const doc = makeDoc();
    ui._setDocument(doc);
    ui.applyUpdate({ mode: 'detail' });
    assert.equal(doc.getElementById('mode-badge').textContent, DETAIL);
  });

  it('badge text is exactly one of the two strings for any mode sequence', () => {
    fc.assert(fc.property(
      fc.array(fc.constantFrom('basic', 'detail'), { minLength: 1, maxLength: 20 }),
      (modes) => {
        const doc = makeDoc();
        ui._setDocument(doc);
        for (const mode of modes) ui.applyUpdate({ mode });
        const last = modes[modes.length - 1];
        assert.equal(
          doc.getElementById('mode-badge').textContent,
          last === 'detail' ? DETAIL : BASIC,
        );
      },
    ));
  });
});

describe('Detail button reveal (REQ-HM-20, REQ-HM-23)', () => {
  it('gpuReady=false: the Detail button is not in the DOM (AC-HM-21)', async () => {
    const { doc } = await makeApp(false);
    assert.equal(doc.getElementById('detail-btn'), null);
  });

  it('gpuReady=true: the Detail button is present and revealed (AC-HM-20)', async () => {
    const { doc } = await makeApp(true);
    const btn = doc.getElementById('detail-btn');
    assert.ok(btn);
    assert.equal(btn.hidden, false);
  });

  it('gpuReady=true: a click calls loadDetail exactly once (AC-HM-22)', async () => {
    const { doc, loadDetail } = await makeApp(true);
    const btn = doc.getElementById('detail-btn');
    btn.click();
    btn.click();
    await flush();
    assert.equal(loadDetail.calls, 1);
  });
});

describe('Detail progress and completion', () => {
  it('kit:progress 50/100 shows 50% and the phase (AC-HM-23)', async () => {
    const { doc, eventTarget } = await makeApp(true);
    doc.getElementById('detail-btn').click();
    await flush();
    progress(eventTarget, { block: 'see:detail', phase: 'download', loaded: 50, total: 100 });
    const el = doc.getElementById('detail-progress');
    assert.equal(el.hidden, false);
    assert.ok(el.textContent.includes('50%'), el.textContent);
    assert.ok(el.textContent.includes('download'), el.textContent);
  });

  it('progress percentage is clamped to 0–100 for any numbers', async () => {
    const { eventTarget, doc } = await makeApp(true);
    fc.assert(fc.property(
      fc.nat(1e9), fc.nat(1e9),
      (loaded, total) => {
        progress(eventTarget, { block: 'see:detail', phase: 'download', loaded, total });
        const m = /(\d+)%/.exec(doc.getElementById('detail-progress').textContent);
        assert.ok(m, 'percentage present');
        assert.ok(Number(m[1]) >= 0 && Number(m[1]) <= 100);
      },
    ));
  });

  it('progress events of other blocks are ignored', async () => {
    const { doc, eventTarget } = await makeApp(true);
    progress(eventTarget, { block: 'see:basic', phase: 'download', loaded: 5, total: 10 });
    assert.equal(doc.getElementById('detail-progress').hidden, true);
  });

  it('the old block name "see-detail" is not accepted (one name: "see:detail")', async () => {
    const { doc, eventTarget } = await makeApp(true);
    progress(eventTarget, { block: 'see-detail', phase: 'download', loaded: 5, total: 10 });
    assert.equal(doc.getElementById('detail-progress').hidden, true);
  });

  // The switch to detail mode (AC-HM-18, AC-HM-24) is tested through the
  // real kit/see path in tests/haunted-mirror-detail.test.js; no fake
  // 'see:result' with mode 'detail' is sent here.
});
