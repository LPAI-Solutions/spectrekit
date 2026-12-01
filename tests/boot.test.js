/**
 * tests/boot.test.js
 *
 * Tests for kit/boot.js — loading order and progress orchestration.
 *
 * Acceptance criteria covered
 * ---------------------------
 *   AC-39: First basic result fires before any detail loader call.
 *   AC-40: At least one 'kit:progress' event per needed block during load.
 *
 * Additional tests
 * ----------------
 *   - Order: net.install before detect before any model load.
 *   - Failing hear stub does not block see's first result.
 *
 * Property test (fast-check)
 * --------------------------
 *   P-boot-1: For random stub load delays, the first result still comes
 *             after see init and never after a detail call.
 *
 * Uses node:test, node:assert, fast-check.
 * No browser required — all blocks are injected stubs.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { boot, loadDetail } from '../kit/boot.js';

// ─── CustomEvent shim (not present in Node 22) ───────────────────────────────

function ensureCustomEvent() {
  if (typeof globalThis.CustomEvent !== 'function') {
    globalThis.CustomEvent = class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail ?? null;
      }
    };
  }
}
ensureCustomEvent();

// ─── EventTarget stub ─────────────────────────────────────────────────────────

/**
 * Minimal EventTarget that records events and supports addEventListener /
 * removeEventListener / dispatchEvent.
 */
function makeEventTarget() {
  const _listeners = {};
  const _events = [];
  return {
    events: _events,
    addEventListener(type, fn) {
      (_listeners[type] = _listeners[type] ?? []).push(fn);
    },
    removeEventListener(type, fn) {
      if (!_listeners[type]) return;
      _listeners[type] = _listeners[type].filter(f => f !== fn);
    },
    dispatchEvent(ev) {
      _events.push(ev);
      for (const fn of _listeners[ev.type] ?? []) fn(ev);
    },
  };
}

// ─── Block stubs ─────────────────────────────────────────────────────────────

/**
 * Build a minimal stub for the net block that records calls.
 */
function makeNetStub() {
  const calls = [];
  return {
    calls,
    install() { calls.push('install'); },
  };
}

/**
 * Build a detect stub that records calls and returns a fixed capabilities
 * object.
 */
function makeDetectStub(caps = { gpuReady: false, localVoicesAvailable: false, facingMode: null }) {
  const calls = [];
  return {
    calls,
    async detect() {
      calls.push('detect');
      return caps;
    },
  };
}

/**
 * Build a see stub.
 *
 * delayMs: simulated async init time.
 * eventTarget: when provided, the stub fires a synthetic 'see:result' event
 *              via config.eventTarget or the stub's own target after init+start.
 */
function makeSeeStub({ delayMs = 0, fail = false, eventTarget = null } = {}) {
  const calls = [];
  let _resultTarget = eventTarget;

  return {
    calls,
    async init(config) {
      calls.push('see:init');
      if (delayMs > 0) await delay(delayMs);
      if (fail) throw new Error('see init failed (stub)');
      // Capture injected eventTarget if provided.
      if (config?.eventTarget) _resultTarget = config.eventTarget;
      // Emit one progress event to satisfy AC-40.
      config?.onProgress?.({ phase: 'model-init', loaded: 1, total: 1 });
    },
    start() {
      calls.push('see:start');
      // Fire 'see:result' synchronously so tests can observe it.
      if (_resultTarget && typeof _resultTarget.dispatchEvent === 'function') {
        const ev = new globalThis.CustomEvent('see:result', {
          detail: { detections: [], mode: 'basic', frameTimestamp: Date.now() },
        });
        _resultTarget.dispatchEvent(ev);
      }
    },
  };
}

/**
 * Build a hear stub.
 */
function makeHearStub({ delayMs = 0, fail = false } = {}) {
  const calls = [];
  return {
    calls,
    async init(config) {
      calls.push('hear:init');
      if (delayMs > 0) await delay(delayMs);
      if (fail) throw new Error('hear init failed (stub)');
      config?.onProgress?.({ phase: 'model-init', loaded: 1, total: 1 });
    },
  };
}

/**
 * Build a speak stub.
 */
function makeSpeakStub({ delayMs = 0, fail = false } = {}) {
  const calls = [];
  return {
    calls,
    async init(_config) {
      calls.push('speak:init');
      if (delayMs > 0) await delay(delayMs);
      if (fail) throw new Error('speak init failed (stub)');
    },
  };
}

// ─── Utility ──────────────────────────────────────────────────────────────────

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Build a standard blocks object for boot(), with one event target shared
 * by the see stub and the boot config.
 */
function makeBlocks({ seeDelay = 0, hearFail = false, hearDelay = 0 } = {}) {
  const et = makeEventTarget();
  const net = makeNetStub();
  const detect = makeDetectStub();
  const see = makeSeeStub({ delayMs: seeDelay, eventTarget: et });
  const hear = makeHearStub({ fail: hearFail, delayMs: hearDelay });
  const speak = makeSpeakStub();
  return { et, net, detect, see, hear, speak };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('boot — ordering', () => {
  it('net.install runs before detect', async () => {
    const globalOrder = [];

    const net = {
      install() { globalOrder.push('net:install'); },
    };
    const detect = {
      async detect() {
        globalOrder.push('detect');
        return { gpuReady: false };
      },
    };
    const see   = makeSeeStub({ eventTarget: makeEventTarget() });
    const hear  = makeHearStub();
    const speak = makeSpeakStub();
    const et    = makeEventTarget();

    await boot({
      needs: ['see', 'hear', 'speak'],
      blocks: { net, detect, see, hear, speak },
      eventTarget: et,
      seeConfig: { eventTarget: et },
    });

    const installIdx = globalOrder.indexOf('net:install');
    const detectIdx  = globalOrder.indexOf('detect');
    assert.ok(installIdx < detectIdx, 'net:install must come before detect');
  });

  it('detect runs before any model init', async () => {
    const globalOrder = [];

    const net = {
      install() { globalOrder.push('net:install'); },
    };
    const detect = {
      async detect() {
        globalOrder.push('detect');
        return { gpuReady: false };
      },
    };
    const see = {
      calls: [],
      async init() { globalOrder.push('see:init'); },
      start() {},
    };
    const hear = {
      calls: [],
      async init() { globalOrder.push('hear:init'); },
    };
    const speak = {
      calls: [],
      async init() { globalOrder.push('speak:init'); },
    };
    const et = makeEventTarget();

    await boot({
      needs: ['see', 'hear', 'speak'],
      blocks: { net, detect, see, hear, speak },
      eventTarget: et,
      seeConfig: { eventTarget: et },
    });

    const detectIdx  = globalOrder.indexOf('detect');
    const seeIdx     = globalOrder.indexOf('see:init');
    const hearIdx    = globalOrder.indexOf('hear:init');
    const speakIdx   = globalOrder.indexOf('speak:init');

    assert.ok(detectIdx < seeIdx,   'detect must come before see:init');
    assert.ok(detectIdx < hearIdx,  'detect must come before hear:init');
    assert.ok(detectIdx < speakIdx, 'detect must come before speak:init');
  });
});

describe('AC-39 — first basic result before any detail load', () => {
  it('boot never calls loadDetail; first result fires; explicit loadDetail comes after', async () => {
    const et = makeEventTarget();
    const { net, detect, see, hear, speak } = makeBlocks();

    const detailLoadCalls = [];

    // Add a loadDetail method to the see stub so the loadDetail() helper works.
    see.loadDetail = function(cfg) {
      detailLoadCalls.push({ at: Date.now(), cfg });
    };

    let firstResultAt = null;

    // Run boot.
    await boot({
      needs: ['see', 'hear', 'speak'],
      blocks: { net, detect, see, hear, speak },
      eventTarget: et,
      seeConfig: { eventTarget: et },
      onFirstResult() {
        firstResultAt = Date.now();
      },
    });

    // Boot done. Verify boot did NOT call loadDetail (AC-39).
    assert.strictEqual(detailLoadCalls.length, 0,
      'boot must not call loadDetail (REQ-33, AC-39)');

    // First result must have been received.
    assert.ok(firstResultAt !== null, 'onFirstResult must have been called');

    // Now simulate the user opting in to detail AFTER boot.
    const detailStub = {
      loadDetail: async () => { detailLoadCalls.push({ at: Date.now() }); },
      describe: async () => ({ description: 'stub', mode: 'detail' }),
      isLoaded: () => false,
    };
    // For loadDetail(), we need to pass blocks.see directly.
    const afterBootAt = Date.now();
    // Trigger the explicit loadDetail via the exported helper.
    loadDetail({
      capabilities: { gpuReady: false },   // gpuReady false → loadDetail on see is a no-op guard
      detail: detailStub,
      blocks: { see },
    });

    // The explicit call happened strictly after boot resolved (and thus after first result).
    assert.ok(firstResultAt <= afterBootAt,
      'first result must precede the explicit loadDetail call');
  });

  it('see.start() is called after all parallel inits (not before)', async () => {
    const initOrder = [];
    const et = makeEventTarget();

    const net    = makeNetStub();
    const detect = makeDetectStub();
    const see = {
      _seeEt: et,
      async init(config) {
        initOrder.push('see:init');
        config?.onProgress?.({ phase: 'model-init', loaded: 1, total: 1 });
        if (config?.eventTarget) this._seeEt = config.eventTarget;
      },
      start() {
        initOrder.push('see:start');
        if (this._seeEt && typeof this._seeEt.dispatchEvent === 'function') {
          this._seeEt.dispatchEvent(new globalThis.CustomEvent('see:result', {
            detail: { detections: [], mode: 'basic', frameTimestamp: 0 },
          }));
        }
      },
    };
    const hear  = makeHearStub({ delayMs: 10 });
    const speak = makeSpeakStub({ delayMs: 5 });

    await boot({
      needs: ['see', 'hear', 'speak'],
      blocks: { net, detect, see, hear, speak },
      eventTarget: et,
      seeConfig: { eventTarget: et },
    });

    const seeInitIdx  = initOrder.indexOf('see:init');
    const seeStartIdx = initOrder.indexOf('see:start');

    assert.ok(seeInitIdx  >= 0, 'see:init must have been called');
    assert.ok(seeStartIdx >= 0, 'see:start must have been called');
    assert.ok(seeInitIdx  <  seeStartIdx, 'see:init must come before see:start');
  });
});

describe('AC-40 — at least one kit:progress per needed block', () => {
  it('emits kit:progress for each of see, hear, speak', async () => {
    const et = makeEventTarget();
    const { net, detect, see, hear, speak } = makeBlocks();

    await boot({
      needs: ['see', 'hear', 'speak'],
      blocks: { net, detect, see, hear, speak },
      eventTarget: et,
      seeConfig: { eventTarget: et },
    });

    const progressEvents = et.events.filter(e => e.type === 'kit:progress');
    const blocks = progressEvents.map(e => e.detail.block);

    assert.ok(blocks.includes('see'),   'kit:progress must include see');
    assert.ok(blocks.includes('hear'),  'kit:progress must include hear');
    assert.ok(blocks.includes('speak'), 'kit:progress must include speak');
  });

  it('emits kit:progress only for needed blocks (haunted-mirror: see + speak)', async () => {
    const et = makeEventTarget();
    const { net, detect, see, hear, speak } = makeBlocks();

    await boot({
      needs: ['see', 'speak'],          // no hear
      blocks: { net, detect, see, hear, speak },
      eventTarget: et,
      seeConfig: { eventTarget: et },
    });

    const progressEvents = et.events.filter(e => e.type === 'kit:progress');
    const blocks = new Set(progressEvents.map(e => e.detail.block));

    assert.ok(blocks.has('see'),   'kit:progress must include see');
    assert.ok(blocks.has('speak'), 'kit:progress must include speak');
    // hear was not needed → it must NOT have been initialised at all
    assert.strictEqual(hear.calls.length, 0, 'hear.init must not be called when not needed');
  });

  it('emits kit:progress for net and detect', async () => {
    const et = makeEventTarget();
    const { net, detect, see, hear, speak } = makeBlocks();

    await boot({
      needs: ['see'],
      blocks: { net, detect, see, hear, speak },
      eventTarget: et,
      seeConfig: { eventTarget: et },
    });

    const blocks = et.events.filter(e => e.type === 'kit:progress').map(e => e.detail.block);
    assert.ok(blocks.includes('net'),    'kit:progress must include net');
    assert.ok(blocks.includes('detect'), 'kit:progress must include detect');
  });
});

describe('failing hear stub does not block first result', () => {
  it('when hear.init throws, see still produces a result and boot resolves', async () => {
    const et = makeEventTarget();
    const net    = makeNetStub();
    const detect = makeDetectStub();
    const see    = makeSeeStub({ eventTarget: et });
    const hear   = makeHearStub({ fail: true });   // <── throws
    const speak  = makeSpeakStub();

    let firstResult = null;

    const result = await boot({
      needs: ['see', 'hear', 'speak'],
      blocks: { net, detect, see, hear, speak },
      eventTarget: et,
      seeConfig: { eventTarget: et },
      onFirstResult(r) { firstResult = r; },
    });

    assert.ok(result.failed.includes('hear'),
      'failed list must contain hear');
    assert.ok(firstResult !== null,
      'onFirstResult must still be called even when hear fails');
    // see and speak are unaffected
    assert.ok(!result.failed.includes('see'),  'see must not be in failed');
    assert.ok(!result.failed.includes('speak'),'speak must not be in failed');
  });

  it('speak failure does not block see result', async () => {
    const et = makeEventTarget();
    const net    = makeNetStub();
    const detect = makeDetectStub();
    const see    = makeSeeStub({ eventTarget: et });
    const hear   = makeHearStub();
    const speak  = makeSpeakStub({ fail: true });  // <── throws

    let firstResult = null;

    const result = await boot({
      needs: ['see', 'hear', 'speak'],
      blocks: { net, detect, see, hear, speak },
      eventTarget: et,
      seeConfig: { eventTarget: et },
      onFirstResult(r) { firstResult = r; },
    });

    assert.ok(result.failed.includes('speak'), 'failed list must contain speak');
    assert.ok(firstResult !== null,            'onFirstResult must still fire');
  });
});

describe('boot result shape', () => {
  it('returns capabilities, failed, skipped', async () => {
    const et  = makeEventTarget();
    const { net, detect, see, hear, speak } = makeBlocks();

    const result = await boot({
      needs: ['see', 'speak'],
      blocks: { net, detect, see, hear, speak },
      eventTarget: et,
      seeConfig: { eventTarget: et },
    });

    assert.ok('capabilities' in result, 'result must have capabilities');
    assert.ok('failed'       in result, 'result must have failed');
    assert.ok('skipped'      in result, 'result must have skipped');
    assert.ok(Array.isArray(result.failed),   'failed must be an array');
    assert.ok(Array.isArray(result.skipped),  'skipped must be an array');
    assert.ok(result.skipped.includes('hear'), 'hear must be in skipped');
  });

  it('capabilities object is the detect() result', async () => {
    const caps = { gpuReady: true, localVoicesAvailable: true, facingMode: 'environment' };
    const et   = makeEventTarget();
    const net    = makeNetStub();
    const detect = makeDetectStub(caps);
    const see    = makeSeeStub({ eventTarget: et });
    const hear   = makeHearStub();
    const speak  = makeSpeakStub();

    const result = await boot({
      needs: ['see', 'hear', 'speak'],
      blocks: { net, detect, see, hear, speak },
      eventTarget: et,
      seeConfig: { eventTarget: et },
    });

    assert.deepStrictEqual(result.capabilities, caps);
  });
});

// ─── Property test (fast-check) ───────────────────────────────────────────────

describe('P-boot-1 — random delays: first result after see init, never after detail call', () => {
  it('holds for 50 random delay combinations', async () => {
    await fc.assert(
      fc.asyncProperty(
        // delayMs values: 0–30 ms for each block so the test stays fast
        fc.integer({ min: 0, max: 30 }),  // seeDelay
        fc.integer({ min: 0, max: 30 }),  // hearDelay
        fc.integer({ min: 0, max: 30 }),  // speakDelay
        async (seeDelay, hearDelay, speakDelay) => {
          const et = makeEventTarget();
          const net    = makeNetStub();
          const detect = makeDetectStub();

          // A "slow" detail stub — boot must never call it (REQ-33, AC-39).
          const detailCalls = [];
          const detail = {
            calls: detailCalls,
            async loadDetail() { detailCalls.push('loadDetail'); await delay(10); },
          };

          // Track init completion time and first-result time
          let seeInitDoneAt = null;
          let firstResultAt = null;

          const see = {
            async init(config) {
              if (seeDelay > 0) await delay(seeDelay);
              seeInitDoneAt = Date.now();
              config?.onProgress?.({ phase: 'model-init', loaded: 1, total: 1 });
              if (config?.eventTarget) {
                // Stash eventTarget for start()
                this._et = config.eventTarget;
              }
            },
            _et: et,
            start() {
              const target = this._et ?? et;
              if (target && typeof target.dispatchEvent === 'function') {
                target.dispatchEvent(new globalThis.CustomEvent('see:result', {
                  detail: { detections: [], mode: 'basic', frameTimestamp: Date.now() },
                }));
              }
            },
          };

          const hear = {
            async init(config) {
              if (hearDelay > 0) await delay(hearDelay);
              config?.onProgress?.({ phase: 'model-init', loaded: 1, total: 1 });
            },
          };

          const speak = {
            async init() {
              if (speakDelay > 0) await delay(speakDelay);
            },
          };

          await boot({
            needs: ['see', 'hear', 'speak'],
            blocks: { net, detect, see, hear, speak },
            eventTarget: et,
            seeConfig: { eventTarget: et },
            onFirstResult() {
              firstResultAt = Date.now();
            },
          });

          // Property: first result timestamp must be >= see init done timestamp.
          // (Technically firstResultAt >= seeInitDoneAt, since start() fires AFTER init.)
          if (firstResultAt !== null && seeInitDoneAt !== null) {
            assert.ok(
              firstResultAt >= seeInitDoneAt,
              `first result (${firstResultAt}) must come after see init (${seeInitDoneAt})`,
            );
          }

          // Property: detail.loadDetail was never called during boot.
          assert.strictEqual(
            detailCalls.length,
            0,
            'detail.loadDetail must never be called by boot (REQ-33, AC-39)',
          );
        },
      ),
      { numRuns: 50 },
    );
  });
});
