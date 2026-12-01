/**
 * scripts/vendor.mjs — copy the self-hosted browser files out of node_modules.
 *
 *   npm run vendor
 *
 * Copies
 *   node_modules/@huggingface/transformers/dist/transformers.min.js
 *     → vendor/transformers.js/transformers.module.js
 *   node_modules/@huggingface/transformers/LICENSE
 *     → vendor/transformers.js/LICENSE
 *   node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded{,.asyncify}.{mjs,wasm}
 *     → onnx-wasm/
 *
 * vendor/ and onnx-wasm/ are build output and are not committed.
 */

import { copyFile, mkdir, access } from 'node:fs/promises';

const TRANSFORMERS = 'node_modules/@huggingface/transformers';
const ORT = 'node_modules/onnxruntime-web/dist';

const ORT_FILES = [
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
];

/** Strip trailing slashes so paths can be joined with '/'. */
function clean(root) {
  const s = String(root);
  return s.length > 1 ? s.replace(/[\\/]+$/, '') : s;
}

/**
 * @param {{ fromRoot: string, toRoot: string }} roots
 * @returns {Promise<string[]>} the copied target paths
 */
export async function copyVendor({ fromRoot, toRoot }) {
  const from = clean(fromRoot);
  const to = clean(toRoot);

  /** @type {Array<[string, string]>} [source, target] */
  const jobs = [
    [`${from}/${TRANSFORMERS}/dist/transformers.min.js`,
     `${to}/vendor/transformers.js/transformers.module.js`],
    [`${from}/${TRANSFORMERS}/LICENSE`,
     `${to}/vendor/transformers.js/LICENSE`],
    ...ORT_FILES.map((name) => [`${from}/${ORT}/${name}`, `${to}/onnx-wasm/${name}`]),
  ];

  // Check every source first, so a missing file leaves no half-copied state.
  for (const [source] of jobs) {
    try {
      await access(source);
    } catch {
      throw new Error(`Missing file ${source} (run npm install first).`);
    }
  }

  await mkdir(`${to}/vendor/transformers.js`, { recursive: true });
  await mkdir(`${to}/onnx-wasm`, { recursive: true });

  const copied = [];
  for (const [source, target] of jobs) {
    await copyFile(source, target);
    copied.push(target);
  }
  return copied;
}

// Run directly: use the repository root (the parent of scripts/) for both.
if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const root = `${import.meta.dirname}/..`;
  copyVendor({ fromRoot: root, toRoot: root }).then(
    (copied) => {
      for (const target of copied) console.log(`copied ${target}`);
    },
    (err) => {
      console.error(err.message);
      process.exitCode = 1;
    },
  );
}
