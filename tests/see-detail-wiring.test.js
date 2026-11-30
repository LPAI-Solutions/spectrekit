/**
 * tests/see-detail-wiring.test.js
 *
 * Tests for task 8: wiring kit/see/detail.js into kit/see/index.js.
 *
 * Acceptance criteria covered
 * ---------------------------
 *   AC-12: When gpuReady is false, detail mode is never activated and no
 *          Florence-2 load is attempted.
 *   AC-15: The detail model loads silently in the background and does not
 *          block the first basic-mode result.
 *
 * Additional cases
 * ----------------
 *   - describeDetail() returns mode 'detail' after the model is loaded.
 *   - describeDetail() falls back to mode 'basic' when the model is not loaded.
 *
 * Uses node:test, node:assert. No browser required.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { init, start, stop, loadDetail, describeDetail, _reset } from '../kit/see/index.js';

// ─── Shared helpers ───────────────────────────────────────────────────────────

function makeTrack(facingMode) {
  return {
    stopped: false,
    stop() { this.stopped = true; },
    getSettings() { return facingMode !== undefined ? { facingMode } : {}; },
  };
}

function makeStream(facingMode) {
  const track = makeTrack(facingMode);
  return {
    _track: track,
    getVideoTracks() { return [track]; },
    getTracks() { return [track]; },
  };
}

function makeVideoStub() {
  return {
    srcObject: null,
    _playing: false,
    play()  { this._playing = true; return Promise.resolve(); },
    pause() { this._playing = false; },
  };
}

/** Ensure globalThis.CustomEvent exists (not present in plain Node 22). */
function ensureCustomEvent() {
  if (typeof globalThis.CustomEvent === 'function') return () => {};
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'CustomEvent');
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail ?? null;
    }
  };
  return () => {
    if (prev) Object.defineProperty(globalThis, 'CustomEvent', prev);
    else delete globalThis.CustomEvent;
  };
}

/**
 * Build a minimal SeeConfig for index.js.
 * requestFrame is a one-shot scheduler by default.
 */
function makeSeeConfig({ facingMode = 'environment', rawDetections = [], events = [], requestFrame } = {}) {
  const stream    = makeStream(facingMode);
  const videoStub = makeVideoStub();

  const eventTarget = {
    dispatchEvent(ev) { events.push(ev); },
  };

  const CustomEventCtor =
    typeof globalThis.CustomEvent === 'function'
      ? globalThis.CustomEvent
      : class CustomEvent {
          constructor(type, init = {}) {
            this.type = type;
            this.detail = init.detail ?? null;
          }
        };

  if (typeof globalThis.CustomEvent !== 'function') {
    Object.defineProperty(globalThis, 'CustomEvent', {
      value: CustomEventCtor, writable: true, configurable: true,
    });
  }

  let _shot = false;
  const oneShotScheduler = (cb) => {
    if (_shot) return;
    _shot = true;
    cb();
  };

  return {
    stream,
    createVideoElement: () => videoStub,
    runBasic: async () => rawDetections,
    eventTarget,
    _CustomEvent: CustomEventCtor,
    requestFrame: requestFrame ?? oneShotScheduler,
  };
}

/** Build a stub detail module. */
function makeDetailStub({ loadDelay = 0, shouldFail = false } = {}) {
  let _loaded = false;
  let loadCallCount = 0;

  return {
    loadCallCount: () => loadCallCount,
    isLoaded: () => _loaded,
    async loadDetail() {
      loadCallCount++;
      if (loadDelay > 0) {
        await new Promise((r) => setTimeout(r, loadDelay));
      }
      if (shouldFail) throw new Error('stub: load failed');
      _loaded = true;
    },
    async describe(imageLike) {
      if (!_loaded) throw new Error('stub: not loaded');
      return { description: 'A stub description.', mode: 'detail' };
    },
  };
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────

beforeEach(() => _reset());
afterEach(() => {
  stop();
  _reset();
});

// ─── 1. AC-15: first basic result fires while detail load is still pending ───

describe('AC-15: basic result does not wait for detail load', () => {
  it('first see:result fires while a slow detail load is still pending', async () => {
    const restoreCE = ensureCustomEvent();

    try {
      const events = [];

      // Use a manual frame scheduler so we control exactly when the first
      // inference tick runs relative to the detail load promise.
      let scheduledCb = null;
      const manualScheduler = (cb) => { scheduledCb = cb; };

      const rawDetections = [
        { label: 'cup', score: 0.9, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, mode: 'basic' },
      ];
      const seeConfig = makeSeeConfig({ events, requestFrame: manualScheduler, rawDetections });

      await init(seeConfig);

      // Wire in a slow detail stub (50 ms delay) BEFORE start().
      // This simulates "user clicked Detail before the first frame".
      const detailStub = makeDetailStub({ loadDelay: 50 });
      loadDetail({ capabilities: { gpuReady: true }, detail: detailStub });

      // Start the inference loop — schedules first tick but does NOT run it yet.
      start();

      // At this point the detail load is in-flight but no basic result has
      // fired yet (scheduler hasn't been triggered).
      assert.equal(events.filter((e) => e.type === 'see:result').length, 0,
        'no result yet — tick not fired');

      // Now fire the first scheduled tick.
      assert.ok(typeof scheduledCb === 'function', 'scheduler should have been called');
      scheduledCb();
      scheduledCb = null;

      // Flush microtasks from the async runBasic call + dispatch.
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      // Basic result must have fired NOW — before the 50 ms detail load resolves.
      const basicResults = events.filter((e) => e.type === 'see:result');
      assert.equal(basicResults.length, 1, 'exactly one basic result must have fired');
      assert.equal(basicResults[0].detail.mode, 'basic',
        'result mode must be "basic" (detail not loaded yet)');

      // The detail stub load call count must be 1 (called in background) but
      // isLoaded() should still be false because we have not waited 50 ms.
      assert.equal(detailStub.loadCallCount(), 1, 'detail loadDetail() must have been called once');
      assert.equal(detailStub.isLoaded(), false, 'detail must not be loaded yet (still pending)');

      stop();
    } finally {
      restoreCE();
    }
  });
});

// ─── 2. AC-12: gpuReady false → no loader call, basic fallback ───────────────

describe('AC-12: gpuReady false → no Florence-2 load, basic fallback', () => {
  it('loadDetail() with gpuReady false never calls detail.loadDetail()', async () => {
    const restoreCE = ensureCustomEvent();
    try {
      const seeConfig = makeSeeConfig();
      await init(seeConfig);

      const detailStub = makeDetailStub();
      // gpuReady is false — must be a silent no-op.
      loadDetail({ capabilities: { gpuReady: false }, detail: detailStub });

      // Allow any microtask to flush.
      await Promise.resolve();
      await Promise.resolve();

      assert.equal(detailStub.loadCallCount(), 0,
        'detail.loadDetail() must never be called when gpuReady is false');
      assert.equal(detailStub.isLoaded(), false,
        'detail must remain unloaded when gpuReady is false');
    } finally {
      restoreCE();
    }
  });

  it('describeDetail() falls back to basic mode when gpuReady was false', async () => {
    const restoreCE = ensureCustomEvent();
    try {
      const rawDetections = [
        { label: 'mug', score: 0.8, box: { x: 0.4, y: 0.1, w: 0.2, h: 0.2 }, mode: 'basic' },
      ];
      const seeConfig = makeSeeConfig({ rawDetections });
      await init(seeConfig);

      const detailStub = makeDetailStub();
      loadDetail({ capabilities: { gpuReady: false }, detail: detailStub });

      const result = await describeDetail({});

      assert.equal(result.mode, 'basic', 'fallback result mode must be "basic"');
      assert.ok(Array.isArray(result.detections), 'fallback must include detections array');
    } finally {
      restoreCE();
    }
  });
});

// ─── 3. describeDetail after load returns mode 'detail' ──────────────────────

describe('describeDetail() after load returns mode "detail"', () => {
  it('returns description and mode "detail" once the model is loaded', async () => {
    const restoreCE = ensureCustomEvent();
    try {
      const seeConfig = makeSeeConfig();
      await init(seeConfig);

      // Use a no-delay stub so load completes immediately.
      const detailStub = makeDetailStub({ loadDelay: 0 });
      loadDetail({ capabilities: { gpuReady: true }, detail: detailStub });

      // Wait for the fire-and-forget load promise to resolve.
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      // Give the internal setTimeout(0) of the stub a chance (flush with a
      // real microtask drain via a resolved promise chain).
      await new Promise((r) => setTimeout(r, 0));

      assert.equal(detailStub.isLoaded(), true, 'detail stub must be loaded');

      const result = await describeDetail({});

      assert.equal(result.mode, 'detail', 'result mode must be "detail" after load');
      assert.equal(typeof result.description, 'string', 'result must have a description string');
      assert.ok(result.description.length > 0, 'description must not be empty');
    } finally {
      restoreCE();
    }
  });
});
