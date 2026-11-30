/**
 * tests/sentence.test.js
 *
 * Tests for kit/see/sentence.js — buildSentence(detections).
 *
 * Acceptance criteria covered:
 *   AC-16: Given three detections, the sentence contains exactly two object references.
 *   AC-17: Given one detection, the sentence matches 'A <label>. To your <side>.'
 *   AC-18: Given zero detections, the sentence is ''.
 *   AC-19: The function is pure and synchronous (no I/O, no state, input not mutated).
 *   AC-20: The sentence never exceeds 120 characters.
 *
 * Property tests (design.md §6):
 *   P-1: buildSentence(dets) contains at most 2 object references for any input array
 *   P-2: buildSentence([]) is always ''
 *   P-3: buildSentence output length ≤ 120 characters for any ≤10 detections
 *
 * Uses node:test, node:assert, and fast-check.
 * No browser globals are needed; kit/see/sentence.js is pure and dependency-free.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { buildSentence } from '../kit/see/sentence.js';

// ─── Arbitrary: Detection (design.md §2.1) ─────────────────────────────────
//
// label:  1–35 chars from 'a'–'h'. The safe alphabet guarantees a label can
//         never contain the substring 'your', so counting occurrences of
//         'your' in the output equals the number of object references (each
//         reference contributes exactly one 'your'). The 35-char cap keeps
//         the two-object template (2 + 35 + 9 + 6 + 7 + 35 + 9 + 6 + 1 = 110)
//         within the 120-character bound of AC-20 / P-3.
// score:  32-bit float in [0, 1] (fround-safe bounds, no NaN).
// box:    {x, y, w, h}, each a 32-bit float fraction in [0, 1].
// side:   'left' | 'center' | 'right'.
// mode:   'basic' | 'detail'.
// description: optional, present in detail mode only; unused by the builder.

const labelArb = fc
  .array(fc.constantFrom(...'abcdefgh'.split('')), { minLength: 1, maxLength: 35 })
  .map((chars) => chars.join(''));

const fractionArb = fc.float({
  min: Math.fround(0),
  max: Math.fround(1),
  noNaN: true,
});

const boxArb = fc.record({
  x: fractionArb,
  y: fractionArb,
  w: fractionArb,
  h: fractionArb,
});

const sideArb = fc.constantFrom('left', 'center', 'right');

const detectionArb = fc.record({
  label: labelArb,
  score: fractionArb,
  box: boxArb,
  side: sideArb,
  mode: fc.constantFrom('basic', 'detail'),
  description: fc.option(fc.constant('A cup on a table.'), { nil: undefined }),
});

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Count object references: each contributes exactly one 'your'. */
function countObjectReferences(sentence) {
  const matches = sentence.match(/your/g);
  return matches === null ? 0 : matches.length;
}

function makeDetection(overrides) {
  return {
    label: 'cup',
    score: 0.9,
    box: { x: 0.3, y: 0.3, w: 0.2, h: 0.2 },
    side: 'left',
    mode: 'basic',
    ...overrides,
  };
}

// ─── Unit tests (AC-16 – AC-20) ────────────────────────────────────────────

describe('buildSentence — unit tests', () => {
  // AC-18
  it('zero detections → empty string', () => {
    assert.equal(buildSentence([]), '');
  });

  // AC-17
  it('one detection → "A <label>. To your <side>."', () => {
    const det = makeDetection({ label: 'cup', side: 'left' });
    assert.equal(buildSentence([det]), 'A cup. To your left.');
  });

  it('one detection, other side values', () => {
    assert.equal(
      buildSentence([makeDetection({ label: 'chair', side: 'right' })]),
      'A chair. To your right.',
    );
    assert.equal(
      buildSentence([makeDetection({ label: 'laptop', side: 'center' })]),
      'A laptop. To your center.',
    );
  });

  // Two detections → both-object form (REQ-14)
  it('two detections → "A <l> to your <s1> and a <l2> to your <s2>."', () => {
    const near = makeDetection({
      label: 'cup', side: 'left',
      box: { x: 0.1, y: 0.7, w: 0.2, h: 0.2 }, // y+h = 0.9, closer
    });
    const far = makeDetection({
      label: 'bottle', side: 'right',
      box: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 }, // y+h = 0.3
    });
    assert.equal(
      buildSentence([far, near]), // input order must not matter
      'A cup to your left and a bottle to your right.',
    );
  });

  // AC-16
  it('three detections → exactly two object references, nearest two kept', () => {
    const nearest = makeDetection({
      label: 'zebra', side: 'center',
      box: { x: 0.4, y: 0.8, w: 0.2, h: 0.15 }, // y+h = 0.95
    });
    const middle = makeDetection({
      label: 'giraffe', side: 'left',
      box: { x: 0.1, y: 0.5, w: 0.2, h: 0.2 }, // y+h = 0.7
    });
    const farthest = makeDetection({
      label: 'elephant', side: 'right',
      box: { x: 0.7, y: 0.1, w: 0.2, h: 0.2 }, // y+h = 0.3, must be dropped
    });

    const sentence = buildSentence([farthest, nearest, middle]);
    assert.equal(countObjectReferences(sentence), 2);
    assert.ok(sentence.includes('zebra'));
    assert.ok(sentence.includes('giraffe'));
    assert.ok(!sentence.includes('elephant'));
  });

  it('more than three detections → still exactly two object references', () => {
    const dets = [];
    for (let i = 0; i < 7; i++) {
      dets.push(
        makeDetection({
          label: `thing${i}`,
          side: 'left',
          box: { x: 0.1, y: i * 0.1, w: 0.2, h: 0.2 },
        }),
      );
    }
    const sentence = buildSentence(dets);
    assert.equal(countObjectReferences(sentence), 2);
    // Highest y+h is i = 6 → thing6, then i = 5 → thing5
    assert.ok(sentence.includes('thing6'));
    assert.ok(sentence.includes('thing5'));
    assert.ok(!sentence.includes('thing4'));
  });

  it('orders by proximity: largest y+h first regardless of input order', () => {
    const a = makeDetection({
      label: 'a', box: { x: 0, y: 0.9, w: 0.05, h: 0.05 }, // y+h = 0.95
    });
    const b = makeDetection({
      label: 'b', box: { x: 0, y: 0.5, w: 0.05, h: 0.05 }, // y+h = 0.55
    });
    assert.ok(buildSentence([b, a]).startsWith('A a to your'));
    assert.ok(buildSentence([a, b]).startsWith('A a to your'));
  });

  it('breaks proximity ties by score descending', () => {
    const low = makeDetection({
      label: 'low', score: 0.3,
      box: { x: 0, y: 0.5, w: 0.1, h: 0.1 }, // y+h = 0.6
    });
    const high = makeDetection({
      label: 'high', score: 0.8,
      box: { x: 0, y: 0.5, w: 0.1, h: 0.1 }, // same y+h = 0.6
    });
    const sentence = buildSentence([low, high]);
    assert.ok(sentence.startsWith('A high'), `got: ${sentence}`);
  });

  it('empty result for empty array regardless of array freshness', () => {
    assert.equal(buildSentence([]), '');
    assert.equal(buildSentence([]), '');
  });

  // AC-19: purity — input is not mutated, output is deterministic
  it('does not mutate the input array or its detections', () => {
    const dets = [
      makeDetection({ label: 'b', box: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 } }),
      makeDetection({ label: 'a', box: { x: 0.1, y: 0.8, w: 0.1, h: 0.1 } }),
    ];
    const snapshot = JSON.stringify(dets);
    buildSentence(dets);
    assert.equal(JSON.stringify(dets), snapshot);
    assert.equal(buildSentence(dets), buildSentence(dets));
  });

  // AC-20: explicit worst-case length check
  it('output never exceeds 120 characters (worst case)', () => {
    const long1 = 'a'.repeat(35);
    const long2 = 'b'.repeat(35);
    const sentence = buildSentence([
      makeDetection({ label: long1, side: 'center', box: { x: 0, y: 0.9, w: 0.1, h: 0.05 } }),
      makeDetection({ label: long2, side: 'center', box: { x: 0, y: 0.5, w: 0.1, h: 0.1 } }),
    ]);
    assert.ok(sentence.length <= 120, `length was ${sentence.length}`);
  });
});

// ─── Property tests (P-1, P-2, P-3) ────────────────────────────────────────

describe('buildSentence — property tests', () => {
  /**
   * P-1: buildSentence(dets) contains at most 2 object references for any
   * input array. Object references are counted as occurrences of 'your',
   * which labels from the safe alphabet can never produce.
   */
  it('P-1: at most 2 object references for any input array', () => {
    fc.assert(
      fc.property(fc.array(detectionArb), (dets) => {
        const sentence = buildSentence(dets);
        assert.ok(
          countObjectReferences(sentence) <= 2,
          `too many object references in: ${JSON.stringify(sentence)}`,
        );
      }),
      { numRuns: 1000 },
    );
  });

  /**
   * P-2: buildSentence([]) is always ''.
   */
  it('P-2: empty array always yields the empty string', () => {
    fc.assert(
      fc.property(fc.constant(null), () => {
        assert.equal(buildSentence([]), '');
      }),
      { numRuns: 100 },
    );
  });

  /**
   * P-3: buildSentence output length ≤ 120 characters for any ≤10 detections.
   * Labels are capped at 35 characters by labelArb, so the two-object
   * template cannot exceed 110 characters.
   */
  it('P-3: output length ≤ 120 for any ≤10 detections', () => {
    fc.assert(
      fc.property(fc.array(detectionArb, { maxLength: 10 }), (dets) => {
        const sentence = buildSentence(dets);
        assert.ok(
          sentence.length <= 120,
          `length ${sentence.length} > 120 for: ${sentence}`,
        );
      }),
      { numRuns: 1000 },
    );
  });
});
