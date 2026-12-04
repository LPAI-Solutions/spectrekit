/**
 * tests/button-after-key.test.js
 *
 * Describe and Find after a key press. The key press starts the cycle in
 * keydown, and a click that the same key press still produces must not start
 * a second one. A later click (mouse, or the activate command of a screen
 * reader) is a new press and must count. The page disables the button while
 * it works, so the button itself often gets no keyup.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import * as mirrorUi from '../apps/haunted-mirror/ui.js';
import * as findUi from '../apps/find-by-voice/ui.js';

for (const [name, ui, id, bind] of [
  ['Describe', mirrorUi, 'describe-btn', 'bindDescribeButton'],
  ['Find', findUi, 'find-btn', 'bindFindButton'],
]) {
  describe(`${name} after a key press`, () => {
    let listeners;
    let starts;
    const fire = (type, init = {}) => {
      const ev = { type, prevented: false, preventDefault() { ev.prevented = true; }, ...init };
      for (const cb of listeners[type] ?? []) cb(ev);
      return ev;
    };

    beforeEach(() => {
      listeners = {};
      starts = 0;
      const button = { addEventListener(type, cb) { (listeners[type] ??= []).push(cb); } };
      ui._setDocument({ getElementById: (wanted) => (wanted === id ? button : null) });
      ui[bind](() => { starts += 1; });
    });
    afterEach(() => ui._reset());

    for (const key of ['Enter', ' ']) {
      const label = key === ' ' ? 'Space' : key;

      it(`${label}: the click of the same key press is absorbed, a later click counts`, (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        fire('keydown', { key });
        fire('click');
        assert.equal(starts, 1, 'one key press, one start');
        fire('click');
        assert.equal(starts, 2);
      });

      it(`${label} without a click of its own: the next click is not swallowed`, (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        fire('keydown', { key });
        t.mock.timers.tick(1000);
        fire('click');
        assert.equal(starts, 2);
      });

      it(`${label} held down: one start, also when the click comes after a long hold`, (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        fire('keydown', { key });
        for (let i = 0; i < 60; i += 1) {
          t.mock.timers.tick(33);
          assert.equal(fire('keydown', { key, repeat: true }).prevented, true);
        }
        fire('click');
        assert.equal(starts, 1);
      });
    }
  });
}
