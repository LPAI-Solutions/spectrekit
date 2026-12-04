/**
 * tests/camera-on-press.test.js
 *
 * The camera opens when the user presses Describe or Find, never while the
 * page loads (REQ-HM-6, REQ-FV-9; both pages say so to the user). Runs the
 * real boot, kit/detect and camera.js of both apps; only the browser's
 * getUserMedia, the detector and the speech output are stand-ins.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { _resetMemo } from '../kit/detect/index.js';
import * as see from '../kit/see/index.js';
import * as speak from '../kit/speak/index.js';
import { createApp as createMirror } from '../apps/haunted-mirror/main.js';
import { createApp as createFind } from '../apps/find-by-voice/main.js';

const DENIED = 'Camera access was denied. Please allow camera access and reload the page.';
const CUP = { label: 'cup', score: 0.9, mode: 'basic', box: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 } };

const savedNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const savedFetch = globalThis.fetch;
let asked; // constraints of every getUserMedia call
let deny;
let stopped;

beforeEach(() => {
  asked = [];
  deny = false;
  stopped = 0;
  _resetMemo();
  const track = { stop() { stopped += 1; }, getSettings: () => ({}) };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      onLine: true,
      mediaDevices: {
        async getUserMedia(constraints) {
          asked.push(constraints);
          if (deny) throw new DOMException('Permission denied', 'NotAllowedError');
          return { getVideoTracks: () => [track], getTracks: () => [track] };
        },
      },
    },
  });
});

afterEach(() => {
  see.stop();
  see._reset();
  speak._reset();
  _resetMemo();
  globalThis.fetch = savedFetch; // kit/net wrapped it in the first boot
  Object.defineProperty(globalThis, 'navigator', savedNavigator);
});

/** A ui module that only keeps the texts. */
function makeUi() {
  const texts = [];
  return {
    texts,
    applyUpdate(u) { for (const t of [u.error, u.result]) if (t !== undefined) texts.push(t); },
    readSpeakToggleState: () => true,
    bindDescribeButton() {}, bindDetailButton() {}, bindFindButton() {}, bindSpeakToggle() {},
  };
}

function makeDeps(ui) {
  const eventTarget = new EventTarget();
  return {
    ui,
    eventTarget,
    document: null,
    counterPanel: {},
    cameraConfig: {
      eventTarget,
      videoEl: { srcObject: null },
      runBasic: async () => [CUP],
      requestFrame: (cb) => { setTimeout(cb, 1); },
    },
  };
}

async function until(check) {
  for (let i = 0; i < 500 && !check(); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.ok(check(), 'reached in time');
}

describe('Haunted Mirror: the camera opens on Describe', () => {
  it('not at page load; on the first press; the second press uses the open camera', async () => {
    const ui = makeUi();
    const app = await createMirror(makeDeps(ui));
    assert.equal(asked.length, 0, 'no camera request while the page loads');

    await app.onDescribe();
    assert.equal(asked.length, 1);
    assert.equal(ui.texts.at(-1), 'A cup. In front of you.');

    await app.onDescribe();
    assert.equal(asked.length, 1);
    assert.equal(ui.texts.at(-1), 'A cup. In front of you.');
  });

  it('a refused camera is asked for once, on the press, and the message says what to do', async () => {
    deny = true;
    const ui = makeUi();
    const app = await createMirror(makeDeps(ui));
    assert.equal(asked.length, 0);

    await app.onDescribe();
    assert.equal(asked.length, 1);
    assert.equal(ui.texts.at(-1), DENIED);
    assert.equal(app.state.phase, 'ready');

    deny = false; // allowed in the meantime: the next press works
    await app.onDescribe();
    assert.equal(ui.texts.at(-1), 'A cup. In front of you.');
  });
});

describe('Find by Voice: the camera opens on Find', () => {
  const hearing = () => ({
    mic: { async init() {}, stop() {} },
    hear: { listenOnce: async ({ onRecorded }) => { onRecorded?.(); return { text: 'find my cup' }; } },
  });

  it('not at page load; on every Find, and it is released in between', async () => {
    const ui = makeUi();
    // Voice cancel listens in a loop; only the first listen of a cycle answers.
    const deps = { ...makeDeps(ui), ...hearing() };
    const { listenOnce } = deps.hear;
    deps.hear.listenOnce = (o) => (o.onRecorded ? listenOnce(o) : new Promise(() => {}));
    const app = await createFind(deps);
    assert.equal(asked.length, 0, 'no camera request while the page loads');

    for (const round of [1, 2]) {
      void app.onFind();
      await until(() => ui.texts.at(-1)?.startsWith('Cup, in front of you'));
      assert.equal(asked.length, round);
      app.cancelCycle();
      assert.equal(stopped, round, 'released after the search');
    }
  });

  it('a refused camera is asked for once, on the press, and the message says what to do', async () => {
    deny = true;
    const ui = makeUi();
    const app = await createFind({ ...makeDeps(ui), ...hearing() });
    assert.equal(asked.length, 0);
    await app.onFind();
    assert.equal(asked.length, 1);
    assert.equal(ui.texts.at(-1), DENIED);
    assert.equal(app.state.phase, 'ready');
  });
});
