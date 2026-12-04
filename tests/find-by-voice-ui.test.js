/**
 * tests/find-by-voice-ui.test.js
 *
 * Task 4 — apps/find-by-voice/ui.js and counter-panel.js.
 * DOM, sessionStorage and timers are purpose-built fakes (no jsdom).
 * → REQ-FV-3, REQ-FV-11, REQ-FV-12, REQ-FV-34, AC-FV-30, AC-FV-31, AC-FV-33
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import {
  applyUpdate,
  bindFindButton,
  bindSpeakToggle,
  readSpeakToggleState,
  writeSpeakToggleState,
  setSpeakToggleChecked,
  _setDocument,
  _setSessionStorage,
  _reset,
} from '../apps/find-by-voice/ui.js';
import {
  start as panelStart,
  stop as panelStop,
  _setDocument as panelSetDocument,
  _setGetTotals,
  _setTimers,
} from '../apps/find-by-voice/counter-panel.js';

// ─── Fakes ───────────────────────────────────────────────────────────────────

class FakeEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.key = init.key ?? '';
    this.defaultPrevented = false;
  }
  preventDefault() { this.defaultPrevented = true; }
}

class FakeElement {
  constructor(tag, id = null) {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.children = [];
    this.textContent = '';
    this.checked = false;
    this.focusCount = 0;
    this._attrs = new Map();
    this._listeners = new Map();
  }
  setAttribute(n, v) { this._attrs.set(n, String(v)); }
  getAttribute(n) { return this._attrs.has(n) ? this._attrs.get(n) : null; }
  removeAttribute(n) { this._attrs.delete(n); }
  hasAttribute(n) { return this._attrs.has(n); }
  focus() { this.focusCount += 1; }
  appendChild(c) { this.children.push(c); return c; }
  removeChild(c) {
    const i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    return c;
  }
  get firstChild() { return this.children[0] ?? null; }
  addEventListener(t, cb) {
    if (!this._listeners.has(t)) this._listeners.set(t, []);
    this._listeners.get(t).push(cb);
  }
  dispatch(ev) {
    for (const cb of this._listeners.get(ev.type) ?? []) cb(ev);
    return ev;
  }
  click() { this.dispatch(new FakeEvent('click')); }
  keyDown(key) { return this.dispatch(new FakeEvent('keydown', { key })); }
  change() { this.dispatch(new FakeEvent('change')); }
}

class FakeDocument {
  constructor() { this._byId = new Map(); }
  add(el) { this._byId.set(el.id, el); return el; }
  getElementById(id) { return this._byId.get(id) ?? null; }
  createElement(tag) { return new FakeElement(tag); }
}

function makeDoc() {
  const d = new FakeDocument();
  d.add(new FakeElement('button', 'find-btn'));
  d.add(new FakeElement('p', 'result-region'));
  d.add(new FakeElement('p', 'mode-badge'));
  d.add(new FakeElement('input', 'speak-toggle'));
  d.add(new FakeElement('span', 'counter-label'));
  d.add(new FakeElement('dl', 'counter-origins'));
  const safety = d.add(new FakeElement('p', 'safety-text'));
  safety.textContent =
    'Not a mobility aid. Do not use it to identify medication or cross streets.';
  return d;
}

function makeStore() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}

const PHASES = ['loading', 'ready', 'listening', 'confirming', 'searching', 'error'];

let doc;
beforeEach(() => {
  doc = makeDoc();
  _setDocument(doc);
  _setSessionStorage(makeStore());
});
afterEach(() => {
  _reset();
  panelStop();
});

// ─── applyUpdate ─────────────────────────────────────────────────────────────

describe('applyUpdate phases', () => {
  it('searching disables Find and sets aria-busy="true"', () => {
    applyUpdate({ phase: 'searching' });
    const btn = doc.getElementById('find-btn');
    assert.equal(btn.hasAttribute('disabled'), true);
    assert.equal(btn.getAttribute('aria-busy'), 'true');
  });

  it('ready re-enables Find, clears aria-busy and focuses it', () => {
    applyUpdate({ phase: 'searching' });
    applyUpdate({ phase: 'ready' });
    const btn = doc.getElementById('find-btn');
    assert.equal(btn.hasAttribute('disabled'), false);
    assert.equal(btn.getAttribute('aria-busy'), 'false');
    assert.equal(btn.focusCount, 1);
  });

  it('error leaves Find enabled, not busy and focused (retry possible)', () => {
    applyUpdate({ phase: 'listening' });
    applyUpdate({ phase: 'error', error: 'Camera access was denied.' });
    const btn = doc.getElementById('find-btn');
    assert.equal(btn.hasAttribute('disabled'), false);
    assert.equal(btn.getAttribute('aria-busy'), 'false');
    assert.equal(btn.focusCount, 1);
    assert.equal(doc.getElementById('result-region').textContent, 'Camera access was denied.');
  });

  it('listening and loading are busy; confirming is disabled but not busy', () => {
    const btn = doc.getElementById('find-btn');
    applyUpdate({ phase: 'loading' });
    assert.equal(btn.getAttribute('aria-busy'), 'true');
    applyUpdate({ phase: 'listening' });
    assert.equal(btn.getAttribute('aria-busy'), 'true');
    applyUpdate({ phase: 'confirming' });
    assert.equal(btn.hasAttribute('disabled'), true);
    assert.equal(btn.getAttribute('aria-busy'), 'false');
  });

  it('writes result and error text to the live region', () => {
    applyUpdate({ result: 'Cup, to your left.' });
    assert.equal(doc.getElementById('result-region').textContent, 'Cup, to your left.');
    applyUpdate({ error: 'Nope' });
    assert.equal(doc.getElementById('result-region').textContent, 'Nope');
  });

  it('never leaves Find enabled while aria-busy is true, and never touches the safety text', () => {
    const safety = doc.getElementById('safety-text').textContent;
    fc.assert(fc.property(fc.array(fc.constantFrom(...PHASES), { minLength: 1, maxLength: 20 }), (seq) => {
      const btn = doc.getElementById('find-btn');
      for (const phase of seq) {
        applyUpdate({ phase, result: 'x' });
        if (btn.getAttribute('aria-busy') === 'true') {
          assert.equal(btn.hasAttribute('disabled'), true);
        }
      }
      assert.equal(doc.getElementById('safety-text').textContent, safety);
    }));
  });

  it('does not throw when elements are missing', () => {
    _setDocument(new FakeDocument());
    assert.doesNotThrow(() => applyUpdate({ phase: 'ready', result: 'x', mode: 'basic' }));
  });
});

// ─── Speak toggle persistence ────────────────────────────────────────────────

describe('speak toggle state', () => {
  it('returns true when no key is set', () => {
    assert.equal(readSpeakToggleState(), true);
  });

  it('write(false) then read returns false; write(true) restores true', () => {
    writeSpeakToggleState(false);
    assert.equal(readSpeakToggleState(), false);
    writeSpeakToggleState(true);
    assert.equal(readSpeakToggleState(), true);
  });

  it('returns true when storage throws', () => {
    _setSessionStorage({
      getItem() { throw new Error('blocked'); },
      setItem() { throw new Error('blocked'); },
    });
    assert.equal(readSpeakToggleState(), true);
    assert.doesNotThrow(() => writeSpeakToggleState(false));
  });

  it('toggle change persists and calls the handler', () => {
    const seen = [];
    bindSpeakToggle((v) => seen.push(v));
    const toggle = doc.getElementById('speak-toggle');
    toggle.checked = false;
    toggle.change();
    assert.deepEqual(seen, [false]);
    assert.equal(readSpeakToggleState(), false);
  });

  it('setSpeakToggleChecked syncs the checkbox', () => {
    setSpeakToggleChecked(false);
    assert.equal(doc.getElementById('speak-toggle').checked, false);
  });
});

// ─── Find button binding ─────────────────────────────────────────────────────

describe('bindFindButton', () => {
  it('Enter and Space each fire once (the follow-up click is absorbed)', () => {
    let n = 0;
    bindFindButton(() => { n += 1; });
    const btn = doc.getElementById('find-btn');
    const ev = btn.keyDown('Enter');
    assert.equal(ev.defaultPrevented, true);
    btn.click();
    assert.equal(n, 1);
    btn.keyDown(' ');
    assert.equal(n, 2);
  });

  it('other keys do nothing; a pointer click fires once', () => {
    let n = 0;
    bindFindButton(() => { n += 1; });
    const btn = doc.getElementById('find-btn');
    btn.keyDown('a');
    assert.equal(n, 0);
    btn.click();
    assert.equal(n, 1);
  });
});

// ─── Counter panel ───────────────────────────────────────────────────────────

describe('counter panel', () => {
  function setup(getTotals) {
    panelSetDocument(doc);
    _setGetTotals(getTotals);
    const ticks = [];
    _setTimers((fn) => { ticks.push(fn); return 1; }, () => {});
    return ticks;
  }

  it('shows "Since load: 0 requests" at zero', () => {
    setup(() => ({ requestCount: 0, totalBytes: 0, byOrigin: {} }));
    panelStart();
    assert.equal(doc.getElementById('counter-label').textContent, 'Since load: 0 requests');
    assert.equal(doc.getElementById('counter-origins').children.length, 0);
  });

  it('polls on each tick and lists origins when requests exist', () => {
    let totals = { requestCount: 0, totalBytes: 0, byOrigin: {} };
    const ticks = setup(() => totals);
    panelStart();
    totals = { requestCount: 2, totalBytes: 500, byOrigin: { 'huggingface.co': 500 } };
    ticks[0]();
    assert.equal(doc.getElementById('counter-label').textContent, 'Since load: 2 requests, 500 bytes');
    assert.equal(doc.getElementById('counter-origins').children.length, 2);
  });

  it('displayed count equals getTotals().requestCount for any N (property)', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 5000 }), (n) => {
      setup(() => ({ requestCount: n, totalBytes: 0, byOrigin: {} }));
      panelStart();
      assert.match(doc.getElementById('counter-label').textContent, new RegExp(`^Since load: ${n} requests`));
      panelStop();
    }));
  });

  it('start is idempotent: one interval only', () => {
    const ticks = setup(() => ({ requestCount: 0 }));
    panelStart();
    panelStart();
    assert.equal(ticks.length, 1);
  });
});
