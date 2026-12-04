/**
 * tests/side.test.js
 *
 * Tests for kit/see/side.js — toSide(cx, isFrontCamera).
 *
 * Acceptance criteria covered:
 *   AC-7: cx = 0.2 → 'left' (env), 'right' (front)
 *   AC-8: cx = 0.5 → 'center' for both facing modes
 *   AC-9: cx = 0.8 → 'right' (env), 'left' (front)
 *
 * Property tests (design.md §6):
 *   P-4: toSide(cx, false) for cx in [0, 1/3) is always 'left'
 *   P-5: toSide(cx, false) for cx in (2/3, 1] is always 'right'
 *   P-6: toSide(cx, true) mirrors toSide(cx, false): left↔right, center unchanged
 *
 * Also covers exact-boundary tests at cx = 1/3 and cx = 2/3.
 *
 * Uses node:test, node:assert, and fast-check.
 * No browser globals are needed; kit/see/side.js is pure and dependency-free.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { toSide } from '../kit/see/side.js';

// ─── Helpers ────────────────────────────────────────────────────────────────

// ─── Property ranges ───────────────────────────────────────────────────────
//
// The thresholds are 1/3 and 2/3. fc.float needs 32-bit bounds, so the ranges
// stop just short of them: fround(0.3333) < 1/3 and fround(0.6667) > 2/3.

// ─── Exact-boundary unit tests (AC-7, AC-8, AC-9) ──────────────────────────

describe('toSide — unit tests', () => {
  // AC-7
  it('cx = 0.2, env camera → left', () => {
    assert.equal(toSide(0.2, false), 'left');
  });
  it('cx = 0.2, front camera → right (mirror)', () => {
    assert.equal(toSide(0.2, true), 'right');
  });

  // AC-8
  it('cx = 0.5, env camera → center', () => {
    assert.equal(toSide(0.5, false), 'center');
  });
  it('cx = 0.5, front camera → center (mirror preserves center)', () => {
    assert.equal(toSide(0.5, true), 'center');
  });

  // AC-9
  it('cx = 0.8, env camera → right', () => {
    assert.equal(toSide(0.8, false), 'right');
  });
  it('cx = 0.8, front camera → left (mirror)', () => {
    assert.equal(toSide(0.8, true), 'left');
  });

  // Exact-boundary at 1/3 — the threshold itself is 'center' (design §3.3).
  it('cx = 1/3 exactly, env camera → center', () => {
    assert.equal(toSide(1 / 3, false), 'center');
  });
  it('cx = 1/3 exactly, front camera → center', () => {
    assert.equal(toSide(1 / 3, true), 'center');
  });

  // Exact-boundary at 2/3 — 2/3 is in the center band; > 2/3 is right.
  it('cx = 2/3 exactly, env camera → center', () => {
    assert.equal(toSide(2 / 3, false), 'center');
  });
  it('cx = 2/3 exactly, front camera → center', () => {
    assert.equal(toSide(2 / 3, true), 'center');
  });

  // The middle third (4 Dec 2026): these were left and right before.
  it('just inside the middle third → center, for both cameras', () => {
    for (const cx of [0.334, 0.35, 0.39, 0.61, 0.65, 0.666]) {
      assert.equal(toSide(cx, false), 'center', `cx=${cx}`);
      assert.equal(toSide(cx, true), 'center', `cx=${cx}, mirrored`);
    }
  });
  it('just outside the middle third → a side, swapped for the front camera', () => {
    assert.equal(toSide(0.333, false), 'left');
    assert.equal(toSide(0.333, true), 'right');
    assert.equal(toSide(0.667, false), 'right');
    assert.equal(toSide(0.667, true), 'left');
  });

  // Edges of the full range
  it('cx = 0 (leftmost edge), env camera → left', () => {
    assert.equal(toSide(0, false), 'left');
  });
  it('cx = 1 (rightmost edge), env camera → right', () => {
    assert.equal(toSide(1, false), 'right');
  });
});

// ─── Property tests (P-4, P-5, P-6) ────────────────────────────────────────

describe('toSide — property tests', () => {
  /**
   * P-4: toSide(cx, false) for cx in [0, 1/3) is always 'left'.
   *
   * We generate 32-bit floats in [0, 0.3333] (strictly below 1/3) with
   * noNaN: true to avoid NaN edge cases.
   */
  it('P-4: cx in [0, 1/3) → always left for env camera', () => {
    fc.assert(
      fc.property(
        fc.float({ min: 0, max: Math.fround(0.3333), noNaN: true }),
        (cx) => {
          assert.equal(toSide(cx, false), 'left');
        },
      ),
      { numRuns: 1000 },
    );
  });

  /**
   * P-5: toSide(cx, false) for cx in (2/3, 1] is always 'right'.
   *
   * We generate 32-bit floats in [0.6667, 1] (strictly above 2/3).
   */
  it('P-5: cx in (2/3, 1] → always right for env camera', () => {
    fc.assert(
      fc.property(
        fc.float({ min: Math.fround(0.6667), max: 1, noNaN: true }),
        (cx) => {
          assert.equal(toSide(cx, false), 'right');
        },
      ),
      { numRuns: 1000 },
    );
  });

  /**
   * P-6: toSide(cx, true) mirrors toSide(cx, false): left↔right, center unchanged.
   *
   * For any cx in [0, 1], the front-camera result is exactly the mirror of
   * the env-camera result.
   */
  it('P-6: front camera mirrors env camera (left↔right, center unchanged)', () => {
    fc.assert(
      fc.property(
        fc.float({ min: Math.fround(0), max: Math.fround(1), noNaN: true }),
        (cx) => {
          const env   = toSide(cx, false);
          const front = toSide(cx, true);

          if (env === 'center') {
            assert.equal(front, 'center', `cx=${cx}: center should be preserved`);
          } else if (env === 'left') {
            assert.equal(front, 'right', `cx=${cx}: left should mirror to right`);
          } else {
            // env === 'right'
            assert.equal(front, 'left', `cx=${cx}: right should mirror to left`);
          }
        },
      ),
      { numRuns: 1000 },
    );
  });
});
