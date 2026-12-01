/**
 * tests/hear.test.js
 *
 * Tests for kit/hear/index.js.
 *
 * Acceptance criteria covered:
 *   AC-21  modelName is 'moonshine-tiny-int8' when primary loads.
 *   AC-22  modelName is 'whisper-tiny.en' when Moonshine throws and
 *          the fallback loads; failure reason goes only to console.
 *   AC-23  Segments have startMs < endMs.
 *   AC-24  Segment text is a string; shape is { text, startMs, endMs }.
 *   AC-25  No network request occurs after the stubbed model is loaded
 *          (kit/net counter stays at zero).
 *
 * Property tests (fast-check):
 *   P-hear-1  For any integer start time and any positive duration,
 *             the segment produced by listenOnce satisfies startMs < endMs.
 *
 * Additional cases:
 *   - listenOnce resolves with the stub transcript.
 *   - listenOnce respects maxDurationMs with a fake clock.
 *   - Empty transcript resolves with text '' (not an error).
 *   - onSegment callback fires with correct shape; unsubscribe works.
 *   - init() throws when neither pipeline nor loadModel is provided.
 *   - init() re-throws when BOTH models fail.
 *
 * Uses node:test, node:assert, fast-check.
 * Runs entirely in Node 22: no browser, no real microphone, no network.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import {
  init,
  start,
  stop,
  onSegment,
  getModelName,
  isReady,
  listenOnce,
  _reset,
} from '../kit/hear/index.js';

import { HEAR_MODELS } from '../kit/config.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Save and restore globalThis properties around a test.
 * @param {...string} keys
 * @returns {() => void} restore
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
 * Build a minimal loadModel stub that:
 *   - Resolves when expectedId matches the requested id.
 *   - Rejects with the given error when it does not.
 *   - `transcribe(samples)` resolves with { text: stubText }.
 *
 * @param {string}  expectedId
 * @param {string}  stubText
 * @param {Error}   [rejectWith]
 */
function makeLoadStub(expectedId, stubText, rejectWith = null) {
  return async function loadModel(id) {
    if (rejectWith && id !== expectedId) throw rejectWith;
    if (rejectWith && id === expectedId) throw rejectWith;
    return {
      transcribe: async () => ({ text: stubText }),
    };
  };
}

/**
 * A loadModel stub that succeeds for a specific model id.
 *
 * @param {string} expectedId
 * @param {string} stubText
 */
function makeSuccessStub(expectedId, stubText) {
  return async function loadModel(id) {
    if (id !== expectedId) {
      throw new Error(`loadModel: unexpected id '${id}', expected '${expectedId}'`);
    }
    return {
      transcribe: async () => ({ text: stubText }),
    };
  };
}

/**
 * A loadModel stub that:
 *   - Throws for the primary model id.
 *   - Succeeds for the fallback model id.
 *
 * @param {string} primaryId   - id that should throw
 * @param {Error}  primaryErr  - the error thrown for primaryId
 * @param {string} fallbackId  - id that should succeed
 * @param {string} stubText    - transcript returned by the fallback
 */
function makeFallbackStub(primaryId, primaryErr, fallbackId, stubText) {
  return async function loadModel(id) {
    if (id === primaryId) throw primaryErr;
    if (id === fallbackId) {
      return { transcribe: async () => ({ text: stubText }) };
    }
    throw new Error(`loadModel: unexpected id '${id}'`);
  };
}

/**
 * A synchronous fake recorder that immediately delivers a canned Float32Array.
 * Used to drive listenOnce() without a real microphone.
 *
 * @param {Float32Array} [samples]
 */
function makeFakeRecorder(samples = new Float32Array([0.1, 0.2, 0.3])) {
  return {
    start: async () => {},
    stop: async () => samples,
  };
}

/**
 * Build a fake-clock environment (setTimeout / clearTimeout / now) that
 * allows tests to advance time manually.
 */
function makeFakeClock() {
  let currentMs = 0;
  let nextId = 1;
  const timers = new Map();

  return {
    now: () => currentMs,
    setTimeout: (fn, delay) => {
      const id = nextId++;
      timers.set(id, { fn, fireAt: currentMs + delay });
      return id;
    },
    clearTimeout: (id) => { timers.delete(id); },
    /** Advance time, firing all timers whose deadline has passed. */
    tick(ms) {
      currentMs += ms;
      // Collect and fire in order.
      const toFire = [...timers.entries()]
        .filter(([, t]) => t.fireAt <= currentMs)
        .sort(([, a], [, b]) => a.fireAt - b.fireAt);
      for (const [id, t] of toFire) {
        timers.delete(id);
        t.fn();
      }
    },
    /** Set current time to an absolute value (for property tests). */
    setMs(ms) { currentMs = ms; },
  };
}

// ─── AC-21: primary model name ─────────────────────────────────────────────────

describe('kit/hear — AC-21: primary model name', () => {
  beforeEach(_reset);
  afterEach(_reset);

  it('getModelName() returns moonshine-tiny-int8 when primary loads', async () => {
    await init({
      loadModel: makeSuccessStub(
        HEAR_MODELS.primary.id,
        'hello world',
      ),
      recorder: makeFakeRecorder(),
      models: HEAR_MODELS,
    });
    assert.equal(getModelName(), 'moonshine-tiny-int8');
    assert.ok(isReady());
  });
});

// ─── AC-22: fallback model name ───────────────────────────────────────────────

describe('kit/hear — AC-22: fallback when Moonshine throws', () => {
  beforeEach(_reset);
  afterEach(_reset);

  it('falls back to Whisper and sets modelName whisper-tiny.en', async () => {
    const consoleWarns = [];
    const restoreWarn = (() => {
      const orig = console.warn;
      console.warn = (...args) => consoleWarns.push(args.join(' '));
      return () => { console.warn = orig; };
    })();

    try {
      await init({
        loadModel: makeFallbackStub(
          HEAR_MODELS.primary.id,
          new Error('WASM load failed'),
          HEAR_MODELS.fallback.id,
          'whisper text',
        ),
        recorder: makeFakeRecorder(),
        models: HEAR_MODELS,
      });

      assert.equal(getModelName(), 'whisper-tiny.en');
      assert.ok(isReady());

      // The failure reason must appear only in console (not thrown).
      const failureWarned = consoleWarns.some(
        (msg) => msg.includes('moonshine') || msg.includes('WASM load failed'),
      );
      assert.ok(failureWarned, 'expected failure reason in console.warn');
    } finally {
      restoreWarn();
    }
  });

  it('re-throws when both models fail', async () => {
    const alwaysFail = async (id) => {
      throw new Error(`load failed: ${id}`);
    };
    await assert.rejects(
      () => init({
        loadModel: alwaysFail,
        recorder: makeFakeRecorder(),
        models: HEAR_MODELS,
      }),
    );
  });
});

// ─── AC-23 & AC-24: segment shape ─────────────────────────────────────────────

describe('kit/hear — AC-23/AC-24: segment shape', () => {
  beforeEach(_reset);
  afterEach(_reset);

  it('listenOnce yields { text: string, startMs < endMs }', async () => {
    const clock = makeFakeClock();
    clock.setMs(1000);

    await init({
      loadModel: makeSuccessStub(HEAR_MODELS.primary.id, 'cup'),
      recorder: makeFakeRecorder(),
      models: HEAR_MODELS,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });

    const promise = listenOnce({ maxDurationMs: 500 });
    // Drain microtasks first so the recorder.start() async IIFE can run
    // and register the timer, THEN tick the fake clock.
    await new Promise((r) => setImmediate(r));
    clock.tick(600);
    // Drain again so the finalize callback can execute.
    await new Promise((r) => setImmediate(r));

    const segment = await promise;

    assert.ok(typeof segment.text === 'string', 'text is string');
    assert.equal(segment.text, 'cup');
    assert.ok(
      typeof segment.startMs === 'number' && Number.isFinite(segment.startMs),
      'startMs is finite number',
    );
    assert.ok(
      typeof segment.endMs === 'number' && Number.isFinite(segment.endMs),
      'endMs is finite number',
    );
    assert.ok(segment.startMs < segment.endMs, 'startMs < endMs');
  });

  it('empty transcript resolves with text "" not an error', async () => {
    const clock = makeFakeClock();

    await init({
      loadModel: async (id) => ({
        transcribe: async () => ({ text: '' }),
      }),
      recorder: makeFakeRecorder(new Float32Array(0)),
      models: HEAR_MODELS,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });

    const promise = listenOnce({ maxDurationMs: 100 });
    await new Promise((r) => setImmediate(r));
    clock.tick(200);
    await new Promise((r) => setImmediate(r));
    const segment = await promise;

    assert.equal(segment.text, '');
    assert.ok(segment.startMs < segment.endMs, 'startMs < endMs even for empty');
  });

  it('onSegment callback receives correct shape during continuous mode', async () => {
    const clock = makeFakeClock();

    await init({
      loadModel: makeSuccessStub(HEAR_MODELS.primary.id, 'bottle'),
      recorder: {
        start: async () => {},
        stop: async () => new Float32Array([0.5]),
      },
      models: HEAR_MODELS,
      segmentDurationMs: 100,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });

    const segments = [];
    const unsub = onSegment((seg) => segments.push(seg));

    start();
    // Drain microtasks so recorder.start() runs and timer is registered.
    await new Promise((r) => setImmediate(r));
    // Advance to trigger one chunk and stop before the second.
    clock.tick(150);
    // Drain async chain: recorder.stop() → _transcribe() → _emit() → _runSegment() → recorder.start()
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    await stop();

    unsub();

    assert.ok(segments.length >= 1, 'at least one segment emitted');
    const seg = segments[0];
    assert.ok(typeof seg.text === 'string', 'text is string');
    assert.ok(seg.startMs < seg.endMs, 'startMs < endMs');
  });

  it('unsubscribed onSegment callback no longer fires', async () => {
    const clock = makeFakeClock();

    await init({
      loadModel: makeSuccessStub(HEAR_MODELS.primary.id, 'chair'),
      recorder: {
        start: async () => {},
        stop: async () => new Float32Array([0.1]),
      },
      models: HEAR_MODELS,
      segmentDurationMs: 100,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });

    const hitsA = [];
    const hitsB = [];
    const unsubA = onSegment((s) => hitsA.push(s));
    onSegment((s) => hitsB.push(s));

    const drain = () => new Promise((r) => setImmediate(r));

    start();
    await drain();                 // timer 1 registered (fires at 100)
    clock.tick(100);               // fires timer 1
    // Drain async chain: recorder.stop() → _transcribe() → _emit() → _runSegment() → recorder.start()
    await drain(); await drain(); await drain(); await drain(); await drain();
    assert.equal(hitsA.length, 1);
    assert.equal(hitsB.length, 1);

    unsubA();
    clock.tick(100);               // fires timer 2
    await drain(); await drain(); await drain(); await drain(); await drain();
    await stop();

    assert.equal(hitsA.length, 1, 'unsubscribed listener not called again');
    assert.equal(hitsB.length, 2, 'subscribed listener called for both');
  });
});

// ─── P-hear-1: fast-check property (startMs < endMs for any timing) ───────────

describe('kit/hear — P-hear-1: startMs < endMs for any start time', () => {
  afterEach(_reset);

  it('property: startMs < endMs across random start times and durations', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 1_000_000 }),  // start time in ms
        fc.integer({ min: 10, max: 2000 }),        // maxDurationMs
        fc.string(),                               // any transcript text
        async (startTimeMs, maxDurationMs, text) => {
          _reset();

          const clock = makeFakeClock();
          clock.setMs(startTimeMs);

          await init({
            loadModel: async () => ({
              transcribe: async () => ({ text }),
            }),
            recorder: makeFakeRecorder(),
            models: HEAR_MODELS,
            now: clock.now,
            setTimeout: clock.setTimeout,
            clearTimeout: clock.clearTimeout,
          });

          const promise = listenOnce({ maxDurationMs });
          // Drain microtasks first so the timer is registered before ticking.
          await new Promise((r) => setImmediate(r));
          // Advance beyond maxDurationMs to fire the timer.
          clock.tick(maxDurationMs + 1);
          // Drain microtasks so finalize can run.
          await new Promise((r) => setImmediate(r));

          const segment = await promise;

          return segment.startMs < segment.endMs;
        },
      ),
      { numRuns: 50, verbose: false },
    );
  });
});

// ─── listenOnce respects maxDurationMs ────────────────────────────────────────

describe('kit/hear — listenOnce: maxDurationMs', () => {
  beforeEach(_reset);
  afterEach(_reset);

  it('resolves within maxDurationMs using a fake clock', async () => {
    const clock = makeFakeClock();

    await init({
      loadModel: makeSuccessStub(HEAR_MODELS.primary.id, 'phone'),
      recorder: makeFakeRecorder(),
      models: HEAR_MODELS,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });

    let resolved = false;
    const promise = listenOnce({ maxDurationMs: 3000 }).then((v) => {
      resolved = true;
      return v;
    });

    // Before the timer fires the promise must not yet be resolved.
    await new Promise((r) => setImmediate(r));
    assert.equal(resolved, false, 'not resolved before timer fires');

    // Fire the timer.
    clock.tick(3001);
    await new Promise((r) => setImmediate(r));
    const segment = await promise;
    assert.equal(segment.text, 'phone');
    assert.ok(segment.startMs < segment.endMs);
  });

  it('stop() finalises listenOnce before the timer expires', async () => {
    const clock = makeFakeClock();

    await init({
      loadModel: makeSuccessStub(HEAR_MODELS.primary.id, 'cup'),
      recorder: makeFakeRecorder(),
      models: HEAR_MODELS,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });

    // Advance time slightly so endMs > startMs.
    const promise = listenOnce({ maxDurationMs: 10000 });
    // Advance a bit to ensure endMs ≠ startMs.
    await new Promise((r) => setImmediate(r));
    clock.tick(50);
    await stop(); // should finalize listenOnce immediately
    await new Promise((r) => setImmediate(r));

    const segment = await promise;
    assert.ok(typeof segment.text === 'string');
    assert.ok(segment.startMs < segment.endMs);
  });
});

// ─── AC-25: no network requests after model loaded ─────────────────────────────

describe('kit/hear — AC-25: no network request after stubbed model', () => {
  beforeEach(_reset);
  afterEach(_reset);

  it('kit/net counter stays at zero after transcription', async () => {
    // Install a minimal net counter stub on globalThis.fetch so we can
    // verify the hear block makes no outbound requests.
    const requests = [];
    const restoreFetch = (() => {
      const orig = globalThis.fetch;
      globalThis.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        requests.push(url);
        // Return a minimal stub response.
        return new Response(null, { status: 200 });
      };
      return () => { globalThis.fetch = orig; };
    })();

    try {
      await init({
        loadModel: makeSuccessStub(HEAR_MODELS.primary.id, 'laptop'),
        recorder: makeFakeRecorder(),
        models: HEAR_MODELS,
      });

      const clock = makeFakeClock();
      // Re-init to inject the clock.
      _reset();
      await init({
        loadModel: makeSuccessStub(HEAR_MODELS.primary.id, 'laptop'),
        recorder: makeFakeRecorder(),
        models: HEAR_MODELS,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
      });

      const promise = listenOnce({ maxDurationMs: 100 });
      await new Promise((r) => setImmediate(r));
      clock.tick(200);
      await new Promise((r) => setImmediate(r));
      await promise;

      assert.equal(
        requests.length,
        0,
        `expected 0 network requests, got ${requests.length}: ${requests.join(', ')}`,
      );
    } finally {
      restoreFetch();
    }
  });
});

// ─── init() errors ────────────────────────────────────────────────────────────

describe('kit/hear — init errors', () => {
  beforeEach(_reset);
  afterEach(_reset);

  it('throws TypeError when neither pipeline nor loadModel is provided', async () => {
    await assert.rejects(
      () => init({}),
      TypeError,
    );
  });
});
