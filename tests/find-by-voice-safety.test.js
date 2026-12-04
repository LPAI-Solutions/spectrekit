/**
 * tests/find-by-voice-safety.test.js
 *
 * Task 7 — the safety text is present and visible in every app state.
 *
 * Two layers:
 *   1. Static checks on index.html, styles.css and the app scripts.
 *   2. Runtime checks with a purpose-built DOM fake: walk loading, ready,
 *      listening, confirming, searching and error through the real
 *      createApp/ui.js, and run arbitrary applyUpdate sequences (P-FV-5
 *      analogue of P-HM-4).
 *
 * Rendered visibility and contrast need a real browser; they are a team
 * step in the browser check (see tasks.md task 7).
 * → REQ-FV-6, REQ-FV-7, AC-FV-6, AC-FV-7
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import fc from 'fast-check';

import { createApp } from '../apps/find-by-voice/main.js';
import * as ui from '../apps/find-by-voice/ui.js';

const SAFETY =
  'Not a mobility aid. Do not use it to identify medication or cross streets.';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'find-by-voice');
const read = (name) => readFileSync(join(APP_DIR, name), 'utf8');
const hidingAttrs = /\bhidden\b|aria-hidden|style\s*=/;

// ─── Static checks ───────────────────────────────────────────────────────────

describe('safety text in index.html (static)', () => {
  const html = read('index.html');
  const norm = (s) => s.replace(/\s+/g, ' ').trim();

  it('contains the exact safety text in #safety-text, without hiding attributes', () => {
    const m = html.match(/<p\s+id="safety-text"([^>]*)>([\s\S]*?)<\/p>/);
    assert.ok(m, '#safety-text paragraph exists');
    assert.equal(norm(m[2]), SAFETY);
    assert.ok(!hidingAttrs.test(m[1]));
  });

  it('sits in the header, which is not hidden, before main', () => {
    const header = html.match(/<header([^>]*)>([\s\S]*?)<\/header>/);
    assert.ok(header);
    assert.ok(!hidingAttrs.test(header[1]));
    assert.ok(header[2].includes('id="safety-text"'));
    assert.ok(html.indexOf('</header>') < html.indexOf('<main'));
  });

  it('appears exactly once and not inside a <template> or <noscript>', () => {
    assert.equal(html.split(SAFETY).length - 1, 1);
    assert.ok(!/<template|<noscript/i.test(html));
  });

  it('styles.css never hides #safety-text', () => {
    const css = read('styles.css');
    for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!sel.includes('safety-text')) continue;
      assert.ok(
        !/display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0\b/.test(body),
        sel,
      );
    }
  });

  it('no app script creates, removes or rewrites the safety element', () => {
    for (const file of ['main.js', 'ui.js', 'camera.js', 'mic.js', 'search-loop.js', 'counter-panel.js']) {
      assert.ok(!read(file).includes('safety-text'), `${file} does not reference #safety-text`);
    }
  });
});

// ─── Runtime fake DOM ────────────────────────────────────────────────────────

class FakeElement {
  constructor(id) {
    this.id = id;
    this.textContent = '';
    this.checked = false;
    this._attrs = new Map();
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
}

class FakeDocument {
  constructor(elements) {
    this.body = { children: [...elements] };
  }
  getElementById(id) { return this.body.children.find((e) => e.id === id) ?? null; }
}

/** Mirrors index.html; the safety element carries the static text and counts writes. */
function makeDoc() {
  const safety = new FakeElement('safety-text');
  let writes = 0;
  let value = SAFETY;
  Object.defineProperty(safety, 'textContent', {
    get: () => value,
    set: (v) => { writes += 1; value = String(v); },
  });
  safety.writeCount = () => writes;
  return new FakeDocument([
    safety,
    new FakeElement('find-btn'),
    new FakeElement('mode-badge'),
    new FakeElement('result-region'),
    new FakeElement('speak-toggle'),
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

const flush = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 5; i += 1) await flush(); }

/**
 * Real createApp + real ui.js with kit blocks faked.
 * hearScript: answers of successive listenOnce() calls; once empty it hangs.
 */
async function makeApp({ cameraError = null, match, hearScript = [], onBoot } = {}) {
  const doc = makeDoc();
  ui._setDocument(doc);
  ui._setSessionStorage({ getItem: () => null, setItem() {} });
  const eventTarget = new EventTarget();
  const script = [...hearScript];
  const app = await createApp({
    boot: async () => {
      onBoot?.(doc);
      return { capabilities: { gpuReady: false } };
    },
    camera: {
      async init() { if (cameraError) throw cameraError; },
      start() {},
      stop() {},
    },
    mic: { async init() {}, stop() { return Promise.resolve(); } },
    hear: {
      async listenOnce() {
        const next = script.shift();
        if (next === undefined) return new Promise(() => {});
        return { text: next, startMs: 0, endMs: 1 };
      },
    },
    speak: { speak() {}, setEnabled() {}, cancel() {} },
    counterPanel: { start() {} },
    ui,
    matchClass: match,
    search: () => Object.assign(Promise.resolve({}), { cancel() {} }),
    document: doc,
    eventTarget,
    cameraConfig: { eventTarget },
    micConfig: { eventTarget },
    // Timers never fire in these tests; keep them from holding the process.
    setTimeout: () => ({ unref() {} }),
    clearTimeout() {},
  });
  return { app, doc };
}

afterEach(() => ui._reset());

// ─── Walk through every reachable state ─────────────────────────────────────

describe('safety text in every app state (AC-FV-6, AC-FV-7)', () => {
  it('loading: visible while boot is running', async () => {
    let seen = false;
    await makeApp({ onBoot: (doc) => { assertSafetyVisible(doc, 'loading'); seen = true; } });
    assert.ok(seen);
  });

  it('ready: visible after boot', async () => {
    const { app, doc } = await makeApp();
    assert.equal(app.state.phase, 'ready');
    assertSafetyVisible(doc, 'ready');
  });

  it('listening: visible while the microphone waits', async () => {
    const { app, doc } = await makeApp();
    doc.getElementById('find-btn').click();
    await settle();
    assert.equal(app.state.phase, 'listening');
    assertSafetyVisible(doc, 'listening');
  });

  it('confirming: visible while waiting for yes/no', async () => {
    const { app, doc } = await makeApp({
      hearScript: ['cap'],
      match: () => ({ cls: 'cup', score: 0.6, alternatives: [], ambiguous: true }),
    });
    doc.getElementById('find-btn').click();
    await settle();
    assert.equal(app.state.phase, 'confirming');
    assertSafetyVisible(doc, 'confirming');
  });

  it('searching: visible while the search loop runs', async () => {
    const { app, doc } = await makeApp({
      hearScript: ['find my cup'],
      match: () => ({ cls: 'cup', score: 1, alternatives: [], ambiguous: false }),
    });
    doc.getElementById('find-btn').click();
    await settle();
    assert.equal(app.state.phase, 'searching');
    assertSafetyVisible(doc, 'searching');
  });

  it('error: visible with the message shown (camera-denied, no-camera, model-failed)', async () => {
    for (const code of ['camera-denied', 'no-camera', 'model-failed']) {
      const { doc } = await makeApp({ cameraError: { code } });
      doc.getElementById('find-btn').click();
      await settle();
      assert.notEqual(doc.getElementById('result-region').textContent, '', code);
      assertSafetyVisible(doc, `error ${code}`);
      ui._reset();
    }
  });

  it('nothing found and cancel paths: visible', async () => {
    const { app, doc } = await makeApp({ hearScript: ['stop'] });
    doc.getElementById('find-btn').click();
    await settle();
    assert.equal(app.state.phase, 'ready');
    assertSafetyVisible(doc, 'cancelled');

    const unknown = await makeApp({ hearScript: ['zzz'], match: () => null });
    unknown.doc.getElementById('find-btn').click();
    await settle();
    assertSafetyVisible(unknown.doc, 'I do not know that one');
  });
});

// ─── P-FV-5 analogue ─────────────────────────────────────────────────────────

describe('safety text is always in document.body (property)', () => {
  const updateArb = fc.record({
    phase: fc.option(
      fc.constantFrom('loading', 'ready', 'listening', 'confirming', 'searching', 'error'),
      { nil: undefined },
    ),
    mode: fc.option(fc.constantFrom('basic', 'detail'), { nil: undefined }),
    result: fc.option(fc.string(), { nil: undefined }),
    error: fc.option(fc.string(), { nil: undefined }),
  });

  it('arbitrary applyUpdate sequences never remove, hide or rewrite it', () => {
    fc.assert(fc.property(fc.array(updateArb, { maxLength: 40 }), (steps) => {
      const doc = makeDoc();
      ui._setDocument(doc);
      for (const step of steps) {
        ui.applyUpdate(step);
        assertSafetyVisible(doc, JSON.stringify(step));
      }
      ui._reset();
    }), { numRuns: 200 });
  });
});
