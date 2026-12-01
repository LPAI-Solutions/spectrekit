/**
 * tests/see-backoff.test.js
 *
 * F2: kit/see/index.js back-off and stop after repeated frame failures.
 * Strict fakes only: runBasic, timer, frame scheduler and event target are
 * injected; no real timers, no browser. The frame scheduler and the timer
 * only queue callbacks; pump() runs them one at a time.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { init, start, stop, _reset } from '../kit/see/index.js';

const flush = () => new Promise((r) => setImmediate(r));

function setup(runBasic) {
  const ctx = { events: [], delays: [], timers: [], frames: [] };
  const track = { stop() {}, getSettings: () => ({ facingMode: 'environment' }) };
  ctx.config = {
    stream: { getVideoTracks: () => [track], getTracks: () => [track] },
    createVideoElement: () => ({ srcObject: null, play: async () => {}, pause() {} }),
    runBasic,
    eventTarget: { dispatchEvent(ev) { ctx.events.push(ev); } },
    requestFrame: (cb) => { ctx.frames.push(cb); },
    setTimeout: (cb, ms) => { ctx.delays.push(ms); ctx.timers.push(cb); return ctx.timers.length; },
  };
  return ctx;
}

/** Run queued frames and timers until none are left (bounded). */
async function pump(ctx, max = 200) {
  for (let i = 0; i < max; i += 1) {
    await flush();
    const job = ctx.frames.shift() ?? ctx.timers.shift();
    if (!job) return;
    job();
  }
  await flush();
}

const kinds = (ctx, type) => ctx.events.filter((e) => e.type === type);

const origError = console.error;
let errorCalls;

beforeEach(() => {
  _reset();
  errorCalls = [];
  console.error = (...args) => { errorCalls.push(args); };
});
afterEach(() => {
  console.error = origError;
  stop();
  _reset();
});

describe('kit/see — failing frames (F2)', () => {
  it('always failing: 5 attempts, back-off 250/500/1000/2000, one see:error, loop stopped, one console.error', async () => {
    let attempts = 0;
    const ctx = setup(async () => {
      attempts += 1;
      throw new Error('Unsupported input type: object');
    });
    await init(ctx.config);
    start();
    await pump(ctx);

    assert.equal(attempts, 5);
    assert.deepEqual(ctx.delays, [250, 500, 1000, 2000]);
    for (let i = 1; i < ctx.delays.length; i += 1) {
      assert.ok(ctx.delays[i] >= ctx.delays[i - 1], 'non-decreasing');
    }
    assert.ok(Math.max(...ctx.delays) <= 4000, 'capped at 4000');

    const errors = kinds(ctx, 'see:error');
    assert.equal(errors.length, 1);
    assert.deepEqual(errors[0].detail, {
      code: 'frames-failing',
      message: 'The camera picture could not be read. Please press Describe to try again.',
    });
    assert.equal(kinds(ctx, 'see:result').length, 0);
    assert.equal(errorCalls.length, 1, 'one console.error per failure streak');

    // The loop has stopped: nothing queued, no further attempts.
    assert.equal(ctx.frames.length, 0);
    assert.equal(ctx.timers.length, 0);
    assert.equal(attempts, 5);
  });

  it('fails twice then succeeds: no see:error, a see:result arrives, counter reset', async () => {
    let attempts = 0;
    const ctx = setup(async () => {
      attempts += 1;
      if (attempts <= 2) throw new Error('bad frame');
      if (attempts === 3) return [];
      // After the success the counter must be reset: two more failures
      // restart the back-off at 250 and still produce no see:error.
      if (attempts <= 5) throw new Error('bad frame again');
      stop();
      return [];
    });
    await init(ctx.config);
    start();
    await pump(ctx);

    assert.equal(attempts, 6);
    assert.equal(kinds(ctx, 'see:error').length, 0);
    assert.ok(kinds(ctx, 'see:result').length >= 1);
    assert.deepEqual(ctx.delays, [250, 500, 250, 500]);
    assert.equal(errorCalls.length, 2, 'one console.error per streak');
  });

  it('start() after a see:error restarts the loop with a fresh counter', async () => {
    let fail = true;
    const ctx = setup(async () => {
      if (fail) throw new Error('bad');
      stop();
      return [];
    });
    await init(ctx.config);
    start();
    await pump(ctx);
    assert.equal(kinds(ctx, 'see:error').length, 1);

    // The stream is kept after see:error, so start() works again.
    fail = false;
    start();
    await pump(ctx);
    assert.equal(kinds(ctx, 'see:result').length, 1);
    assert.equal(kinds(ctx, 'see:error').length, 1, 'no second error');
  });
});
