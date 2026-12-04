/**
 * tests/camera-facing.test.js
 *
 * Left and right for cameras that point at the user, and the "Camera faces
 * me" checkbox (team fix 4 Dec, outside Kiro, with our AI assistant).
 *
 * The case that was wrong: a laptop webcam that reports no facingMode, a
 * bottle in the user's LEFT hand. It is on the right of the picture, and the
 * app said "to your right". Both apps run here with their real camera.js and
 * the real kit/see; only the camera stream and the detector are fakes.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { bindFacingToggle, cameraFacesUser, isHandheld } from '../kit/see/facing.js';
import { toSide } from '../kit/see/side.js';
import { paramsFor } from '../apps/find-by-voice/guidance.js';
import * as fbvCamera from '../apps/find-by-voice/camera.js';
import * as fbvUi from '../apps/find-by-voice/ui.js';
import { createApp as createFbv } from '../apps/find-by-voice/main.js';
import * as hmCamera from '../apps/haunted-mirror/camera.js';
import * as hmUi from '../apps/haunted-mirror/ui.js';
import { createApp as createHm } from '../apps/haunted-mirror/main.js';

const MAC = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/158', maxTouchPoints: 0, userAgentData: { mobile: false } };
const WINDOWS = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/158', maxTouchPoints: 10, userAgentData: { mobile: false } };
const PHONE = { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/158 Mobile', maxTouchPoints: 5, userAgentData: { mobile: true } };
const TABLET = { userAgent: 'Mozilla/5.0 (Linux; Android 15; Tab) Chrome/158', maxTouchPoints: 5, userAgentData: { mobile: false } };
const IPHONE = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)', maxTouchPoints: 5 };
const IPAD = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', maxTouchPoints: 5 };

/** Right of the picture, where the user's left hand is. */
const BOTTLE = { label: 'bottle', score: 0.9, box: { x: 0.7, y: 0.2, w: 0.2, h: 0.4 }, mode: 'basic' };

class FakeElement {
  constructor(id) { this.id = id; this.textContent = ''; this.checked = true; this._a = new Map(); this._l = new Map(); }
  setAttribute(n, v) { this._a.set(n, String(v)); }
  getAttribute(n) { return this._a.has(n) ? this._a.get(n) : null; }
  removeAttribute(n) { this._a.delete(n); }
  hasAttribute(n) { return this._a.has(n); }
  addEventListener(t, cb) { this._l.set(t, [...(this._l.get(t) ?? []), cb]); }
  remove() {}
  focus() {}
  fire(type, init = {}) { for (const cb of this._l.get(type) ?? []) cb({ type, preventDefault() {}, ...init }); }
  set(checked) { this.checked = checked; this.fire('change'); }
}

function makeDoc() {
  const els = new Map(
    ['find-btn', 'describe-btn', 'result-region', 'mode-badge', 'speak-toggle', 'guidance-toggle', 'facing-toggle']
      .map((id) => [id, new FakeElement(id)]),
  );
  return { getElementById: (id) => els.get(id) ?? null, addEventListener() {} };
}

function makeStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, map: m };
}

/** Real timers: the see loop runs on them. */
async function until(check, what) {
  for (let i = 0; i < 400; i += 1) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail(`timed out: ${what}`);
}

/** Held roughly in the middle: box centre 0.64, announced as a side until 4 Dec. */
const MIDDLE = { ...BOTTLE, box: { x: 0.54, y: 0.2, w: 0.2, h: 0.4 } };

function cameraConfig(reported, eventTarget, object = BOTTLE) {
  const track = { stop() {}, getSettings: () => (reported ? { facingMode: reported } : {}) };
  return {
    eventTarget,
    getUserMedia: async () => ({ getTracks: () => [track], getVideoTracks: () => [track] }),
    videoEl: { srcObject: null, videoWidth: 640, videoHeight: 480, play: async () => {}, pause() {} },
    runBasic: async () => [object],
    requestFrame: (cb) => setTimeout(cb, 5),
  };
}

const open = [];

async function findByVoice({ reported, object, storage = makeStorage() } = {}) {
  const doc = makeDoc();
  fbvUi._setDocument(doc);
  fbvUi._setSessionStorage(makeStorage());
  const eventTarget = new EventTarget();
  const spoken = [];
  const pans = [];
  await createFbv({
    boot: async () => ({ capabilities: { gpuReady: false } }),
    camera: fbvCamera,
    mic: { async init() {}, async stop() {} },
    hear: {
      n: 0,
      async listenOnce() {
        this.n += 1;
        return this.n === 1 ? { text: 'find my bottle' } : new Promise(() => {});
      },
    },
    speak: { speak(t) { spoken.push(t); }, setEnabled() {}, cancel() {} },
    counterPanel: { start() {} },
    ui: fbvUi,
    document: doc,
    storage,
    eventTarget,
    cameraConfig: cameraConfig(reported, eventTarget, object),
    micConfig: { eventTarget },
    guidancePlayer: { update(p) { pans.push(p.pan); return false; }, stop() {} },
  });
  open.push(() => fbvCamera.stop());
  const toggle = doc.getElementById('facing-toggle');
  return {
    toggle, storage, spoken, pans,
    async find() {
      doc.getElementById('find-btn').fire('keydown', { key: 'Enter' });
      await until(() => spoken.some((t) => /Bottle, /.test(t)) && pans.length > 0, 'a direction');
      return spoken.find((t) => /Bottle, /.test(t));
    },
  };
}

async function hauntedMirror({ reported, object, storage = makeStorage() } = {}) {
  const doc = makeDoc();
  hmUi._setDocument(doc);
  hmUi._setSessionStorage(makeStorage());
  const eventTarget = new EventTarget();
  const spoken = [];
  await createHm({
    boot: async () => ({ capabilities: { gpuReady: false } }),
    camera: hmCamera,
    speak: { speak(t) { spoken.push(t); }, setEnabled() {}, cancel() {} },
    counterPanel: { start() {} },
    ui: hmUi,
    document: doc,
    storage,
    eventTarget,
    cameraConfig: cameraConfig(reported, eventTarget, object),
  });
  open.push(() => hmCamera.stop());
  return {
    toggle: doc.getElementById('facing-toggle'),
    async describe() {
      doc.getElementById('describe-btn').fire('keydown', { key: 'Enter' });
      await until(() => spoken.some((t) => /bottle/i.test(t)), 'a sentence');
      return spoken.find((t) => /bottle/i.test(t));
    },
  };
}

function reset() {
  for (const stop of open.splice(0)) stop();
  fbvCamera._reset();
  hmCamera._reset();
  fbvUi._reset();
  hmUi._reset();
}
beforeEach(reset);
afterEach(reset);

describe('laptop webcam without facingMode, bottle in the left hand', () => {
  it('Find by Voice says "to your left" and the sound comes from the left', async () => {
    const r = await findByVoice();
    assert.equal(r.toggle.checked, true);
    assert.match(await r.find(), /to your left/i);
    assert.ok(r.pans.every((p) => p < 0), `pan ${r.pans[0]}`);
  });

  it('Haunted Mirror says "to your left"', async () => {
    const r = await hauntedMirror();
    assert.equal(r.toggle.checked, true);
    assert.match(await r.describe(), /to your left/i);
  });
});

describe('laptop turned to the room: "Camera faces me" switched off', () => {
  it('Find by Voice says "to your right" and the sound comes from the right', async () => {
    const r = await findByVoice();
    r.toggle.set(false);
    assert.match(await r.find(), /to your right/i);
    assert.ok(r.pans.every((p) => p > 0), `pan ${r.pans[0]}`);
    assert.equal(r.toggle.checked, false, 'opening the camera does not undo the choice');
  });

  it('Haunted Mirror says "to your right"', async () => {
    const r = await hauntedMirror();
    r.toggle.set(false);
    assert.match(await r.describe(), /to your right/i);
  });

  it('the choice wins over a camera that reports "user"', async () => {
    const r = await findByVoice({ reported: 'user' });
    r.toggle.set(false);
    assert.match(await r.find(), /to your right/i);
  });

  it('switched during a search: voice and sound change sides together', async () => {
    const r = await findByVoice();
    await r.find();
    r.toggle.set(false);
    await until(() => r.pans.at(-1) > 0, 'the sound on the other side');
    await until(() => r.spoken.some((t) => /to your right/i.test(t)), 'the new side');
  });

  it('the choice survives a reload and holds in the other app of the same tab', async () => {
    const storage = makeStorage();
    (await findByVoice({ storage })).toggle.set(false);
    reset(); // a new page
    const again = await findByVoice({ storage });
    assert.equal(again.toggle.checked, false, 'the checkbox shows it');
    assert.match(await again.find(), /to your right/i);
    reset();
    const mirror = await hauntedMirror({ storage });
    assert.equal(mirror.toggle.checked, false);
    assert.match(await mirror.describe(), /to your right/i);
  });
});

describe('bottle held roughly in the middle', () => {
  for (const faces of [true, false]) {
    it(`both apps say "in front of you", camera faces me: ${faces}`, async () => {
      const r = await findByVoice({ object: MIDDLE });
      r.toggle.set(faces);
      assert.match(await r.find(), /in front of you/i);
      reset();
      const m = await hauntedMirror({ object: MIDDLE });
      m.toggle.set(faces);
      assert.match(await m.describe(), /in front of you/i);
    });
  }

  it('property: the final tone ("centred") only comes while the spoken side is "in front of you"', () => {
    fc.assert(fc.property(
      fc.double({ min: 0.3, max: 0.7, noNaN: true }),
      fc.double({ min: 0.1, max: 0.6, noNaN: true }),
      fc.boolean(),
      (cx, w, faces) => {
        const box = { x: cx - w / 2, y: 0, w, h: 1 };
        if (paramsFor(box, faces).centred) assert.equal(toSide(box.x + w / 2, faces), 'center');
      },
    ));
  });
});

describe('the camera reports its direction', () => {
  it('"user" is mirrored, "environment" is not, and the checkbox shows it', async () => {
    const front = await findByVoice({ reported: 'user' });
    assert.match(await front.find(), /to your left/i);
    assert.equal(front.toggle.checked, true);
    reset();
    const rear = await findByVoice({ reported: 'environment' });
    assert.match(await rear.find(), /to your right/i);
    assert.equal(rear.toggle.checked, false);
  });
});

describe('the rule (kit/see/facing.js)', () => {
  it('phones and tablets are handheld, computers are not (also with a touch screen)', () => {
    for (const nav of [PHONE, TABLET, IPHONE, IPAD]) assert.equal(isHandheld(nav), true, nav.userAgent);
    for (const nav of [MAC, WINDOWS, {}, undefined]) assert.equal(isHandheld(nav), false, nav?.userAgent);
  });

  it('nothing reported: a computer faces the user, a phone does not (the rear camera was asked for)', () => {
    for (const reported of [undefined, null, '', 'left']) {
      assert.equal(cameraFacesUser(reported, { handheld: false }), true);
      assert.equal(cameraFacesUser(reported, { handheld: true }), false);
    }
  });

  it('property: choice, then report, then device; and the sound is always on the spoken side', () => {
    fc.assert(fc.property(
      fc.constantFrom('user', 'environment', undefined, null),
      fc.constantFrom(true, false, null),
      fc.boolean(),
      fc.double({ min: 0, max: 0.8, noNaN: true }),
      (reported, choice, handheld, x) => {
        const faces = cameraFacesUser(reported, { choice, handheld });
        assert.equal(faces, choice ?? (reported ? reported === 'user' : !handheld));
        const { pan } = paramsFor({ x, y: 0.1, w: 0.2, h: 0.2 }, faces);
        const side = toSide(x + 0.1, faces);
        if (side === 'left') assert.ok(pan < 0);
        if (side === 'right') assert.ok(pan > 0);
      },
    ));
  });

  it('blocked storage: the checkbox still works', () => {
    const doc = makeDoc();
    let faces = null;
    const camera = { setFacesUser(c) { faces = c; }, facesUser: () => faces ?? true };
    const storage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    bindFacingToggle({ document: doc, camera, storage });
    const toggle = doc.getElementById('facing-toggle');
    assert.equal(toggle.checked, true);
    toggle.set(false);
    assert.equal(faces, false);
  });
});
