/**
 * tests/haunted-mirror-camera.test.js
 *
 * Task 3 — apps/haunted-mirror/camera.js: getUserMedia constraints,
 * stream attachment to the preview <video>, and error-key mapping.
 *
 * All browser objects are purpose-built fakes (no jsdom).
 * → REQ-HM-6, REQ-HM-7, REQ-HM-8, AC-HM-6, AC-HM-7, AC-HM-8
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { init, start, stop, _reset } from '../apps/haunted-mirror/camera.js';

// ─── Fakes ───────────────────────────────────────────────────────────────────

/**
 * Build a fake MediaStreamTrack.
 * @param {'user'|'environment'} [facingMode]
 */
function makeTrack(facingMode = 'environment') {
  return {
    stopped: false,
    stop() { this.stopped = true; },
    getSettings() { return { facingMode }; },
  };
}

/** Build a fake MediaStream. */
function makeStream() {
  const track = makeTrack();
  return {
    _track: track,
    getVideoTracks() { return [track]; },
    getTracks() { return [track]; },
  };
}

/** Minimal <video> element stub. */
function makeVideo() {
  return {
    srcObject: null,
    _playing: false,
    // F1: the loader reads the frame size from the video element.
    videoWidth: 640,
    videoHeight: 480,
    play() {
      this._playing = true;
      return Promise.resolve();
    },
    pause() {},
  };
}

/**
 * Fake canvas factory (F1): records draws so tests can assert that the
 * video element itself was drawn, never passed to the pipeline.
 */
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

/**
 * Fake transformers.js RawImage class (F1). fromCanvas records the
 * canvas size so tests can assert the pipeline received a 640x480 frame.
 */
class FakeRawImage {
  constructor(width, height) {
    this.width = width;
    this.height = height;
  }
  static fromCanvas(canvas) {
    return new FakeRawImage(canvas.width, canvas.height);
  }
}

/** Build a getUserMedia fake that records calls. */
function makeGum(result) {
  const calls = [];
  const gum = async (constraints) => {
    calls.push(constraints);
    if (result instanceof Error) {
      const err = result;
      throw err;
    }
    return result;
  };
  gum.calls = calls;
  return gum;
}

/** DOMException-like error with a name. */
function namedError(name, message = name) {
  const err = new Error(message);
  err.name = name;
  return err;
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────

beforeEach(() => {
  _reset(); // resets kit/see and kit/see/basic module state
});

afterEach(() => {
  stop();
  _reset();
});

// ─── Success path ────────────────────────────────────────────────────────────

describe('camera.init — success (AC-HM-6, AC-HM-7)', () => {
  it('requests the environment camera with the exact constraints', async () => {
    const gum = makeGum(makeStream());
    await init({ gpuReady: false }, {
      getUserMedia: gum,
      videoEl: makeVideo(),
      runBasic: async () => [],
    });
    assert.equal(gum.calls.length, 1);
    assert.deepEqual(gum.calls[0], {
      video: { facingMode: { ideal: 'environment' } },
    });
  });

  it('attaches the stream to the preview video element', async () => {
    const stream = makeStream();
    const video = makeVideo();
    await init({ gpuReady: false }, {
      getUserMedia: makeGum(stream),
      videoEl: video,
      runBasic: async () => [],
    });
    assert.equal(video.srcObject, stream, 'stream assigned to <video>');
    assert.equal(video._playing, true, 'preview started playing');
  });

  it('passes the stream to kit/see init (see does not re-open the camera)', async () => {
    const stream = makeStream();
    const video = makeVideo();
    let frameSeen = null;
    // Use a named EventTarget so the listener below is on the same instance
    // that camera.js forwards to kit/see (Node's globalThis is not an EventTarget).
    const eventTarget = new EventTarget();
    await init({ gpuReady: false }, {
      getUserMedia: makeGum(stream),
      videoEl: video,
      eventTarget,
      requestFrame: (() => {
        let budget = 2;
        return (cb) => { if (budget-- > 0) cb(); };
      })(),
      runBasic: async (imageLike) => {
        frameSeen = imageLike;
        return [
          {
            label: 'cup',
            score: 0.9,
            box: { x: 0.1, y: 0.2, w: 0.2, h: 0.2 },
            mode: 'basic',
          },
        ];
      },
    });

    // The see block is wired: start() the loop and expect one annotated
    // result whose side was derived from the environment-facing track.
    const got = new Promise((resolve) => {
      eventTarget.addEventListener('see:result', (ev) => resolve(ev.detail), { once: true });
    });

    start();
    const detail = await got;
    assert.ok(Array.isArray(detail.detections));
    assert.equal(detail.mode, 'basic');
    assert.equal(detail.detections[0].label, 'cup');
    assert.equal(detail.detections[0].side, 'left', 'cx 0.2 → left');
    assert.equal(frameSeen, video, 'runBasic receives the preview element');
  });

  it('loads the basic model through the injected transformers pipeline', async () => {
    const canvasFactory = makeCanvasFactory();
    const pipeline = async (task, modelId) => {
      assert.equal(task, 'object-detection');
      assert.equal(modelId, 'onnx-community/dfine_s_coco-ONNX');
      return async (image, opts) => {
        // F1 regression guard: the pipeline must get a RawImage, never
        // the raw <video> element ("Unsupported input type: object").
        assert.ok(image instanceof FakeRawImage, 'pipeline received a RawImage');
        assert.equal(image.width, 640);
        assert.equal(image.height, 480);
        assert.deepEqual(opts, { threshold: 0, percentage: true });
        return [{
          label: 'chair',
          score: 0.95,
          box: { xmin: 0.6, ymin: 0.1, xmax: 0.8, ymax: 0.4 },
        }];
      };
    };

    const stream = makeStream();
    const video = makeVideo();
    const target = new EventTarget();
    await init({ gpuReady: false }, {
      getUserMedia: makeGum(stream),
      videoEl: video,
      pipeline,
      RawImage: FakeRawImage,
      createCanvas: canvasFactory,
      wasmPaths: '../onnx-wasm/',
      eventTarget: target,
      requestFrame: (() => {
        let budget = 2;
        return (cb) => { if (budget-- > 0) cb(); };
      })(),
    });

    const got = new Promise((resolve) => {
      target.addEventListener('see:result', (ev) => resolve(ev.detail), { once: true });
    });
    start();
    const detail = await got;
    // box centre x = 0.6 + 0.2/2 = 0.7 → right (environment camera)
    assert.equal(detail.detections[0].label, 'chair');
    assert.equal(detail.detections[0].side, 'right');
    // The video element was drawn onto the canvas, not passed on.
    assert.ok(canvasFactory.canvases.length >= 1, 'a canvas was created');
    const canvas = canvasFactory.canvases[0];
    assert.equal(canvas.width, 640);
    assert.equal(canvas.height, 480);
    assert.ok(canvas.draws.every((img) => img === video), 'the video element was drawn');
  });
});

// ─── F8: see:model-loading signal ────────────────────────────────────────────

describe('camera.init — see:model-loading (F8)', () => {
  it('dispatches see:model-loading before the model download starts', async () => {
    const target = new EventTarget();
    const order = [];
    target.addEventListener('see:model-loading', () => order.push('loading'));
    const pipeline = async () => {
      order.push('pipeline');
      return async () => [];
    };
    await init({ gpuReady: false }, {
      getUserMedia: makeGum(makeStream()),
      videoEl: makeVideo(),
      pipeline,
      RawImage: FakeRawImage,
      createCanvas: makeCanvasFactory(),
      wasmPaths: '../onnx-wasm/',
      eventTarget: target,
    });
    assert.deepEqual(order, ['loading', 'pipeline']);
  });

  it('does not dispatch it when runBasic is injected (no model to load)', async () => {
    const target = new EventTarget();
    let seen = 0;
    target.addEventListener('see:model-loading', () => { seen += 1; });
    await init({ gpuReady: false }, {
      getUserMedia: makeGum(makeStream()),
      videoEl: makeVideo(),
      runBasic: async () => [],
      eventTarget: target,
    });
    assert.equal(seen, 0);
  });
});

// ─── Permission / device errors (REQ-HM-27, REQ-HM-28) ──────────────────────

describe('camera.init — error mapping', () => {
  it('NotAllowedError rejects with code camera-denied', async () => {
    const gum = makeGum(namedError('NotAllowedError', 'Permission denied'));
    const video = makeVideo();
    await assert.rejects(
      init({ gpuReady: false }, {
        getUserMedia: gum,
        videoEl: video,
        runBasic: async () => [],
      }),
      (err) => {
        assert.equal(err.code, 'camera-denied');
        assert.equal(
          err.message,
          'Camera access was denied. Please allow camera access and reload the page.',
        );
        return true;
      },
    );
    assert.equal(video.srcObject, null, 'no stream assigned on denial');
  });

  it('NotFoundError rejects with code no-camera', async () => {
    const gum = makeGum(namedError('NotFoundError', 'Requested device not found'));
    await assert.rejects(
      init({ gpuReady: false }, {
        getUserMedia: gum,
        videoEl: makeVideo(),
        runBasic: async () => [],
      }),
      (err) => {
        assert.equal(err.code, 'no-camera');
        assert.equal(err.message, 'No camera was found on this device.');
        return true;
      },
    );
  });

  it('no-camera and camera-denied messages are distinct (AC-HM-29)', async () => {
    const denied = await init({ gpuReady: false }, {
      getUserMedia: makeGum(namedError('NotAllowedError')),
      videoEl: makeVideo(),
      runBasic: async () => [],
    }).then(() => null, (e) => e);
    const missing = await init({ gpuReady: false }, {
      getUserMedia: makeGum(namedError('NotFoundError')),
      videoEl: makeVideo(),
      runBasic: async () => [],
    }).then(() => null, (e) => e);
    assert.equal(denied.code, 'camera-denied');
    assert.equal(missing.code, 'no-camera');
    assert.notEqual(denied.message, missing.message);
  });

  it('absent mediaDevices rejects with no-camera', async () => {
    // No getUserMedia injected and no navigator.mediaDevices in Node.
    await assert.rejects(
      init({ gpuReady: false }, {
        videoEl: makeVideo(),
        runBasic: async () => [],
      }),
      (err) => err.code === 'no-camera',
    );
  });
});

// ─── Model failure (REQ-HM-29) ─────────────────────────────────────────────────

describe('camera.init — model failure', () => {
  it('a failing pipeline rejects with model-failed and releases the camera', async () => {
    const stream = makeStream();
    const pipeline = async () => { throw new Error('network down'); };
    await assert.rejects(
      init({ gpuReady: false }, {
        getUserMedia: makeGum(stream),
        videoEl: makeVideo(),
        pipeline,
        wasmPaths: '../onnx-wasm/',
      }),
      (err) => {
        assert.equal(err.code, 'model-failed');
        assert.equal(
          err.message,
          'The vision model failed to load. Please reload the page.',
        );
        return true;
      },
    );
    assert.equal(stream._track.stopped, true, 'camera tracks stopped');
  });

  it('missing pipeline and runBasic rejects with model-failed', async () => {
    const stream = makeStream();
    await assert.rejects(
      init({ gpuReady: false }, {
        getUserMedia: makeGum(stream),
        videoEl: makeVideo(),
        wasmPaths: '../onnx-wasm/',
      }),
      (err) => err.code === 'model-failed',
    );
    assert.equal(stream._track.stopped, true);
  });

  it('pipeline without RawImage rejects with model-failed (F1: never pass the raw element)', async () => {
    const stream = makeStream();
    const pipeline = async () => async () => [];
    await assert.rejects(
      init({ gpuReady: false }, {
        getUserMedia: makeGum(stream),
        videoEl: makeVideo(),
        pipeline,
        wasmPaths: '../onnx-wasm/',
      }),
      (err) => err.code === 'model-failed',
    );
    assert.equal(stream._track.stopped, true, 'camera tracks stopped');
  });
});

// ─── Cleanup ─────────────────────────────────────────────────────────────────

describe('camera.stop — camera release', () => {
  it('stop() releases all stream tracks', async () => {
    const stream = makeStream();
    await init({ gpuReady: false }, {
      getUserMedia: makeGum(stream),
      videoEl: makeVideo(),
      runBasic: async () => [],
    });
    stop();
    assert.equal(stream._track.stopped, true);
  });
});
