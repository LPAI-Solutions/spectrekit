/**
 * tests/config.test.js
 *
 * Tests for kit/config.js.
 * Verifies that BASIC_MODELS and BASIC_MODEL have the correct shape,
 * id format, and threshold bounds.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';

import {
  BASIC_MODELS,
  BASIC_MODEL,
} from '../kit/config.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Assert that a model entry has the right shape and valid values.
 * @param {unknown} entry
 * @param {string} name  - for error messages
 */
function assertModelEntry(entry, name) {
  assert.ok(
    entry !== null && typeof entry === 'object',
    `${name} must be an object`,
  );
  assert.ok(
    typeof entry.id === 'string' && entry.id.startsWith('onnx-community/'),
    `${name}.id must be a string starting with 'onnx-community/'`,
  );
  assert.ok(
    typeof entry.dtype === 'string' && entry.dtype.length > 0,
    `${name}.dtype must be a non-empty string`,
  );
  assert.ok(
    typeof entry.threshold === 'number' &&
      entry.threshold >= 0 &&
      entry.threshold <= 1,
    `${name}.threshold must be a number in [0, 1]; got ${entry.threshold}`,
  );
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('kit/config.js — BASIC_MODELS', () => {
  it('exports a BASIC_MODELS object with small and nano entries', () => {
    assert.ok(
      BASIC_MODELS !== null && typeof BASIC_MODELS === 'object',
      'BASIC_MODELS must be an object',
    );
    assert.ok('small' in BASIC_MODELS, 'BASIC_MODELS must have a "small" key');
    assert.ok('nano' in BASIC_MODELS, 'BASIC_MODELS must have a "nano" key');
  });

  it('BASIC_MODELS.small has correct shape and values', () => {
    assertModelEntry(BASIC_MODELS.small, 'BASIC_MODELS.small');
  });

  it('BASIC_MODELS.nano has correct shape and values', () => {
    assertModelEntry(BASIC_MODELS.nano, 'BASIC_MODELS.nano');
  });

  it('BASIC_MODELS.small.id is the D-FINE small Hugging Face id', () => {
    assert.equal(
      BASIC_MODELS.small.id,
      'onnx-community/dfine_s_coco-ONNX',
    );
  });

  it('BASIC_MODELS.nano.id is the D-FINE nano Hugging Face id', () => {
    assert.equal(
      BASIC_MODELS.nano.id,
      'onnx-community/dfine_n_coco-ONNX',
    );
  });

  it('BASIC_MODELS.small.dtype is q8', () => {
    assert.equal(BASIC_MODELS.small.dtype, 'q8');
  });

  it('BASIC_MODELS.nano.dtype is fp32', () => {
    assert.equal(BASIC_MODELS.nano.dtype, 'fp32');
  });

  it('BASIC_MODELS.small.threshold is 0.5', () => {
    assert.equal(BASIC_MODELS.small.threshold, 0.5);
  });

  it('BASIC_MODELS.nano.threshold is 0.3', () => {
    assert.strictEqual(BASIC_MODELS.nano.threshold, 0.3);
  });
});

describe('kit/config.js — BASIC_MODEL', () => {
  it('BASIC_MODEL is the small entry by default', () => {
    assert.deepEqual(BASIC_MODEL, BASIC_MODELS.small);
  });

  it('BASIC_MODEL.id starts with onnx-community/', () => {
    assert.ok(
      BASIC_MODEL.id.startsWith('onnx-community/'),
      `BASIC_MODEL.id must start with 'onnx-community/'; got "${BASIC_MODEL.id}"`,
    );
  });

  it('BASIC_MODEL.threshold is in [0, 1]', () => {
    assert.ok(
      BASIC_MODEL.threshold >= 0 && BASIC_MODEL.threshold <= 1,
      `BASIC_MODEL.threshold must be in [0, 1]; got ${BASIC_MODEL.threshold}`,
    );
  });
});

// ─── Property-based tests ─────────────────────────────────────────────────────

describe('kit/config.js — property: all entries have valid thresholds', () => {
  it('every BASIC_MODELS entry has threshold in [0, 1]', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...Object.entries(BASIC_MODELS)),
        ([name, entry]) => {
          return (
            typeof entry.threshold === 'number' &&
            entry.threshold >= 0 &&
            entry.threshold <= 1
          );
        },
      ),
      { verbose: false },
    );
  });

  it('every BASIC_MODELS entry has an id starting with onnx-community/', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...Object.entries(BASIC_MODELS)),
        ([_name, entry]) => {
          return (
            typeof entry.id === 'string' &&
            entry.id.startsWith('onnx-community/')
          );
        },
      ),
      { verbose: false },
    );
  });
});
