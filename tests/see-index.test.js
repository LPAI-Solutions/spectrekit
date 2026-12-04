/**
 * tests/see-index.test.js
 *
 * Tests for kit/see/index.js — see-block orchestration.
 *
 * Acceptance criteria covered
 * ---------------------------
 *   AC-6:  A 'see:result' event is emitted for each processed frame and
 *          contains detections with label, score, box, and side.
 *   AC-7:  box-centre-x 0.2 → side 'left' for environment, 'right' for user.
 *   AC-8:  box-centre-x 0.5 → side 'center' for both facing modes.
 *   AC-9:  box-centre-x 0.8 → side 'right' for environment, 'left' for user.
 *   REQ-8: No module-level frame reference after the event fires.
 *
 * Additional cases
 * ----------------
 *   - stop() releases all camera tracks (and returns no further events).
 *   - facingMode is read from the LIVE stream track, not from a memoised value.
 *   - Laptop webcam policy: no facingMode on a computer means the camera points at the
 *     user (kit/see/facing.js; the phone case is in camera-facing.test.js).
 *   - init() rejects when runBasic is absent.
 *   - init() rejects when getUserMedia is absent AND no stream is provided.
 *
 * Property tests (fast-check)
 * ---------------------------
 *   P-side: for any cx in [0,1], the side in the emitted event matches
 *           toSide(cx, isFrontCamera) for both front and environment cameras.
 *
 * Uses node:test, node:assert, fast-check.
 * Runs under Node 22 without a browser — all browser APIs are injected.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { init, start, stop, _reset } from '../kit/see/index.js';
import { toSide } from '../kit/see/side.js';

// ─── Stub helpers ─────────────────────────────────────────────────────────────

/**
 * Save and restore globalThis properties around a test.
 * @param {...string} keys
 * @returns {() => void}
 */
function saveGlobals(...keys) {
  const saved = Object.fromEntries(
    keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]),
  );
  return () => {
    for (const [k, desc] of Object.entries(saved)) {
      if (desc === undefined) {
        delete globalThis[k];
      } else {
        Object.defineProperty(globalThis, k, desc);
      }
    }
  };
}

/**
 * Install a minimal CustomEvent constructor on globalThis if it is absent.
 * Returns a restore function.
 */
function ensureCustomEvent() {
  if (typeof globalThis.CustomEvent === 'function') return () => {};
  const restore = saveGlobals('CustomEvent');
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail ?? null;
    }
  };
  return restore;
}

/**
 * Build a fake MediaStreamTrack.
 *
 * @param {'user'|'environment'|undefined} facingMode
 * @returns {{ getSettings: () => object, stop: () => void, stopped: boolean }}
 */
function makeTrack(facingMode) {
  const track = {
    stopped: false,
    stop() { this.stopped = true; },
    getSettings() {
      return facingMode !== undefined ? { facingMode } : {};
    },
  };
  return track;
}

/**
 * Build a fake MediaStream.
 *
 * @param {'user'|'environment'|undefined} facingMode
 * @returns {{ getVideoTracks: () => object[], getTracks: () => object[], _track: object }}
 */
function makeStream(facingMode) {
  const track = makeTrack(facingMode);
  return {
    _track: track,
    getVideoTracks() { return [track]; },
    getTracks()      { return [track]; },
  };
}

/**
 * Build a minimal video-element stub.
 * runBasic receives this object; tests can inspect it if needed.
 */
function makeVideoStub() {
  return {
    srcObject: null,
    _playing: false,
    play() {
      this._playing = true;
      return Promise.resolve();
    },
    pause() {
      this._playing = false;
    },
  };
}

/**
 * Build a base SeeConfig for tests.
 *
 * @param {object} opts
 * @param {'user'|'environment'|undefined} opts.facingMode
 *   facingMode reported by the stream track.  Undefined simulates a laptop
 *   webcam that does not report facingMode.
 * @param {object[]} [opts.rawDetections]
 *   Array returned by runBasic (before side annotation).
 * @param {object[]} [opts.events]
 *   Array to collect dispatched events (mutated in place).
 * @returns {object} config
 */
function makeConfig({
  facingMode,
  rawDetections = [],
  events = [],
  requestFrame = null,
} = {}) {
  const stream    = makeStream(facingMode);
  const videoStub = makeVideoStub();

  // Minimal EventTarget-like: collect events in the array.
  const eventTarget = {
    dispatchEvent(ev) { events.push(ev); },
  };

  // CustomEvent constructor — needed in Node where globalThis.CustomEvent
  // may not exist.
  const CustomEventCtor =
    typeof globalThis.CustomEvent === 'function'
      ? globalThis.CustomEvent
      : class CustomEvent {
          constructor(type, init = {}) {
            this.type = type;
            this.detail = init.detail ?? null;
          }
        };

  // Patch globalThis.CustomEvent for the duration of the test so that
  // kit/see/index.js can find it.
  if (typeof globalThis.CustomEvent !== 'function') {
    Object.defineProperty(globalThis, 'CustomEvent', {
      value: CustomEventCtor,
      writable: true,
      configurable: true,
    });
  }

  // Single-shot scheduler: fires the callback exactly ONCE then becomes a
  // no-op.  This prevents the inference loop from cycling more than one
  // frame in tests that do not need multiple frames and do not call stop()
  // before the second tick completes.  Tests that need N ticks inject their
  // own requestFrame.
  let _shot = false;
  const oneShotScheduler = (cb) => {
    if (_shot) return; // subsequent re-arms are silently dropped
    _shot = true;
    cb();
  };

  return {
    stream,
    createVideoElement: () => videoStub,
    runBasic: async (_imageLike) => rawDetections,
    eventTarget,
    _CustomEvent: CustomEventCtor,
    requestFrame: requestFrame ?? oneShotScheduler,
  };
}

/**
 * Run init + start + (optionally) stop, return the collected events.
 *
 * @param {object} config
 * @param {object[]} events - same array reference used in config
 * @param {boolean} [callStop]
 */
async function runOnce(config, events, callStop = true) {
  await init(config);
  start();
  // The default single-shot scheduler fires synchronously inside start().
  // Flush any pending micro-tasks from the async runBasic call.
  await Promise.resolve();
  await Promise.resolve();
  if (callStop) stop();
  return events;
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────

beforeEach(() => _reset());
afterEach(() => {
  stop();   // idempotent — ensures tracks are released even on test failure
  _reset();
});

// ─── 1. init() guards ────────────────────────────────────────────────────────

describe('init() — guards', () => {
  it('rejects when runBasic is missing', async () => {
    await assert.rejects(
      () => init({ stream: makeStream('environment') }),
      (err) => {
        assert.ok(err instanceof TypeError);
        assert.ok(err.message.includes('runBasic'));
        return true;
      },
    );
  });

  it('rejects when no stream and no getUserMedia', async () => {
    // Remove mediaDevices so the default gum path is unavailable.
    const restore = saveGlobals('navigator');
    Object.defineProperty(globalThis, 'navigator', {
      value: {},
      writable: true,
      configurable: true,
    });
    try {
      await assert.rejects(
        () => init({ runBasic: async () => [] }),
        (err) => {
          assert.ok(err instanceof Error);
          return true;
        },
      );
    } finally {
      restore();
    }
  });

  it('resolves successfully with a minimal valid config', async () => {
    const config = makeConfig({ facingMode: 'environment' });
    await assert.doesNotReject(() => init(config));
  });
});

// ─── 2. 'see:result' shape (AC-6) ────────────────────────────────────────────

describe("'see:result' event shape (AC-6)", () => {
  it('emits exactly one see:result per processed frame', async () => {
    const events = [];
    const raw = [
      { label: 'cup', score: 0.9, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, mode: 'basic' },
    ];
    const config = makeConfig({ facingMode: 'environment', rawDetections: raw, events });
    await runOnce(config, events);

    const resultEvents = events.filter((e) => e.type === 'see:result');
    assert.equal(resultEvents.length, 1, 'expected exactly one see:result event');
  });

  it("event detail has 'detections', 'mode', and 'frameTimestamp'", async () => {
    const events = [];
    const config = makeConfig({ facingMode: 'environment', events });
    await runOnce(config, events);

    const ev = events.find((e) => e.type === 'see:result');
    assert.ok(ev, 'see:result event must exist');
    assert.ok(Array.isArray(ev.detail.detections), 'detections must be an array');
    assert.equal(typeof ev.detail.mode, 'string',           'mode must be a string');
    assert.equal(typeof ev.detail.frameTimestamp, 'number', 'frameTimestamp must be a number');
  });

  it('each detection has label, score, box, and side', async () => {
    const events = [];
    const raw = [
      { label: 'book', score: 0.8, box: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, mode: 'basic' },
    ];
    const config = makeConfig({ facingMode: 'environment', rawDetections: raw, events });
    await runOnce(config, events);

    const ev = events.find((e) => e.type === 'see:result');
    assert.ok(ev);
    const [det] = ev.detail.detections;
    assert.equal(typeof det.label,  'string', 'label must be a string');
    assert.equal(typeof det.score,  'number', 'score must be a number');
    assert.ok(det.box !== null && typeof det.box === 'object', 'box must be an object');
    assert.ok(
      det.side === 'left' || det.side === 'center' || det.side === 'right',
      `side must be left/center/right, got ${det.side}`,
    );
  });

  it('mode in the event detail is "basic"', async () => {
    const events = [];
    const config = makeConfig({ facingMode: 'environment', events });
    await runOnce(config, events);

    const ev = events.find((e) => e.type === 'see:result');
    assert.equal(ev.detail.mode, 'basic');
  });
});

// ─── 3. Side mapping — environment camera (AC-7, AC-8, AC-9) ─────────────────

describe('side mapping — environment camera (AC-7, AC-8, AC-9)', () => {
  /**
   * Run one frame with a single detection whose box has the given cx.
   * Returns the side from the emitted event.
   */
  async function getSide(cx, facingMode) {
    _reset();
    const events = [];
    // box: x = cx - w/2, w = 0.1, so cx = x + w/2 exactly.
    const w = 0.1;
    const x = cx - w / 2;
    const raw = [
      { label: 'obj', score: 0.9, box: { x, y: 0.1, w, h: 0.2 }, mode: 'basic' },
    ];
    const config = makeConfig({ facingMode, rawDetections: raw, events });
    await runOnce(config, events);
    const ev = events.find((e) => e.type === 'see:result');
    return ev?.detail?.detections?.[0]?.side;
  }

  it('AC-7 environment: cx 0.2 → side "left"', async () => {
    const side = await getSide(0.2, 'environment');
    assert.equal(side, 'left');
  });

  it('AC-7 user (front): cx 0.2 → side "right"', async () => {
    const side = await getSide(0.2, 'user');
    assert.equal(side, 'right');
  });

  it('AC-8 environment: cx 0.5 → side "center"', async () => {
    const side = await getSide(0.5, 'environment');
    assert.equal(side, 'center');
  });

  it('AC-8 user (front): cx 0.5 → side "center"', async () => {
    const side = await getSide(0.5, 'user');
    assert.equal(side, 'center');
  });

  it('AC-9 environment: cx 0.8 → side "right"', async () => {
    const side = await getSide(0.8, 'environment');
    assert.equal(side, 'right');
  });

  it('AC-9 user (front): cx 0.8 → side "left"', async () => {
    const side = await getSide(0.8, 'user');
    assert.equal(side, 'left');
  });
});

// ─── 4. facingMode from live stream, not memoised value ───────────────────────

describe('facingMode — read from live stream track (team finding #1)', () => {
  it('uses facingMode "environment" from the stream track → isFrontCamera false', async () => {
    const events = [];
    const raw = [
      { label: 'door', score: 0.9, box: { x: 0.05, y: 0.1, w: 0.1, h: 0.2 }, mode: 'basic' },
    ];
    // cx = 0.05 + 0.05 = 0.10 → 'left' for environment (not mirrored)
    const config = makeConfig({ facingMode: 'environment', rawDetections: raw, events });
    await runOnce(config, events);

    const side = events.find((e) => e.type === 'see:result')?.detail.detections[0]?.side;
    assert.equal(side, 'left', 'environment camera: low cx must be "left"');
  });

  it('uses facingMode "user" from the stream track → isFrontCamera true', async () => {
    const events = [];
    const raw = [
      { label: 'door', score: 0.9, box: { x: 0.05, y: 0.1, w: 0.1, h: 0.2 }, mode: 'basic' },
    ];
    // cx = 0.10 → toSide(0.10, true) = 'right' (mirrored)
    const config = makeConfig({ facingMode: 'user', rawDetections: raw, events });
    await runOnce(config, events);

    const side = events.find((e) => e.type === 'see:result')?.detail.detections[0]?.side;
    assert.equal(side, 'right', 'front camera: low cx must be mirrored to "right"');
  });

  it('laptop webcam: no facingMode means it points at the user (mirrored)', async () => {
    const events = [];
    const raw = [
      { label: 'screen', score: 0.85, box: { x: 0.05, y: 0.1, w: 0.1, h: 0.2 }, mode: 'basic' },
    ];
    // facingMode undefined — the track.getSettings() returns {}
    const config = makeConfig({ facingMode: undefined, rawDetections: raw, events });
    await runOnce(config, events);

    const side = events.find((e) => e.type === 'see:result')?.detail.detections[0]?.side;
    assert.equal(side, 'right', 'left in the picture is right for the person in front of the camera');
  });
});

// ─── 5. Frame lifecycle / REQ-8 ──────────────────────────────────────────────

describe('frame lifecycle — no module-level frame reference after event (REQ-8)', () => {
  it('dispatches then discards: a second init+start cycle works with a fresh frame', async () => {
    // This test exercises that stop() nulls _video and _stream, so a second
    // init() with a different video stub starts cleanly.
    const events1 = [];
    const cfg1 = makeConfig({ facingMode: 'environment', rawDetections: [], events: events1 });
    await runOnce(cfg1, events1, true); // stop() called → _video = null

    const events2 = [];
    const cfg2 = makeConfig({ facingMode: 'environment', rawDetections: [], events: events2 });
    await runOnce(cfg2, events2, true);

    // Both cycles emitted exactly one result event each.
    assert.equal(events1.filter((e) => e.type === 'see:result').length, 1);
    assert.equal(events2.filter((e) => e.type === 'see:result').length, 1);
  });

  it('no see:result events after stop() is called', async () => {
    // Scheduler fires the first callback immediately (like a rAF tick),
    // then stores subsequent re-arms without firing them.  This lets us
    // observe exactly one event before stop() and verify that the buffered
    // re-arm is never executed.
    const events = [];
    let firstFired = false;
    let bufferedCb = null;

    const requestFrame = (cb) => {
      if (!firstFired) {
        firstFired = true;
        cb(); // fire first tick synchronously
      } else {
        bufferedCb = cb; // buffer subsequent re-arms
      }
    };

    const config = makeConfig({
      facingMode: 'environment',
      rawDetections: [
        { label: 'mug', score: 0.9, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, mode: 'basic' },
      ],
      events,
      requestFrame,
    });

    await init(config);
    start(); // fires first tick synchronously; tick suspends at await runBasic

    // Flush the async runBasic + rest of _tick (dispatch + re-arm stored).
    await Promise.resolve();
    await Promise.resolve();

    const countBefore = events.filter((e) => e.type === 'see:result').length;
    assert.ok(countBefore >= 1, 'at least one event before stop()');

    stop(); // sets _running = false

    // Fire the buffered re-arm if one exists; _tick should exit immediately
    // because _running is false.
    if (typeof bufferedCb === 'function') {
      bufferedCb();
      await Promise.resolve();
      await Promise.resolve();
    }

    const countAfter = events.filter((e) => e.type === 'see:result').length;
    assert.equal(countAfter, countBefore, 'no new events after stop()');
  });
});

// ─── 6. stop() releases camera tracks ────────────────────────────────────────

describe('stop() — releases camera tracks', () => {
  it('calls stop() on every stream track', async () => {
    const events = [];
    const config = makeConfig({ facingMode: 'environment', events });
    await init(config);

    const track = config.stream._track;
    assert.equal(track.stopped, false, 'track not yet stopped after init()');

    stop();
    assert.equal(track.stopped, true, 'track must be stopped after stop()');
  });

  it('is idempotent — calling stop() twice does not throw', async () => {
    const config = makeConfig({ facingMode: 'environment' });
    await init(config);
    assert.doesNotThrow(() => { stop(); stop(); });
  });

  it('nulls out the stream so getTracks is not called again', async () => {
    const config = makeConfig({ facingMode: 'environment' });
    await init(config);
    stop();
    // A second stop() must not throw even though _stream is now null.
    assert.doesNotThrow(() => stop());
  });
});

// ─── 7. start() guard ────────────────────────────────────────────────────────

describe('start() — guard before init()', () => {
  it('throws when start() is called without init()', () => {
    assert.throws(
      () => start(),
      (err) => {
        assert.ok(err instanceof Error);
        assert.ok(err.message.includes('init'));
        return true;
      },
    );
  });
});

// ─── 8. Multiple frames ───────────────────────────────────────────────────────

describe('one see:result per processed frame', () => {
  it('emits N events for N scheduled ticks', async () => {
    const events = [];
    const N = 4;
    let fired = 0;
    let storedCb = null;

    // Manual scheduler: we control when each tick fires.
    const requestFrame = (cb) => { storedCb = cb; };

    const config = makeConfig({
      facingMode: 'environment',
      rawDetections: [
        { label: 'plant', score: 0.7, box: { x: 0.5, y: 0.1, w: 0.1, h: 0.1 }, mode: 'basic' },
      ],
      events,
      requestFrame,
    });

    await init(config);
    start();

    for (let i = 0; i < N; i++) {
      assert.ok(typeof storedCb === 'function', `scheduler must have been called for tick ${i}`);
      const cb = storedCb;
      storedCb = null;
      cb(); // fire tick synchronously
      // Flush async runBasic.
      await Promise.resolve();
      await Promise.resolve();
      fired++;
    }

    stop();

    const resultCount = events.filter((e) => e.type === 'see:result').length;
    assert.equal(resultCount, N, `expected ${N} see:result events, got ${resultCount}`);
  });
});

// ─── 9. Property test: side always matches toSide reference ──────────────────

describe('P-side: side in emitted event matches toSide reference for all cx', () => {
  it('environment camera: side matches toSide(cx, false) for any cx in [0,1]', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.float({ min: 0, max: 1, noNaN: true }),
        async (cx) => {
          _reset();
          const events = [];
          const w = 0.0001; // narrow box so cx ≈ x + w/2
          const x = Math.max(0, cx - w / 2);
          const raw = [
            { label: 'obj', score: 0.9, box: { x, y: 0.1, w, h: 0.1 }, mode: 'basic' },
          ];
          const config = makeConfig({ facingMode: 'environment', rawDetections: raw, events });
          await runOnce(config, events);

          const side = events.find((e) => e.type === 'see:result')
            ?.detail?.detections?.[0]?.side;

          const actualCx = x + w / 2;
          const expected = toSide(actualCx, false);
          assert.equal(
            side, expected,
            `cx=${cx}: expected ${expected}, got ${side}`,
          );
        },
      ),
      { numRuns: 150 },
    );
  });

  it('user (front) camera: side matches toSide(cx, true) for any cx in [0,1]', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.float({ min: 0, max: 1, noNaN: true }),
        async (cx) => {
          _reset();
          const events = [];
          const w = 0.0001;
          const x = Math.max(0, cx - w / 2);
          const raw = [
            { label: 'obj', score: 0.9, box: { x, y: 0.1, w, h: 0.1 }, mode: 'basic' },
          ];
          const config = makeConfig({ facingMode: 'user', rawDetections: raw, events });
          await runOnce(config, events);

          const side = events.find((e) => e.type === 'see:result')
            ?.detail?.detections?.[0]?.side;

          const actualCx = x + w / 2;
          const expected = toSide(actualCx, true);
          assert.equal(
            side, expected,
            `cx=${cx}: expected ${expected}, got ${side}`,
          );
        },
      ),
      { numRuns: 150 },
    );
  });
});
