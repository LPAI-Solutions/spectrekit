/**
 * tests/haunted-mirror-detail-first.test.js
 *
 * Detail pressed before the first Describe. The real browser path of main.js
 * runs: only the file that `npm run vendor` makes is replaced, by a small
 * stand-in that behaves like transformers.js 4 at this point. On import it
 * points env.backends.onnx.wasm.wasmPaths at a public CDN; the app has to
 * change that to its own onnx-wasm folder before a model is loaded
 * (.kiro/steering/privacy.md: no third-party CDNs).
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';

import * as detailKit from '../kit/see/detail.js';
import * as see from '../kit/see/index.js';
import { createApp } from '../apps/haunted-mirror/main.js';

const STAND_IN = `
  export const env = { backends: { onnx: { wasm: {
    wasmPaths: { mjs: 'https://cdn.example/ort.mjs', wasm: 'https://cdn.example/ort.wasm' },
  } } } };
  export const seenAtModelLoad = [];
  export class Florence2ForConditionalGeneration {
    static async from_pretrained() {
      seenAtModelLoad.push(env.backends.onnx.wasm.wasmPaths);
      return {};
    }
  }
  export class AutoProcessor { static async from_pretrained() { return () => {}; } }
  export class RawImage { static fromCanvas() { return new RawImage(); } }
`;
const STAND_IN_URL = `data:text/javascript,${encodeURIComponent(STAND_IN)}`;

let hooks;
before(() => {
  hooks = nodeModule.registerHooks?.({
    resolve(specifier, context, nextResolve) {
      return specifier.endsWith('/vendor/transformers.js/transformers.module.js')
        ? { url: STAND_IN_URL, shortCircuit: true }
        : nextResolve(specifier, context);
    },
  });
});
after(() => {
  hooks?.deregister();
  detailKit._reset();
  see._reset();
});

// registerHooks: Node 22.15 or newer.
describe('Detail before the first Describe', { skip: !nodeModule.registerHooks }, () => {
  it('loads the ONNX runtime from the own site, not from the CDN default of transformers.js', async () => {
    const app = await createApp({
      boot: async () => ({ capabilities: { gpuReady: true } }),
      camera: {},
      speak: { speak() {} },
      counterPanel: {},
      ui: {
        applyUpdate() {}, readSpeakToggleState: () => true,
        bindDescribeButton() {}, bindSpeakToggle() {}, bindDetailButton() {},
      },
      eventTarget: new EventTarget(),
      document: null,
    });
    await app.onDetailRequest();
    for (let i = 0; i < 50 && !detailKit.isLoaded(); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    const { seenAtModelLoad } = await import(STAND_IN_URL);
    assert.deepEqual(seenAtModelLoad, [new URL('../onnx-wasm/', import.meta.url).href]);
  });
});
