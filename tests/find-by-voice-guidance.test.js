/**
 * Tests for apps/find-by-voice/guidance.js, guidance-player.js and the
 * guiding-sound wiring in main.js (task 8).
 * Node only: pure functions with fast-check, purpose-built Web Audio and DOM
 * fakes. Hearing the sound and the pan direction through headphones is a
 * team step in the browser check (see tasks.md task 8).
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { paramsFor } from '../apps/find-by-voice/guidance.js';
import * as guidanceModule from '../apps/find-by-voice/guidance.js';
import {
  GuidancePlayer,
  TICK_HZ,
  FINAL_HZ,
} from '../apps/find-by-voice/guidance-player.js';
import { createApp, MESSAGES } from '../apps/find-by-voice/main.js';
import * as ui from '../apps/find-by-voice/ui.js';
import { toSide } from '../kit/see/side.js';

const boxAt = (cx, w = 0.1, h = 0.1) => ({ x: cx - w / 2, y: 0.2, w, h });
const centreOf = (b) => b.x + b.w / 2;

// ─── paramsFor (pure) ───────────────────────────────────────────────────────

describe('guidance.js exports', () => {
  it('exports only the pure paramsFor', () => {
    assert.deepEqual(Object.keys(guidanceModule), ['paramsFor']);
  });
});

describe('paramsFor', () => {
  it('rear camera: pan sign matches the side (P-FV-7)', () => {
    assert.ok(paramsFor(boxAt(0.15), 'environment').pan < 0);
    assert.ok(paramsFor(boxAt(0.85), 'environment').pan > 0);
    assert.ok(Math.abs(paramsFor(boxAt(0.5), 'environment').pan) < 1e-9);
  });

  it('front camera: pan mirrors (P-FV-7)', () => {
    assert.ok(paramsFor(boxAt(0.15), 'user').pan > 0);
    assert.ok(paramsFor(boxAt(0.85), 'user').pan < 0);
    assert.ok(Math.abs(paramsFor(boxAt(0.5), 'user').pan) < 1e-9);
  });

  it('null box returns null (P-FV-9)', () => {
    assert.equal(paramsFor(null, false), null);
    assert.equal(paramsFor(undefined, 'user'), null);
  });

  it('an unusable box returns null', () => {
    assert.equal(paramsFor({ x: NaN, y: 0, w: 0.1, h: 0.1 }, null), null);
    assert.equal(paramsFor({ x: 0.1 }, null), null);
  });

  it('centred and large: centred is true', () => {
    const p = paramsFor({ x: 0.3, y: 0.2, w: 0.4, h: 0.7 }, 'environment');
    assert.equal(p.centred, true);
  });

  it('centred but small, or large but off-centre: centred is false', () => {
    assert.equal(paramsFor(boxAt(0.5, 0.2, 0.2), null).centred, false);
    assert.equal(paramsFor({ x: 0.0, y: 0.1, w: 0.5, h: 0.8 }, null).centred, false);
  });

  it('property P-FV-7: pan sign matches toSide for both cameras', () => {
    fc.assert(fc.property(
      fc.double({ min: 0.05, max: 0.95, noNaN: true }),
      fc.boolean(),
      (cx, front) => {
        const box = boxAt(cx);
        const side = toSide(centreOf(box), front);
        const { pan } = paramsFor(box, front ? 'user' : 'environment');
        assert.ok(pan >= -1 && pan <= 1);
        if (side === 'left') assert.ok(pan < 0, `${cx} ${pan}`);
        else if (side === 'right') assert.ok(pan > 0, `${cx} ${pan}`);
        else assert.ok(Math.abs(pan) <= 1 / 3 + 1e-9, // middle third
          `${cx} ${pan}`);
      },
    ), { numRuns: 300 });
  });

  it('property P-FV-8: the beat interval does not grow as the box gets more central and larger', () => {
    const interval = (d, area) =>
      paramsFor({ x: 0.5 + d / 2 - area / 2, y: 0, w: area, h: 1 }, null).beatIntervalMs;
    const unit = fc.double({ min: 0, max: 1, noNaN: true });
    fc.assert(fc.property(unit, unit, unit, unit, (d1, d2, a1, a2) => {
      const [nearD, farD] = d1 <= d2 ? [d1, d2] : [d2, d1];
      const [bigA, smallA] = a1 >= a2 ? [a1, a2] : [a2, a1];
      const better = interval(nearD, bigA);
      const worse = interval(farD, smallA);
      assert.ok(better <= worse + 1e-9, `${better} <= ${worse}`);
      assert.ok(better >= 150 && worse <= 1000);
    }), { numRuns: 300 });
  });

  it('beat interval ends: centred and large is fastest, edge and tiny is slowest', () => {
    const fast = paramsFor({ x: 0.25, y: 0, w: 0.5, h: 1 }, null).beatIntervalMs;
    const slow = paramsFor({ x: 1, y: 0, w: 0, h: 0 }, null).beatIntervalMs;
    assert.ok(Math.abs(fast - 150) < 1e-9, String(fast));
    assert.ok(Math.abs(slow - 1000) < 1e-9, String(slow));
  });

  it('property P-FV-9: only a box gives parameters, and the same box gives the same result', () => {
    fc.assert(fc.property(
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.double({ min: 0, max: 1, noNaN: true }),
      (cx, w) => {
        const box = { x: cx - w / 2, y: 0, w, h: 0.5 };
        assert.deepEqual(paramsFor(box, 'user'), paramsFor({ ...box }, 'user'));
        assert.equal(paramsFor(null, 'user'), null);
      },
    ));
  });
});

// ─── paramsFor: when the target counts as centred (REQ-FV-63, P-FV-10) ──────

describe('paramsFor: centred thresholds (REQ-FV-63, AC-FV-74)', () => {
  const centred = (box, facing = 'environment') => paramsFor(box, facing).centred;

  it('box centre: 0.59 and 0.41 are centred, 0.61 and 0.39 are not (area 0.08)', () => {
    assert.equal(centred(boxAt(0.59, 0.2, 0.4)), true);
    assert.equal(centred(boxAt(0.41, 0.2, 0.4)), true);
    assert.equal(centred(boxAt(0.61, 0.2, 0.4)), false);
    assert.equal(centred(boxAt(0.39, 0.2, 0.4)), false);
  });

  it('box area: 0.0601 is centred, 0.0599 is not, exactly 0.06 is centred (centre 0.5)', () => {
    assert.equal(centred(boxAt(0.5, 0.2, 0.3005)), true);
    assert.equal(centred(boxAt(0.5, 0.2, 0.2995)), false);
    assert.equal(0.25 * 0.24, 0.06, 'the box area is exactly 0.06');
    assert.equal(centred(boxAt(0.5, 0.25, 0.24)), true);
  });

  it('a cup-sized box (area about 0.08) near the centre is centred; the old thresholds said no', () => {
    const cup = boxAt(0.52, 0.22, 0.4);
    assert.ok(Math.abs(cup.w * cup.h - 0.088) < 1e-9);
    assert.equal(centred(cup), true);
    assert.equal(centred(cup, 'user'), true, 'the front camera does not change it');
  });

  it('a box that was centred under the old thresholds is still centred', () => {
    assert.equal(centred({ x: 0.3, y: 0.2, w: 0.4, h: 0.7 }), true);
    assert.equal(centred(boxAt(0.5, 0.5, 1)), true);
  });

  it('a small box (area 0.04, a cup at 60 cm) and an off-centre large box are not centred', () => {
    assert.equal(centred(boxAt(0.5, 0.2, 0.2)), false);
    assert.equal(centred({ x: 0, y: 0.1, w: 0.3, h: 0.8 }), false);
  });

  it('the beat interval is the same as before the change (old formula: size scale 0.25)', () => {
    const old = (box) => {
      const cx = box.x + box.w / 2;
      const d = Math.abs(cx - 0.5) * 2;
      const size = Math.min(1, box.w * box.h / 0.25);
      const closeness = 0.6 * (1 - d) + 0.4 * size;
      return Math.min(1000, Math.max(150, 1000 - 850 * closeness));
    };
    const unit = fc.double({ min: 0, max: 1, noNaN: true });
    fc.assert(fc.property(unit, unit, unit, unit, (u, v, w, h) => {
      const box = { x: u * (1 - w), y: v * (1 - h), w, h };
      assert.ok(Math.abs(paramsFor(box, null).beatIntervalMs - old(box)) < 1e-9);
    }), { numRuns: 300 });
    // Between the old and the new area threshold the beat is not yet at its fastest.
    const mid = paramsFor(boxAt(0.5, 0.2, 0.4), null); // area 0.08, centre 0.5
    assert.ok(mid.beatIntervalMs > 150 && mid.centred === true);
  });

  it('property P-FV-10: centred exactly when distanceFromCentre < 0.2 and area >= 0.06', () => {
    const unit = fc.double({ min: 0, max: 1, noNaN: true });
    // Random values, and values on and next to both boundaries.
    const centre = fc.oneof(unit, fc.constantFrom(0.4, 0.6, 0.5, 0.3999, 0.4001, 0.5999, 0.6001, 0.41, 0.59));
    const width = fc.oneof(unit, fc.constantFrom(0.25, 0.2, 0.3, 0.1, 1, 0));
    const height = fc.oneof(unit, fc.constantFrom(0.24, 0.3, 0.2, 0.6, 1, 0));
    fc.assert(fc.property(
      centre, width, height, unit, fc.constantFrom('user', 'environment', null),
      (cx, w, h, v, facing) => {
        const x = Math.min(Math.max(cx - w / 2, 0), 1 - w); // inside the frame
        const box = { x, y: v * (1 - h), w, h };
        const boxCx = box.x + box.w / 2;
        const distanceFromCentre = Math.abs(boxCx - 0.5) * 2;
        const area = box.w * box.h;
        assert.equal(
          paramsFor(box, facing).centred,
          distanceFromCentre < 0.2 && area >= 0.06,
          JSON.stringify({ box, distanceFromCentre, area }),
        );
      },
    ), { numRuns: 1000 });
  });
});

// ─── GuidancePlayer ─────────────────────────────────────────────────────────

function makeAudio() {
  const log = { tones: [], pans: [], closed: 0, vibrations: [], timers: [] };
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    setTargetAtTime(v) { log.pans.push(v); },
  });
  const ctx = {
    currentTime: 0,
    destination: {},
    resume: () => Promise.resolve(),
    close() { log.closed += 1; return Promise.resolve(); },
    createStereoPanner: () => ({ pan: param(), connect() {} }),
    createGain: () => ({ gain: param(), connect() {} }),
    createOscillator() {
      const osc = { frequency: { value: 0 }, connect() {}, start() {}, stop() {} };
      log.tones.push(osc);
      return osc;
    },
  };
  const player = new GuidancePlayer({
    createContext: () => ctx,
    vibrate: (ms) => log.vibrations.push(ms),
    setTimeout: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      log.timers.push(t);
      return t;
    },
    clearTimeout: (t) => { if (t) t.cleared = true; },
  });
  const pending = () => log.timers.filter((t) => !t.cleared && !t.fired);
  const fire = () => {
    const t = pending().at(-1);
    t.fired = true;
    t.fn();
  };
  return { player, log, pending, fire };
}

const FAR_LEFT = { pan: -0.6, beatIntervalMs: 800, centred: false };
const CENTRED = { pan: 0, beatIntervalMs: 150, centred: true };

describe('GuidancePlayer', () => {
  it('first update ticks at once, pans, and schedules the next tick at the beat interval', () => {
    const a = makeAudio();
    assert.equal(a.player.update(FAR_LEFT), false);
    assert.equal(a.log.tones.length, 1);
    assert.equal(a.log.tones[0].frequency.value, TICK_HZ);
    assert.deepEqual(a.log.pans, [-0.6]);
    assert.equal(a.pending().length, 1);
    assert.equal(a.pending()[0].ms, 800);
  });

  it('each timer fire ticks again; a new interval applies to the next schedule', () => {
    const a = makeAudio();
    a.player.update(FAR_LEFT);
    a.player.update({ ...FAR_LEFT, beatIntervalMs: 300, pan: -0.2 });
    assert.equal(a.log.tones.length, 1, 'update does not tick again');
    a.fire();
    assert.equal(a.log.tones.length, 2);
    assert.equal(a.pending().at(-1).ms, 300);
    assert.deepEqual(a.log.pans, [-0.6, -0.2]);
  });

  it('update(null) and stop() silence it: no tick after, no timer left', () => {
    const a = makeAudio();
    a.player.update(FAR_LEFT);
    a.player.update(null);
    assert.equal(a.pending().length, 0);
    assert.equal(a.player.playing, false);
    assert.equal(a.log.tones.length, 1);

    a.player.update(FAR_LEFT);
    a.player.stop();
    assert.equal(a.pending().length, 0);
  });

  it('centred: one final tone at 880 Hz, ticks stop, vibration once, reported once', () => {
    const a = makeAudio();
    a.player.update(FAR_LEFT);
    assert.equal(a.player.update(CENTRED), true);
    assert.equal(a.log.tones.at(-1).frequency.value, FINAL_HZ);
    assert.equal(a.pending().length, 0);
    const tones = a.log.tones.length;
    assert.equal(a.player.update(CENTRED), false);
    assert.equal(a.log.tones.length, tones);
    assert.deepEqual(a.log.vibrations, [200]);
  });

  it('after stop() a new sighting may play the final tone again', () => {
    const a = makeAudio();
    assert.equal(a.player.update(CENTRED), true);
    a.player.stop();
    assert.equal(a.player.update(CENTRED), true);
  });

  it('leaving the centre resumes the ticks', () => {
    const a = makeAudio();
    a.player.update(CENTRED);
    a.player.update(FAR_LEFT);
    assert.equal(a.pending().length, 1);
  });

  it('no AudioContext: update does nothing and does not throw', () => {
    const p = new GuidancePlayer({ createContext: () => null });
    assert.equal(p.update(FAR_LEFT), false);
    assert.equal(p.update(CENTRED), false);
    p.stop();
    p.close();
  });

  it('a vibrate that throws is ignored', () => {
    const p = new GuidancePlayer({
      createContext: () => ({
        currentTime: 0,
        destination: {},
        createStereoPanner: () => ({ pan: { setTargetAtTime() {} }, connect() {} }),
        createGain: () => ({ gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} }),
        createOscillator: () => ({ frequency: {}, connect() {}, start() {}, stop() {} }),
      }),
      vibrate() { throw new Error('unsupported'); },
    });
    assert.equal(p.update(CENTRED), true);
  });

  it('close() stops and closes the context', () => {
    const a = makeAudio();
    a.player.update(FAR_LEFT);
    a.player.close();
    assert.equal(a.log.closed, 1);
    assert.equal(a.pending().length, 0);
  });
});

// ─── main.js wiring ─────────────────────────────────────────────────────────

class FakeEvent {
  constructor(type, init = {}) { this.type = type; this.key = init.key ?? ''; }
  preventDefault() {}
}

class FakeElement {
  constructor(id) {
    this.id = id;
    this.textContent = '';
    this.checked = true;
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
  focus() {}
  keyDown(key) { for (const cb of this._listeners.get('keydown') ?? []) cb(new FakeEvent('keydown', { key })); }
  change() { for (const cb of this._listeners.get('change') ?? []) cb(new FakeEvent('change')); }
}

class FakeDocument {
  constructor() {
    this.els = new Map(
      ['find-btn', 'result-region', 'mode-badge', 'speak-toggle', 'guidance-toggle']
        .map((id) => [id, new FakeElement(id)]),
    );
    this._listeners = new Map();
  }
  getElementById(id) { return this.els.get(id) ?? null; }
  addEventListener(t, cb) {
    if (!this._listeners.has(t)) this._listeners.set(t, []);
    this._listeners.get(t).push(cb);
  }
  key(key) { for (const cb of this._listeners.get('keydown') ?? []) cb(new FakeEvent('keydown', { key })); }
}

const flush = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 5; i += 1) await flush(); }

async function guidedRig({ facingMode = 'environment', speakOff = false, playerResult = false } = {}) {
  const doc = new FakeDocument();
  ui._setDocument(doc);
  ui._setSessionStorage({
    getItem: (k) => (k === 'speakEnabled' && speakOff ? 'false' : null),
    setItem() {},
  });
  const eventTarget = new EventTarget();
  const spoken = [];
  let clock = 0;
  let script = ['find my cup'];
  const player = {
    updates: [],
    stops: 0,
    update(p) { this.updates.push(p); return playerResult; },
    stop() { this.stops += 1; },
  };
  const app = await createApp({
    boot: async () => ({ capabilities: { gpuReady: false } }),
    camera: { async init() {}, start() {}, stop() {}, facesUser: () => facingMode === 'user' },
    mic: { async init() {}, stop() { return Promise.resolve(); } },
    hear: {
      async listenOnce() {
        const next = script.shift();
        if (next === undefined) return new Promise(() => {});
        return { text: next, startMs: 0, endMs: 1 };
      },
    },
    speak: { speak(t) { spoken.push(t); }, setEnabled() {}, cancel() {} },
    counterPanel: { start() {} },
    ui,
    matchClass: () => ({ cls: 'cup', score: 1, alternatives: [], ambiguous: false }),
    search: () => Object.assign(Promise.resolve({}), { cancel() {} }),
    document: doc,
    eventTarget,
    cameraConfig: { eventTarget },
    micConfig: { eventTarget },
    guidancePlayer: player,
    now: () => clock,
    setTimeout: () => ({ unref() {} }),
    clearTimeout() {},
  });
  doc.getElementById('find-btn').keyDown('Enter');
  await settle();
  assert.equal(app.state.phase, 'searching');
  const see = (detections) => eventTarget.dispatchEvent(
    new CustomEvent('see:result', { detail: { detections } }),
  );
  const cup = (x, w = 0.2) => ({ label: 'cup', score: 0.9, box: { x, y: 0.2, w, h: 0.3 }, side: 'left' });
  return {
    app, doc, player, spoken, see, cup,
    region: doc.getElementById('result-region'),
    advance: (ms) => { clock += ms; },
  };
}

afterEach(() => ui._reset());

describe('guiding sound in main.js', () => {
  it('the target in view updates the player with pan from the box (rear camera)', async () => {
    const r = await guidedRig();
    r.see([r.cup(0.1)]);
    assert.equal(r.player.updates.length, 1);
    assert.ok(r.player.updates[0].pan < 0);
  });

  it('the front camera mirrors the pan', async () => {
    const r = await guidedRig({ facingMode: 'user' });
    r.see([r.cup(0.1)]);
    assert.ok(r.player.updates[0].pan > 0);
  });

  it('other labels are ignored', async () => {
    const r = await guidedRig();
    r.see([{ label: 'chair', score: 0.9, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, side: 'left' }]);
    assert.equal(r.player.updates.length, 0);
  });

  it('when the player reports the final tone, "Right in front of you." is shown and spoken', async () => {
    const r = await guidedRig({ playerResult: true });
    r.see([r.cup(0.3, 0.4)]);
    assert.equal(r.region.textContent, MESSAGES.centred);
    assert.equal(MESSAGES.centred, 'Right in front of you.');
    assert.equal(r.spoken.at(-1), 'Right in front of you.');
  });

  it('silence after the grace period without the target, not before', async () => {
    const r = await guidedRig();
    r.see([r.cup(0.1)]);
    r.advance(500);
    r.see([]);
    assert.equal(r.player.stops, 0);
    r.advance(600);
    r.see([]);
    assert.equal(r.player.stops, 1);
  });

  it('Guiding sound off: no update, the player is silenced', async () => {
    const r = await guidedRig();
    const toggle = r.doc.getElementById('guidance-toggle');
    toggle.checked = false;
    toggle.change();
    assert.equal(r.app.state.guidanceEnabled, false);
    assert.equal(r.player.stops, 1);
    r.see([r.cup(0.1)]);
    assert.equal(r.player.updates.length, 0);
  });

  it('Speak results off: no guiding sound either', async () => {
    const r = await guidedRig({ speakOff: true });
    r.see([r.cup(0.1)]);
    assert.equal(r.player.updates.length, 0);
  });

  it('turning Speak results off during the search silences the player', async () => {
    const r = await guidedRig();
    const toggle = r.doc.getElementById('speak-toggle');
    toggle.checked = false;
    toggle.change();
    assert.equal(r.player.stops, 1);
    r.see([r.cup(0.1)]);
    assert.equal(r.player.updates.length, 0);
  });

  it('Escape ends the search: the player is silenced and later frames are ignored', async () => {
    const r = await guidedRig();
    r.see([r.cup(0.1)]);
    r.doc.key('Escape');
    assert.ok(r.player.stops >= 1);
    r.see([r.cup(0.1)]);
    assert.equal(r.player.updates.length, 1);
  });
});
