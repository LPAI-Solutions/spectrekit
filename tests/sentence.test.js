/**
 * tests/sentence.test.js
 *
 * Tests for kit/see/sentence.js — buildSentence(detections).
 *
 * Acceptance criteria covered:
 *   AC-16: Given three detections, the sentence contains exactly two object references.
 *   AC-17: Given one detection, the sentence matches 'A <label>. To your <side>.'
 *           or 'An <label>. In front of you.' (etc.) per article and side-phrase rules.
 *   AC-17a: "An" before vowel-initial labels; "A" otherwise.
 *   AC-17b: "in front of you" for side 'center'; "to your center" never appears.
 *   AC-18: Given zero detections, the sentence is ''.
 *   AC-19: The function is pure and synchronous (no I/O, no state, input not mutated).
 *   AC-20: The sentence never exceeds 120 characters.
 *
 * Property tests (design.md §6):
 *   P-1:  buildSentence(dets) contains at most 2 object references for any input array.
 *   P-2:  buildSentence([]) is always ''.
 *   P-3:  buildSentence output length ≤ 120 characters for any ≤10 detections.
 *   P-12: output never contains "to your center" for any input.
 *   P-13: the article token directly before each label in the output is
 *         "An"/"an" for vowel-initial labels, "A"/"a" otherwise.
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
// labelArb uses two alphabets:
//   consonantFirstLabelArb — first char is a consonant from {b,c,d,f,g,h}
//   vowelFirstLabelArb     — first char is a vowel from {a,e,i,o,u}
//   labelArb               — mix of both (for general properties)
//
// All labels are limited to 35 chars from a safe alphabet that cannot spell
// 'your', ensuring 'your'-counting stays valid for P-1.

const SAFE_CHARS = 'abcdefgh'.split('');
const VOWEL_CHARS = 'aeiou'.split('');
const CONSONANT_CHARS = 'bcdfgh'.split('');

const safeRestArb = fc
  .array(fc.constantFrom(...SAFE_CHARS), { minLength: 0, maxLength: 34 })
  .map((chars) => chars.join(''));

const consonantFirstLabelArb = fc
  .tuple(fc.constantFrom(...CONSONANT_CHARS), safeRestArb)
  .map(([first, rest]) => first + rest);

const vowelFirstLabelArb = fc
  .tuple(fc.constantFrom(...VOWEL_CHARS), safeRestArb)
  .map(([first, rest]) => first + rest);

const labelArb = fc.oneof(consonantFirstLabelArb, vowelFirstLabelArb);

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

// Detection where the label is guaranteed vowel-initial.
const vowelDetectionArb = fc.record({
  label: vowelFirstLabelArb,
  score: fractionArb,
  box: boxArb,
  side: sideArb,
  mode: fc.constantFrom('basic', 'detail'),
  description: fc.option(fc.constant('An apple on a table.'), { nil: undefined }),
});

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Count object references: each contributes exactly one 'your' or 'in front of you'. */
function countObjectReferences(sentence) {
  if (sentence === '') return 0;
  // 'in front of you' and 'to your X' each mark one object.
  const yourCount = (sentence.match(/your/g) || []).length;
  const frontCount = (sentence.match(/in front of you/g) || []).length;
  return yourCount + frontCount;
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

  // AC-17: consonant-initial label, non-center side
  it('one consonant-initial label, left → "A cup. To your left."', () => {
    assert.equal(
      buildSentence([makeDetection({ label: 'cup', side: 'left' })]),
      'A cup. To your left.',
    );
  });

  it('one consonant-initial label, right → "A chair. To your right."', () => {
    assert.equal(
      buildSentence([makeDetection({ label: 'chair', side: 'right' })]),
      'A chair. To your right.',
    );
  });

  // AC-17a: vowel-initial label
  it('one vowel-initial label (a) → "An apple. To your left."', () => {
    assert.equal(
      buildSentence([makeDetection({ label: 'apple', side: 'left' })]),
      'An apple. To your left.',
    );
  });

  it('one vowel-initial label (e) → "An elephant. To your right."', () => {
    assert.equal(
      buildSentence([makeDetection({ label: 'elephant', side: 'right' })]),
      'An elephant. To your right.',
    );
  });

  it('one vowel-initial label (i) → "An iron. To your left."', () => {
    assert.equal(
      buildSentence([makeDetection({ label: 'iron', side: 'left' })]),
      'An iron. To your left.',
    );
  });

  it('one vowel-initial label (o) → "An orange. To your right."', () => {
    assert.equal(
      buildSentence([makeDetection({ label: 'orange', side: 'right' })]),
      'An orange. To your right.',
    );
  });

  it('one vowel-initial label (u) → "An umbrella. To your left."', () => {
    assert.equal(
      buildSentence([makeDetection({ label: 'umbrella', side: 'left' })]),
      'An umbrella. To your left.',
    );
  });

  it('vowel-initial label is case-insensitive (upper A)', () => {
    assert.equal(
      buildSentence([makeDetection({ label: 'Apple', side: 'left' })]),
      'An Apple. To your left.',
    );
  });

  it('vowel-initial label is case-insensitive (upper E)', () => {
    assert.equal(
      buildSentence([makeDetection({ label: 'Elephant', side: 'right' })]),
      'An Elephant. To your right.',
    );
  });

  // AC-17b: center side → "In front of you."
  it('one consonant-initial label, center → "A laptop. In front of you."', () => {
    assert.equal(
      buildSentence([makeDetection({ label: 'laptop', side: 'center' })]),
      'A laptop. In front of you.',
    );
  });

  it('one vowel-initial label, center → "An apple. In front of you."', () => {
    assert.equal(
      buildSentence([makeDetection({ label: 'apple', side: 'center' })]),
      'An apple. In front of you.',
    );
  });

  it('"to your center" never appears (single object)', () => {
    const sentence = buildSentence([makeDetection({ label: 'cup', side: 'center' })]);
    assert.ok(!sentence.includes('to your center'), `got: ${sentence}`);
  });

  // Two detections — both-object form (REQ-14)
  it('two consonant-initial labels → "A cup to your left and a bottle to your right."', () => {
    const near = makeDetection({
      label: 'cup', side: 'left',
      box: { x: 0.1, y: 0.7, w: 0.2, h: 0.2 }, // y+h = 0.9
    });
    const far = makeDetection({
      label: 'bottle', side: 'right',
      box: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 }, // y+h = 0.3
    });
    assert.equal(
      buildSentence([far, near]),
      'A cup to your left and a bottle to your right.',
    );
  });

  it('vowel-initial first object → "An apple to your left and a cup to your right."', () => {
    const near = makeDetection({
      label: 'apple', side: 'left',
      box: { x: 0.1, y: 0.7, w: 0.2, h: 0.2 }, // y+h = 0.9
    });
    const far = makeDetection({
      label: 'cup', side: 'right',
      box: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 }, // y+h = 0.3
    });
    assert.equal(
      buildSentence([far, near]),
      'An apple to your left and a cup to your right.',
    );
  });

  it('vowel-initial second object → "A cup to your left and an apple to your right."', () => {
    const near = makeDetection({
      label: 'cup', side: 'left',
      box: { x: 0.1, y: 0.7, w: 0.2, h: 0.2 }, // y+h = 0.9
    });
    const far = makeDetection({
      label: 'apple', side: 'right',
      box: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 }, // y+h = 0.3
    });
    assert.equal(
      buildSentence([near, far]),
      'A cup to your left and an apple to your right.',
    );
  });

  it('both objects vowel-initial → "An apple to your left and an umbrella to your right."', () => {
    const near = makeDetection({
      label: 'apple', side: 'left',
      box: { x: 0.1, y: 0.7, w: 0.2, h: 0.2 },
    });
    const far = makeDetection({
      label: 'umbrella', side: 'right',
      box: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 },
    });
    assert.equal(
      buildSentence([near, far]),
      'An apple to your left and an umbrella to your right.',
    );
  });

  it('center side in two-object form → "in front of you" (first object)', () => {
    const near = makeDetection({
      label: 'cup', side: 'center',
      box: { x: 0.1, y: 0.7, w: 0.2, h: 0.2 },
    });
    const far = makeDetection({
      label: 'bottle', side: 'right',
      box: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 },
    });
    const sentence = buildSentence([far, near]);
    assert.equal(sentence, 'A cup in front of you and a bottle to your right.');
    assert.ok(!sentence.includes('to your center'), `got: ${sentence}`);
  });

  it('center side in two-object form → "in front of you" (second object)', () => {
    const near = makeDetection({
      label: 'cup', side: 'left',
      box: { x: 0.1, y: 0.7, w: 0.2, h: 0.2 },
    });
    const far = makeDetection({
      label: 'bottle', side: 'center',
      box: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 },
    });
    const sentence = buildSentence([near, far]);
    assert.equal(sentence, 'A cup to your left and a bottle in front of you.');
    assert.ok(!sentence.includes('to your center'), `got: ${sentence}`);
  });

  it('both objects center side, vowel-initial → no "to your center"', () => {
    const near = makeDetection({
      label: 'apple', side: 'center',
      box: { x: 0.1, y: 0.7, w: 0.2, h: 0.2 },
    });
    const far = makeDetection({
      label: 'orange', side: 'center',
      box: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 },
    });
    const sentence = buildSentence([near, far]);
    assert.equal(sentence, 'An apple in front of you and an orange in front of you.');
    assert.ok(!sentence.includes('to your center'), `got: ${sentence}`);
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
          label: `hing${i}`, // 'h'-initial to stay consonant-initial safely
          side: 'left',
          box: { x: 0.1, y: i * 0.1, w: 0.2, h: 0.2 },
        }),
      );
    }
    const sentence = buildSentence(dets);
    assert.equal(countObjectReferences(sentence), 2);
    // Highest y+h is i = 6 → hing6, then i = 5 → hing5
    assert.ok(sentence.includes('hing6'));
    assert.ok(sentence.includes('hing5'));
    assert.ok(!sentence.includes('hing4'));
  });

  it('orders by proximity: largest y+h first regardless of input order', () => {
    const a = makeDetection({
      label: 'acorn', box: { x: 0, y: 0.9, w: 0.05, h: 0.05 }, // y+h = 0.95
    });
    const b = makeDetection({
      label: 'bench', box: { x: 0, y: 0.5, w: 0.05, h: 0.05 }, // y+h = 0.55
    });
    // 'acorn' is closest; starts with vowel → 'An acorn …'
    assert.ok(buildSentence([b, a]).startsWith('An acorn'));
    assert.ok(buildSentence([a, b]).startsWith('An acorn'));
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

  // AC-19: purity — input is not mutated, output is deterministic
  it('does not mutate the input array or its detections', () => {
    const dets = [
      makeDetection({ label: 'bench', box: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 } }),
      makeDetection({ label: 'acorn', box: { x: 0.1, y: 0.8, w: 0.1, h: 0.1 } }),
    ];
    const snapshot = JSON.stringify(dets);
    buildSentence(dets);
    assert.equal(JSON.stringify(dets), snapshot);
    assert.equal(buildSentence(dets), buildSentence(dets));
  });

  // AC-20: explicit worst-case length check
  it('output never exceeds 120 characters (worst case)', () => {
    const long1 = 'b' + 'a'.repeat(34); // consonant-initial, 35 chars
    const long2 = 'b' + 'a'.repeat(34);
    const sentence = buildSentence([
      makeDetection({ label: long1, side: 'center', box: { x: 0, y: 0.9, w: 0.1, h: 0.05 } }),
      makeDetection({ label: long2, side: 'center', box: { x: 0, y: 0.5, w: 0.1, h: 0.1 } }),
    ]);
    assert.ok(sentence.length <= 120, `length was ${sentence.length}: ${sentence}`);
  });

  it('output never exceeds 120 characters (vowel-initial worst case)', () => {
    // "An" is one char longer than "A", so verify the bound holds here too.
    const long1 = 'a' + 'b'.repeat(34); // vowel-initial, 35 chars
    const long2 = 'a' + 'b'.repeat(34);
    const sentence = buildSentence([
      makeDetection({ label: long1, side: 'left', box: { x: 0, y: 0.9, w: 0.1, h: 0.05 } }),
      makeDetection({ label: long2, side: 'right', box: { x: 0, y: 0.5, w: 0.1, h: 0.1 } }),
    ]);
    assert.ok(sentence.length <= 120, `length was ${sentence.length}: ${sentence}`);
  });
});

// ─── Property tests (P-1, P-2, P-3, P-12, P-13) ────────────────────────────

describe('buildSentence — property tests', () => {
  /**
   * P-1: buildSentence(dets) contains at most 2 object references for any
   * input array.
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
   * Labels are capped at 35 characters by labelArb.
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

  /**
   * P-12: output never contains "to your center" for any input.
   */
  it('P-12: output never contains "to your center"', () => {
    fc.assert(
      fc.property(fc.array(detectionArb, { maxLength: 10 }), (dets) => {
        const sentence = buildSentence(dets);
        assert.ok(
          !sentence.includes('to your center'),
          `"to your center" found in: ${sentence}`,
        );
      }),
      { numRuns: 1000 },
    );
  });

  /**
   * P-13: for every detection whose label appears in the output, the word
   * immediately before that label must be the correct article:
   *   - "An" / "an" when the label starts with a vowel (a e i o u, case-insensitive)
   *   - "A"  / "a"  otherwise
   *
   * Presence is detected with a word-boundary-aware regex so that a
   * single-character label such as "a" or "i" is not falsely found inside
   * a longer word (e.g. "An a in front" contains "a i" but "i" is not the
   * label "i" — it is the word "in" with its first character). Both the
   * presence check and the wrongPattern check append \b after the label.
   */
  it('P-13: correct article directly before each label in the output', () => {
    fc.assert(
      fc.property(fc.array(detectionArb, { minLength: 1, maxLength: 10 }), (dets) => {
        const sentence = buildSentence(dets);
        if (sentence === '') return; // empty output — nothing to check

        // Collect the labels actually present in the sentence (at most 2).
        // buildSentence may drop detections beyond the nearest two, so we
        // only assert on labels the function chose to include.
        const uniqueLabels = [...new Set(dets.map((d) => d.label))];

        for (const label of uniqueLabels) {
          const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

          // Check whether this label was included at all, using a
          // word-boundary-aware pattern so a short label like "a" or "i"
          // is not falsely matched inside a longer word or another label.
          const presencePattern = new RegExp(
            '(?:^|\\s)(?:[Aa]n? )' + escapedLabel + '(?=\\s|\\.|$)',
          );
          if (!presencePattern.test(sentence)) continue;

          const startsWithVowel = /^[aeiou]/i.test(label);

          if (startsWithVowel) {
            // Every occurrence of <label> must be preceded by "An " or "an ";
            // the word boundary \b after the label prevents matching the label
            // as a prefix of a longer word or of another label.
            const wrongPattern = new RegExp(
              '(?:^|\\s)[Aa] ' + escapedLabel + '\\b',
            );
            assert.ok(
              !wrongPattern.test(sentence),
              `Wrong article "A/a" before vowel-initial label "${label}" in: ${sentence}`,
            );
          } else {
            // Every occurrence of <label> must be preceded by "A " or "a ",
            // not "An " / "an ".
            const wrongPattern = new RegExp(
              '(?:^|\\s)[Aa]n ' + escapedLabel + '\\b',
            );
            assert.ok(
              !wrongPattern.test(sentence),
              `Wrong article "An/an" before consonant-initial label "${label}" in: ${sentence}`,
            );
          }
        }
      }),
      { numRuns: 1000 },
    );
  });
});
