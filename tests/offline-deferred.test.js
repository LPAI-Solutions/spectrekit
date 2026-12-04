/**
 * tests/offline-deferred.test.js — createDeferredRegistration (finding F12).
 *
 * The offline worker downloads about 42 MB. It must not start while the
 * first model load and the first frame run, so the apps register it after
 * the first result or after an idle delay. Purpose-built fake timers.
 * → REQ-HM-44, REQ-FV-49 / AC-HM-51, AC-FV-54
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  createDeferredRegistration,
  IDLE_REGISTER_MS,
} from '../kit/offline/register.js';

function makeFakeTimer() {
  const t = {
    delays: [],
    cbs: [],
    cleared: [],
    setTimeout(cb, ms) { t.delays.push(ms); t.cbs.push(cb); return t.cbs.length; },
    clearTimeout(id) { t.cleared.push(id); },
    /** Run the callback of the timer that is still pending (not cleared). */
    fire() {
      const open = t.cbs.map((cb, i) => [cb, i + 1]).filter(([, id]) => !t.cleared.includes(id));
      assert.ok(open.length > 0, 'a timer is pending');
      const [cb, id] = open[open.length - 1];
      t.cleared.push(id); // a timer that has run is spent
      cb();
    },
    pending() { return t.cbs.filter((_, i) => !t.cleared.includes(i + 1)).length; },
  };
  return t;
}

function make(registerImpl) {
  const timer = makeFakeTimer();
  const calls = [];
  const reg = createDeferredRegistration({
    register: async () => { calls.push('register'); return registerImpl?.(); },
    setTimeout: timer.setTimeout,
    clearTimeout: timer.clearTimeout,
  });
  return { reg, timer, calls };
}

describe('createDeferredRegistration', () => {
  it('the idle delay is 30 s', () => {
    assert.equal(IDLE_REGISTER_MS, 30000);
    const { reg, timer } = make();
    reg.arm();
    assert.deepEqual(timer.delays, [30000]);
  });

  it('does not register before the first result or the idle delay', () => {
    const { reg, calls } = make();
    assert.deepEqual(calls, []);
    reg.arm();
    reg.hold();
    reg.release();
    assert.deepEqual(calls, []);
    assert.equal(reg.started(), false);
  });

  it('registers after the first result, once', () => {
    const { reg, timer, calls } = make();
    reg.arm();
    reg.hold();
    reg.trigger();
    reg.trigger();
    assert.deepEqual(calls, ['register']);
    assert.equal(reg.started(), true);
    assert.equal(timer.pending(), 0, 'idle timer cleared');
    reg.arm();
    reg.release();
    assert.equal(timer.pending(), 0, 'nothing is armed after registration');
  });

  it('registers after the idle delay when no cycle happens, once', () => {
    const { reg, timer, calls } = make();
    reg.arm();
    timer.fire();
    assert.deepEqual(calls, ['register']);
    reg.trigger();
    assert.deepEqual(calls, ['register']);
  });

  it('hold stops the idle timer (a cycle is running), release starts it again', () => {
    const { reg, timer, calls } = make();
    reg.arm();
    assert.equal(timer.pending(), 1);
    reg.hold();
    assert.equal(timer.pending(), 0);
    reg.release();
    assert.equal(timer.pending(), 1);
    timer.fire();
    assert.deepEqual(calls, ['register']);
  });

  it('arming twice leaves one timer', () => {
    const { reg, timer } = make();
    reg.arm();
    reg.arm();
    assert.equal(timer.pending(), 1);
  });

  it('a rejecting registration is harmless', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const { reg } = make(() => { throw new Error('SecurityError'); });
    assert.doesNotThrow(() => reg.trigger());
    await new Promise((r) => setImmediate(r));
    assert.equal(warn.mock.callCount(), 1);
    assert.equal(reg.started(), true);
  });

  it('a registration that throws synchronously is harmless', (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const timer = makeFakeTimer();
    const reg = createDeferredRegistration({
      register: () => { throw new Error('sync'); },
      setTimeout: timer.setTimeout,
      clearTimeout: timer.clearTimeout,
    });
    assert.doesNotThrow(() => reg.trigger());
    assert.equal(warn.mock.callCount(), 1);
  });

  it('works without a register function', () => {
    const reg = createDeferredRegistration({});
    assert.doesNotThrow(() => reg.trigger());
  });
});
