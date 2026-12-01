/**
 * tests/haunted-mirror-detail.test.js
 *
 * Detail mode end to end through the REAL path: main.js → kit/see
 * (describeDetail, events) → kit/see/detail.js → createFlorenceLoader.
 * Only the Florence-2 model (the transformers.js classes), the browser
 * objects and the basic detector are stubbed; no 'see:result' event is
 * faked (see tests/helpers/detail-stack.js).
 *
 * → REQ-HM-18, REQ-HM-22, REQ-HM-45 / AC-HM-18, AC-HM-23, AC-HM-24,
 *   AC-HM-53 – AC-HM-56; core REQ-10 / AC-13
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import * as see from '../kit/see/index.js';
import * as detailKit from '../kit/see/detail.js';
import { createFlorenceLoader } from '../kit/see/transformers-loader.js';
import {
  CAPTION, CUP_SENTENCE, flush, settle, makeDetailApp, makeFakeTimers,
  makeFakeTransformers, makeGate, makeStream, makeVideo, resetDetailStack,
} from './helpers/detail-stack.js';

const BASIC_BADGE = 'Basic mode: names 80 common objects and their side.';
const DETAIL_BADGE = 'Detail mode (WebGPU)';
const STILL = 'Still describing.';

afterEach(() => resetDetailStack());

describe('Detail path through the real kit (AC-HM-18, AC-HM-24, AC-HM-53)', () => {
  it('basic Describe first, then Detail, then Describe speaks the Florence sentence and switches the mode', async () => {
    const t = await makeDetailApp();

    // Basic mode is unchanged: real loop, real sentence builder.
    await t.describePress();
    assert.equal(t.text(), CUP_SENTENCE);
    assert.deepEqual(t.spoken, [CUP_SENTENCE]);
    assert.equal(t.badge(), BASIC_BADGE);
    assert.equal(t.basicFrames.length, 1);

    // Loading the model does not change the mode by itself.
    await t.loadDetailModel();
    assert.equal(t.badge(), BASIC_BADGE);
    assert.ok(t.doc.getElementById('detail-btn'));

    // The next press goes through kit/see describeDetail().
    await t.describePress();
    assert.equal(t.text(), CAPTION, 'region shows the Florence sentence');
    assert.deepEqual(t.spoken, [CUP_SENTENCE, CAPTION], 'spoken once, from the detail model');
    assert.equal(t.badge(), DETAIL_BADGE, 'badge switched by the real see:result');
    assert.equal(t.doc.getElementById('detail-btn'), null, 'Detail button removed');
    assert.equal(t.app.state.mode, 'detail');
    assert.equal(t.basicFrames.length, 1, 'basic detector not used for the detail answer');
    assert.equal(t.fake.calls.generate, 1);
  });

  it('Detail loaded before the first Describe: the first press already answers from Florence', async () => {
    const t = await makeDetailApp();
    await t.loadDetailModel();
    await t.describePress();
    assert.deepEqual(t.spoken, [CAPTION]);
    assert.equal(t.badge(), DETAIL_BADGE);
    assert.equal(t.camera.initCalls, 1, 'camera opened lazily by the press');
  });

  it('the frame is converted from the live video to a RawImage inside the kit', async () => {
    const t = await makeDetailApp();
    await t.loadDetailModel();
    await t.describePress();
    const { calls, transformers } = t.fake;
    assert.equal(calls.drawn.length, 1);
    assert.equal(calls.drawn[0], t.video, 'the kit read the preview video, main.js did not');
    assert.equal(calls.fromCanvas, 1);
    assert.ok(calls.processed[0] instanceof transformers.RawImage);
    assert.deepEqual(calls.sizes[0], [640, 480]);
  });

  it('presses before the model has loaded stay in basic mode', async () => {
    const t = await makeDetailApp();
    await t.describePress();
    await t.describePress();
    assert.equal(t.fake.calls.generate, 0);
    assert.equal(t.badge(), BASIC_BADGE);
  });

  it('without WebGPU the Detail path is never taken', async () => {
    const t = await makeDetailApp({ gpuReady: false });
    assert.equal(t.doc.getElementById('detail-btn'), null);
    await t.describePress();
    assert.deepEqual(t.spoken, [CUP_SENTENCE]);
    assert.equal(t.badge(), BASIC_BADGE);
  });
});

describe('Detail fails: fallback to basic mode (AC-HM-54)', () => {
  it('a Florence error gives the basic sentence, mode stays basic, one announcement', async () => {
    const t = await makeDetailApp({ florence: { failGenerate: true } });
    const errors = [];
    const orig = console.error;
    console.error = (...a) => errors.push(a);
    try {
      await t.loadDetailModel();
      await t.describePress();
    } finally {
      console.error = orig;
    }
    assert.equal(t.fake.calls.generate, 1);
    assert.deepEqual(t.spoken, [CUP_SENTENCE]);
    assert.equal(t.text(), CUP_SENTENCE);
    assert.equal(t.badge(), BASIC_BADGE);
    assert.ok(t.doc.getElementById('detail-btn'), 'Detail button stays');
    assert.ok(errors.length >= 1, 'the failure is logged to the console');
  });
});

describe('Never silent while Florence runs (AC-HM-55)', () => {
  it('says "Still describing." every 10 s, then speaks the sentence once', async () => {
    const timers = makeFakeTimers();
    const gate = makeGate();
    const t = await makeDetailApp({ timers, florence: { gate } });
    await t.loadDetailModel();

    t.doc.getElementById('describe-btn').click();
    await settle(() => timers.pending().length === 1 && t.fake.calls.generate === 1);
    assert.equal(t.idle(), false, 'Describe busy while Florence runs');

    assert.equal(timers.fireNext(), 10000);
    assert.deepEqual(t.spoken, [STILL]);
    assert.equal(t.text(), STILL);
    assert.equal(timers.fireNext(), 10000);
    assert.deepEqual(t.spoken, [STILL, STILL]);

    gate.resolve();
    await settle(t.idle);
    assert.deepEqual(t.spoken, [STILL, STILL, CAPTION]);
    assert.equal(t.text(), CAPTION);
    assert.equal(t.badge(), DETAIL_BADGE);
    assert.equal(timers.pending().length, 0, 'no timer left running');
  });

  it('after 60 s without an answer the cycle continues in basic mode', async () => {
    const timers = makeFakeTimers();
    const t = await makeDetailApp({ timers, florence: { gate: makeGate() } }); // never resolves
    await t.loadDetailModel();
    const errors = [];
    const orig = console.error;
    console.error = (...a) => errors.push(a);
    try {
      t.doc.getElementById('describe-btn').click();
      await settle(() => timers.pending().length === 1 && t.fake.calls.generate === 1);
      for (let i = 0; i < 5; i += 1) timers.fireNext(); // 10 s … 50 s: "Still describing."
      assert.deepEqual(t.spoken, [STILL, STILL, STILL, STILL, STILL]);
      timers.fireNext(); // 60 s: give up on Florence
      await settle(t.idle);
    } finally {
      console.error = orig;
    }
    assert.equal(t.spoken.length, 6);
    assert.equal(t.spoken[5], CUP_SENTENCE, 'basic loop result after the fallback');
    assert.equal(t.badge(), BASIC_BADGE);
  });
});

describe('kit/see alone (REQ-10, AC-13)', () => {
  it('describeDetail() with no argument reads the live video and dispatches a detail see:result', async () => {
    const fake = makeFakeTransformers();
    const video = makeVideo();
    const events = [];
    const target = new EventTarget();
    target.addEventListener('see:result', (ev) => events.push(ev.detail));

    await see.init({
      stream: makeStream(),
      createVideoElement: () => video,
      runBasic: async () => [],
      eventTarget: target,
      requestFrame() {},
    });
    await detailKit.init({
      capabilities: { gpuReady: true },
      loadFlorence: createFlorenceLoader({
        ...fake.transformers,
        createCanvas: fake.createCanvas,
      }),
    });
    assert.equal(see.isDetailLoaded(), false);
    see.loadDetail({ capabilities: { gpuReady: true }, detail: detailKit });
    await settle(() => see.isDetailLoaded());

    const result = await see.describeDetail();
    await flush();

    assert.deepEqual(result, { description: CAPTION, mode: 'detail' });
    assert.equal(events.length, 1);
    assert.equal(events[0].mode, 'detail');
    assert.equal(events[0].description, CAPTION);
    assert.equal(fake.calls.drawn[0], video);
  });

  it('the block name of the detail download is "see:detail" and the app shows it (AC-HM-23)', async () => {
    const t = await makeDetailApp();
    t.eventTarget.dispatchEvent(new CustomEvent('kit:progress', {
      detail: { block: 'see:detail', phase: 'download', loaded: 1, total: 4 },
    }));
    assert.match(t.doc.getElementById('detail-progress').textContent, /download 25%/);
  });
});
