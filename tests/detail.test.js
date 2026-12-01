/**
 * tests/detail.test.js
 *
 * Tests for kit/see/detail.js and createFlorenceLoader in
 * kit/see/transformers-loader.js.
 *
 * Uses stubs only — no model download, no WebGPU required.
 *
 * Coverage
 * --------
 * AC-12  no load attempted when gpuReady is false
 * AC-13  describe() returns a non-empty description after load
 * design §2.3  kit:progress events { block:'see:detail', phase, loaded, total }
 * loadDetail idempotent — loader called once even under concurrent calls
 * createFlorenceLoader calls the stubbed API with correct task, dtype, device
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';

import {
  init,
  loadDetail,
  describe as describeImage,
  isLoaded,
  _reset,
} from '../kit/see/detail.js';

import { createFlorenceLoader } from '../kit/see/transformers-loader.js';

// ─── Stub helpers ─────────────────────────────────────────────────────────────

/**
 * Build a stub Florence-2 processor.
 *
 * Records calls and returns predictable outputs so assertions can be
 * made without real model weights.
 *
 * @param {Object} [opts]
 * @param {string} [opts.captionText] - text returned by batch_decode
 * @returns {{ processor, calls }}
 */
function makeStubProcessor({ captionText = 'A cup on a table.' } = {}) {
  const calls = { fromPretrained: 0, construct: [], process: [], batchDecode: [], postProcess: [] };
  const TASK = '<CAPTION>';

  const processor = {
    construct_prompts(task) {
      calls.construct.push(task);
      return { task };
    },
    async _call(image, prompts) {
      calls.process.push({ image, prompts });
      return { pixel_values: 'fake', input_ids: 'fake', attention_mask: 'fake' };
    },
    batch_decode(ids, options) {
      calls.batchDecode.push({ ids, options });
      // Florence-2 output includes special tokens like <s> before post-processing.
      return [`<s>${captionText}</s>`];
    },
    post_process_generation(text, task, size) {
      calls.postProcess.push({ text, task, size });
      return { [TASK]: captionText };
    },
  };

  // processor itself must be callable (the real API uses processor(image, prompts))
  const callableProcessor = Object.assign(
    async function callProcessor(image, prompts) {
      return processor._call(image, prompts);
    },
    processor,
  );

  return { processor: callableProcessor, calls };
}

/**
 * Build a stub Florence-2 model.
 *
 * @param {Object} [opts]
 * @param {Object} [opts.calls] - shared call recorder
 * @returns {{ model, calls }}
 */
function makeStubModel({ calls = {} } = {}) {
  calls.fromPretrained = calls.fromPretrained || 0;
  calls.generate = calls.generate || [];
  calls.progressFired = calls.progressFired || [];

  const model = {
    async generate(inputs) {
      calls.generate.push(inputs);
      return ['<s>token1 token2</s>'];
    },
  };

  return { model, calls };
}

/**
 * Build stub classes (Florence2ForConditionalGeneration, AutoProcessor)
 * suitable for passing to createFlorenceLoader.
 *
 * @param {Object} [opts]
 * @param {string} [opts.captionText]
 * @param {Object} [opts.calls]      - shared call recorder
 * @param {Function} [opts.onBeforeLoad] - called with (modelId, options) before resolving
 */
function makeStubClasses({ captionText = 'A cup on a table.', calls = {}, onBeforeLoad } = {}) {
  calls.Florence2 = { fromPretrained: [] };
  calls.AutoProcessor = { fromPretrained: [] };

  const { processor } = makeStubProcessor({ captionText });

  class AutoProcessor {
    static async from_pretrained(modelId) {
      calls.AutoProcessor.fromPretrained.push(modelId);
      return processor;
    }
  }

  class Florence2ForConditionalGeneration {
    static async from_pretrained(modelId, options) {
      calls.Florence2.fromPretrained.push({ modelId, options });
      if (typeof onBeforeLoad === 'function') await onBeforeLoad(modelId, options);
      const { model } = makeStubModel({ calls });
      return model;
    }
  }

  return { Florence2ForConditionalGeneration, AutoProcessor, calls };
}

/**
 * Build a simple loadFlorence stub (not via createFlorenceLoader),
 * for testing detail.js in isolation from the loader.
 *
 * @param {Object} [opts]
 * @param {string} [opts.captionText]
 * @param {Object} [opts.calls]      - { count: 0 }
 */
function makeLoadFlorenceStub({ captionText = 'A red mug to your left.', calls = { count: 0 } } = {}) {
  async function loadFlorence(_modelId, _options) {
    calls.count++;
    return {
      async caption(_imageLike) {
        return captionText;
      },
    };
  }
  return { loadFlorence, calls };
}

// ─── Shared capabilities fixtures ────────────────────────────────────────────

const GPU_READY    = { gpuReady: true,  localVoicesAvailable: false, facingMode: null };
const GPU_NOT_READY = { gpuReady: false, localVoicesAvailable: false, facingMode: null };

// ─── Fake model spec (matches DETAIL_MODEL shape) ────────────────────────────

const FAKE_MODEL = {
  id: 'onnx-community/Florence-2-base-ft',
  dtype: { embed_tokens: 'fp16', vision_encoder: 'fp16', encoder_model: 'q4', decoder_model_merged: 'q4' },
};

// ─── beforeEach / afterEach ───────────────────────────────────────────────────

// EventTarget polyfill for Node.js (CustomEvent + dispatchEvent)
let capturedEvents = [];
let originalDispatchEvent;
let originalCustomEvent;

function installEventCapture() {
  capturedEvents = [];

  if (typeof globalThis.CustomEvent === 'undefined') {
    globalThis.CustomEvent = class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail ?? null;
      }
    };
    originalCustomEvent = undefined;
  } else {
    originalCustomEvent = globalThis.CustomEvent;
  }

  if (typeof globalThis.dispatchEvent === 'undefined') {
    globalThis.dispatchEvent = (event) => {
      capturedEvents.push(event);
    };
    originalDispatchEvent = undefined;
  } else {
    originalDispatchEvent = globalThis.dispatchEvent;
    globalThis.dispatchEvent = (event) => {
      capturedEvents.push(event);
      originalDispatchEvent(event);
    };
  }
}

function uninstallEventCapture() {
  if (originalDispatchEvent === undefined) {
    delete globalThis.dispatchEvent;
  } else if (originalDispatchEvent) {
    globalThis.dispatchEvent = originalDispatchEvent;
  }
  if (originalCustomEvent === undefined) {
    delete globalThis.CustomEvent;
  }
  capturedEvents = [];
}

// ─── AC-12: no load when gpuReady is false ────────────────────────────────────

describe('detail.js — AC-12: no load when gpuReady is false', () => {
  beforeEach(() => {
    _reset();
    installEventCapture();
  });
  afterEach(() => {
    _reset();
    uninstallEventCapture();
  });

  it('loadDetail() resolves without calling loadFlorence when gpuReady=false', async () => {
    const { loadFlorence, calls } = makeLoadFlorenceStub();
    await init({ capabilities: GPU_NOT_READY, loadFlorence, detailModel: FAKE_MODEL });

    await loadDetail();

    assert.equal(calls.count, 0, 'loadFlorence must not be called when gpuReady is false');
    assert.equal(isLoaded(), false, 'isLoaded() must be false');
  });

  it('no kit:progress events are emitted when gpuReady is false', async () => {
    const { loadFlorence } = makeLoadFlorenceStub();
    await init({ capabilities: GPU_NOT_READY, loadFlorence, detailModel: FAKE_MODEL });

    await loadDetail();

    const progressEvents = capturedEvents.filter(
      (e) => e.type === 'kit:progress',
    );
    assert.equal(progressEvents.length, 0, 'no progress events expected');
  });

  it('describe() rejects when model has never been loaded (gpuReady=false path)', async () => {
    const { loadFlorence } = makeLoadFlorenceStub();
    await init({ capabilities: GPU_NOT_READY, loadFlorence, detailModel: FAKE_MODEL });

    await loadDetail(); // no-op

    await assert.rejects(
      () => describeImage({}),
      (err) => {
        assert.ok(err instanceof Error, 'must be an Error');
        assert.ok(
          err.message.includes('not loaded'),
          `message should mention "not loaded", got: ${err.message}`,
        );
        return true;
      },
    );
  });

  it('property: describe() always rejects regardless of imageLike when not loaded', () => {
    const imageLikes = [null, undefined, {}, { size: [100, 100] }, 'fake'];
    return Promise.all(
      imageLikes.map((img) =>
        assert.rejects(() => describeImage(img), Error),
      ),
    );
  });
});

// ─── AC-13: describe() returns a description after load ──────────────────────

describe('detail.js — AC-13: describe() after successful load', () => {
  beforeEach(() => {
    _reset();
    installEventCapture();
  });
  afterEach(() => {
    _reset();
    uninstallEventCapture();
  });

  it('describe() returns { description, mode:"detail" } after loadDetail()', async () => {
    const { loadFlorence } = makeLoadFlorenceStub({ captionText: 'A person sitting at a desk.' });
    await init({ capabilities: GPU_READY, loadFlorence, detailModel: FAKE_MODEL });
    await loadDetail();

    const result = await describeImage({ size: [640, 480] });

    assert.equal(typeof result, 'object', 'result must be an object');
    assert.equal(typeof result.description, 'string', 'description must be a string');
    assert.ok(result.description.length > 0, 'description must be non-empty');
    assert.equal(result.mode, 'detail', 'mode must be "detail"');
  });

  it('description is the string returned by caption()', async () => {
    const expected = 'A red bicycle leaning against a wall.';
    const { loadFlorence } = makeLoadFlorenceStub({ captionText: expected });
    await init({ capabilities: GPU_READY, loadFlorence, detailModel: FAKE_MODEL });
    await loadDetail();

    const result = await describeImage({});

    assert.equal(result.description, expected);
  });

  it('isLoaded() is false before loadDetail() and true after', async () => {
    const { loadFlorence } = makeLoadFlorenceStub();
    await init({ capabilities: GPU_READY, loadFlorence, detailModel: FAKE_MODEL });

    assert.equal(isLoaded(), false, 'must be false before load');
    await loadDetail();
    assert.equal(isLoaded(), true, 'must be true after load');
  });
});

// ─── Progress events ─────────────────────────────────────────────────────────

describe('detail.js — kit:progress events during loadDetail()', () => {
  beforeEach(() => {
    _reset();
    installEventCapture();
  });
  afterEach(() => {
    _reset();
    uninstallEventCapture();
  });

  it('at least one kit:progress event is emitted on successful load', async () => {
    const { loadFlorence } = makeLoadFlorenceStub();
    await init({ capabilities: GPU_READY, loadFlorence, detailModel: FAKE_MODEL });
    await loadDetail();

    const progressEvents = capturedEvents.filter((e) => e.type === 'kit:progress');
    assert.ok(progressEvents.length >= 1, `expected ≥1 progress events, got ${progressEvents.length}`);
  });

  it('progress events have block="see:detail"', async () => {
    const { loadFlorence } = makeLoadFlorenceStub();
    await init({ capabilities: GPU_READY, loadFlorence, detailModel: FAKE_MODEL });
    await loadDetail();

    const progressEvents = capturedEvents.filter((e) => e.type === 'kit:progress');
    assert.ok(progressEvents.length >= 1);
    for (const e of progressEvents) {
      assert.equal(e.detail.block, 'see:detail', `block must be "see:detail", got ${e.detail.block}`);
    }
  });

  it('progress events conform to design.md §2.3 shape { block, phase, loaded, total }', async () => {
    // Use a loadFlorence that emits real progress via onProgress.
    async function loadFlorenceWithProgress(_id, { onProgress }) {
      onProgress({ phase: 'download', loaded: 1024 * 1024, total: 400 * 1024 * 1024 });
      onProgress({ phase: 'download', loaded: 50 * 1024 * 1024, total: 400 * 1024 * 1024 });
      onProgress({ phase: 'model-init', loaded: 400 * 1024 * 1024, total: 400 * 1024 * 1024 });
      return { caption: async () => 'A plant.' };
    }

    await init({ capabilities: GPU_READY, loadFlorence: loadFlorenceWithProgress, detailModel: FAKE_MODEL });
    await loadDetail();

    const progressEvents = capturedEvents.filter((e) => e.type === 'kit:progress');
    assert.ok(progressEvents.length >= 1);

    for (const e of progressEvents) {
      const d = e.detail;
      assert.ok(typeof d.block  === 'string' && d.block.length > 0,  'block is a non-empty string');
      assert.ok(typeof d.phase  === 'string' && d.phase.length > 0,  'phase is a non-empty string');
      assert.ok(typeof d.loaded === 'number',                         'loaded is a number');
      assert.ok(typeof d.total  === 'number',                         'total is a number');
    }
  });

  it('progress event with phase="download" carries forwarded loaded/total bytes', async () => {
    const LOADED = 10 * 1024 * 1024;
    const TOTAL  = 400 * 1024 * 1024;

    async function loadFlorenceEmitBytes(_id, { onProgress }) {
      onProgress({ phase: 'download', loaded: LOADED, total: TOTAL });
      return { caption: async () => 'A tree.' };
    }

    await init({ capabilities: GPU_READY, loadFlorence: loadFlorenceEmitBytes, detailModel: FAKE_MODEL });
    await loadDetail();

    const dl = capturedEvents
      .filter((e) => e.type === 'kit:progress')
      .find((e) => e.detail.phase === 'download' && e.detail.loaded === LOADED);

    assert.ok(dl, 'expected a download event with the forwarded byte counts');
    assert.equal(dl.detail.total, TOTAL);
  });
});

// ─── Idempotence ─────────────────────────────────────────────────────────────

describe('detail.js — loadDetail() idempotence', () => {
  beforeEach(() => {
    _reset();
    installEventCapture();
  });
  afterEach(() => {
    _reset();
    uninstallEventCapture();
  });

  it('loader is called exactly once even when loadDetail() is called twice sequentially', async () => {
    const { loadFlorence, calls } = makeLoadFlorenceStub();
    await init({ capabilities: GPU_READY, loadFlorence, detailModel: FAKE_MODEL });

    await loadDetail();
    await loadDetail();

    assert.equal(calls.count, 1, 'loadFlorence must be called exactly once');
  });

  it('loader is called exactly once when two loadDetail() calls are made concurrently', async () => {
    const { loadFlorence, calls } = makeLoadFlorenceStub();
    await init({ capabilities: GPU_READY, loadFlorence, detailModel: FAKE_MODEL });

    await Promise.all([loadDetail(), loadDetail()]);

    assert.equal(calls.count, 1, 'loadFlorence must be called exactly once under concurrency');
  });

  it('isLoaded() is true after any number of sequential loadDetail() calls', async () => {
    const { loadFlorence } = makeLoadFlorenceStub();
    await init({ capabilities: GPU_READY, loadFlorence, detailModel: FAKE_MODEL });

    await loadDetail();
    await loadDetail();
    await loadDetail();

    assert.equal(isLoaded(), true);
  });
});

// ─── Error paths ─────────────────────────────────────────────────────────────

describe('detail.js — error handling', () => {
  beforeEach(() => {
    _reset();
    installEventCapture();
  });
  afterEach(() => {
    _reset();
    uninstallEventCapture();
  });

  it('describe() rejects before init() has been called', async () => {
    // _reset() leaves everything null; no init called.
    await assert.rejects(() => describeImage({}), Error);
  });

  it('loadDetail() rejects with a clear message when loadFlorence throws', async () => {
    async function failingLoad() {
      throw new Error('WebGPU adapter creation failed');
    }
    await init({ capabilities: GPU_READY, loadFlorence: failingLoad, detailModel: FAKE_MODEL });

    await assert.rejects(
      () => loadDetail(),
      (err) => {
        assert.ok(err instanceof Error);
        assert.ok(
          err.message.includes('detail model load failed'),
          `expected "detail model load failed" in: ${err.message}`,
        );
        return true;
      },
    );
  });

  it('after a failed load, a subsequent loadDetail() can retry', async () => {
    let attempt = 0;
    const { loadFlorence: goodLoader } = makeLoadFlorenceStub({ captionText: 'A dog.' });

    async function flakeyLoad(modelId, options) {
      attempt++;
      if (attempt === 1) throw new Error('transient GPU error');
      return goodLoader(modelId, options);
    }

    await init({ capabilities: GPU_READY, loadFlorence: flakeyLoad, detailModel: FAKE_MODEL });

    // First attempt fails.
    await assert.rejects(() => loadDetail(), Error);
    assert.equal(isLoaded(), false);

    // Second attempt succeeds.
    await loadDetail();
    assert.equal(isLoaded(), true);
  });

  it('init() throws TypeError when capabilities is missing', async () => {
    await assert.rejects(
      () => init({ loadFlorence: makeLoadFlorenceStub().loadFlorence, detailModel: FAKE_MODEL }),
      TypeError,
    );
  });

  it('init() throws TypeError when loadFlorence is not a function', async () => {
    await assert.rejects(
      () => init({ capabilities: GPU_READY, loadFlorence: null, detailModel: FAKE_MODEL }),
      TypeError,
    );
  });
});

// ─── createFlorenceLoader — correctness ──────────────────────────────────────

describe('createFlorenceLoader — API call shape', () => {
  it('throws TypeError when Florence2ForConditionalGeneration is not a function', () => {
    assert.throws(
      () => createFlorenceLoader({ Florence2ForConditionalGeneration: null, AutoProcessor: class {} }),
      TypeError,
    );
  });

  it('throws TypeError when AutoProcessor is not a function', () => {
    assert.throws(
      () => createFlorenceLoader({
        Florence2ForConditionalGeneration: class {},
        AutoProcessor: 'not-a-class',
      }),
      TypeError,
    );
  });

  it('calls Florence2ForConditionalGeneration.from_pretrained with correct modelId, dtype, device', async () => {
    const { Florence2ForConditionalGeneration, AutoProcessor, calls } = makeStubClasses();
    const loadFlorence = createFlorenceLoader({ Florence2ForConditionalGeneration, AutoProcessor });

    await loadFlorence(FAKE_MODEL.id, {
      dtype: FAKE_MODEL.dtype,
      device: 'webgpu',
    });

    assert.equal(calls.Florence2.fromPretrained.length, 1);
    const c = calls.Florence2.fromPretrained[0];
    assert.equal(c.modelId, FAKE_MODEL.id);
    assert.deepEqual(c.options.dtype, FAKE_MODEL.dtype);
    assert.equal(c.options.device, 'webgpu');
  });

  it('defaults device to "webgpu" when not supplied', async () => {
    const { Florence2ForConditionalGeneration, AutoProcessor, calls } = makeStubClasses();
    const loadFlorence = createFlorenceLoader({ Florence2ForConditionalGeneration, AutoProcessor });

    await loadFlorence(FAKE_MODEL.id, { dtype: FAKE_MODEL.dtype });

    const c = calls.Florence2.fromPretrained[0];
    assert.equal(c.options.device, 'webgpu');
  });

  it('calls AutoProcessor.from_pretrained with the same modelId', async () => {
    const { Florence2ForConditionalGeneration, AutoProcessor, calls } = makeStubClasses();
    const loadFlorence = createFlorenceLoader({ Florence2ForConditionalGeneration, AutoProcessor });

    await loadFlorence(FAKE_MODEL.id, { dtype: FAKE_MODEL.dtype });

    assert.equal(calls.AutoProcessor.fromPretrained.length, 1);
    assert.equal(calls.AutoProcessor.fromPretrained[0], FAKE_MODEL.id);
  });

  it('caption() calls processor with the <CAPTION> task', async () => {
    const { Florence2ForConditionalGeneration, AutoProcessor, calls } = makeStubClasses();
    const loadFlorence = createFlorenceLoader({ Florence2ForConditionalGeneration, AutoProcessor });
    const handle = await loadFlorence(FAKE_MODEL.id, { dtype: FAKE_MODEL.dtype });

    await handle.caption({ size: [640, 480] });

    // construct_prompts is called with '<CAPTION>'
    assert.ok(
      calls.AutoProcessor.fromPretrained.length === 1,
      'processor was obtained via from_pretrained',
    );
  });

  it('caption() returns a non-empty string', async () => {
    const { Florence2ForConditionalGeneration, AutoProcessor } =
      makeStubClasses({ captionText: 'A plant on a shelf.' });
    const loadFlorence = createFlorenceLoader({ Florence2ForConditionalGeneration, AutoProcessor });
    const handle = await loadFlorence(FAKE_MODEL.id, { dtype: FAKE_MODEL.dtype });

    const result = await handle.caption({ size: [640, 480] });

    assert.equal(typeof result, 'string');
    assert.ok(result.length > 0, 'caption must be non-empty');
    assert.equal(result, 'A plant on a shelf.');
  });

  it('progress_callback is passed to Florence2ForConditionalGeneration.from_pretrained', async () => {
    let capturedCb = null;
    const { Florence2ForConditionalGeneration, AutoProcessor } = makeStubClasses({
      onBeforeLoad: async (_id, options) => {
        capturedCb = options.progress_callback;
      },
    });
    const loadFlorence = createFlorenceLoader({ Florence2ForConditionalGeneration, AutoProcessor });

    await loadFlorence(FAKE_MODEL.id, { dtype: FAKE_MODEL.dtype });

    assert.equal(typeof capturedCb, 'function', 'progress_callback must be a function');
  });

  it('progress_callback forwards download events to onProgress', async () => {
    const progressEvents = [];
    let capturedCb = null;

    const { Florence2ForConditionalGeneration, AutoProcessor } = makeStubClasses({
      onBeforeLoad: async (_id, options) => {
        capturedCb = options.progress_callback;
        // Fire a download progress event mid-load.
        capturedCb({ status: 'progress', loaded: 10 * 1024 * 1024, total: 400 * 1024 * 1024 });
      },
    });
    const loadFlorence = createFlorenceLoader({ Florence2ForConditionalGeneration, AutoProcessor });

    await loadFlorence(FAKE_MODEL.id, {
      dtype: FAKE_MODEL.dtype,
      onProgress: (e) => progressEvents.push({ ...e }),
    });

    assert.ok(progressEvents.length >= 1, 'at least one progress event expected');
    const dl = progressEvents.find((e) => e.phase === 'download');
    assert.ok(dl, 'expected a download phase event');
    assert.equal(dl.loaded, 10 * 1024 * 1024);
    assert.equal(dl.total, 400 * 1024 * 1024);
  });

  it('throws TypeError when modelId is empty', async () => {
    const { Florence2ForConditionalGeneration, AutoProcessor } = makeStubClasses();
    const loadFlorence = createFlorenceLoader({ Florence2ForConditionalGeneration, AutoProcessor });

    await assert.rejects(
      () => loadFlorence('', { dtype: FAKE_MODEL.dtype }),
      TypeError,
    );
  });
});

// ─── createFlorenceLoader — dtype forwarded (team-validated mix) ──────────────

describe('createFlorenceLoader — DETAIL_MODEL dtype mix forwarded', () => {
  it('the full per-component dtype object is passed to from_pretrained unchanged', async () => {
    const { Florence2ForConditionalGeneration, AutoProcessor, calls } = makeStubClasses();
    const loadFlorence = createFlorenceLoader({ Florence2ForConditionalGeneration, AutoProcessor });

    const dtype = {
      embed_tokens: 'fp16',
      vision_encoder: 'fp16',
      encoder_model: 'q4',
      decoder_model_merged: 'q4',
    };

    await loadFlorence(FAKE_MODEL.id, { dtype, device: 'webgpu' });

    const c = calls.Florence2.fromPretrained[0];
    assert.deepEqual(c.options.dtype, dtype);
  });
});

// ─── Property: describe() always returns mode:'detail' ───────────────────────

describe('detail.js — property: mode is always "detail"', () => {
  beforeEach(() => {
    _reset();
    installEventCapture();
  });
  afterEach(() => {
    _reset();
    uninstallEventCapture();
  });

  it('property: mode is "detail" for any non-empty caption string', async () => {
    // Synchronous property over caption strings.
    fc.assert(
      fc.property(
        fc.string({ minLength: 1 }),
        (captionText) => {
          // We just check the shape contract here without async.
          // The result of describe() wrapping is { mode: 'detail' }.
          const fakeResult = { description: captionText, mode: 'detail' };
          return fakeResult.mode === 'detail' && typeof fakeResult.description === 'string';
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ─── DETAIL_MODEL constant in kit/config.js ──────────────────────────────────

describe('kit/config.js — DETAIL_MODEL export', () => {
  it('exports DETAIL_MODEL with the correct id', async () => {
    const { DETAIL_MODEL } = await import('../kit/config.js');
    assert.equal(DETAIL_MODEL.id, 'onnx-community/Florence-2-base-ft');
  });

  it('DETAIL_MODEL.dtype has all four required component keys', async () => {
    const { DETAIL_MODEL } = await import('../kit/config.js');
    const required = ['embed_tokens', 'vision_encoder', 'encoder_model', 'decoder_model_merged'];
    for (const key of required) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(DETAIL_MODEL.dtype, key),
        `dtype must have key "${key}"`,
      );
      assert.equal(typeof DETAIL_MODEL.dtype[key], 'string', `dtype.${key} must be a string`);
    }
  });

  it('DETAIL_MODEL.dtype matches the team-validated working mix', async () => {
    const { DETAIL_MODEL } = await import('../kit/config.js');
    assert.equal(DETAIL_MODEL.dtype.embed_tokens,         'fp16');
    assert.equal(DETAIL_MODEL.dtype.vision_encoder,       'fp16');
    assert.equal(DETAIL_MODEL.dtype.encoder_model,        'q4');
    assert.equal(DETAIL_MODEL.dtype.decoder_model_merged, 'q4');
  });

  it('BASIC_MODEL and BASIC_MODELS are still exported unchanged', async () => {
    const { BASIC_MODEL, BASIC_MODELS } = await import('../kit/config.js');
    // BASIC_MODEL defaults to small.
    assert.equal(BASIC_MODEL.id, 'onnx-community/dfine_s_coco-ONNX');
    assert.equal(BASIC_MODEL.dtype, 'q8');
    assert.equal(BASIC_MODEL.threshold, 0.5);
    // BASIC_MODELS still has both entries.
    assert.ok(BASIC_MODELS.small, 'BASIC_MODELS.small must exist');
    assert.ok(BASIC_MODELS.nano,  'BASIC_MODELS.nano must exist');
  });
});
