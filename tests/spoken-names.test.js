/**
 * tests/spoken-names.test.js
 *
 * Tests for kit/see/spoken-names.js and its use in kit/see/sentence.js.
 *
 * Spectrekit-core acceptance criteria covered:
 *   AC-47: spokenName('pottedplant') → 'potted plant',
 *          spokenName('diningtable') → 'dining table',
 *          spokenName('tvmonitor') → 'TV'.
 *   AC-48: every COCO class label not in the VOC-style list passes through
 *          unchanged.
 *
 * find-by-voice AC-FV-26 – AC-FV-28 equivalents (through buildSentence):
 *   AC-FV-26: 'pottedplant' never appears in the sentence; 'potted plant' does.
 *   AC-FV-27: 'tvmonitor' never appears; 'TV' does.
 *   AC-FV-28: 'diningtable' never appears; 'dining table' does.
 *
 * Property (spectrekit-core P-14):
 *   For all 80 D-FINE labels, spokenName never returns an empty string and
 *   never returns one of the three raw VOC spellings; labels not in the
 *   table pass through unchanged.
 *
 * Uses node:test, node:assert, and fast-check. Pure functions only.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import {
  SPOKEN_NAMES,
  VOC_SPELLINGS,
  spokenName,
} from '../kit/see/spoken-names.js';
import { buildSentence } from '../kit/see/sentence.js';

// ─── The 80 raw D-FINE / COCO class labels ──────────────────────────────────
//
// D-FINE's id2label uses VOC-style spellings for six classes
// (motorbike, aeroplane, sofa, pottedplant, diningtable, tvmonitor);
// the other 74 are the usual COCO names. See find-by-voice design §6
// and REQ-FV-27.

const D_FINE_LABELS = [
  'person', 'bicycle', 'car', 'motorbike', 'aeroplane', 'bus', 'train',
  'truck', 'boat', 'traffic light', 'fire hydrant', 'stop sign',
  'parking meter', 'bench', 'bird', 'cat', 'dog', 'horse', 'sheep',
  'cow', 'elephant', 'bear', 'zebra', 'giraffe', 'backpack', 'umbrella',
  'handbag', 'tie', 'suitcase', 'frisbee', 'skis', 'snowboard',
  'sports ball', 'kite', 'baseball bat', 'baseball glove', 'skateboard',
  'surfboard', 'tennis racket', 'bottle', 'wine glass', 'cup', 'fork',
  'knife', 'spoon', 'bowl', 'banana', 'apple', 'sandwich', 'orange',
  'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair',
  'couch', 'pottedplant', 'bed', 'diningtable', 'toilet', 'tvmonitor',
  'laptop', 'mouse', 'remote', 'keyboard', 'cell phone', 'microwave',
  'oven', 'toaster', 'sink', 'refrigerator', 'book', 'clock', 'vase',
  'scissors', 'teddy bear', 'hair drier', 'toothbrush',
];

// ─── Helpers ─────────────────────────────────────────────────────────────────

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

const RAW_VOC = ['pottedplant', 'diningtable', 'tvmonitor'];

// ─── Unit tests: spokenName (AC-47, AC-48) ───────────────────────────────────

describe('spokenName — unit tests', () => {
  it('maps pottedplant → "potted plant" (AC-47)', () => {
    assert.equal(spokenName('pottedplant'), 'potted plant');
  });

  it('maps diningtable → "dining table" (AC-47)', () => {
    assert.equal(spokenName('diningtable'), 'dining table');
  });

  it('maps tvmonitor → "TV" (AC-47)', () => {
    assert.equal(spokenName('tvmonitor'), 'TV');
  });

  it('motorbike, aeroplane, sofa pass through unchanged (REQ-FV-29)', () => {
    assert.equal(spokenName('motorbike'), 'motorbike');
    assert.equal(spokenName('aeroplane'), 'aeroplane');
    assert.equal(spokenName('sofa'), 'sofa');
  });

  it('every label not in SPOKEN_NAMES passes through unchanged (AC-48)', () => {
    for (const label of D_FINE_LABELS) {
      if (Object.prototype.hasOwnProperty.call(SPOKEN_NAMES, label)) continue;
      assert.equal(
        spokenName(label),
        label,
        `label "${label}" should pass through unchanged`,
      );
    }
  });

  it('SPOKEN_NAMES is frozen', () => {
    assert.ok(Object.isFrozen(SPOKEN_NAMES));
    assert.throws(() => {
      'use strict';
      SPOKEN_NAMES.newkey = 'x';
    });
  });

  it('SPOKEN_NAMES contains exactly the three required mappings', () => {
    assert.deepEqual(Object.keys(SPOKEN_NAMES).sort(), RAW_VOC.sort());
  });

  it('VOC_SPELLINGS lists the three raw spellings', () => {
    assert.deepEqual([...VOC_SPELLINGS].sort(), [...RAW_VOC].sort());
  });
});

// ─── buildSentence integration (AC-FV-26 – AC-FV-28 equivalents) ─────────────

describe('buildSentence — spoken names in output', () => {
  it('pottedplant → "A potted plant. To your left." (AC-FV-26)', () => {
    const sentence = buildSentence([makeDetection({ label: 'pottedplant', side: 'left' })]);
    assert.equal(sentence, 'A potted plant. To your left.');
    assert.ok(!sentence.includes('pottedplant'), `got: ${sentence}`);
  });

  it('diningtable → "A dining table. In front of you." (AC-FV-28)', () => {
    const sentence = buildSentence([makeDetection({ label: 'diningtable', side: 'center' })]);
    assert.equal(sentence, 'A dining table. In front of you.');
    assert.ok(!sentence.includes('diningtable'), `got: ${sentence}`);
  });

  it('tvmonitor → "A TV. To your right." (AC-FV-27)', () => {
    const sentence = buildSentence([makeDetection({ label: 'tvmonitor', side: 'right' })]);
    assert.equal(sentence, 'A TV. To your right.');
    assert.ok(!sentence.includes('tvmonitor'), `got: ${sentence}`);
  });

  it('article is chosen from the spoken name, not the raw label', () => {
    // 'TV' starts with a consonant, 'potted plant' with a consonant,
    // but a raw label like 'umbrella' keeps its vowel article.
    assert.ok(buildSentence([makeDetection({ label: 'umbrella', side: 'left' })]).startsWith('An umbrella'));
    assert.ok(buildSentence([makeDetection({ label: 'tvmonitor', side: 'left' })]).startsWith('A TV'));
  });

  it('two-object form: "A potted plant to your left and a TV to your right."', () => {
    const near = makeDetection({
      label: 'pottedplant', side: 'left',
      box: { x: 0.1, y: 0.7, w: 0.2, h: 0.2 }, // y+h = 0.9
    });
    const far = makeDetection({
      label: 'tvmonitor', side: 'right',
      box: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 }, // y+h = 0.3
    });
    const sentence = buildSentence([far, near]);
    assert.equal(sentence, 'A potted plant to your left and a TV to your right.');
  });

  it('vowel-initial spoken names still get "An" in the two-object form', () => {
    const near = makeDetection({
      label: 'aeroplane', side: 'left',
      box: { x: 0.1, y: 0.7, w: 0.2, h: 0.2 },
    });
    const far = makeDetection({
      label: 'cup', side: 'right',
      box: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 },
    });
    const sentence = buildSentence([far, near]);
    assert.equal(sentence, 'An aeroplane to your left and a cup to your right.');
  });

  it('unmapped labels keep their exact sentence (no behaviour change)', () => {
    assert.equal(
      buildSentence([makeDetection({ label: 'cup', side: 'left' })]),
      'A cup. To your left.',
    );
    assert.equal(
      buildSentence([makeDetection({ label: 'apple', side: 'center' })]),
      'An apple. In front of you.',
    );
  });
});

// ─── Property test P-14 ───────────────────────────────────────────────────────

describe('spokenName — property P-14', () => {
  it('never returns an empty string and never returns a raw VOC spelling, for all 80 labels', () => {
    fc.assert(
      fc.property(fc.constantFrom(...D_FINE_LABELS), (label) => {
        const name = spokenName(label);
        assert.ok(
          typeof name === 'string' && name.length > 0,
          `spokenName("${label}") returned an empty or non-string value`,
        );
        assert.ok(
          !RAW_VOC.includes(name),
          `spokenName("${label}") returned raw VOC spelling "${name}"`,
        );
      }),
      { numRuns: 1000 },
    );
  });

  it('labels not in the table pass through unchanged (reference equality of value)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...D_FINE_LABELS.filter((l) => !RAW_VOC.includes(l))),
        (label) => {
          assert.equal(spokenName(label), label);
        },
      ),
      { numRuns: 1000 },
    );
  });

  it('buildSentence never emits a raw VOC spelling for any of the 80 labels', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...D_FINE_LABELS),
        fc.constantFrom('left', 'center', 'right'),
        (label, side) => {
          const sentence = buildSentence([makeDetection({ label, side })]);
          for (const raw of RAW_VOC) {
            assert.ok(
              !sentence.includes(raw),
              `raw spelling "${raw}" found in: ${sentence}`,
            );
          }
        },
      ),
      { numRuns: 1000 },
    );
  });
});
