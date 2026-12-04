/**
 * Tests for apps/find-by-voice/search-loop.js (task 5).
 * Node only: fake clock, fake timers, EventTarget with see:result events.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import {
  search,
  MIN_INTERVAL_MS,
  SIDE_REPORT_INTERVAL_MS,
  STABLE_FRAMES,
  SEARCH_TIMEOUT_MS,
  TIMEOUT_MESSAGE,
} from '../apps/find-by-voice/search-loop.js';

function rig(extra = {}) {
  const target = new EventTarget();
  const clock = { t: 1000 };
  const timers = [];
  const calls = { found: [], timeout: [], error: [], frames: 0 };
  const config = {
    targetClass: 'cup',
    stableFrames: 1, // one picture is enough here; the tests at the end use the default
    eventTarget: target,
    now: () => clock.t,
    setTimeout: (fn, ms) => {
      const h = { fn, ms, cleared: false };
      timers.push(h);
      return h;
    },
    clearTimeout: (h) => {
      if (h) h.cleared = true;
    },
    onFound: (r) => calls.found.push(r),
    onTimeout: (m) => calls.timeout.push(m),
    onError: (e) => calls.error.push(e),
    onFrame: () => { calls.frames += 1; },
    ...extra,
  };
  const emit = (detections) =>
    target.dispatchEvent(new CustomEvent('see:result', { detail: { detections } }));
  const det = (label, side = 'left') => ({
    label, side, score: 0.9, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
  });
  return { target, clock, timers, calls, config, emit, det };
}

test('constants', () => {
  assert.equal(MIN_INTERVAL_MS, 500);
  assert.equal(SIDE_REPORT_INTERVAL_MS, 2000);
  assert.equal(SEARCH_TIMEOUT_MS, 60000);
});

test('rate limit: 5 events within 500 ms process one frame', () => {
  const r = rig();
  const p = search(r.config);
  for (let i = 0; i < 5; i += 1) {
    r.emit([r.det('chair')]);
    r.clock.t += 90; // 5 events span 360 ms
  }
  assert.equal(r.calls.frames, 1);
  p.cancel();
});

test('rate limit: a frame 500 ms later is processed', () => {
  const r = rig();
  const p = search(r.config);
  r.emit([r.det('chair')]);
  r.clock.t += 500;
  r.emit([r.det('chair')]);
  assert.equal(r.calls.frames, 2);
  p.cancel();
});

test('rate limit cannot be configured faster than 2 fps', () => {
  const r = rig({ minIntervalMs: 10 });
  const p = search(r.config);
  r.emit([r.det('chair')]);
  r.clock.t += 100;
  r.emit([r.det('chair')]);
  assert.equal(r.calls.frames, 1);
  p.cancel();
});

test('property: processed frames never exceed 1 per 500 ms', () => {
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 800 }), { maxLength: 60 }), (gaps) => {
      const r = rig();
      const p = search(r.config);
      const times = [];
      for (const g of gaps) {
        r.clock.t += g;
        const before = r.calls.frames;
        r.emit([r.det('chair')]);
        if (r.calls.frames > before) times.push(r.clock.t);
      }
      for (let i = 1; i < times.length; i += 1) {
        assert.ok(times[i] - times[i - 1] >= MIN_INTERVAL_MS);
      }
      p.cancel();
    }),
  );
});

test('match: onFound called with side and box; promise resolves found', async () => {
  const r = rig();
  const p = search(r.config);
  r.emit([r.det('chair', 'right'), r.det('cup', 'left')]);
  assert.equal(r.calls.found.length, 1);
  assert.equal(r.calls.found[0].side, 'left');
  assert.equal(r.calls.found[0].first, true);
  assert.deepEqual(r.calls.found[0].box, { x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
  assert.deepEqual(await p, { outcome: 'found' });
  p.cancel();
});

test('match: the search timer is cleared on find', () => {
  const r = rig();
  const p = search(r.config);
  r.emit([r.det('cup')]);
  assert.equal(r.timers[0].cleared, true);
  p.cancel();
});

test('matching uses the raw label (tvmonitor), not the spoken name', () => {
  const r = rig({ targetClass: 'tvmonitor' });
  const p = search(r.config);
  r.emit([r.det('TV')]);
  assert.equal(r.calls.found.length, 0);
  r.clock.t += 500;
  r.emit([r.det('tvmonitor', 'center')]);
  assert.equal(r.calls.found[0].side, 'center');
  p.cancel();
});

test('non-matching label: onFound not called', () => {
  const r = rig();
  const p = search(r.config);
  r.emit([r.det('chair'), r.det('bottle')]);
  assert.equal(r.calls.found.length, 0);
  p.cancel();
});

test('timeout: fires after SEARCH_TIMEOUT_MS with the message, not found', async () => {
  const r = rig();
  const p = search(r.config);
  assert.equal(r.timers[0].ms, SEARCH_TIMEOUT_MS);
  r.timers[0].fn();
  assert.deepEqual(await p, { outcome: 'timeout' });
  assert.deepEqual(r.calls.timeout, ['I could not see it yet. Try turning slowly.']);
  assert.equal(TIMEOUT_MESSAGE, r.calls.timeout[0]);
  assert.equal(r.calls.found.length, 0);
  // Later frames are ignored.
  r.emit([r.det('cup')]);
  assert.equal(r.calls.found.length, 0);
});

test('timeout is configurable', () => {
  const r = rig({ timeoutMs: 1234 });
  const p = search(r.config);
  assert.equal(r.timers[0].ms, 1234);
  p.cancel();
});

test('cancel before timeout: no found, no timeout callback', async () => {
  const r = rig();
  const p = search(r.config);
  p.cancel();
  assert.deepEqual(await p, { outcome: 'cancelled' });
  assert.equal(r.timers[0].cleared, true);
  r.emit([r.det('cup')]);
  r.timers[0].fn();
  assert.equal(r.calls.found.length, 0);
  assert.equal(r.calls.timeout.length, 0);
});

test('cancel after find stops side-change reports', () => {
  const r = rig();
  const p = search(r.config);
  r.emit([r.det('cup', 'left')]);
  p.cancel();
  r.clock.t += 5000;
  r.emit([r.det('cup', 'right')]);
  assert.equal(r.calls.found.length, 1);
});

test('side change: reported after 2 s, not within 2 s', () => {
  const r = rig();
  const p = search(r.config);
  r.emit([r.det('cup', 'left')]);
  assert.equal(r.calls.found.length, 1);

  r.clock.t += 500;
  r.emit([r.det('cup', 'right')]); // changed, too early
  assert.equal(r.calls.found.length, 1);

  r.clock.t += 500; // 1000 ms since report, same side as before is not a change
  r.emit([r.det('cup', 'left')]);
  assert.equal(r.calls.found.length, 1);

  r.clock.t += 1000; // 2000 ms since report
  r.emit([r.det('cup', 'right')]);
  assert.equal(r.calls.found.length, 2);
  assert.equal(r.calls.found[1].side, 'right');
  assert.equal(r.calls.found[1].first, false);
  p.cancel();
});

test('same side again after 2 s is not reported', () => {
  const r = rig();
  const p = search(r.config);
  r.emit([r.det('cup', 'left')]);
  r.clock.t += 3000;
  r.emit([r.det('cup', 'left')]);
  assert.equal(r.calls.found.length, 1);
  p.cancel();
});

test('object leaves the picture: silent, then a new side is reported', () => {
  const r = rig();
  const p = search(r.config);
  r.emit([r.det('cup', 'left')]);
  r.clock.t += 2500;
  r.emit([]);
  assert.equal(r.calls.found.length, 1);
  assert.equal(r.calls.timeout.length, 0);
  r.clock.t += 500;
  r.emit([r.det('cup', 'center')]);
  assert.equal(r.calls.found.length, 2);
  p.cancel();
});

test('see:error ends the search once with the error', async () => {
  const r = rig();
  const p = search(r.config);
  const fire = () =>
    r.target.dispatchEvent(
      new CustomEvent('see:error', { detail: { code: 'frames-failing', message: 'x' } }),
    );
  fire();
  fire();
  assert.deepEqual(await p, { outcome: 'error' });
  assert.equal(r.calls.error.length, 1);
  assert.equal(r.calls.error[0].code, 'frames-failing');
  assert.equal(r.timers[0].cleared, true);
});

test('bad config throws', () => {
  assert.throws(() => search({ onFound() {} }), TypeError);
  assert.throws(() => search({ targetClass: 'cup' }), TypeError);
});

test('detections without box or side are ignored', () => {
  const r = rig();
  const p = search(r.config);
  r.emit([{ label: 'cup', score: 0.9 }]);
  assert.equal(r.calls.found.length, 0);
  p.cancel();
});

// ─── Stable side (team change 4 Dec, outside Kiro, with our AI assistant) ─────────────

/** Default number of pictures, one every 500 ms; cx is the centre in the picture. */
function stableRig(extra = {}) {
  const r = rig({ stableFrames: undefined, facesUser: () => false, ...extra });
  const p = search(r.config);
  return {
    ...r,
    p,
    sides: () => r.calls.found.map((f) => f.side),
    see(...centres) {
      for (const cx of centres) {
        r.emit(cx === null ? [] : [{ ...r.det('cup'), box: { x: cx - 0.1, y: 0.1, w: 0.2, h: 0.2 } }]);
        r.clock.t += 500;
      }
    },
  };
}

test('stable side: the first picture is not announced, the second in a row is', () => {
  assert.equal(STABLE_FRAMES, 2);
  const r = stableRig();
  r.see(0.8);
  assert.deepEqual(r.sides(), []);
  assert.equal(r.p.currentSide(), null);
  r.see(0.8);
  assert.deepEqual(r.sides(), ['right']);
  assert.equal(r.p.currentSide(), 'right');
  r.p.cancel();
});

test('stable side: an object moved in from the right is announced where it stops', () => {
  const r = stableRig();
  r.see(0.9, 0.5, 0.5);
  assert.deepEqual(r.sides(), ['center']);
  r.p.cancel();
});

test('stable side: one wrong picture changes nothing', () => {
  const r = stableRig();
  r.see(0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.9, 0.2, 0.2, 0.2);
  assert.deepEqual(r.sides(), ['left']);
  r.p.cancel();
});

test('stable side: one picture without the object is forgiven, two start over', () => {
  const one = stableRig();
  one.see(0.2, null, 0.2);
  assert.deepEqual(one.sides(), ['left']);
  one.p.cancel();
  const two = stableRig();
  two.see(0.2, null, null, 0.2);
  assert.deepEqual(two.sides(), []);
  two.see(0.2, null, null);
  assert.deepEqual(two.sides(), ['left']);
  assert.equal(two.p.currentSide(), null, 'gone: no side is known');
  two.p.cancel();
});

test('stable side: no flutter at the border of the middle third, for both cameras', () => {
  for (const faces of [false, true]) {
    const r = stableRig({ facesUser: () => faces });
    r.see(0.5, 0.5);
    for (let i = 0; i < 12; i += 1) r.see(0.65, 0.65, 0.685, 0.685);
    assert.deepEqual(r.sides(), ['center']);
    r.see(0.75, 0.75);
    assert.deepEqual(r.sides(), ['center', faces ? 'left' : 'right']);
    r.p.cancel();
  }
});

test('while the old side is still being announced, a new stable side does not wait 2 s', () => {
  let announcing = true;
  const r = stableRig({ isAnnouncing: () => announcing });
  r.see(0.8, 0.8, 0.2, 0.2);
  assert.deepEqual(r.sides(), ['right', 'left']);
  announcing = false;
  r.see(0.8, 0.8);
  assert.deepEqual(r.sides(), ['right', 'left'], 'spoken to its end: at most every 2 s');
  r.see(0.8, 0.8);
  assert.deepEqual(r.sides(), ['right', 'left', 'right']);
  r.p.cancel();
});

test('property: whatever happened before, the side reported last is the one where the object rests', () => {
  fc.assert(fc.property(
    fc.array(fc.option(fc.double({ min: 0.1, max: 0.9, noNaN: true })), { maxLength: 30 }),
    fc.constantFrom([0.15, 'left'], [0.5, 'center'], [0.85, 'right']),
    fc.boolean(),
    (path, [rest, side], faces) => {
      const r = stableRig({ facesUser: () => faces });
      r.see(...path, ...Array(8).fill(faces ? 1 - rest : rest));
      assert.equal(r.sides().at(-1), side);
      r.p.cancel();
    },
  ));
});
