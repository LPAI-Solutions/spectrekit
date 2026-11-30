/**
 * tests/detect.test.js
 *
 * Tests for kit/detect/index.js.
 *
 * AC-1: navigator.gpu absent or shader-f16 missing → gpuReady false.
 * AC-2: navigator.gpu present AND shader-f16 present → gpuReady true.
 * AC-3: getVoices() has no localService voice → localVoicesAvailable false.
 * AC-4: at least one localService voice → localVoicesAvailable true.
 * AC-5: facingMode matches the constraint accepted by getUserMedia.
 *
 * All browser globals are stubbed inside this file.  kit/detect/index.js
 * never reads from these stubs directly — it accesses globalThis.navigator
 * and globalThis.speechSynthesis at call time, so replacing them here is
 * sufficient.
 *
 * Uses node:test, node:assert, and fast-check.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { detect, _resetMemo } from '../kit/detect/index.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Save and restore globalThis properties around a test.
 * Returns a restore function that must be called in afterEach / finally.
 *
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
        // Property did not exist before — delete it.
        delete globalThis[k];
      } else {
        Object.defineProperty(globalThis, k, desc);
      }
    }
  };
}

/**
 * Set globalThis[key] to value, bypassing any existing non-configurable
 * descriptor by using defineProperty.
 *
 * @param {string} key
 * @param {unknown} value
 */
function setGlobal(key, value) {
  Object.defineProperty(globalThis, key, {
    value,
    writable: true,
    configurable: true,
    enumerable: true,
  });
}

/**
 * Build a minimal speechSynthesis stub.
 *
 * @param {Array<{localService: boolean}>} voices
 * @returns {object}
 */
function makeSpeechSynthesisStub(voices) {
  const listeners = new Map();
  return {
    getVoices() { return voices; },
    addEventListener(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      // Browsers fire voiceschanged once the voice list is settled. When
      // the list is empty, real browsers still settle (with an empty list),
      // so fire the event on the next tick to let the probe resolve
      // instead of waiting for its 2 s fallback timer.
      if (event === 'voiceschanged' && voices.length === 0) {
        setTimeout(() => fn(), 0);
      }
    },
    removeEventListener(event, fn) {
      listeners.get(event)?.delete(fn);
    },
    // Helper used in tests to fire voiceschanged asynchronously.
    _fireVoicesChanged() {
      for (const fn of listeners.get('voiceschanged') ?? []) fn();
    },
  };
}

/**
 * Build a minimal navigator stub.
 *
 * @param {{ gpu?: object|null, mediaDevices?: object|null }} opts
 * @returns {object}
 */
function makeNavigatorStub({ gpu = null, mediaDevices = null } = {}) {
  return { gpu, mediaDevices };
}

/**
 * Build a minimal navigator.gpu stub.
 *
 * @param {{ hasShaderF16?: boolean, adapterReturnsNull?: boolean }} opts
 * @returns {object}
 */
function makeGpuStub({ hasShaderF16 = true, adapterReturnsNull = false } = {}) {
  return {
    async requestAdapter() {
      if (adapterReturnsNull) return null;
      return {
        features: {
          has(feature) { return feature === 'shader-f16' ? hasShaderF16 : false; },
        },
      };
    },
  };
}

/**
 * Build a minimal mediaDevices stub.
 *
 * @param {{ facingMode?: string|null, fail?: boolean }} opts
 * @returns {object}
 */
function makeMediaDevicesStub({ facingMode = 'environment', fail = false } = {}) {
  return {
    async getUserMedia() {
      if (fail) throw new DOMException('Permission denied', 'NotAllowedError');
      let stopped = false;
      const track = {
        getSettings() { return facingMode ? { facingMode } : {}; },
        stop() { stopped = true; },
      };
      return {
        getVideoTracks() { return [track]; },
        getTracks() { return [track]; },
      };
    },
  };
}

// ─── beforeEach / afterEach wiring ───────────────────────────────────────────

let restoreGlobals;

beforeEach(() => {
  _resetMemo();
  // We will replace navigator and speechSynthesis per test; save them first.
  restoreGlobals = saveGlobals('navigator', 'speechSynthesis');
});

afterEach(() => {
  restoreGlobals?.();
  restoreGlobals = null;
  _resetMemo();
});

// ─── AC-1 / AC-2: gpuReady ───────────────────────────────────────────────────

describe('detect() — gpuReady (AC-1, AC-2)', () => {

  it('AC-1a: gpuReady is false when navigator.gpu is absent', async () => {
    setGlobal('navigator', makeNavigatorStub({ gpu: null }));
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const caps = await detect();
    assert.equal(caps.gpuReady, false);
  });

  it('AC-1b: gpuReady is false when requestAdapter returns null', async () => {
    const gpu = makeGpuStub({ adapterReturnsNull: true });
    setGlobal('navigator', makeNavigatorStub({ gpu }));
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const caps = await detect();
    assert.equal(caps.gpuReady, false);
  });

  it('AC-1c: gpuReady is false when adapter lacks shader-f16', async () => {
    const gpu = makeGpuStub({ hasShaderF16: false });
    setGlobal('navigator', makeNavigatorStub({ gpu }));
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const caps = await detect();
    assert.equal(caps.gpuReady, false);
  });

  it('AC-2: gpuReady is true when navigator.gpu is present and shader-f16 present', async () => {
    const gpu = makeGpuStub({ hasShaderF16: true });
    setGlobal('navigator', makeNavigatorStub({ gpu }));
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const caps = await detect();
    assert.equal(caps.gpuReady, true);
  });

  it('AC-1d: gpuReady is false when requestAdapter throws', async () => {
    const gpu = {
      async requestAdapter() { throw new Error('GPU unavailable'); },
    };
    setGlobal('navigator', makeNavigatorStub({ gpu }));
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const caps = await detect();
    assert.equal(caps.gpuReady, false);
  });

});

// ─── AC-3 / AC-4: localVoicesAvailable ───────────────────────────────────────

describe('detect() — localVoicesAvailable (AC-3, AC-4)', () => {

  it('AC-3: false when getVoices() returns empty array', async () => {
    setGlobal('navigator', makeNavigatorStub());
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const caps = await detect();
    assert.equal(caps.localVoicesAvailable, false);
  });

  it('AC-3b: false when voices exist but none has localService: true', async () => {
    setGlobal('navigator', makeNavigatorStub());
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([
      { localService: false },
      { localService: false },
    ]));
    const caps = await detect();
    assert.equal(caps.localVoicesAvailable, false);
  });

  it('AC-4: true when at least one voice has localService: true', async () => {
    setGlobal('navigator', makeNavigatorStub());
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([
      { localService: false },
      { localService: true },
    ]));
    const caps = await detect();
    assert.equal(caps.localVoicesAvailable, true);
  });

  it('AC-4b: true when only voice has localService: true', async () => {
    setGlobal('navigator', makeNavigatorStub());
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([
      { localService: true },
    ]));
    const caps = await detect();
    assert.equal(caps.localVoicesAvailable, true);
  });

  it('false when speechSynthesis is absent', async () => {
    setGlobal('navigator', makeNavigatorStub());
    // Delete speechSynthesis so it is undefined on globalThis.
    delete globalThis.speechSynthesis;
    const caps = await detect();
    assert.equal(caps.localVoicesAvailable, false);
  });

  it('resolves via voiceschanged event when getVoices initially returns []', async () => {
    // First call returns []; then we fire voiceschanged with a local voice.
    let callCount = 0;
    const stub = {
      getVoices() {
        return callCount++ === 0 ? [] : [{ localService: true }];
      },
      addEventListener(event, fn) {
        if (event === 'voiceschanged') {
          // Fire the event synchronously on next microtask to simulate browser.
          Promise.resolve().then(() => fn());
        }
      },
      removeEventListener() {},
    };
    setGlobal('navigator', makeNavigatorStub());
    setGlobal('speechSynthesis', stub);
    const caps = await detect();
    assert.equal(caps.localVoicesAvailable, true);
  });

});

// ─── AC-5: facingMode ────────────────────────────────────────────────────────

describe('detect() — facingMode (AC-5)', () => {

  it('AC-5a: facingMode is "environment" when getUserMedia reports environment', async () => {
    setGlobal('navigator', makeNavigatorStub({
      mediaDevices: makeMediaDevicesStub({ facingMode: 'environment' }),
    }));
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const caps = await detect();
    assert.equal(caps.facingMode, 'environment');
  });

  it('AC-5b: facingMode is "user" when getUserMedia reports user', async () => {
    setGlobal('navigator', makeNavigatorStub({
      mediaDevices: makeMediaDevicesStub({ facingMode: 'user' }),
    }));
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const caps = await detect();
    assert.equal(caps.facingMode, 'user');
  });

  it('facingMode is null when mediaDevices is absent', async () => {
    setGlobal('navigator', makeNavigatorStub({ mediaDevices: null }));
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const caps = await detect();
    assert.equal(caps.facingMode, null);
  });

  it('facingMode is null when getUserMedia is denied', async () => {
    setGlobal('navigator', makeNavigatorStub({
      mediaDevices: makeMediaDevicesStub({ fail: true }),
    }));
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const caps = await detect();
    assert.equal(caps.facingMode, null);
  });

  it('facingMode is null when track settings do not include facingMode', async () => {
    setGlobal('navigator', makeNavigatorStub({
      mediaDevices: makeMediaDevicesStub({ facingMode: null }),
    }));
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const caps = await detect();
    assert.equal(caps.facingMode, null);
  });

  it('facingMode is null when navigator is absent', async () => {
    delete globalThis.navigator;
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const caps = await detect();
    assert.equal(caps.facingMode, null);
  });

});

// ─── All four gpuReady × localVoicesAvailable combinations ───────────────────

describe('detect() — all four gpuReady × localVoicesAvailable combinations', () => {

  const combinations = [
    { gpuReady: false, localVoicesAvailable: false },
    { gpuReady: false, localVoicesAvailable: true  },
    { gpuReady: true,  localVoicesAvailable: false },
    { gpuReady: true,  localVoicesAvailable: true  },
  ];

  for (const { gpuReady, localVoicesAvailable } of combinations) {
    it(`gpuReady=${gpuReady}, localVoicesAvailable=${localVoicesAvailable}`, async () => {
      const gpu = gpuReady
        ? makeGpuStub({ hasShaderF16: true })
        : null;
      const voices = localVoicesAvailable
        ? [{ localService: true }]
        : [];

      setGlobal('navigator', makeNavigatorStub({ gpu }));
      setGlobal('speechSynthesis', makeSpeechSynthesisStub(voices));

      const caps = await detect();
      assert.equal(caps.gpuReady, gpuReady);
      assert.equal(caps.localVoicesAvailable, localVoicesAvailable);
    });
  }

});

// ─── Memoisation ─────────────────────────────────────────────────────────────

describe('detect() — memoisation', () => {

  it('returns the same object on repeated calls', async () => {
    setGlobal('navigator', makeNavigatorStub());
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const first = await detect();
    const second = await detect();
    assert.strictEqual(first, second);
  });

  it('after _resetMemo() a fresh probe runs', async () => {
    setGlobal('navigator', makeNavigatorStub());
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([]));
    const first = await detect();
    _resetMemo();
    // Now install a local voice so the second probe returns different values.
    setGlobal('speechSynthesis', makeSpeechSynthesisStub([{ localService: true }]));
    const second = await detect();
    assert.equal(first.localVoicesAvailable, false);
    assert.equal(second.localVoicesAvailable, true);
  });

});

// ─── Property test: detect() never throws regardless of stub shape ────────────

describe('detect() — robustness property', () => {

  it('never throws for any combination of present/absent globals', async () => {
    // Each fc.asyncProperty run manages its own save/restore so it does not
    // interfere with the outer beforeEach/afterEach lifecycle.
    await fc.assert(
      fc.asyncProperty(
        fc.boolean(), // hasGpu
        fc.boolean(), // hasMediaDevices
        fc.boolean(), // hasSpeechSynthesis
        fc.boolean(), // gpuHasShaderF16
        fc.boolean(), // hasLocalVoice
        fc.constantFrom('user', 'environment', null), // reportedFacingMode
        async (hasGpu, hasMediaDevices, hasSpeechSynthesis, gpuHasShaderF16, hasLocalVoice, reportedFacingMode) => {
          _resetMemo();
          const restore = saveGlobals('navigator', 'speechSynthesis');
          try {
            const gpu = hasGpu ? makeGpuStub({ hasShaderF16: gpuHasShaderF16 }) : null;
            const mediaDevices = hasMediaDevices
              ? makeMediaDevicesStub({ facingMode: reportedFacingMode })
              : null;

            setGlobal('navigator', makeNavigatorStub({ gpu, mediaDevices }));

            if (hasSpeechSynthesis) {
              const voices = hasLocalVoice ? [{ localService: true }] : [];
              setGlobal('speechSynthesis', makeSpeechSynthesisStub(voices));
            } else {
              delete globalThis.speechSynthesis;
            }

            // Must not throw.
            let caps;
            await assert.doesNotReject(async () => {
              caps = await detect();
            });

            // Shape must always be present.
            assert.ok(typeof caps.gpuReady === 'boolean');
            assert.ok(typeof caps.localVoicesAvailable === 'boolean');
            assert.ok(
              caps.facingMode === 'user' ||
              caps.facingMode === 'environment' ||
              caps.facingMode === null,
            );

            // Spot-check correctness when we know the expected values.
            if (hasGpu && gpuHasShaderF16) {
              assert.equal(caps.gpuReady, true);
            }
            if (!hasGpu) {
              assert.equal(caps.gpuReady, false);
            }
            if (hasSpeechSynthesis && hasLocalVoice) {
              assert.equal(caps.localVoicesAvailable, true);
            }
            if (!hasSpeechSynthesis) {
              assert.equal(caps.localVoicesAvailable, false);
            }
            if (!hasMediaDevices) {
              assert.equal(caps.facingMode, null);
            }
          } finally {
            restore();
          }
        },
      ),
      { numRuns: 50 },
    );
  });

});
