/**
 * tests/find-by-voice-devices.test.js
 *
 * Task 4 — apps/find-by-voice/camera.js and mic.js: getUserMedia
 * constraints, error-key mapping, stream hand-over.
 * All browser objects are purpose-built fakes.
 * → REQ-FV-8, REQ-FV-10, AC-FV-8, AC-FV-9, AC-FV-35
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import * as camera from '../apps/find-by-voice/camera.js';
import * as mic from '../apps/find-by-voice/mic.js';

function namedError(name) {
  const e = new Error(name);
  e.name = name;
  return e;
}

function makeStream() {
  const track = { stopped: false, stop() { this.stopped = true; }, getSettings: () => ({ facingMode: 'environment' }) };
  return { _track: track, getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => [track] };
}

function makeVideo() {
  return { srcObject: null, videoWidth: 640, videoHeight: 480, play: () => Promise.resolve(), pause() {} };
}

function makeGum(outcome) {
  const calls = [];
  const gum = async (c) => {
    calls.push(c);
    if (outcome instanceof Error) throw outcome;
    return outcome;
  };
  gum.calls = calls;
  return gum;
}

async function rejection(promise) {
  try {
    await promise;
  } catch (e) {
    return e;
  }
  assert.fail('expected rejection');
}

beforeEach(() => { camera._reset(); mic._reset(); });
afterEach(() => { camera.stop(); camera._reset(); mic._reset(); });

describe('camera.init', () => {
  it('asks for the environment camera and attaches the stream', async () => {
    const stream = makeStream();
    const video = makeVideo();
    const gum = makeGum(stream);
    await camera.init({}, {
      getUserMedia: gum,
      videoEl: video,
      eventTarget: new EventTarget(),
      runBasic: async () => [],
    });
    assert.deepEqual(gum.calls, [{ video: { facingMode: { ideal: 'environment' } } }]);
    assert.equal(video.srcObject, stream);
  });

  it('NotAllowedError → { code: "camera-denied" }', async () => {
    const e = await rejection(camera.init({}, {
      getUserMedia: makeGum(namedError('NotAllowedError')),
      runBasic: async () => [],
    }));
    assert.equal(e.code, 'camera-denied');
  });

  it('NotFoundError → { code: "no-camera" }', async () => {
    const e = await rejection(camera.init({}, {
      getUserMedia: makeGum(namedError('NotFoundError')),
      runBasic: async () => [],
    }));
    assert.equal(e.code, 'no-camera');
  });

  it('no getUserMedia at all → no-camera', async () => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const e = await rejection(camera.init({}, {}));
    assert.equal(e.code, 'no-camera');
    if (saved) Object.defineProperty(globalThis, 'navigator', saved);
  });

  it('missing pipeline → model-failed and the camera is released', async () => {
    const stream = makeStream();
    const e = await rejection(camera.init({}, { getUserMedia: makeGum(stream), videoEl: makeVideo() }));
    assert.equal(e.code, 'model-failed');
    assert.equal(stream._track.stopped, true);
  });

  it('missing RawImage → model-failed (frames could not be read)', async () => {
    const stream = makeStream();
    const origError = console.error;
    console.error = () => {};
    try {
      const e = await rejection(camera.init({}, {
        getUserMedia: makeGum(stream),
        videoEl: makeVideo(),
        pipeline: async () => async () => [],
      }));
      assert.equal(e.code, 'model-failed');
      assert.equal(stream._track.stopped, true);
    } finally {
      console.error = origError;
    }
  });

  it('dispatches see:model-loading before the model download', async () => {
    const target = new EventTarget();
    const order = [];
    target.addEventListener('see:model-loading', () => order.push('loading'));
    class Raw { static fromCanvas() { return new Raw(); } }
    const origCE = globalThis.CustomEvent;
    globalThis.CustomEvent ??= class extends Event { constructor(t, i) { super(t); this.detail = i?.detail; } };
    try {
      await camera.init({}, {
        getUserMedia: makeGum(makeStream()),
        videoEl: makeVideo(),
        eventTarget: target,
        RawImage: Raw,
        wasmPaths: '/vendor/onnx/',
        pipeline: async () => { order.push('pipeline'); return async () => []; },
      });
    } finally {
      if (origCE === undefined) delete globalThis.CustomEvent;
    }
    assert.deepEqual(order.slice(0, 2), ['loading', 'pipeline']);
  });
});

describe('mic.init', () => {
  it('asks for audio and hands the stream to the recorder', async () => {
    const stream = makeStream();
    const gum = makeGum(stream);
    await mic.init({
      getUserMedia: gum,
      eventTarget: new EventTarget(),
      loadModel: async () => ({ transcribe: async () => ({ text: '' }) }),
    });
    assert.deepEqual(gum.calls, [{ audio: true }]);
  });

  it('NotAllowedError → { code: "mic-denied" }, distinct from camera-denied', async () => {
    const e = await rejection(mic.init({
      getUserMedia: makeGum(namedError('NotAllowedError')),
      loadModel: async () => ({}),
    }));
    assert.equal(e.code, 'mic-denied');
    assert.match(e.message, /Microphone/);
    assert.doesNotMatch(e.message, /Camera/);
  });

  it('NotFoundError → no-mic', async () => {
    const e = await rejection(mic.init({
      getUserMedia: makeGum(namedError('NotFoundError')),
      loadModel: async () => ({}),
    }));
    assert.equal(e.code, 'no-mic');
  });

  it('model load failure → model-failed and the microphone is released', async () => {
    const stream = makeStream();
    const origError = console.error;
    const origWarn = console.warn;
    console.error = () => {};
    console.warn = () => {};
    try {
      const e = await rejection(mic.init({
        getUserMedia: makeGum(stream),
        loadModel: async () => { throw new Error('boom'); },
      }));
      assert.equal(e.code, 'model-failed');
      assert.equal(stream._track.stopped, true);
    } finally {
      console.error = origError;
      console.warn = origWarn;
    }
  });
});
