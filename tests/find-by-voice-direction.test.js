/**
 * tests/find-by-voice-direction.test.js
 *
 * Tests for apps/find-by-voice/direction.js (task 2).
 * AC-FV-20, AC-FV-21, AC-FV-26..29; property P-FV-6. Pure; no browser.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import {
  buildDirectionMessage,
  CLOSE_AREA,
  FAR_AREA,
  SIZE_CUE_NOTE,
} from '../apps/find-by-voice/direction.js';
import { spokenName } from '../kit/see/spoken-names.js';

const box = (w, h) => ({ x: 0.1, y: 0.1, w, h });

describe('buildDirectionMessage forms', () => {
  it('left', () => {
    assert.equal(buildDirectionMessage('cup', 'left').text, 'Cup, to your left.');
  });
  it('center says in front of you, never "to your center"', () => {
    const { text } = buildDirectionMessage('cup', 'center');
    assert.ok(text.includes('in front of you'));
    assert.ok(!text.includes('to your center'));
  });
  it('right', () => {
    assert.ok(buildDirectionMessage('cup', 'right').text.includes('to your right'));
  });
  it('potted plant, left', () => {
    assert.equal(buildDirectionMessage('potted plant', 'left').text, 'Potted plant, to your left.');
  });
  it('TV keeps its capitals', () => {
    assert.equal(buildDirectionMessage('TV', 'center').text, 'TV, in front of you.');
  });
  it('works with the kit spoken-names output for raw labels', () => {
    assert.equal(
      buildDirectionMessage(spokenName('tvmonitor'), 'right').text,
      'TV, to your right.',
    );
  });
  it('rejects an unknown side and an empty name', () => {
    assert.throws(() => buildDirectionMessage('cup', 'up'), TypeError);
    assert.throws(() => buildDirectionMessage('cup', 'toString'), TypeError);
    assert.throws(() => buildDirectionMessage('', 'left'), TypeError);
  });
});

describe('size cue', () => {
  it('large box adds close and the note', () => {
    const m = buildDirectionMessage('cup', 'left', box(0.5, 0.5));
    assert.equal(m.sizeCue, 'close');
    assert.ok(m.text.includes('close'));
    assert.equal(m.text, 'Cup, to your left, close.');
    assert.equal(m.note, SIZE_CUE_NOTE);
    assert.ok(m.note.includes('not that a distance has been measured'));
  });
  it('area exactly 0.25 is close', () => {
    assert.equal(CLOSE_AREA, 0.25);
    assert.equal(buildDirectionMessage('cup', 'left', box(0.5, 0.5)).sizeCue, 'close');
  });
  it('small box adds far', () => {
    assert.equal(FAR_AREA, 0.05);
    const m = buildDirectionMessage('cup', 'right', box(0.1, 0.1));
    assert.equal(m.sizeCue, 'far');
    assert.equal(m.text, 'Cup, to your right, far.');
  });
  it('area exactly 0.05 has no cue', () => {
    assert.equal(buildDirectionMessage('cup', 'left', box(0.25, 0.2)).sizeCue, undefined);
  });
  it('middle area has no cue', () => {
    const m = buildDirectionMessage('cup', 'left', box(0.3, 0.3));
    assert.equal(m.sizeCue, undefined);
    assert.equal(m.note, undefined);
    assert.equal(m.text, 'Cup, to your left.');
  });
  it('null, undefined and malformed boxes give no cue', () => {
    for (const b of [null, undefined, {}, { w: NaN, h: 1 }, 'x']) {
      const m = buildDirectionMessage('cup', 'left', b);
      assert.equal(m.sizeCue, undefined);
      assert.equal(m.text, 'Cup, to your left.');
    }
  });
  it('never mentions metres or distance in the spoken text', () => {
    fc.assert(
      fc.property(fc.constantFrom('left', 'center', 'right'), fc.double({ min: 0, max: 1, noNaN: true }), (side, a) => {
        const { text } = buildDirectionMessage('cup', side, box(a, 1));
        assert.ok(!/metre|meter|distance|\bcm\b/i.test(text));
      }),
    );
  });
});

describe('P-FV-6: depends only on name, side, box', () => {
  it('same input gives the same output', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1 }).filter((s) => s.trim() !== ''),
        fc.constantFrom('left', 'center', 'right'),
        fc.option(
          fc.record({
            x: fc.double({ min: 0, max: 1, noNaN: true }),
            y: fc.double({ min: 0, max: 1, noNaN: true }),
            w: fc.double({ min: 0, max: 1, noNaN: true }),
            h: fc.double({ min: 0, max: 1, noNaN: true }),
          }),
          { nil: null },
        ),
        (name, side, b) => {
          const a1 = buildDirectionMessage(name, side, b);
          const a2 = buildDirectionMessage(name, side, b ? { ...b } : b);
          assert.deepEqual(a1, a2);
          assert.ok(a1.text.endsWith('.'));
        },
      ),
    );
  });
});
