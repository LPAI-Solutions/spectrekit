/**
 * tests/find-by-voice-matcher.test.js
 *
 * Tests for apps/find-by-voice/matcher.js (task 1).
 * AC-FV-13, AC-FV-14, AC-FV-15, AC-FV-16; properties P-FV-1 to P-FV-5.
 * Pure functions only; no browser.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import {
  FILLER_WORDS,
  ALIASES,
  COCO_CLASSES,
  COMMON_WORDS,
  MAX_WORDS,
  MIN_SCORE,
  AMBIGUITY_TOLERANCE,
  CONFIRM_SCORE,
  matchClass,
} from '../apps/find-by-voice/matcher.js';
import { SPOKEN_NAMES, VOC_SPELLINGS } from '../kit/see/spoken-names.js';

describe('matcher constants', () => {
  it('has the documented thresholds', () => {
    assert.equal(MIN_SCORE, 0.45);
    assert.equal(AMBIGUITY_TOLERANCE, 0.15);
    assert.equal(CONFIRM_SCORE, 0.8);
  });

  it('lists 80 unique classes including the three VOC-style spellings', () => {
    assert.equal(COCO_CLASSES.length, 80);
    assert.equal(new Set(COCO_CLASSES).size, 80);
    for (const voc of VOC_SPELLINGS) assert.ok(COCO_CLASSES.includes(voc), voc);
    for (const key of Object.keys(SPOKEN_NAMES)) {
      assert.ok(COCO_CLASSES.includes(key), key);
    }
  });

  it('alias table covers the required aliases and points at real classes', () => {
    const required = {
      mug: 'cup',
      phone: 'cell phone',
      mobile: 'cell phone',
      couch: 'sofa',
      telly: 'tvmonitor',
      television: 'tvmonitor',
      'tv monitor': 'tvmonitor',
    };
    for (const [k, v] of Object.entries(required)) {
      assert.equal(ALIASES[k], v, k);
    }
    for (const [k, v] of Object.entries(ALIASES)) {
      assert.ok(COCO_CLASSES.includes(v), `${k} -> ${v}`);
      assert.ok(!COCO_CLASSES.includes(k), `${k} is also a class name`);
      assert.ok(!FILLER_WORDS.includes(k), `${k} is a filler word`);
    }
  });

  it('filler words include the ones named in REQ-FV-14', () => {
    for (const w of ['find', 'my', 'the', 'a', 'where', 'is', 'are', 'look',
      'for', 'show', 'me']) {
      assert.ok(FILLER_WORDS.includes(w), w);
    }
  });
});

describe('matchClass: examples', () => {
  it('"find my cup" -> cup, not ambiguous (AC-FV-13)', () => {
    const r = matchClass('find my cup');
    assert.equal(r.cls, 'cup');
    assert.equal(r.ambiguous, false);
    assert.equal(r.score, 1);
  });

  it('"mug" -> cup via alias (AC-FV-14)', () => {
    assert.equal(matchClass('mug').cls, 'cup');
  });

  it('"find my cups" -> cup via plural strip (AC-FV-15)', () => {
    assert.equal(matchClass('find my cups').cls, 'cup');
  });

  it('"where is the phone" -> cell phone via alias', () => {
    assert.equal(matchClass('where is the phone').cls, 'cell phone');
  });

  it('"telly" -> tvmonitor via alias', () => {
    assert.equal(matchClass('telly').cls, 'tvmonitor');
  });

  it('keeps two-word classes whole: "teddy bear" is not "bear"', () => {
    assert.equal(matchClass('find my teddy bear').cls, 'teddy bear');
    assert.equal(matchClass('a hot dog').cls, 'hot dog');
  });

  it('tolerates a mis-heard word', () => {
    assert.equal(matchClass('find my cop').cls, 'cup');
  });

  it('ignores punctuation', () => {
    assert.equal(matchClass('Find my cup!').cls, 'cup');
  });

  it('returns null when there is no class word (AC-FV-16)', () => {
    assert.equal(matchClass('hello'), null);
    assert.equal(matchClass('find my'), null);
    assert.equal(matchClass(''), null);
    assert.equal(matchClass('   '), null);
    assert.equal(matchClass('jqjq jj'), null);
  });

  it('returns null for non-string input', () => {
    assert.equal(matchClass(undefined), null);
    assert.equal(matchClass(null), null);
    assert.equal(matchClass(42), null);
  });

  it('flags a near tie between two weak candidates as ambiguous', () => {
    // "cas" is one edit from both "car" and "cat" (score 0.67 each).
    const r = matchClass('cas');
    assert.ok(r, 'expected a match');
    assert.ok(['car', 'cat'].includes(r.cls), r.cls);
    assert.equal(r.ambiguous, true);
    assert.ok(r.score < CONFIRM_SCORE);
    const other = r.cls === 'car' ? 'cat' : 'car';
    assert.ok(r.alternatives.some((a) => a.cls === other));
  });
});

// The 80 raw labels of onnx-community/dfine_s_coco-ONNX (config.json
// id2label). Six use VOC-style spellings: motorbike, aeroplane, sofa,
// pottedplant, diningtable, tvmonitor. Copied from the list in
// tests/spoken-names.test.js, with 'couch' corrected to 'sofa'; kit/ has
// no class list of its own.
const DETECTOR_LABELS = [
  'person', 'bicycle', 'car', 'motorbike', 'aeroplane', 'bus', 'train',
  'truck', 'boat', 'traffic light', 'fire hydrant', 'stop sign',
  'parking meter', 'bench', 'bird', 'cat', 'dog', 'horse', 'sheep',
  'cow', 'elephant', 'bear', 'zebra', 'giraffe', 'backpack', 'umbrella',
  'handbag', 'tie', 'suitcase', 'frisbee', 'skis', 'snowboard',
  'sports ball', 'kite', 'baseball bat', 'baseball glove', 'skateboard',
  'surfboard', 'tennis racket', 'bottle', 'wine glass', 'cup', 'fork',
  'knife', 'spoon', 'bowl', 'banana', 'apple', 'sandwich', 'orange',
  'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair',
  'sofa', 'pottedplant', 'bed', 'diningtable', 'toilet', 'tvmonitor',
  'laptop', 'mouse', 'remote', 'keyboard', 'cell phone', 'microwave',
  'oven', 'toaster', 'sink', 'refrigerator', 'book', 'clock', 'vase',
  'scissors', 'teddy bear', 'hair drier', 'toothbrush',
];

describe('matcher classes are raw detector labels', () => {
  it('the reference list has 80 unique labels', () => {
    assert.equal(DETECTOR_LABELS.length, 80);
    assert.equal(new Set(DETECTOR_LABELS).size, 80);
  });

  it('every matcher class is a detector label, and vice versa', () => {
    for (const c of COCO_CLASSES) {
      assert.ok(DETECTOR_LABELS.includes(c), `${c} is not a detector label`);
    }
    for (const l of DETECTOR_LABELS) {
      assert.ok(COCO_CLASSES.includes(l), `${l} missing from matcher`);
    }
  });

  it('every alias points at a detector label', () => {
    for (const [k, v] of Object.entries(ALIASES)) {
      assert.ok(DETECTOR_LABELS.includes(v), `${k} -> ${v}`);
    }
  });

  it('"couch" gives the detector label "sofa"', () => {
    assert.equal(matchClass('couch').cls, 'sofa');
    assert.equal(matchClass('find my couch').cls, 'sofa');
    assert.equal(matchClass('sofa').cls, 'sofa');
  });

  it('VOC-style labels and their spoken aliases', () => {
    const expected = {
      motorbike: 'motorbike', motorcycle: 'motorbike',
      aeroplane: 'aeroplane', airplane: 'aeroplane', plane: 'aeroplane',
      pottedplant: 'pottedplant', 'potted plant': 'pottedplant',
      plant: 'pottedplant',
      diningtable: 'diningtable', 'dining table': 'diningtable',
      table: 'diningtable',
      tvmonitor: 'tvmonitor', tv: 'tvmonitor', television: 'tvmonitor',
      monitor: 'tvmonitor',
      sofa: 'sofa', couch: 'sofa',
    };
    for (const [said, label] of Object.entries(expected)) {
      const r = matchClass(said);
      assert.ok(r, said);
      assert.equal(r.cls, label, said);
      assert.equal(r.ambiguous, false, said);
    }
  });
});

describe('matchClass: input that is too long (REQ-FV-45)', () => {
  it('a long sentence gives tooLong, not a class', () => {
    const r = matchClass('There is a small lamp on the table near the bed.');
    assert.deepEqual(r, { tooLong: true });
    assert.equal(r.cls, undefined);
  });

  it('short requests still match', () => {
    assert.equal(matchClass('find my cup').cls, 'cup');
    assert.equal(matchClass('where is my phone').cls, 'cell phone');
  });

  it('filler words do not count towards the limit', () => {
    const r = matchClass('please can you find my cup for me');
    assert.equal(r.cls, 'cup');
  });

  it('6 words after fillers match, 7 are too long', () => {
    assert.equal(MAX_WORDS, 6);
    assert.equal(matchClass('qq qq qq qq qq cup').cls, 'cup');
    assert.deepEqual(matchClass('qq qq qq qq qq qq cup'), { tooLong: true });
  });
});

describe('matchClass: probe cases (second fix)', () => {
  it('common words never match fuzzily', () => {
    for (const w of ['about', 'think', 'hello', 'bad', 'cut', 'can']) {
      assert.equal(matchClass(w), null, w);
    }
    assert.equal(matchClass('find my thinks'), null);
  });

  it('a tie between two sound-alikes is ambiguous', () => {
    const r = matchClass('bout');
    assert.ok(r, 'expected a match');
    assert.ok(['boat', 'bed'].includes(r.cls), r.cls);
    assert.equal(r.score, r.alternatives[0].score);
    assert.equal(r.ambiguous, true);
    const cls = new Set([r.cls, ...r.alternatives.map((a) => a.cls)]);
    assert.ok(cls.has('boat') && cls.has('bed'));
  });

  it('a mis-heard object name still matches', () => {
    assert.equal(matchClass('cap').cls, 'cup');
    assert.equal(matchClass('beer').cls, 'bear');
  });

  it('an exact two-word class is not ambiguous with its last word', () => {
    const r = matchClass('teddy bear');
    assert.equal(r.cls, 'teddy bear');
    assert.equal(r.ambiguous, false);
  });
});

describe('COMMON_WORDS', () => {
  it('has at least 150 distinct lower-case words', () => {
    assert.ok(new Set(COMMON_WORDS).size >= 150);
    for (const w of COMMON_WORDS) assert.match(w, /^[a-z]+$/, w);
  });

  it('contains the required words', () => {
    for (const w of ['about', 'think', 'bad', 'cut', 'can', 'the', 'hello',
      'thanks', 'water', 'hand', 'today', 'yes', 'no', 'what', 'where',
      'there', 'with', 'from', 'really', 'something', 'music', 'light',
      'yesterday', 'tomorrow', 'goodbye', 'welcome', 'beautiful',
      'wonderful', 'sorry', 'okay', 'maybe', 'friday', 'monday', 'yellow',
      'sunshine', 'weekend', 'holiday', 'nothing']) {
      assert.ok(COMMON_WORDS.includes(w), w);
    }
  });

  it('contains no class name or alias key', () => {
    for (const w of COMMON_WORDS) {
      assert.ok(!COCO_CLASSES.includes(w), w);
      assert.ok(!(w in ALIASES), w);
    }
  });
});

describe('matchClass: properties', () => {
  const ALIAS_KEYS = Object.keys(ALIASES);

  it('P-FV-1: every class name and alias maps to its class', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...COCO_CLASSES, ...ALIAS_KEYS),
        (word) => {
          const expected = ALIASES[word] ?? word;
          const r = matchClass(word);
          return r !== null && r.cls === expected && r.ambiguous === false;
        },
      ),
    );
  });

  it('P-FV-2: matching ignores case', () => {
    fc.assert(
      fc.property(fc.constantFrom(...COCO_CLASSES, ...ALIAS_KEYS), (word) => {
        const lower = matchClass(word);
        assert.deepEqual(matchClass(word.toUpperCase()), lower);
        assert.deepEqual(matchClass(word.toUpperCase().toLowerCase()), lower);
        return true;
      }),
    );
  });

  it('P-FV-3: surrounding filler words do not change the match', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('find my', 'the', 'where is', 'show me', 'look for'),
        fc.constantFrom('', 'please'),
        fc.constantFrom(...COCO_CLASSES),
        (prefix, suffix, cls) => {
          const r = matchClass(`${prefix} ${cls} ${suffix}`);
          return r !== null && r.cls === cls;
        },
      ),
    );
  });

  it('P-FV-4: a trailing "s" still matches the class', () => {
    fc.assert(
      fc.property(fc.constantFrom(...COCO_CLASSES), (cls) => {
        const r = matchClass(`${cls}s`);
        return r !== null && r.cls === cls;
      }),
    );
  });

  it('P-FV-5: text without any class word or alias never matches', () => {
    // q and j occur in no class name or alias, so no token is close to one.
    fc.assert(
      fc.property(
        fc.stringOf(fc.constantFrom('q', 'j', ' ', '.', ',', '!', '1')),
        (s) => {
          const r = matchClass(s);
          return r === null || r.tooLong === true;
        },
      ),
    );
  });

  it('P-FV-6: common English non-object words never match a class', () => {
    // Fixed list; none is a COCO class, an alias, or close to one.
    const COMMON_WORDS = [
      'hello', 'can', 'the', 'yes', 'thanks', 'today', 'water', 'hand',
      'music', 'light', 'yesterday', 'tomorrow', 'goodbye', 'welcome',
      'beautiful', 'wonderful', 'sorry', 'okay', 'maybe', 'friday',
      'monday', 'yellow', 'sunshine', 'weekend', 'holiday', 'nothing',
      'something', 'really', 'about', 'from', 'with', 'what', 'there',
    ];
    assert.ok(COMMON_WORDS.length >= 30);
    fc.assert(
      fc.property(
        fc.constantFrom(...COMMON_WORDS),
        fc.constantFrom('', '!', '?'),
        (word, punct) => matchClass(`${word}${punct}`) === null,
      ),
    );
  });

  it('result invariants hold for any input', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          fc.constantFrom(...COCO_CLASSES).chain((c) =>
            fc.string({ maxLength: 4 }).map((x) => `${c} ${x}`)),
        ),
        (s) => {
          const r = matchClass(s);
          if (r === null || r.tooLong) return true;
          assert.ok(COCO_CLASSES.includes(r.cls));
          assert.ok(r.score >= MIN_SCORE && r.score <= 1);
          let prev = r.score;
          for (const a of r.alternatives) {
            assert.ok(COCO_CLASSES.includes(a.cls));
            assert.notEqual(a.cls, r.cls);
            assert.ok(a.score <= prev && a.score >= MIN_SCORE);
            prev = a.score;
          }
          const expectAmbiguous =
            r.alternatives.length > 0 &&
            r.score < 1 &&
            r.score - r.alternatives[0].score <= AMBIGUITY_TOLERANCE;
          assert.equal(r.ambiguous, expectAmbiguous);
          return true;
        },
      ),
    );
  });
});
