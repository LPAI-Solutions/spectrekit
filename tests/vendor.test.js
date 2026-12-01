/**
 * tests/vendor.test.js — scripts/vendor.mjs (F4).
 * Builds a fake node_modules tree in a temp dir; no real packages needed.
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { copyVendor } from '../scripts/vendor.mjs';

const ORT = [
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
];

const dirs = [];

function makeTree() {
  const root = mkdtempSync(join(tmpdir(), 'spectrekit-vendor-'));
  dirs.push(root);
  const tf = join(root, 'node_modules/@huggingface/transformers');
  const ort = join(root, 'node_modules/onnxruntime-web/dist');
  mkdirSync(join(tf, 'dist'), { recursive: true });
  mkdirSync(ort, { recursive: true });
  /** source → expected target, with distinct bytes per file */
  const pairs = [];
  const add = (src, dst, bytes) => {
    writeFileSync(src, Buffer.from(bytes));
    pairs.push([src, dst]);
  };
  add(join(tf, 'dist/transformers.min.js'), 'vendor/transformers.js/transformers.module.js', [1, 2, 3, 255]);
  add(join(tf, 'LICENSE'), 'vendor/transformers.js/LICENSE', [4, 5, 6]);
  ORT.forEach((name, i) => add(join(ort, name), `onnx-wasm/${name}`, [10 + i, 0, 200, i]));
  return { root, pairs };
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

describe('scripts/vendor.mjs — copyVendor', () => {
  it('copies the six files with identical bytes and returns the targets', async () => {
    const { root, pairs } = makeTree();
    const toRoot = join(root, 'out');
    const copied = await copyVendor({ fromRoot: root, toRoot });

    assert.equal(pairs.length, 6);
    assert.equal(copied.length, 6);
    for (const [src, rel] of pairs) {
      const target = join(toRoot, rel);
      assert.ok(existsSync(target), `${rel} exists`);
      assert.deepEqual(readFileSync(target), readFileSync(src), `${rel} bytes`);
      assert.ok(copied.some((c) => join(c) === target), `${rel} returned`);
    }
  });

  it('rejects naming the missing file and "npm install", and copies nothing', async () => {
    const { root, pairs } = makeTree();
    const toRoot = join(root, 'out');
    rmSync(pairs[3][0]); // pairs[0..1] are transformers files, [2..5] the ORT files
    const missing = pairs[3][0].split(/[\\/]/).pop();

    await assert.rejects(
      () => copyVendor({ fromRoot: root, toRoot }),
      (err) => {
        assert.ok(err.message.includes(missing), err.message);
        assert.ok(err.message.includes('npm install'), err.message);
        return true;
      },
    );
    assert.equal(existsSync(join(toRoot, 'onnx-wasm')), false, 'nothing copied');
  });
});
