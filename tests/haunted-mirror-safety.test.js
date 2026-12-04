/**
 * tests/haunted-mirror-safety.test.js
 *
 * Task 8 — the safety text is present and visible in every app state.
 *
 * The page is static: the safety text lives in index.html, outside any
 * conditional rendering path, and no script touches it. Two layers:
 *   1. Static checks on index.html, styles.css and the app scripts.
 *   2. Runtime checks with a purpose-built DOM fake: walk loading, ready,
 *      describing, error, detail-loading and detail-ready through the real
 *      createApp/ui.js, and run arbitrary applyUpdate sequences (P-HM-4).
 *
 * "Error" means the state after a failed cycle: phase ready with the
 * message in the result region (browser fixes F3/F9), not a dead phase.
 * The ui.js 'error' phase is still exercised in the property test.
 *
 * Contrast and rendered visibility need a real browser; they are a team
 * step in the browser check (see tasks.md task 8).
 * → REQ-HM-31, REQ-HM-32, AC-HM-33, AC-HM-34, P-HM-4
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import fc from 'fast-check';

import { createApp } from '../apps/haunted-mirror/main.js';
import * as ui from '../apps/haunted-mirror/ui.js';
import { buildSentence } from '../kit/see/sentence.js';
import * as detailKit from '../kit/see/detail.js';
import { makeDetailApp, resetDetailStack, settle } from './helpers/detail-stack.js';

if (typeof globalThis.CustomEvent !== 'function') {
  globalThis.CustomEvent = class CustomEvent extends globalThis.Event {
    constructor(type, init = {}) {
      super(type);
      this.detail = init.detail ?? null;
    }
  };
}

const SAFETY =
  'Not a mobility aid. Do not use it to identify medication or cross streets.';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'haunted-mirror');
const read = (name) => readFileSync(join(APP_DIR, name), 'utf8');

// ─── Static checks ───────────────────────────────────────────────────────────

describe('safety text in index.html (static)', () => {
  const html = read('index.html');
  const norm = (s) => s.replace(/\s+/g, ' ').trim();

  it('contains the exact safety text in #safety-text', () => {
    const m = html.match(/<p\s+id="safety-text"([^>]*)>([\s\S]*?)<\/p>/);
    assert.ok(m, '#safety-text paragraph exists');
    assert.equal(norm(m[2]), SAFETY);
    assert.ok(!/\bhidden\b|aria-hidden|style\s*=/.test(m[1]), 'no hiding attributes');
  });

  it('sits in the header, which is not hidden, before main', () => {
    const header = html.match(/<header([^>]*)>([\s\S]*?)<\/header>/);
    assert.ok(header);
    assert.ok(!/\bhidden\b|aria-hidden|style\s*=/.test(header[1]));
    assert.ok(header[2].includes('id="safety-text"'));
    assert.ok(html.indexOf('</header>') < html.indexOf('<main'));
  });

  it('appears exactly once and is not inside a <template> or <noscript>', () => {
    assert.equal(html.split(SAFETY).length - 1, 1);
    assert.ok(!/<template|<noscript/i.test(html));
  });

  it('styles.css never hides #safety-text', () => {
    const css = read('styles.css');
    for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!sel.includes('safety-text')) continue;
      assert.ok(!/display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0\b/.test(body), sel);
    }
  });

  it('no app script creates, removes or rewrites the safety element', () => {
    for (const file of ['main.js', 'ui.js', 'camera.js', 'counter-panel.js']) {
      assert.ok(!read(file).includes('safety-text'), `${file} does not reference #safety-text`);
    }
  });
});

// ─── Runtime fake DOM ────────────────────────────────────────────────────────

class FakeElement {
  constructor(tag, id, attrs = {}) {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.textContent = '';
    this.checked = false;
    this.body = null;
    this._attrs = new Map(Object.entries(attrs));
    this._listeners = new Map();
  }
  setAttribute(n, v) { this._attrs.set(n, String(v)); }
  getAttribute(n) { return this._attrs.has(n) ? this._attrs.get(n) : null; }
  removeAttribute(n) { this._attrs.delete(n); }
  hasAttribute(n) { return this._attrs.has(n); }
  addEventListener(t, cb) {
    if (!this._listeners.has(t)) this._listeners.set(t, []);
    this._listeners.get(t).push(cb);
  }
  click() { for (const cb of this._listeners.get('click') ?? []) cb({ type: 'click' }); }
  focus() {}
  remove() { this.body?.removeChild(this); }
}

class FakeDocument {
  constructor(elements) {
    this.body = { children: [...elements], removeChild: (e) => {
      this.body.children = this.body.children.filter((c) => c !== e);
    } };
    for (const e of elements) e.body = this.body;
  }
  getElementById(id) { return this.body.children.find((e) => e.id === id) ?? null; }
}

/** Mirrors index.html; the safety element carries the static text. */
function makeDoc() {
  const safety = new FakeElement('p', 'safety-text');
  safety.textContent = SAFETY;
  // Track any write to the safety text after setup.
  let writes = 0;
  let value = SAFETY;
  Object.defineProperty(safety, 'textContent', {
    get: () => value,
    set: (v) => { writes += 1; value = String(v); },
  });
  safety.writeCount = () => writes;
  return new FakeDocument([
    safety,
    new FakeElement('button', 'describe-btn'),
    new FakeElement('button', 'detail-btn', { hidden: '' }),
    new FakeElement('p', 'detail-progress', { hidden: '' }),
    new FakeElement('p', 'mode-badge'),
    new FakeElement('p', 'result-region'),
    new FakeElement('input', 'speak-toggle'),
  ]);
}

function assertSafetyVisible(doc, where) {
  const el = doc.getElementById('safety-text');
  assert.ok(el, `${where}: safety element is in document.body`);
  assert.ok(doc.body.children.includes(el), `${where}: contained in body`);
  assert.equal(el.textContent, SAFETY, `${where}: exact text`);
  assert.equal(el.writeCount(), 0, `${where}: text never rewritten`);
  assert.ok(!el.hasAttribute('hidden'), `${where}: not hidden`);
  assert.ok(!el.hasAttribute('aria-hidden'), `${where}: not aria-hidden`);
}

const flush = () => new Promise((r) => setTimeout(r, 0));

async function makeApp({ gpuReady = false, initError = null, onInit, onBoot } = {}) {
  const doc = makeDoc();
  ui._setDocument(doc);
  ui._setSessionStorage({ getItem: () => null, setItem() {} });
  const eventTarget = new EventTarget();
  const loadDetail = { release: null };
  const app = await createApp({
    boot: async () => {
      onBoot?.(doc);
      return { capabilities: { gpuReady, localVoicesAvailable: true, facingMode: null } };
    },
    camera: {
      async init() {
        onInit?.(doc);
        if (initError) throw initError;
      },
      start() {
        eventTarget.dispatchEvent(new CustomEvent('see:result', {
          detail: { detections: [], mode: 'basic' },
        }));
      },
    },
    speak: { speak() {}, setEnabled() {} },
    counterPanel: { start() {} },
    ui,
    buildSentence,
    eventTarget,
    document: doc,
    cameraConfig: { eventTarget },
    loadDetail: () => new Promise((resolve) => { loadDetail.release = resolve; }),
  });
  return { app, doc, eventTarget, loadDetail };
}

afterEach(() => ui._reset());

// ─── Walk through every reachable state ─────────────────────────────────────

describe('safety text in every app state (AC-HM-33, AC-HM-34)', () => {
  it('loading: visible while boot is running', async () => {
    let seen = false;
    await makeApp({ onBoot: (doc) => { assertSafetyVisible(doc, 'loading'); seen = true; } });
    assert.ok(seen);
  });

  it('ready, describing and ready again after a result', async () => {
    let describing = false;
    const { doc } = await makeApp({
      onInit: (d) => { assertSafetyVisible(d, 'describing'); describing = true; },
    });
    assertSafetyVisible(doc, 'ready');
    assert.equal(doc.getElementById('describe-btn').getAttribute('aria-busy'), 'false');
    doc.getElementById('describe-btn').click();
    await flush();
    assert.ok(describing);
    assertSafetyVisible(doc, 'ready after result');
  });

  it('error: visible with the message shown (camera-denied, no-camera, model-failed)', async () => {
    for (const code of ['camera-denied', 'no-camera', 'model-failed']) {
      const { doc } = await makeApp({ initError: { code } });
      doc.getElementById('describe-btn').click();
      await flush();
      assert.notEqual(doc.getElementById('result-region').textContent, '', code);
      assertSafetyVisible(doc, `error ${code}`);
      ui._reset();
    }
  });

  it('detail-loading and detail-ready: visible (real kit path, no faked see:result)', async () => {
    const doc = makeDoc();
    const t = await makeDetailApp({ doc });
    try {
      assertSafetyVisible(doc, 'detail available');
      doc.getElementById('detail-btn').click();
      t.eventTarget.dispatchEvent(new CustomEvent('kit:progress', {
        detail: { block: 'see:detail', loaded: 50, total: 100, phase: 'download' },
      }));
      assert.match(doc.getElementById('detail-progress').textContent, /50%/);
      assertSafetyVisible(doc, 'detail-loading');

      await settle(() => detailKit.isLoaded());
      await t.describePress();
      assert.equal(doc.getElementById('mode-badge').textContent, 'Detail mode (WebGPU)');
      assert.equal(doc.getElementById('detail-btn'), null, 'Detail button removed');
      assertSafetyVisible(doc, 'detail-ready');
    } finally {
      resetDetailStack();
    }
  });

  it('WebGPU absent: Detail button removed, safety text still present', async () => {
    const { doc } = await makeApp({ gpuReady: false });
    assert.equal(doc.getElementById('detail-btn'), null);
    assertSafetyVisible(doc, 'basic only');
  });
});

// ─── P-HM-4 ──────────────────────────────────────────────────────────────────

describe('P-HM-4: safety text is always in document.body', () => {
  const updateArb = fc.record({
    phase: fc.option(fc.constantFrom('loading', 'ready', 'describing', 'error'), { nil: undefined }),
    mode: fc.option(fc.constantFrom('basic', 'detail'), { nil: undefined }),
    result: fc.option(fc.string(), { nil: undefined }),
    error: fc.option(fc.string(), { nil: undefined }),
    detailProgress: fc.option(fc.integer({ min: -10, max: 150 }), { nil: undefined }),
    detailPhase: fc.option(fc.string(), { nil: undefined }),
  });
  const stepArb = fc.oneof(
    updateArb.map((u) => ['update', u]),
    fc.boolean().map((g) => ['available', g]),
    fc.constant(['hideDetail']),
  );

  it('arbitrary ui.js state sequences never remove, hide or rewrite it', () => {
    fc.assert(fc.property(fc.array(stepArb, { maxLength: 40 }), (steps) => {
      const doc = makeDoc();
      ui._setDocument(doc);
      for (const [kind, arg] of steps) {
        if (kind === 'update') ui.applyUpdate(arg);
        else if (kind === 'available') ui.setDetailAvailable(arg);
        else ui.hideDetailButton();
        assertSafetyVisible(doc, kind);
      }
      ui._reset();
    }), { numRuns: 200 });
  });
});
