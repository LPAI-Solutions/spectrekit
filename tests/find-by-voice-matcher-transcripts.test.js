/**
 * tests/find-by-voice-matcher-transcripts.test.js
 *
 * Task 15 — real moonshine-tiny transcripts of 20 short sentences (team
 * measurement, 1 Dec 2026 21:42, same speaker and Mac, 13 of 20 right with
 * the matcher before this task). Each transcript must give the right class
 * or a "Did you mean ...?" question, never a wrong class.
 * Pure functions only; no browser.
 * → REQ-FV-54, AC-FV-63
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import {
  ALIASES,
  COCO_CLASSES,
  COMMON_WORDS,
  FILLER_WORDS,
  HEARD_AS,
  matchClass,
} from '../apps/find-by-voice/matcher.js';
import { spokenName } from '../kit/see/spoken-names.js';

/** The classes a "Did you mean ...?" question would offer. */
const offered = (r) => [r.cls, ...r.alternatives.map((a) => a.cls)];

describe('real transcripts that were wrong before (1 Dec 2026)', () => {
  it('"Where\'s the coach?" (said: where is the couch) -> sofa', () => {
    const r = matchClass("Where's the coach?");
    assert.ok(r, 'a match');
    assert.equal(r.cls, 'sofa');
    assert.equal(r.ambiguous, false);
  });

  it('"Where is my cell for?" (said: where is my cell phone) -> cell phone', () => {
    const r = matchClass('Where is my cell for?');
    assert.ok(r, 'a match');
    assert.equal(r.cls, 'cell phone');
    assert.equal(r.ambiguous, false);
  });

  it('"Where is the bordered plan?" (said: where is the potted plant) asks or gives the potted plant, never aeroplane alone', () => {
    const r = matchClass('Where is the bordered plan?');
    assert.ok(r, 'a match, so that the app can at least ask');
    assert.ok(
      r.cls === 'pottedplant' || (r.ambiguous && offered(r).includes('pottedplant')),
      `got ${r.cls} (ambiguous: ${r.ambiguous})`,
    );
    assert.ok(!(r.cls === 'aeroplane' && !r.ambiguous), 'no confident aeroplane');
  });

  it('"Where is the bordered plan?" gives pottedplant itself (expected result of the rule)', () => {
    assert.equal(matchClass('Where is the bordered plan?').cls, 'pottedplant');
  });

  it('"Fint and I." (said: find the knife) gives no wrong class: null, knife, or a question', () => {
    const r = matchClass('Fint and I.');
    assert.ok(r === null || r.cls === 'knife' || r.ambiguous === true, JSON.stringify(r));
  });
});

describe('real transcripts that were already right stay right', () => {
  const cases = [
    ['Where are my sisters?', 'scissors'],
    ['Fight my two brush,', 'toothbrush'],
    ['Find "Sustit" chair.', 'chair'],
    ['What is the dinging table?', 'diningtable'],
    ['I find my laptop', 'laptop'],
    ['Fight my umbrella.', 'umbrella'],
  ];
  for (const [said, cls] of cases) {
    it(`${JSON.stringify(said)} -> ${cls}`, () => {
      const r = matchClass(said);
      assert.ok(r, 'a match');
      assert.equal(r.cls, cls);
    });
  }

  it('"hello" and "about" still match nothing', () => {
    assert.equal(matchClass('hello'), null);
    assert.equal(matchClass('about'), null);
  });
});

describe('HEARD_AS (words measured in transcripts, exact match only)', () => {
  it('points at real classes and collides with nothing else', () => {
    for (const [k, v] of Object.entries(HEARD_AS)) {
      assert.match(k, /^[a-z]+$/, k);
      assert.ok(COCO_CLASSES.includes(v), `${k} -> ${v}`);
      assert.ok(!COCO_CLASSES.includes(k), `${k} is a class name`);
      assert.ok(!(k in ALIASES), `${k} is an alias`);
      assert.ok(!FILLER_WORDS.includes(k), `${k} is a filler word`);
      assert.ok(!COMMON_WORDS.includes(k), `${k} is a common word`);
    }
  });

  it('a key, and the key with a plural "s", give the class', () => {
    for (const [k, v] of Object.entries(HEARD_AS)) {
      assert.equal(matchClass(k).cls, v);
      assert.equal(matchClass(`find my ${k}s`).cls, v);
    }
  });

  it('is exact only: a word that sounds like a key does not match', () => {
    // "cell" has the sound code "sl"; none of these may reach cell phone.
    for (const w of ['sail', 'seal', 'slow', 'silly']) {
      const r = matchClass(w);
      assert.ok(r === null || r.cls !== 'cell phone', w);
    }
  });

  it('"cell phone" and "couch" are unchanged', () => {
    assert.equal(matchClass('where is my cell phone').cls, 'cell phone');
    assert.equal(matchClass('where is the couch').cls, 'sofa');
  });
});

describe('no new false hits (properties over the 80 spoken names and COMMON_WORDS)', () => {
  const names = COCO_CLASSES.map((cls) => [cls, spokenName(cls)]);

  it('the 80 spoken names give their own class, alone and in a sentence', () => {
    assert.equal(names.length, 80);
    fc.assert(
      fc.property(
        fc.constantFrom(...names),
        fc.constantFrom('', 'find my ', 'where is the ', 'where is my '),
        ([cls, name], prefix) => {
          const r = matchClass(`${prefix}${name}`);
          return r !== null && r.cls === cls && r.ambiguous === false;
        },
      ),
      { numRuns: 400 },
    );
  });

  it('every word of COMMON_WORDS, alone or in a request, matches nothing', () => {
    for (const w of COMMON_WORDS) {
      for (const text of [w, `find my ${w}`, `where is the ${w}?`, `${w}.`]) {
        assert.equal(matchClass(text), null, text);
      }
    }
  });

  it('"plan" matches nothing; "plane" and "plant" still match', () => {
    for (const text of ['plan', 'plans', 'the plan', 'find my plan']) {
      assert.equal(matchClass(text), null, text);
    }
    assert.equal(matchClass('plane').cls, 'aeroplane');
    assert.equal(matchClass('plant').cls, 'pottedplant');
  });

  it('property: a COMMON_WORD next to a class name never changes the class', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...COMMON_WORDS),
        fc.constantFrom('cup', 'chair', 'laptop', 'bottle', 'sofa'),
        (w, cls) => {
          const r = matchClass(`${w} ${cls}`);
          return r !== null && r.cls === cls && r.ambiguous === false;
        },
      ),
      { numRuns: 300 },
    );
  });
});
