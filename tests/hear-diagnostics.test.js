/**
 * tests/hear-diagnostics.test.js
 *
 * Find by Voice task 20 (kit/hear part).
 *
 *   REQ-FV-65 (numbers): listenOnce returns durationS and peakPct next to
 *     text, computed from the samples it already has. AC-FV-78.
 *   REQ-FV-67: mic-recorder start() awaits ctx.resume() when the context is
 *     not running, before the buffer is cleared. AC-FV-81.
 *
 * Node only: fake recorder, fake AudioContext, no microphone, no browser.
 * Written before the code (red first): measureSamples does not exist yet,
 * listenOnce has no durationS / peakPct, and start() never resumes.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { init, listenOnce, stop, measureSamples, _reset } from '../kit/hear/index.js';
import { createMicRecorder } from '../kit/hear/mic-recorder.js';
import { HEAR_MODELS } from '../kit/config.js';

const flush = () => new Promise((resolve) => setImmediate(resolve));

// ─── listenOnce with a fake recording ───────────────────────────────────────

/** One listen over `samples`, finished through stop() (no timer needed). */
async function listenOver(samples, text = 'cup') {
  _reset();
  await init({
    loadModel: async () => ({ transcribe: async () => ({ text }) }),
    recorder: { start: async () => {}, stop: async () => samples },
    models: HEAR_MODELS,
  });
  const pending = listenOnce({ maxDurationMs: 60000 });
  await flush();
  await stop();
  return pending;
}

describe('kit/hear listenOnce: durationS and peakPct (REQ-FV-65, AC-FV-78)', () => {
  beforeEach(_reset);
  afterEach(_reset);

  it('32000 samples at 16 kHz with peak 0.25 give 2.0 s and 25 %', async () => {
    const samples = new Float32Array(32000).fill(0.1);
    samples[5] = -0.25; // the peak is an absolute value
    const heard = await listenOver(samples);
    assert.equal(heard.durationS, 2.0);
    assert.equal(heard.peakPct, 25);
    assert.equal(heard.durationS.toFixed(1), '2.0');
  });

  it('an empty recording gives 0.0 s and 0 %', async () => {
    const heard = await listenOver(new Float32Array(0), '');
    assert.equal(heard.text, '');
    assert.equal(heard.durationS, 0);
    assert.equal(heard.peakPct, 0);
    assert.equal(heard.durationS.toFixed(1), '0.0');
  });

  it('a recording that fails to stop counts as empty: 0 and 0', async () => {
    _reset();
    await init({
      loadModel: async () => ({ transcribe: async () => ({ text: '' }) }),
      recorder: { start: async () => {}, stop: async () => { throw new Error('no audio'); } },
      models: HEAR_MODELS,
    });
    const pending = listenOnce({ maxDurationMs: 60000 });
    await flush();
    const originalError = console.error;
    console.error = () => {}; // kit/hear reports the failed stop; not under test
    try { await stop(); } finally { console.error = originalError; }
    const heard = await pending;
    assert.equal(heard.durationS, 0);
    assert.equal(heard.peakPct, 0);
  });

  it('a peak above full scale reads 100 %', async () => {
    const heard = await listenOver(Float32Array.from([0, 3, -1]));
    assert.equal(heard.peakPct, 100);
  });

  it('keeps text, startMs and endMs as before', async () => {
    const heard = await listenOver(new Float32Array(1600).fill(0.5), 'find my cup');
    assert.equal(heard.text, 'find my cup');
    assert.ok(heard.startMs < heard.endMs);
    assert.equal(heard.durationS, 0.1);
    assert.equal(heard.peakPct, 50);
  });
});

describe('measureSamples', () => {
  it('examples', () => {
    assert.deepEqual(measureSamples(new Float32Array(0)), { durationS: 0, peakPct: 0 });
    assert.deepEqual(measureSamples(new Float32Array(24000)), { durationS: 1.5, peakPct: 0 });
    assert.deepEqual(measureSamples(Float32Array.from([0.5, -0.5])), { durationS: 0, peakPct: 50 });
    assert.deepEqual(measureSamples(Float32Array.from([Number.NaN, -0.5])), { durationS: 0, peakPct: 50 });
    assert.equal(measureSamples(Float32Array.from([Infinity])).peakPct, 100);
  });

  it('property: one decimal of seconds, a whole percent from 0 to 100, from the largest |sample|', () => {
    fc.assert(
      fc.property(
        fc.array(fc.float({ min: -3, max: 3, noNaN: true }), { maxLength: 400 }),
        fc.integer({ min: 0, max: 100000 }),
        (values, extra) => {
          const samples = Float32Array.from(values);
          const m = measureSamples(samples);
          assert.ok(Number.isInteger(m.peakPct) && m.peakPct >= 0 && m.peakPct <= 100);
          const peak = values.reduce((p, v) => Math.max(p, Math.abs(Math.fround(v))), 0);
          assert.equal(m.peakPct, Math.min(100, Math.round(peak * 100)));
          assert.equal(m.durationS, Math.round((samples.length / 16000) * 10) / 10);
          // The same duration rule for long recordings (length only).
          const long = measureSamples({ length: samples.length + extra });
          assert.equal(long.durationS, Math.round(((samples.length + extra) / 16000) * 10) / 10);
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ─── mic-recorder: resume in start() (REQ-FV-67) ────────────────────────────

/**
 * Fake AudioContext. Samples reach the script node only while the context is
 * "running", like a real device. `resume` picks what resume() does.
 */
function makeFakeAudio({ state = 'suspended', resume = 'ok', sampleRate = 16000 } = {}) {
  const made = { ctx: null, resumeCalls: 0, onResume: null };
  class FakeAudioContext {
    constructor() {
      this.state = state;
      this.sampleRate = sampleRate;
      this.destination = {};
      this.node = null;
      made.ctx = this;
    }
    createMediaStreamSource() { return { connect() {} }; }
    createScriptProcessor() {
      this.node = { onaudioprocess: null, connect() {} };
      return this.node;
    }
    createGain() { return { gain: { value: 1 }, connect() {} }; }
    resume() {
      made.resumeCalls += 1;
      if (resume === 'reject') return Promise.reject(new Error('refused'));
      if (resume === 'throw') throw new Error('sync failure');
      if (resume === 'never') return new Promise(() => {});
      this.state = 'running';
      made.onResume?.(this);
      return Promise.resolve();
    }
    deliver(samples) {
      if (this.state !== 'running') return;
      this.node.onaudioprocess({ inputBuffer: { getChannelData: () => samples } });
    }
  }
  made.AudioContext = FakeAudioContext;
  return made;
}

const recorderFor = (audio, extra = {}) => createMicRecorder({
  getUserMedia: async () => ({}),
  AudioContext: audio.AudioContext,
  ...extra,
});

describe('mic-recorder start() resumes a suspended context (REQ-FV-67, AC-FV-81)', () => {
  it('a context that starts suspended and delivers only after resume(): the first listen returns the samples', async () => {
    const audio = makeFakeAudio({ state: 'suspended' });
    const rec = recorderFor(audio);
    await rec.start();
    assert.equal(audio.ctx.state, 'running', 'start() resumed the context');
    audio.ctx.deliver(Float32Array.from([0.1, 0.2, 0.3, 0.4]));
    const out = await rec.stop();
    assert.equal(out.length, 4);
    assert.ok(Math.abs(out[3] - 0.4) < 1e-6);
  });

  it('also resumes an "interrupted" context', async () => {
    const audio = makeFakeAudio({ state: 'interrupted' });
    const rec = recorderFor(audio);
    await rec.start();
    audio.ctx.deliver(Float32Array.from([0.5, 0.5]));
    assert.equal((await rec.stop()).length, 2);
  });

  it('does not call resume() when the context is already running', async () => {
    const audio = makeFakeAudio({ state: 'running' });
    const rec = recorderFor(audio);
    await rec.start();
    audio.ctx.deliver(Float32Array.from([0.5, 0.5, 0.5]));
    assert.equal(audio.resumeCalls, 0);
    assert.equal((await rec.stop()).length, 3);
  });

  it('resumes before the buffer is cleared: audio that arrived during resume is not kept', async () => {
    const audio = makeFakeAudio({ state: 'suspended' });
    audio.onResume = (ctx) => ctx.deliver(Float32Array.from([0.9, 0.9, 0.9])); // early chunk
    const rec = recorderFor(audio);
    await rec.start();
    audio.ctx.deliver(Float32Array.from([0.2, 0.2]));
    assert.equal((await rec.stop()).length, 2, 'only what came after start() began');
  });

  it('a second listen on the same context does not resume again', async () => {
    const audio = makeFakeAudio({ state: 'suspended' });
    const rec = recorderFor(audio);
    await rec.start();
    audio.ctx.deliver(Float32Array.from([0.1]));
    await rec.stop();
    await rec.start();
    assert.equal(audio.resumeCalls, 1);
  });

  it('a rejected resume() does not stop start()', async () => {
    const audio = makeFakeAudio({ resume: 'reject' });
    const rec = recorderFor(audio);
    await rec.start();
    assert.equal(audio.resumeCalls, 1);
    assert.equal((await rec.stop()).length, 0);
  });

  it('a throwing resume() does not stop start()', async () => {
    const audio = makeFakeAudio({ resume: 'throw' });
    const rec = recorderFor(audio);
    await rec.start();
    assert.equal(audio.resumeCalls, 1);
  });

  it('a resume() that never settles does not hang start()', async () => {
    const audio = makeFakeAudio({ resume: 'never' });
    const rec = recorderFor(audio, { resumeTimeoutMs: 20 });
    let guard;
    const hung = new Promise((resolve) => { guard = setTimeout(() => resolve('hung'), 1500); });
    guard.unref?.();
    const outcome = await Promise.race([rec.start().then(() => 'started'), hung]);
    clearTimeout(guard);
    assert.equal(outcome, 'started');
  });
});
