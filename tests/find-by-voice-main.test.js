/**
 * Tests for apps/find-by-voice/main.js (task 6).
 * Node only: hand-written DOM fake, kit stubs, fake timers, no browser.
 * The browser part (real camera, microphone, voice, screen readers) is a
 * team step in the browser check, see tasks.md task 6.
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import {
  createApp,
  isCancelWord,
  parseYesNo,
  MESSAGES,
  ERROR_MESSAGES,
} from '../apps/find-by-voice/main.js';
import * as ui from '../apps/find-by-voice/ui.js';
import { search as realSearch } from '../apps/find-by-voice/search-loop.js';
import { createDeferredRegistration } from '../kit/offline/register.js';

// ─── Fakes ──────────────────────────────────────────────────────────────────

class FakeEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.key = init.key ?? '';
    this.defaultPrevented = false;
  }
  preventDefault() { this.defaultPrevented = true; }
}

class FakeElement {
  constructor(id) {
    this.id = id;
    this.textContent = '';
    this.checked = false;
    this.focused = false;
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
  dispatch(ev) { for (const cb of this._listeners.get(ev.type) ?? []) cb(ev); }
  focus() { this.focused = true; }
  blur() { this.focused = false; }
  keyDown(key) { this.dispatch(new FakeEvent('keydown', { key })); }
  click() { this.dispatch(new FakeEvent('click')); }
  change() { this.dispatch(new FakeEvent('change')); }
}

class FakeDocument {
  constructor() {
    this.els = new Map(
      ['find-btn', 'result-region', 'mode-badge', 'speak-toggle'].map(
        (id) => [id, new FakeElement(id)],
      ),
    );
    this._listeners = new Map();
  }
  getElementById(id) { return this.els.get(id) ?? null; }
  addEventListener(t, cb) {
    if (!this._listeners.has(t)) this._listeners.set(t, []);
    this._listeners.get(t).push(cb);
  }
  key(key) {
    for (const cb of this._listeners.get('keydown') ?? []) cb(new FakeEvent('keydown', { key }));
  }
}

class FakeStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
}

const flush = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 5; i += 1) await flush(); }

/** Hear stub: each listenOnce() takes the next scripted answer. */
function makeHear(script = []) {
  const h = {
    calls: 0,
    script: [...script],
    async listenOnce() {
      h.calls += 1;
      const next = h.script.shift();
      if (next === undefined) return new Promise(() => {}); // hangs until stop
      if (next instanceof Error) throw next;
      return { text: next, startMs: 0, endMs: 1 };
    },
  };
  return h;
}

function rig(opts = {}) {
  const doc = new FakeDocument();
  const store = new FakeStorage();
  if (opts.speakStored === false) store.setItem('speakEnabled', 'false');
  ui._setDocument(doc);
  ui._setSessionStorage(store);

  const eventTarget = new EventTarget();
  const timers = [];
  const spoken = [];
  const log = { camInit: 0, camStart: 0, camStop: 0, micInit: 0, micStop: 0, searches: [] };

  const camera = {
    async init() {
      log.camInit += 1;
      if (opts.cameraError) throw opts.cameraError;
      if (opts.onCameraInit) await opts.onCameraInit(eventTarget);
    },
    start() { log.camStart += 1; },
    stop() { log.camStop += 1; },
  };
  const mic = {
    async init() {
      log.micInit += 1;
      if (opts.micError) throw opts.micError;
    },
    stop() { log.micStop += 1; return Promise.resolve(); },
  };
  const hear = opts.hear ?? makeHear(opts.script ?? []);
  const speak = {
    speak(t) { spoken.push(t); },
    setEnabled() {},
    cancel() {},
  };
  const search = opts.realSearch
    ? (cfg) => realSearch({
        ...cfg,
        setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
        clearTimeout: (t) => { if (t) t.cleared = true; },
      })
    : (cfg) => {
        const handle = Promise.resolve({ outcome: 'pending' });
        handle.cancel = () => { handle.cancelled = true; };
        handle.cfg = cfg;
        log.searches.push(handle);
        return handle;
      };

  const deps = {
    boot: async () => ({ capabilities: { gpuReady: false } }),
    camera,
    mic,
    hear,
    speak,
    counterPanel: { start() {} },
    ui,
    search,
    document: doc,
    eventTarget,
    cameraConfig: { eventTarget },
    micConfig: { eventTarget },
    setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.cleared = true; },
    ...(opts.deps ?? {}),
  };
  if (opts.match) deps.matchClass = opts.match;

  const fireTimers = () => {
    const due = timers.filter((t) => !t.cleared && !t.fired);
    for (const t of due) { t.fired = true; t.fn(); }
  };

  return {
    doc, eventTarget, timers, spoken, log, hear, deps, fireTimers,
    find: doc.getElementById('find-btn'),
    region: doc.getElementById('result-region'),
    toggle: doc.getElementById('speak-toggle'),
    create: () => createApp(deps),
  };
}

function assertEnabledFocused(r) {
  assert.equal(r.find.hasAttribute('disabled'), false, 'Find enabled');
  assert.equal(r.find.getAttribute('aria-busy'), 'false', 'not aria-busy');
  assert.equal(r.find.focused, true, 'Find focused');
}

afterEach(() => ui._reset());

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('boot', () => {
  it('ends ready: Find enabled, focused, camera and microphone not opened', async () => {
    const r = rig();
    const app = await r.create();
    assert.equal(app.state.phase, 'ready');
    assertEnabledFocused(r);
    assert.equal(r.log.camInit, 0);
    assert.equal(r.log.micInit, 0);
  });
});

describe('Enter / Space', () => {
  it('Enter on ready fires exactly one listen cycle', async () => {
    const r = rig();
    const app = await r.create();
    r.find.keyDown('Enter');
    r.find.keyDown('Enter'); // second press while listening is ignored
    await settle();
    assert.equal(app.cycles(), 1);
    assert.equal(r.hear.calls, 1);
    assert.equal(app.state.phase, 'listening');
    assert.equal(r.find.hasAttribute('disabled'), true);
    assert.equal(r.find.getAttribute('aria-busy'), 'true');
    assert.deepEqual(r.spoken, [MESSAGES.prompt]);
  });

  it('Space fires one cycle; the click that follows is absorbed', async () => {
    const r = rig();
    const app = await r.create();
    r.find.keyDown(' ');
    r.find.click();
    await settle();
    assert.equal(app.cycles(), 1);
  });
});

describe('Speak toggle', () => {
  it('off: speak() is not called but the aria-live region is updated', async () => {
    const r = rig({ speakStored: false, script: ['I do not know'] , match: () => null });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.spoken.length, 0);
    assert.equal(r.region.textContent, MESSAGES.unknown);
  });

  it('on again after off: next message is spoken', async () => {
    const r = rig({ speakStored: false, script: ['x'], match: () => null });
    const app = await r.create();
    r.toggle.checked = true;
    r.toggle.change();
    assert.equal(app.state.speakEnabled, true);
    r.find.keyDown('Enter');
    await settle();
    assert.ok(r.spoken.includes(MESSAGES.unknown));
  });
});

describe('errors', () => {
  it('camera denied: aria-live text, speak once; same handler again adds nothing', async () => {
    const r = rig({ cameraError: { code: 'camera-denied', message: ERROR_MESSAGES['camera-denied'] } });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.region.textContent, ERROR_MESSAGES['camera-denied']);
    assert.equal(r.spoken.length, 1);
    app.handleError({ code: 'camera-denied' });
    assert.equal(r.spoken.length, 1);
    assertEnabledFocused(r);
  });

  it('microphone denied has its own message', async () => {
    const r = rig({ micError: { code: 'mic-denied', message: ERROR_MESSAGES['mic-denied'] } });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.region.textContent, ERROR_MESSAGES['mic-denied']);
    assert.notEqual(ERROR_MESSAGES['mic-denied'], ERROR_MESSAGES['camera-denied']);
    assert.equal(r.spoken.length, 1);
    assert.ok(r.log.camStop >= 1, 'camera released after the failure');
  });

  it('a retry press after an error may announce again', async () => {
    const r = rig({ cameraError: { code: 'no-camera', message: ERROR_MESSAGES['no-camera'] } });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.spoken.length, 2);
  });

  it('property: N calls of the error handler give exactly one speak()', async () => {
    const codes = Object.keys(ERROR_MESSAGES);
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...codes),
        fc.integer({ min: 1, max: 12 }),
        async (code, n) => {
          const r = rig();
          const app = await r.create();
          for (let i = 0; i < n; i += 1) app.handleError({ code });
          assert.equal(r.spoken.length, 1);
          ui._reset();
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe('matching', () => {
  it('no match: "I do not know that one." spoken and shown, ready again', async () => {
    const r = rig({ script: ['blah'], match: () => null });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.region.textContent, MESSAGES.unknown);
    assert.ok(r.spoken.includes(MESSAGES.unknown));
    assertEnabledFocused(r);
  });

  it('too long: its own message, not "I do not know that one."', async () => {
    const r = rig({ script: ['x'], match: () => ({ tooLong: true }) });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.region.textContent, MESSAGES.tooLong);
  });

  it('a spoken "stop" in the listening phase cancels, no error', async () => {
    const r = rig({ script: ['Stop.'] });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(app.state.phase, 'ready');
    assert.equal(app.state.lastError, null);
    assert.equal(r.log.searches.length, 0);
    assertEnabledFocused(r);
  });

  it('"find my cup" starts the search for the raw label', async () => {
    const r = rig({ script: ['find my cup'] });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(app.state.phase, 'searching');
    assert.equal(r.log.searches[0].cfg.targetClass, 'cup');
    assert.equal(r.log.camStart, 1);
  });
});

describe('ambiguous match', () => {
  const ambiguous = () => ({ cls: 'cup', score: 0.6, alternatives: [], ambiguous: true });

  it('voice yes: asks once, then the search starts', async () => {
    const r = rig({ script: ['cap', 'yes'], match: ambiguous });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.spoken.filter((s) => s === 'Did you mean cup?').length, 1);
    assert.equal(app.state.phase, 'searching');
    assert.equal(r.log.searches.length, 1);
  });

  it('voice no: back to ready, no search', async () => {
    const r = rig({ script: ['cap', 'nope'], match: ambiguous });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(app.state.phase, 'ready');
    assert.equal(r.log.searches.length, 0);
    assertEnabledFocused(r);
  });

  it('key Y while the microphone waits starts the search', async () => {
    const r = rig({ script: ['cap'], match: ambiguous });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(app.state.phase, 'confirming');
    r.doc.key('y');
    await settle();
    assert.equal(app.state.phase, 'searching');
  });

  it('key N returns to ready', async () => {
    const r = rig({ script: ['cap'], match: ambiguous });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    r.doc.key('N');
    await settle();
    assert.equal(app.state.phase, 'ready');
    assert.equal(r.log.searches.length, 0);
  });
});

describe('searching', () => {
  it('direction message uses the spoken name, not the raw label', async () => {
    const r = rig({ script: ['plant'], match: () => ({ cls: 'pottedplant', score: 1, alternatives: [], ambiguous: false }) });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    r.log.searches[0].cfg.onFound({ side: 'left', box: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, first: true });
    assert.equal(r.region.textContent, 'Potted plant, to your left.');
    assert.equal(r.spoken.at(-1), 'Potted plant, to your left.');
    assert.ok(!r.spoken.some((s) => s.includes('pottedplant')));
  });

  it('a large box adds the size note to the page but not to the speech', async () => {
    const r = rig({ script: ['cup'], match: () => ({ cls: 'tvmonitor', score: 1, alternatives: [], ambiguous: false }) });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    r.log.searches[0].cfg.onFound({ side: 'center', box: { x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, first: true });
    assert.ok(r.region.textContent.startsWith('TV, in front of you, close.'));
    assert.ok(r.region.textContent.includes('not that a distance has been measured'));
    assert.equal(r.spoken.at(-1), 'TV, in front of you, close.');
  });

  it('timeout: says nothing was found, Find enabled and focused, camera released', async () => {
    const r = rig({ script: ['cup'] });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    r.find.blur();
    r.log.searches[0].cfg.onTimeout('I could not see it yet. Try turning slowly.');
    assert.equal(app.state.phase, 'ready');
    assert.equal(r.region.textContent, 'I could not see it yet. Try turning slowly.');
    assert.ok(r.spoken.includes('I could not see it yet. Try turning slowly.'));
    assertEnabledFocused(r);
    assert.ok(r.log.camStop >= 1);
  });

  it('Escape cancels the search without an error', async () => {
    const r = rig({ script: ['cup'] });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    r.find.blur();
    r.doc.key('Escape');
    assert.equal(app.state.phase, 'ready');
    assert.equal(app.state.lastError, null);
    assert.equal(r.log.searches[0].cancelled, true);
    assertEnabledFocused(r);
  });

  it('Escape while listening returns to ready; the late transcript is ignored', async () => {
    const r = rig();
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(app.state.phase, 'listening');
    r.doc.key('Escape');
    assert.equal(app.state.phase, 'ready');
    assertEnabledFocused(r);
    assert.equal(r.log.searches.length, 0);
  });

  it('voice "stop" while searching cancels like Escape', async () => {
    const r = rig({ script: ['cup', 'stop'] });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(app.state.phase, 'searching');
    r.fireTimers(); // pause before the cancel listener's microphone turn
    await settle();
    assert.equal(app.state.phase, 'ready');
    assert.equal(r.log.searches[0].cancelled, true);
    assert.equal(app.state.lastError, null);
  });

  it('"Still looking." is said every 10 s while nothing is found', async () => {
    const r = rig({ script: ['cup'] });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    const tick = r.timers.find((t) => t.ms === 10000 && !t.cleared);
    assert.ok(tick, 'a 10 s status timer is running');
    tick.fn();
    assert.equal(r.region.textContent, MESSAGES.stillLooking);
    assert.ok(r.spoken.includes(MESSAGES.stillLooking));
  });

  it('see:error is announced once and ends the cycle ready', async () => {
    const r = rig({ script: ['cup'], realSearch: true });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    const fire = () => r.eventTarget.dispatchEvent(
      new CustomEvent('see:error', { detail: { code: 'frames-failing' } }),
    );
    fire();
    fire();
    assert.equal(app.state.phase, 'ready');
    assert.equal(r.region.textContent, MESSAGES.framesFailing);
    assert.equal(r.spoken.filter((s) => s === MESSAGES.framesFailing).length, 1);
    assertEnabledFocused(r);
  });

  it('real search loop: a matching result is announced with side', async () => {
    const r = rig({ script: ['cup'], realSearch: true });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    r.eventTarget.dispatchEvent(new CustomEvent('see:result', {
      detail: { detections: [{ label: 'cup', score: 0.9, side: 'right', box: { x: 0.6, y: 0.4, w: 0.3, h: 0.3 } }] },
    }));
    assert.equal(r.region.textContent, 'Cup, to your right.');
  });
});

describe('model download messages', () => {
  it('says it is loading, repeats every 10 s, and the first press still works', async () => {
    let release;
    const r = rig({
      script: ['x'],
      match: () => null,
      onCameraInit: (target) => new Promise((resolve) => {
        target.dispatchEvent(new CustomEvent('see:model-loading'));
        release = resolve;
      }),
    });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.region.textContent, MESSAGES.modelLoading);
    assert.ok(r.spoken.includes(MESSAGES.modelLoading));
    const tick = r.timers.find((t) => t.ms === 10000 && !t.cleared);
    assert.ok(tick);
    tick.fired = true; // a real timer is spent once it fires; the rig only sets this in fireTimers()
    tick.fn();
    assert.equal(r.region.textContent, MESSAGES.stillLoading);
    release();
    await settle();
    assert.equal(app.state.phase, 'ready');
    assert.equal(r.region.textContent, MESSAGES.unknown);
    assert.ok(r.timers.filter((t) => t.ms === 10000).every((t) => t.cleared || t.fired));
  });
});

describe('voice words', () => {
  it('isCancelWord: single stop/cancel/quit only', () => {
    assert.equal(isCancelWord('Stop.'), true);
    assert.equal(isCancelWord('cancel'), true);
    assert.equal(isCancelWord('quit please'), true);
    assert.equal(isCancelWord('stop sign'), false);
    assert.equal(isCancelWord('find my cup'), false);
    assert.equal(isCancelWord(''), false);
  });

  it('parseYesNo', () => {
    assert.equal(parseYesNo('Yeah'), 'yes');
    assert.equal(parseYesNo('nope'), 'no');
    assert.equal(parseYesNo('maybe'), null);
  });
});

// ─── F12: first frame after the first model load; deferred worker ───────────

/** Fake timers for the idle delay of the offline registration. */
function makeIdleTimer() {
  const t = {
    delays: [],
    cbs: [],
    cleared: new Set(),
    setTimeout(cb, ms) { t.delays.push(ms); t.cbs.push(cb); return t.cbs.length; },
    clearTimeout(id) { t.cleared.add(id); },
    pending() { return t.cbs.filter((_, i) => !t.cleared.has(i + 1)).length; },
    fire() {
      const i = t.cbs.findLastIndex((_, k) => !t.cleared.has(k + 1));
      assert.ok(i >= 0, 'an idle timer is pending');
      t.cleared.add(i + 1);
      t.cbs[i]();
    },
  };
  return t;
}

function makeOffline(registerImpl) {
  const idle = makeIdleTimer();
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

/** Next 10 s status timer that has not run or been cleared yet. */
function pendingTick(r) {
  return r.timers.find((t) => t.ms === 10000 && !t.cleared && !t.fired);
}

function runTick(r) {
  const tick = pendingTick(r);
  assert.ok(tick, 'a 10 s status timer is pending');
  tick.fired = true;
  tick.fn();
}

const announceLoading = async (target) => {
  target.dispatchEvent(new CustomEvent('see:model-loading'));
};

describe('first search after the first model load (F12)', () => {
  it('says "Still loading." every 10 s until the first frame, then "Still looking."', async () => {
    const r = rig({ script: ['cup'], onCameraInit: announceLoading });
    await r.create();
    r.find.keyDown('Enter');
    await settle();

    runTick(r);
    assert.equal(r.region.textContent, MESSAGES.stillLoading);
    runTick(r);
    assert.equal(r.region.textContent, MESSAGES.stillLoading);
    assert.deepEqual(
      r.spoken.filter((s) => s === MESSAGES.stillLoading).length,
      2,
    );

    r.eventTarget.dispatchEvent(new CustomEvent('see:result', { detail: { detections: [] } }));
    runTick(r);
    assert.equal(r.region.textContent, MESSAGES.stillLooking);
  });

  it('a later search, after a frame was read, says "Still looking." from the start', async () => {
    const r = rig({ script: ['cup', 'cup'], onCameraInit: announceLoading });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    r.eventTarget.dispatchEvent(new CustomEvent('see:result', { detail: { detections: [] } }));
    r.log.searches[0].cfg.onTimeout('I could not see it yet. Try turning slowly.');

    r.find.keyDown('Enter'); // camera was released: init runs again, the model is already loaded
    await settle();
    assert.equal(r.log.searches.length, 2);
    runTick(r);
    assert.equal(r.region.textContent, MESSAGES.stillLooking);
  });

  it('without a model download the ticker stays "Still looking."', async () => {
    const r = rig({ script: ['cup'] });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    runTick(r);
    assert.equal(r.region.textContent, MESSAGES.stillLooking);
  });

  it('the search timeout is not shortened: the first search still gets the 60 s of search-loop.js', async () => {
    const r = rig({ script: ['cup'], onCameraInit: announceLoading, realSearch: true });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    const searchTimer = r.timers.find((t) => t.ms === 60000);
    assert.ok(searchTimer, 'search timeout is 60 s, more than the 30 s of Haunted Mirror');
  });
});

describe('deferred offline registration (F12)', () => {
  it('no registration before the first finished cycle; registered after it, once', async () => {
    const { offline, registered } = makeOffline();
    const r = rig({ script: ['blah', 'blah'], match: () => null, deps: { offline } });
    await r.create();
    offline.arm(); // what the bootstrap does after createApp()

    r.find.keyDown('Enter');
    await settle();
    // endCycle("I do not know that one.") is the end of the first cycle.
    assert.deepEqual(registered, ['register']);

    r.find.keyDown('Enter');
    await settle();
    assert.deepEqual(registered, ['register'], 'still once');
  });

  it('while a cycle runs, nothing is registered and the idle timer is stopped', async () => {
    const { offline, idle, registered } = makeOffline();
    const r = rig({ script: ['cup'], deps: { offline } });
    await r.create();
    offline.arm();
    assert.equal(idle.pending(), 1);

    r.find.keyDown('Enter');
    await settle(); // searching: no result yet
    assert.equal(idle.pending(), 0, 'idle timer held during the cycle');
    assert.deepEqual(registered, []);
  });

  it('the first find registers the worker', async () => {
    const { offline, registered } = makeOffline();
    const r = rig({ script: ['cup'], deps: { offline } });
    await r.create();
    offline.arm();
    r.find.keyDown('Enter');
    await settle();
    assert.deepEqual(registered, []);
    r.log.searches[0].cfg.onFound({ side: 'left', box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, first: true });
    assert.deepEqual(registered, ['register']);
  });

  it('a stop is not a result: no registration, the idle timer runs again', async () => {
    const { offline, idle, registered } = makeOffline();
    const r = rig({ script: ['cup'], deps: { offline } });
    await r.create();
    offline.arm();
    r.find.keyDown('Enter');
    await settle();
    r.doc.key('Escape');
    assert.deepEqual(registered, []);
    assert.equal(idle.pending(), 1);
    idle.fire();
    assert.deepEqual(registered, ['register']);
  });

  it('a failed cycle does not register; the idle timer runs again', async () => {
    const { offline, idle, registered } = makeOffline();
    const r = rig({
      cameraError: { code: 'camera-denied', message: ERROR_MESSAGES['camera-denied'] },
      deps: { offline },
    });
    await r.create();
    offline.arm();
    r.find.keyDown('Enter');
    await settle();
    assert.deepEqual(registered, []);
    assert.equal(idle.pending(), 1);
  });

  it('no cycle at all: registered after the idle delay', async () => {
    const { offline, idle, registered } = makeOffline();
    const r = rig({ deps: { offline } });
    await r.create();
    offline.arm();
    assert.deepEqual(idle.delays, [30000]);
    idle.fire();
    assert.deepEqual(registered, ['register']);
  });

  it('a registration that fails does not change the cycle', async (t) => {
    t.mock.method(console, 'warn', () => {});
    const { offline, registered } = makeOffline(() => { throw new Error('SecurityError'); });
    const r = rig({ script: ['blah'], match: () => null, deps: { offline } });
    const app = await r.create();
    offline.arm();
    r.find.keyDown('Enter');
    await settle();
    assert.deepEqual(registered, ['register']);
    assert.equal(r.region.textContent, MESSAGES.unknown);
    assert.equal(app.state.phase, 'ready');
    assertEnabledFocused(r);
  });
});
