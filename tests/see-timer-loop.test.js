/**
 * tests/see-timer-loop.test.js
 *
 * F12: the see loop must not depend on rendering callbacks. Chrome pauses
 * requestAnimationFrame for a covered window, so the loop is driven by a
 * timer. Fake timers (node:test mock.timers) replace setTimeout; a
 * requestAnimationFrame that never calls back stands in for the covered
 * window. REQ-40, AC-53 – AC-55.
 */

import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';

import { init, start, stop, _reset } from '../kit/see/index.js';

/** Let pending promise continuations run (setImmediate is not mocked). */
const flush = () => new Promise((r) => setImmediate(r));

function setup(runBasic, extra = {}) {
  const ctx = { events: [], delays: [] };
  const track = { stop() {}, getSettings: () => ({ facingMode: 'environment' }) };
  ctx.config = {
    stream: { getVideoTracks: () => [track], getTracks: () => [track] },
    createVideoElement: () => ({ srcObject: null, play: async () => {}, pause() {} }),
    runBasic,
    eventTarget: { dispatchEvent(ev) { ctx.events.push(ev); } },
    ...extra,
  };
  return ctx;
}

/** Advance the fake clock by ms, then let async work finish; repeat. */
async function advance(ms, times = 1) {
  for (let i = 0; i < times; i += 1) {
    await flush();
    mock.timers.tick(ms);
    await flush();
  }
}

const kinds = (ctx, type) => ctx.events.filter((e) => e.type === type);

const origError = console.error;
const origRaf = globalThis.requestAnimationFrame;
let rafCalls;

beforeEach(() => {
  _reset();
  console.error = () => {};
  // A window that is covered: requestAnimationFrame exists but never calls back.
  rafCalls = 0;
  globalThis.requestAnimationFrame = () => { rafCalls += 1; return 0; };
  mock.timers.enable({ apis: ['setTimeout'] });
});

afterEach(() => {
  stop();
  _reset();
  mock.timers.reset();
  console.error = origError;
  if (origRaf === undefined) delete globalThis.requestAnimationFrame;
  else globalThis.requestAnimationFrame = origRaf;
});

describe('kit/see — timer-driven loop (F12)', () => {
  it('requestAnimationFrame never calls back: the loop still produces results (AC-53)', async () => {
    const ctx = setup(async () => [
      { label: 'cup', score: 0.9, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } },
    ]);
    await init(ctx.config);
    start();
    await advance(1, 5);

    assert.ok(kinds(ctx, 'see:result').length >= 3, 'results keep coming');
    assert.equal(rafCalls, 0, 'requestAnimationFrame is not used');
    assert.equal(kinds(ctx, 'see:result')[0].detail.detections[0].side, 'left');
  });

  it('normal case unchanged: one result per tick, none after stop() (AC-54)', async () => {
    let calls = 0;
    const ctx = setup(async () => { calls += 1; return []; });
    await init(ctx.config);
    start();
    await advance(1, 3);
    assert.equal(calls, 3);
    assert.equal(kinds(ctx, 'see:result').length, 3);

    stop();
    await advance(1, 3);
    assert.equal(calls, 3, 'no tick after stop()');
  });

  it('an injected requestFrame is still used instead of the timer (AC-54)', async () => {
    const frames = [];
    const ctx = setup(async () => [], { requestFrame: (cb) => { frames.push(cb); } });
    await init(ctx.config);
    start();
    await advance(1, 3);
    assert.equal(kinds(ctx, 'see:result').length, 0, 'timer is not used');
    assert.equal(frames.length, 1);

    frames.shift()();
    await flush();
    assert.equal(kinds(ctx, 'see:result').length, 1);
  });

  it('back-off unchanged: 5 attempts, delays 250/500/1000/2000, one see:error (AC-55)', async () => {
    let attempts = 0;
    const ctx = setup(
      async () => { attempts += 1; throw new Error('bad frame'); },
      {
        setTimeout: (cb, ms) => {
          ctx.delays.push(ms);
          return globalThis.setTimeout(cb, ms);
        },
      },
    );
    await init(ctx.config);
    start();
    await advance(4000, 12);

    assert.equal(attempts, 5);
    assert.deepEqual(ctx.delays, [250, 500, 1000, 2000]);
    assert.equal(kinds(ctx, 'see:error').length, 1);
    assert.equal(kinds(ctx, 'see:result').length, 0);
    assert.equal(rafCalls, 0);
  });

  it('back-off waits for its delay before the next attempt (AC-55)', async () => {
    let attempts = 0;
    const ctx = setup(async () => { attempts += 1; throw new Error('bad frame'); });
    await init(ctx.config);
    start();
    await advance(1);
    assert.equal(attempts, 1);

    await advance(249);
    assert.equal(attempts, 1, 'still waiting for the 250 ms back-off');
    await advance(1);
    await advance(1);
    assert.equal(attempts, 2);
  });
});
