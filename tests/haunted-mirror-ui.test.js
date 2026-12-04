/**
 * tests/haunted-mirror-ui.test.js
 *
 * Task 2 — apps/haunted-mirror/ui.js: applyUpdate phases, bindings,
 * and Speak toggle sessionStorage persistence.
 *
 * The DOM and sessionStorage are purpose-built fakes (no jsdom).
 * → REQ-HM-3, REQ-HM-12, REQ-HM-13, REQ-HM-16, AC-HM-10, AC-HM-16
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  applyUpdate,
  bindDescribeButton,
  bindSpeakToggle,
  bindDetailButton,
  readSpeakToggleState,
  writeSpeakToggleState,
  _setDocument,
  _setSessionStorage,
  _reset,
} from '../apps/haunted-mirror/ui.js';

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
  /** Simulate a pointer click. */
  click() { this.dispatchEvent(new FakeEvent('click')); }
  /** Simulate a key press on the element. */
  keyDown(key) { this.dispatchEvent(new FakeEvent('keydown', { key })); }
  /** Simulate a toggle change. */
  change() { this.dispatchEvent(new FakeEvent('change')); }
}

class FakeDocument {
  constructor(elements) {
    this.body = new FakeElement('body', null);
    this._byId = new Map(elements.map((e) => [e.id, e]));
  }
  getElementById(id) { return this._byId.get(id) ?? null; }
}

/** Build a document matching apps/haunted-mirror/index.html ids. */
function makeDoc() {
  return new FakeDocument([
    new FakeElement('button', 'describe-btn'),
    new FakeElement('button', 'detail-btn'),
    new FakeElement('p', 'detail-progress'),
    new FakeElement('p', 'mode-badge'),
    new FakeElement('p', 'result-region'),
    new FakeElement('input', 'speak-toggle'),
  ]);
}

// ─── Purpose-built sessionStorage fake ────────────────────────────────────────

class FakeStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}

// ─── Fixture wiring ──────────────────────────────────────────────────────────

let doc;
let storage;

beforeEach(() => {
  doc = makeDoc();
  storage = new FakeStorage();
  _setDocument(doc);
  _setSessionStorage(storage);
});

afterEach(() => {
  _reset();
});

// ─── applyUpdate: phases ─────────────────────────────────────────────────────

describe('ui.applyUpdate — phases (AC-HM-10)', () => {
  it("phase 'describing' disables the Describe button and sets aria-busy=true", () => {
    applyUpdate({ phase: 'describing' });
    const btn = doc.getElementById('describe-btn');
    assert.equal(btn.disabled, true, 'disabled attribute present');
    assert.equal(btn.getAttribute('aria-busy'), 'true');
  });

  it("phase 'ready' clears both disabled and aria-busy", () => {
    applyUpdate({ phase: 'describing' });
    applyUpdate({ phase: 'ready' });
    const btn = doc.getElementById('describe-btn');
    assert.equal(btn.disabled, false);
    assert.equal(btn.getAttribute('aria-busy'), 'false');
  });

  it("phase 'loading' disables the button and sets aria-busy=true", () => {
    applyUpdate({ phase: 'loading' });
    const btn = doc.getElementById('describe-btn');
    assert.equal(btn.disabled, true);
    assert.equal(btn.getAttribute('aria-busy'), 'true');
  });

  it("phase 'error' keeps the button disabled (REQ-HM-27) and clears aria-busy", () => {
    applyUpdate({ phase: 'error' });
    const btn = doc.getElementById('describe-btn');
    assert.equal(btn.disabled, true, 'Describe stays disabled after a fatal error');
    assert.equal(btn.getAttribute('aria-busy'), 'false');
  });

  it('never leaves the button enabled while aria-busy is true (P-HM-3)', () => {
    for (const phase of ['loading', 'ready', 'describing', 'error', 'ready', 'describing']) {
      applyUpdate({ phase });
      const btn = doc.getElementById('describe-btn');
      assert.ok(
        !(btn.getAttribute('aria-busy') === 'true' && btn.disabled === false),
        `phase ${phase}: enabled while aria-busy`,
      );
    }
  });
});

// ─── applyUpdate: result, error, mode ────────────────────────────────────────

describe('ui.applyUpdate — result, error, mode', () => {
  it('writes the result into the aria-live region', () => {
    applyUpdate({ result: 'A cup to your left and a chair in front of you.' });
    assert.equal(
      doc.getElementById('result-region').textContent,
      'A cup to your left and a chair in front of you.',
    );
  });

  it('writes the error message into the aria-live region', () => {
    applyUpdate({ error: 'No camera was found on this device.' });
    assert.equal(
      doc.getElementById('result-region').textContent,
      'No camera was found on this device.',
    );
  });

  it("sets the badge text for mode 'basic'", () => {
    applyUpdate({ mode: 'basic' });
    assert.equal(
      doc.getElementById('mode-badge').textContent,
      'Basic mode: names 80 common objects and their side.',
    );
  });

  it("sets the badge text for mode 'detail'", () => {
    applyUpdate({ mode: 'detail' });
    assert.equal(doc.getElementById('mode-badge').textContent, 'Detail mode (WebGPU)');
  });
});

// ─── bindDescribeButton ──────────────────────────────────────────────────────

describe('ui.bindDescribeButton', () => {
  it('Enter while focused fires exactly one describe cycle and prevents default', () => {
    let calls = 0;
    bindDescribeButton(() => { calls += 1; });
    const btn = doc.getElementById('describe-btn');
    const ev = new FakeEvent('keydown', { key: 'Enter' });
    btn.dispatchEvent(ev);
    assert.equal(calls, 1);
    assert.equal(ev.defaultPrevented, true, 'synthetic click must be suppressed');
    // A browser-emitted click right after the keydown must not double-fire.
    btn.click();
    assert.equal(calls, 1);
  });

  it('Space while focused fires exactly one describe cycle', () => {
    let calls = 0;
    bindDescribeButton(() => { calls += 1; });
    const btn = doc.getElementById('describe-btn');
    btn.keyDown(' ');
    assert.equal(calls, 1);
    btn.click(); // synthetic click from Space keyup
    assert.equal(calls, 1);
  });

  it('a plain pointer click fires exactly one describe cycle', () => {
    let calls = 0;
    bindDescribeButton(() => { calls += 1; });
    doc.getElementById('describe-btn').click();
    assert.equal(calls, 1);
  });

  it('repeated keyboard activations each fire exactly once', () => {
    let calls = 0;
    bindDescribeButton(() => { calls += 1; });
    const btn = doc.getElementById('describe-btn');
    btn.keyDown('Enter');
    btn.click(); // synthetic, absorbed
    btn.keyDown(' ');
    btn.click(); // synthetic, absorbed
    btn.click(); // real click
    assert.equal(calls, 3, '2 keys + 1 real click');
  });

  it('other keys do not fire a describe cycle', () => {
    let calls = 0;
    bindDescribeButton(() => { calls += 1; });
    doc.getElementById('describe-btn').keyDown('Tab');
    doc.getElementById('describe-btn').keyDown('a');
    assert.equal(calls, 0);
  });
});

// ─── Speak toggle persistence (REQ-HM-16, AC-HM-16) ─────────────────────────

describe('ui — Speak toggle persistence', () => {
  it('readSpeakToggleState returns true when no key is present', () => {
    assert.equal(readSpeakToggleState(), true);
  });

  it('writeSpeakToggleState(false) followed by readSpeakToggleState returns false', () => {
    writeSpeakToggleState(false);
    assert.equal(readSpeakToggleState(), false);
  });

  it('writeSpeakToggleState(true) restores the default on state', () => {
    writeSpeakToggleState(false);
    writeSpeakToggleState(true);
    assert.equal(readSpeakToggleState(), true);
  });

  it('a missing or broken sessionStorage still reads as on', () => {
    _setSessionStorage(null);
    assert.equal(readSpeakToggleState(), true);
  });
});

describe('ui.bindSpeakToggle', () => {
  it('reports and persists the new value on change', () => {
    const seen = [];
    bindSpeakToggle((enabled) => seen.push(enabled));
    const toggle = doc.getElementById('speak-toggle');
    toggle.checked = false;
    toggle.change();
    assert.deepEqual(seen, [false]);
    assert.equal(storage.getItem('speakEnabled'), 'false');
    assert.equal(readSpeakToggleState(), false);

    toggle.checked = true;
    toggle.change();
    assert.deepEqual(seen, [false, true]);
    assert.equal(readSpeakToggleState(), true);
  });
});

// ─── bindDetailButton ───────────────────────────────────────────────────────

describe('ui.bindDetailButton', () => {
  it('a click on the Detail button calls the handler once', () => {
    let calls = 0;
    bindDetailButton(() => { calls += 1; });
    doc.getElementById('detail-btn').click();
    assert.equal(calls, 1);
  });

  it('is a no-op when the Detail button is absent from the DOM (REQ-HM-23)', () => {
    const sparse = new FakeDocument([
      new FakeElement('button', 'describe-btn'),
    ]);
    _setDocument(sparse);
    let calls = 0;
    assert.doesNotThrow(() => bindDetailButton(() => { calls += 1; }));
    assert.equal(calls, 0);
  });
});

describe('Speak toggle with blocked storage', () => {
  afterEach(() => { _reset(); });

  it('read and write do not throw when sessionStorage throws', () => {
    const blocked = {
      getItem() { throw new Error('SecurityError'); },
      setItem() { throw new Error('QuotaExceededError'); },
    };
    _setSessionStorage(blocked);
    assert.equal(readSpeakToggleState(), true, 'default on');
    assert.doesNotThrow(() => writeSpeakToggleState(false));
  });
});
