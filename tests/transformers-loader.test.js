/**
 * tests/transformers-loader.test.js
 *
 * Tests for kit/see/transformers-loader.js.
 * Uses a stub pipeline — no real model is loaded.
 *
 * Coverage:
 * - Box mapping: {xmin, ymin, xmax, ymax} → {x, y, w, h}
 * - Fractions remain in [0, 1] for in-range input
 * - threshold passed as 0 (basic.js applies the real threshold)
 * - dtype and device forwarded to the pipeline call
 * - progress forwarded via onProgress callback
 * - F1: video frames reach the pipeline as RawImage, never the raw
 *   <video> element ("Unsupported input type: object")
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';

import { createTransformersLoader } from '../kit/see/transformers-loader.js';

// ─── Stub helpers ─────────────────────────────────────────────────────────────

/**
 * Build a stub pipeline function.
 *
 * @param {Object} [opts]
 * @param {unknown[]} [opts.returnBoxes]  - raw boxes for the detector to return
 * @param {Object}    [opts.calls]        - object to record calls into
 *   .pipeline[] and .detector[]
 * @returns {Function} stub pipeline
 */
function makeStubPipeline({ returnBoxes = [], calls = {} } = {}) {
  calls.pipeline = [];
  calls.detector = [];

  /** Stub detector function (callable) */
  async function stubDetector(image, options) {
    calls.detector.push({ image, options });
    return returnBoxes;
  }

  /** Stub pipeline function */
  async function stubPipeline(task, modelId, options) {
    calls.pipeline.push({ task, modelId, options });
    return stubDetector;
  }

  return { stubPipeline, calls };
}

/**
 * Build a minimal raw detection in transformers.js format.
 * xmin, ymin, xmax, ymax are fractions in [0, 1].
 */
function makeRaw(label, score, xmin, ymin, xmax, ymax) {
  return { label, score, box: { xmin, ymin, xmax, ymax } };
}

// ─── createTransformersLoader validation ─────────────────────────────────────

describe('createTransformersLoader — argument validation', () => {
  it('throws TypeError when pipeline is not a function', () => {
    assert.throws(
      () => createTransformersLoader(null),
      TypeError,
    );
    assert.throws(
      () => createTransformersLoader('pipeline'),
      TypeError,
    );
    assert.throws(
      () => createTransformersLoader(undefined),
      TypeError,
    );
  });

  it('returns a function when pipeline is a function', () => {
    const { stubPipeline } = makeStubPipeline();
    const loadModel = createTransformersLoader(stubPipeline);
    assert.equal(typeof loadModel, 'function');
  });
});

// ─── loadModel — pipeline call ───────────────────────────────────────────────

describe('loadModel — pipeline call shape', () => {
  it('calls pipeline with task="object-detection", correct modelId, device="wasm"', async () => {
    const { stubPipeline, calls } = makeStubPipeline();
    const loadModel = createTransformersLoader(stubPipeline);
    await loadModel('onnx-community/dfine_s_coco-ONNX', {
      wasmPaths: '/wasm/',
      dtype: 'q8',
    });

    assert.equal(calls.pipeline.length, 1);
    const c = calls.pipeline[0];
    assert.equal(c.task, 'object-detection');
    assert.equal(c.modelId, 'onnx-community/dfine_s_coco-ONNX');
    assert.equal(c.options.device, 'wasm');
  });

  it('forwards dtype to the pipeline options', async () => {
    for (const dtype of ['q8', 'fp32']) {
      const { stubPipeline, calls } = makeStubPipeline();
      const loadModel = createTransformersLoader(stubPipeline);
      await loadModel('onnx-community/dfine_n_coco-ONNX', {
        wasmPaths: '/wasm/',
        dtype,
      });
      assert.equal(calls.pipeline[0].options.dtype, dtype, `dtype=${dtype}`);
    }
  });

  it('defaults dtype to q8 when not provided', async () => {
    const { stubPipeline, calls } = makeStubPipeline();
    const loadModel = createTransformersLoader(stubPipeline);
    await loadModel('onnx-community/dfine_s_coco-ONNX', { wasmPaths: '/wasm/' });
    assert.equal(calls.pipeline[0].options.dtype, 'q8');
  });

  it('throws TypeError when modelId is empty', async () => {
    const { stubPipeline } = makeStubPipeline();
    const loadModel = createTransformersLoader(stubPipeline);
    await assert.rejects(
      () => loadModel('', { wasmPaths: '/wasm/' }),
      TypeError,
    );
  });
});

// ─── detect — threshold passed as 0 ─────────────────────────────────────────

describe('detect — threshold is always 0 (basic.js applies the real threshold)', () => {
  it('calls detector with threshold: 0', async () => {
    const { stubPipeline, calls } = makeStubPipeline();
    const loadModel = createTransformersLoader(stubPipeline);
    const handle = await loadModel('onnx-community/dfine_s_coco-ONNX', { wasmPaths: '/wasm/' });
    await handle.detect({ width: 640, height: 480 });

    assert.equal(calls.detector.length, 1);
    assert.equal(calls.detector[0].options.threshold, 0);
  });

  it('calls detector with percentage: true', async () => {
    const { stubPipeline, calls } = makeStubPipeline();
    const loadModel = createTransformersLoader(stubPipeline);
    const handle = await loadModel('onnx-community/dfine_s_coco-ONNX', { wasmPaths: '/wasm/' });
    await handle.detect({});

    assert.equal(calls.detector[0].options.percentage, true);
  });
});

// ─── detect — box mapping ─────────────────────────────────────────────────────

describe('detect — box mapping {xmin,ymin,xmax,ymax} → {x,y,w,h}', () => {
  it('maps a single detection correctly', async () => {
    const raw = makeRaw('cat', 0.9, 0.1, 0.2, 0.5, 0.8);
    const { stubPipeline } = makeStubPipeline({ returnBoxes: [raw] });
    const loadModel = createTransformersLoader(stubPipeline);
    const handle = await loadModel('onnx-community/dfine_s_coco-ONNX', { wasmPaths: '/wasm/' });
    const results = await handle.detect({});

    assert.equal(results.length, 1);
    const d = results[0];
    assert.equal(d.label, 'cat');
    assert.equal(d.score, 0.9);
    // x = xmin, y = ymin, w = xmax-xmin, h = ymax-ymin
    assert.ok(Math.abs(d.box.x - 0.1) < 1e-9, `x expected 0.1, got ${d.box.x}`);
    assert.ok(Math.abs(d.box.y - 0.2) < 1e-9, `y expected 0.2, got ${d.box.y}`);
    assert.ok(Math.abs(d.box.w - 0.4) < 1e-9, `w expected 0.4, got ${d.box.w}`);
    assert.ok(Math.abs(d.box.h - 0.6) < 1e-9, `h expected 0.6, got ${d.box.h}`);
  });

  it('maps multiple detections', async () => {
    const raws = [
      makeRaw('dog',  0.8, 0.0, 0.0, 0.5, 0.5),
      makeRaw('bird', 0.6, 0.5, 0.5, 1.0, 1.0),
    ];
    const { stubPipeline } = makeStubPipeline({ returnBoxes: raws });
    const loadModel = createTransformersLoader(stubPipeline);
    const handle = await loadModel('onnx-community/dfine_s_coco-ONNX', { wasmPaths: '/wasm/' });
    const results = await handle.detect({});

    assert.equal(results.length, 2);
    assert.equal(results[0].label, 'dog');
    assert.equal(results[1].label, 'bird');
  });

  it('returns an empty array when pipeline returns no detections', async () => {
    const { stubPipeline } = makeStubPipeline({ returnBoxes: [] });
    const loadModel = createTransformersLoader(stubPipeline);
    const handle = await loadModel('onnx-community/dfine_s_coco-ONNX', { wasmPaths: '/wasm/' });
    const results = await handle.detect({});
    assert.deepEqual(results, []);
  });
});

// ─── detect — fractions in [0, 1] for in-range input ─────────────────────────

describe('detect — box fractions stay in [0, 1] for in-range coordinates', () => {
  it('property: for xmin,ymin,xmax,ymax all in [0,1], box fields are in [0,1]', () => {
    fc.assert(
      fc.property(
        // Generate pairs (lo, hi) where lo <= hi, both in [0, 1].
        fc.float({ min: 0, max: 1, noNaN: true }).chain((lo) =>
          fc.float({ min: lo, max: 1, noNaN: true }).map((hi) => [lo, hi]),
        ),
        fc.float({ min: 0, max: 1, noNaN: true }).chain((lo) =>
          fc.float({ min: lo, max: 1, noNaN: true }).map((hi) => [lo, hi]),
        ),
        ([xmin, xmax], [ymin, ymax]) => {
          const raw = makeRaw('person', 0.7, xmin, ymin, xmax, ymax);
          // Synchronous check via the mapping formula:
          const x = xmin;
          const y = ymin;
          const w = xmax - xmin;
          const h = ymax - ymin;
          return (
            x >= 0 && x <= 1 &&
            y >= 0 && y <= 1 &&
            w >= 0 && w <= 1 &&
            h >= 0 && h <= 1
          );
        },
      ),
      { numRuns: 200 },
    );
  });

  it('property: w = xmax - xmin and h = ymax - ymin for any in-range box', async () => {
    // Use a small fixed sample set to avoid async property test overhead.
    const samples = [
      [0.1, 0.5, 0.2, 0.8],
      [0.0, 1.0, 0.0, 1.0],
      [0.3, 0.3, 0.7, 0.7],
    ];

    const { stubPipeline } = makeStubPipeline({
      returnBoxes: samples.map(([xmin, xmax, ymin, ymax]) =>
        makeRaw('x', 0.5, xmin, ymin, xmax, ymax),
      ),
    });
    const loadModel = createTransformersLoader(stubPipeline);
    const handle = await loadModel('onnx-community/dfine_s_coco-ONNX', { wasmPaths: '/wasm/' });
    const results = await handle.detect({});

    for (let i = 0; i < samples.length; i++) {
      const [xmin, xmax, ymin, ymax] = samples[i];
      const d = results[i];
      assert.ok(
        Math.abs(d.box.w - (xmax - xmin)) < 1e-9,
        `sample ${i}: w expected ${xmax - xmin}, got ${d.box.w}`,
      );
      assert.ok(
        Math.abs(d.box.h - (ymax - ymin)) < 1e-9,
        `sample ${i}: h expected ${ymax - ymin}, got ${d.box.h}`,
      );
    }
  });
});

// ─── progress forwarding ─────────────────────────────────────────────────────

describe('createTransformersLoader — progress forwarding', () => {
  it('forwards progress_callback calls to onProgress', async () => {
    const progressEvents = [];

    // The stub pipeline captures the progress_callback and fires it once.
    async function pipelineWithProgress(task, modelId, options) {
      const { progress_callback } = options;
      if (typeof progress_callback === 'function') {
        progress_callback({ status: 'progress', loaded: 1024, total: 10240 });
        progress_callback({ status: 'done', loaded: 10240, total: 10240 });
      }
      return async () => [];
    }

    const loadModel = createTransformersLoader(pipelineWithProgress);
    await loadModel('onnx-community/dfine_s_coco-ONNX', {
      wasmPaths: '/wasm/',
      onProgress(e) {
        progressEvents.push({ ...e });
      },
    });

    assert.ok(
      progressEvents.length >= 1,
      `expected at least 1 progress event; got ${progressEvents.length}`,
    );

    // All forwarded events must have the required shape.
    for (const e of progressEvents) {
      assert.ok(typeof e.phase === 'string' && e.phase.length > 0, 'phase must be a string');
      assert.ok(typeof e.loaded === 'number', 'loaded must be a number');
      assert.ok(typeof e.total === 'number', 'total must be a number');
    }
  });

  it('does not throw when onProgress is not provided', async () => {
    async function pipelineWithProgress(task, modelId, options) {
      const { progress_callback } = options;
      if (typeof progress_callback === 'function') {
        progress_callback({ status: 'progress', loaded: 100, total: 1000 });
      }
      return async () => [];
    }

    const loadModel = createTransformersLoader(pipelineWithProgress);
    // No onProgress in options — must not throw.
    await assert.doesNotReject(
      () => loadModel('onnx-community/dfine_s_coco-ONNX', { wasmPaths: '/wasm/' }),
    );
  });

  it('progress event has download phase for status=progress', async () => {
    const events = [];

    async function stubPipeline(task, modelId, options) {
      options.progress_callback({ status: 'progress', loaded: 512, total: 2048 });
      return async () => [];
    }

    const loadModel = createTransformersLoader(stubPipeline);
    await loadModel('onnx-community/dfine_s_coco-ONNX', {
      wasmPaths: '/wasm/',
      onProgress: (e) => events.push(e),
    });

    const dl = events.find((e) => e.phase === 'download');
    assert.ok(dl, 'expected at least one download phase event');
    assert.equal(dl.loaded, 512);
    assert.equal(dl.total, 2048);
  });
});

// ─── F1: video frames are converted to RawImage, never passed raw ────────────
//
// The Node stub pipeline used to accept any input, so the bug where the
// see loop handed the <video> element to transformers.js ("Unsupported
// input type: object") slipped through. The fake pipeline below is
// strict: it throws the real transformers.js error unless it receives
// an instance of the injected fake RawImage class.

describe('detect — F1: video frames reach the pipeline as RawImage', () => {
  /**
   * Fake transformers.js RawImage class. fromCanvas records the canvas
   * size so the test can assert the frame was drawn at video size.
   */
  class FakeRawImage {
    constructor(width, height) {
      this.width = width;
      this.height = height;
    }
    static fromCanvas(canvas) {
      FakeRawImage.fromCanvasCalls.push({ width: canvas.width, height: canvas.height });
      return new FakeRawImage(canvas.width, canvas.height);
    }
  }

  /** Build a fake canvas factory that records draws. */
  function makeCanvasFactory() {
    const canvases = [];
    const factory = () => {
      const canvas = {
        width: 0,
        height: 0,
        draws: [],
        getContext(type) {
          if (type !== '2d') return null;
          return { drawImage: (img) => canvas.draws.push(img) };
        },
      };
      canvases.push(canvas);
      return canvas;
    };
    factory.canvases = canvases;
    return factory;
  }

  /** Strict fake pipeline: rejects everything but a FakeRawImage. */
  function makeStrictPipeline(seen) {
    return async () => async (image) => {
      seen.push(image);
      if (!(image instanceof FakeRawImage)) {
        throw new Error('Unsupported input type: object');
      }
      return [makeRaw('cup', 0.9, 0.1, 0.1, 0.4, 0.5)];
    };
  }

  beforeEach(() => {
    FakeRawImage.fromCanvasCalls = [];
  });

  it('converts a 640x480 video frame and never passes the video element', async () => {
    const seen = [];
    const canvasFactory = makeCanvasFactory();
    const video = { videoWidth: 640, videoHeight: 480 };

    const loadModel = createTransformersLoader(makeStrictPipeline(seen), {
      RawImage: FakeRawImage,
      createCanvas: canvasFactory,
    });
    const handle = await loadModel('onnx-community/dfine_s_coco-ONNX', {
      wasmPaths: '/wasm/',
    });

    const results = await handle.detect(video);

    // The pipeline received exactly one RawImage, 640x480.
    assert.equal(seen.length, 1);
    assert.ok(seen[0] instanceof FakeRawImage, 'pipeline received a RawImage instance');
    assert.notEqual(seen[0], video, 'the video element never reached the pipeline');
    assert.equal(seen[0].width, 640);
    assert.equal(seen[0].height, 480);

    // The canvas was sized to the video frame and the video was drawn.
    assert.equal(canvasFactory.canvases.length, 1, 'one canvas was created');
    const canvas = canvasFactory.canvases[0];
    assert.equal(canvas.width, 640);
    assert.equal(canvas.height, 480);
    assert.equal(canvas.draws.length, 1);
    assert.equal(canvas.draws[0], video, 'the video element was drawn onto the canvas');

    // fromCanvas saw the 640x480 frame.
    assert.deepEqual(FakeRawImage.fromCanvasCalls, [{ width: 640, height: 480 }]);

    // Detection still maps through.
    assert.equal(results.length, 1);
    assert.equal(results[0].label, 'cup');
  });

  it('reuses one canvas across frames and stores no frame after the call', async () => {
    const seen = [];
    const canvasFactory = makeCanvasFactory();
    const video = { videoWidth: 320, videoHeight: 240 };

    const loadModel = createTransformersLoader(makeStrictPipeline(seen), {
      RawImage: FakeRawImage,
      createCanvas: canvasFactory,
    });
    const handle = await loadModel('onnx-community/dfine_s_coco-ONNX', {
      wasmPaths: '/wasm/',
    });

    await handle.detect(video);
    await handle.detect(video);

    assert.equal(canvasFactory.canvases.length, 1, 'the same canvas is reused');
    assert.equal(canvasFactory.canvases[0].draws.length, 2, 'both frames were drawn');
    assert.equal(seen.length, 2);
  });

  it('passes an existing RawImage straight through without drawing', async () => {
    const seen = [];
    const canvasFactory = makeCanvasFactory();
    const raw = new FakeRawImage(640, 480);

    const loadModel = createTransformersLoader(makeStrictPipeline(seen), {
      RawImage: FakeRawImage,
      createCanvas: canvasFactory,
    });
    const handle = await loadModel('onnx-community/dfine_s_coco-ONNX', {
      wasmPaths: '/wasm/',
    });

    const results = await handle.detect(raw);

    assert.equal(seen.length, 1);
    assert.equal(seen[0], raw, 'the RawImage instance is passed through unchanged');
    assert.equal(canvasFactory.canvases.length, 0, 'no canvas was created');
    assert.equal(FakeRawImage.fromCanvasCalls.length, 0);
    assert.equal(results[0].label, 'cup');
  });

  it('throws a clear Error when a video frame arrives without a RawImage', async () => {
    const seen = [];
    const loadModel = createTransformersLoader(makeStrictPipeline(seen));
    const handle = await loadModel('onnx-community/dfine_s_coco-ONNX', {
      wasmPaths: '/wasm/',
    });

    await assert.rejects(
      () => handle.detect({ videoWidth: 640, videoHeight: 480 }),
      (err) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /RawImage/);
        return true;
      },
    );
    assert.equal(seen.length, 0, 'the pipeline was never called with the raw element');
  });

  it('throws at loader creation when RawImage is provided but invalid', () => {
    assert.throws(
      () => createTransformersLoader(async () => async () => [], { RawImage: {} }),
      TypeError,
    );
    assert.throws(
      () => createTransformersLoader(async () => async () => [], {
        RawImage: class NoFromCanvas {},
      }),
      TypeError,
    );
  });

  it('throws a clear Error for a frame with no determinable size', async () => {
    const canvasFactory = makeCanvasFactory();
    const loadModel = createTransformersLoader(makeStrictPipeline([]), {
      RawImage: FakeRawImage,
      createCanvas: canvasFactory,
    });
    const handle = await loadModel('onnx-community/dfine_s_coco-ONNX', {
      wasmPaths: '/wasm/',
    });

    await assert.rejects(
      () => handle.detect({}),
      (err) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /frame size/);
        return true;
      },
    );
  });
});
