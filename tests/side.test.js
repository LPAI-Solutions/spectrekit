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
 *   P-4: toSide(cx, false) for cx in [0, 0.4) is always 'left'
 *   P-5: toSide(cx, false) for cx in (0.6, 1] is always 'right'
 *   P-6: toSide(cx, true) mirrors toSide(cx, false): left↔right, center unchanged
 *
 * Also covers exact-boundary tests at cx = 0.4 and cx = 0.6.
 *
 * Uses node:test, node:assert, and fast-check.
 * No browser globals are needed; kit/see/side.js is pure and dependency-free.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { toSide } from '../kit/see/side.js';

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * fc.float ranges must stay within 32-bit float bounds so the generated
 * value never accidentally rounds to a threshold boundary.
 *
 * We use Math.fround to get the nearest 32-bit float representation of a
 * constant, then advance/retreat by one ULP to stay strictly inside the
 * desired open interval.
 */

/** Largest 32-bit float strictly less than 0.4. */
const BELOW_04 = Math.fround(0.4) - Math.fround(Number.EPSILON) * Math.fround(0.4);
/** Smallest 32-bit float strictly greater than 0.6. */
const ABOVE_06 = Math.fround(0.6) + Math.fround(Number.EPSILON) * Math.fround(0.6);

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

  // Exact-boundary at 0.4 — the threshold itself is 'center' (cx < 0.4 is left,
  // cx >= 0.4 enters center band per design §3.3: "0.4–0.6 → center").
  it('cx = 0.4 exactly, env camera → center', () => {
    assert.equal(toSide(0.4, false), 'center');
  });
  it('cx = 0.4 exactly, front camera → center', () => {
    assert.equal(toSide(0.4, true), 'center');
  });

  // Exact-boundary at 0.6 — 0.6 is in the center band; > 0.6 is right.
  it('cx = 0.6 exactly, env camera → center', () => {
    assert.equal(toSide(0.6, false), 'center');
  });
  it('cx = 0.6 exactly, front camera → center', () => {
    assert.equal(toSide(0.6, true), 'center');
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
   * P-4: toSide(cx, false) for cx in [0, 0.4) is always 'left'.
   *
   * We generate 32-bit floats in [0, BELOW_04] (strictly below 0.4) with
   * noNaN: true to avoid NaN edge cases.
   */
  it('P-4: cx in [0, 0.4) → always left for env camera', () => {
    fc.assert(
      fc.property(
        fc.float({ min: Math.fround(0), max: BELOW_04, noNaN: true }),
        (cx) => {
          assert.equal(toSide(cx, false), 'left');
        },
      ),
      { numRuns: 1000 },
    );
  });

  /**
   * P-5: toSide(cx, false) for cx in (0.6, 1] is always 'right'.
   *
   * We generate 32-bit floats in [ABOVE_06, 1] (strictly above 0.6).
   */
  it('P-5: cx in (0.6, 1] → always right for env camera', () => {
    fc.assert(
      fc.property(
        fc.float({ min: ABOVE_06, max: Math.fround(1), noNaN: true }),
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
