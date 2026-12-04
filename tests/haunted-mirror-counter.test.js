/**
 * tests/haunted-mirror-counter.test.js
 *
 * Task 4 — apps/haunted-mirror/counter-panel.js: polls kit/net getTotals()
 * every second and renders the zero state, the non-zero state and the
 * per-origin breakdown.
 *
 * The DOM, the timer functions and getTotals() are purpose-built fakes
 * (no jsdom). → REQ-HM-24, REQ-HM-25, REQ-HM-26, AC-HM-25, AC-HM-26, AC-HM-27
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  start,
  stop,
  _isRunning,
  _setDocument,
  _setGetTotals,
  _setTimers,
} from '../apps/haunted-mirror/counter-panel.js';

// ─── Purpose-built DOM fake ───────────────────────────────────────────────────

class FakeElement {
  constructor(tag, id = null) {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.children = [];
    this.textContent = '';
    this._attrs = new Map();
  }
  setAttribute(name, value) { this._attrs.set(name, String(value)); }
  getAttribute(name) { return this._attrs.has(name) ? this._attrs.get(name) : null; }
  hasAttribute(name) { return this._attrs.has(name); }
  get hidden() { return this._attrs.has('hidden'); }
  set hidden(v) { if (v) this._attrs.set('hidden', ''); else this._attrs.delete('hidden'); }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    return child;
  }
  get firstChild() {
    return this.children.length > 0 ? this.children[0] : null;
  }
}

class FakeDocument {
  constructor() {
    this._byId = new Map();
    this._counter = 0;
  }
  add(el) { this._byId.set(el.id, el); return el; }
  getElementById(id) { return this._byId.get(id) ?? null; }
  createElement(tag) { return new FakeElement(tag); }
}

function makeDoc() {
  const doc = new FakeDocument();
  doc.add(new FakeElement('span', 'counter-label'));
  doc.add(new FakeElement('dl', 'counter-origins'));
  return doc;
}

// ─── Timer fake: records the poll callback for manual ticking ────────────────

function makeTimers() {
  const state = {
    intervalFn: null,
    intervalMs: null,
    cleared: [],
    /** Simulate one second passing. */
    tick() {
      if (state.intervalFn) state.intervalFn();
    },
  };
  return {
    state,
    setInterval(fn, ms) {
      state.intervalFn = fn;
      state.intervalMs = ms;
      return 1;
    },
    clearInterval(id) {
      state.cleared.push(id);
      state.intervalFn = null;
    },
  };
}

// ─── getTotals fake, switchable between snapshots ────────────────────────────

function makeNet(initial) {
  const net = {
    totals: initial,
    getTotals() { return net.totals; },
  };
  return net;
}

// ─── Fixture wiring ──────────────────────────────────────────────────────────

let doc;
let timers;

beforeEach(() => {
  doc = makeDoc();
  timers = makeTimers();
  _setDocument(doc);
  _setTimers(timers.setInterval, timers.clearInterval);
});

afterEach(() => {
  stop();
});

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('counter-panel — zero state (AC-HM-25)', () => {
  it('start() with requestCount 0 sets the label to "Since load: 0 requests"', () => {
    const net = makeNet({
      requestCount: 0,
      totalBytes: 0,
      byOrigin: {},
      violations: 0,
    });
    _setGetTotals(net.getTotals);
    start();
    assert.equal(doc.getElementById('counter-label').textContent, 'Since load: 0 requests');
  });

  it('renders the zero state immediately, before the first tick', () => {
    const net = makeNet({
      requestCount: 0,
      totalBytes: 0,
      byOrigin: {},
      violations: 0,
    });
    _setGetTotals(net.getTotals);
    start();
    // No tick simulated: the immediate render must have produced the label.
    assert.ok(doc.getElementById('counter-label').textContent.includes('0 requests'));
    assert.equal(timers.state.intervalMs, 1000, 'poll interval is 1 s (REQ-HM-25)');
  });

  it('renders no origin rows when there are no requests', () => {
    const net = makeNet({
      requestCount: 0,
      totalBytes: 0,
      byOrigin: {},
      violations: 0,
    });
    _setGetTotals(net.getTotals);
    start();
    assert.equal(doc.getElementById('counter-origins').children.length, 0);
  });
});

describe('counter-panel — non-zero state (AC-HM-26)', () => {
  it('after a model fetch the label shows the new count, not "0 requests"', () => {
    const net = makeNet({
      requestCount: 0,
      totalBytes: 0,
      byOrigin: {},
      violations: 0,
    });
    _setGetTotals(net.getTotals);
    start();

    net.totals = {
      requestCount: 2,
      totalBytes: 4096,
      byOrigin: { 'https://huggingface.co': 4096 },
      violations: 0,
    };
    timers.state.tick(); // one second of polling

    const label = doc.getElementById('counter-label').textContent;
    assert.ok(!label.includes('0 requests'), `label must not show "0 requests": ${label}`);
    assert.ok(label.includes('2 requests'), `label shows the request count: ${label}`);
    assert.ok(label.includes('4096'), `label shows total bytes: ${label}`);
  });

  it('the origin breakdown reflects byOrigin', () => {
    const net = makeNet({
      requestCount: 0,
      totalBytes: 0,
      byOrigin: {},
      violations: 0,
    });
    _setGetTotals(net.getTotals);
    start();

    net.totals = {
      requestCount: 2,
      totalBytes: 6000,
      byOrigin: {
        'https://huggingface.co': 4000,
        'https://cdn-lfs.huggingface.co': 2000,
      },
      violations: 0,
    };
    timers.state.tick();

    const children = doc.getElementById('counter-origins').children;
    const dtTexts = children.filter((c) => c.tagName === 'DT').map((c) => c.textContent);
    const ddTexts = children.filter((c) => c.tagName === 'DD').map((c) => c.textContent);
    assert.equal(dtTexts.length, 2);
    assert.ok(dtTexts.includes('https://huggingface.co'));
    assert.ok(dtTexts.includes('https://cdn-lfs.huggingface.co'));
    assert.ok(ddTexts.includes('4000 bytes'));
    assert.ok(ddTexts.includes('2000 bytes'));
  });

  it('updates within one tick when the counter changes (REQ-HM-25/AC-HM-26)', () => {
    const net = makeNet({
      requestCount: 1,
      totalBytes: 10,
      byOrigin: { 'https://huggingface.co': 10 },
      violations: 0,
    });
    _setGetTotals(net.getTotals);
    start();
    net.totals = {
      requestCount: 3,
      totalBytes: 30,
      byOrigin: { 'https://huggingface.co': 30 },
      violations: 0,
    };
    timers.state.tick();
    assert.ok(doc.getElementById('counter-label').textContent.includes('3 requests'));
  });
});

describe('counter-panel — start/stop lifecycle', () => {
  it('start() is idempotent: a second start does not add a poll loop', () => {
    _setGetTotals(makeNet({
      requestCount: 0, totalBytes: 0, byOrigin: {}, violations: 0,
    }).getTotals);
    start();
    const firstFn = timers.state.intervalFn;
    start();
    assert.equal(timers.state.intervalFn, firstFn);
    assert.equal(_isRunning(), true);
  });

  it('stop() clears the interval', () => {
    _setGetTotals(makeNet({
      requestCount: 0, totalBytes: 0, byOrigin: {}, violations: 0,
    }).getTotals);
    start();
    stop();
    assert.equal(_isRunning(), false);
    assert.equal(timers.state.cleared.length, 1);
    // After stop, no further ticks update the label.
    assert.equal(timers.state.intervalFn, null);
  });

  it('the panel is present in the DOM at all times (AC-HM-27, REQ-HM-26)', () => {
    _setGetTotals(makeNet({
      requestCount: 0, totalBytes: 0, byOrigin: {}, violations: 0,
    }).getTotals);
    const label = doc.getElementById('counter-label');
    const origins = doc.getElementById('counter-origins');
    start();
    assert.equal(label.hidden, false);
    assert.equal(origins.hidden, false);
    timers.state.tick();
    assert.equal(label.hidden, false);
  });
});
