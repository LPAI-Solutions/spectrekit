/**
 * tests/find-by-voice-speech-wait.test.js
 *
 * Find by Voice task 21: the microphone opens only after the app's own speech
 * has really finished (REQ-FV-64, AC-FV-84 – AC-FV-90, property P-FV-11), and
 * the two shorter prompt texts (REQ-FV-50, REQ-FV-52).
 *
 * Written before the code (red first). Against the code of task 20 these fail:
 * `createSpeechWaiter`, `kit/speak whenIdle` and the new texts do not exist,
 * and the app opens the microphone after 4000 ms, while a 6 s utterance is
 * still playing. See tasks.md task 21 for the red run.
 *
 * Node only. The real path: createApp() from main.js with the real ui.js and
 * the REAL kit/speak, on a fake speechSynthesis whose utterances take a set
 * time on a fake clock (the earlier tests used a silent stub whose utterances
 * ended at once, which is why the bug was never seen). Test doubles stand in
 * only for the camera, the microphone, speech recognition and the search loop.
 * The browser part (AC-FV-91, a real loudspeaker) is a team step.
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import fc from 'fast-check';

import { createApp, MESSAGES, OFFLINE_VERSION } from '../apps/find-by-voice/main.js';
import * as ui from '../apps/find-by-voice/ui.js';
import { matchClass } from '../apps/find-by-voice/matcher.js';
import * as speakKit from '../kit/speak/index.js';
import {
  createSpeechWaiter,
  emergencyLimitMs,
  SPEECH_PAUSE_MS,
  LIMIT_BASE_MS,
  LIMIT_PER_CHAR_MS,
} from '../apps/find-by-voice/speech-wait.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const flush = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 6; i += 1) await flush(); }

// ─── Fake clock ─────────────────────────────────────────────────────────────

/**
 * A clock the test drives. advance(ms) fires the due timers in time order and
 * lets the promise chains run between them, so a timer set by a continuation
 * (the 300 ms pause) is on the clock before the next step.
 */
function makeClock() {
  const c = { now: 0, seq: 0, timers: [] };
  c.setTimeout = (fn, ms = 0) => {
    const t = { id: (c.seq += 1), at: c.now + ms, fn, cleared: false, fired: false, unref() { return t; } };
    c.timers.push(t);
    return t;
  };
  c.clearTimeout = (t) => { if (t) t.cleared = true; };
  c.advance = async (ms) => {
    const target = c.now + ms;
    for (;;) {
      await settle();
      const due = c.timers
        .filter((t) => !t.cleared && !t.fired && t.at <= target)
        .sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      due.fired = true;
      c.now = Math.max(c.now, due.at);
      due.fn();
    }
    c.now = target;
    await settle();
  };
  return c;
}

// ─── Fake speechSynthesis: utterances take time on the fake clock ───────────

const VOICE = { name: 'Test voice', lang: 'en-US', localService: true };

/**
 * `durationOf(text, index)` gives the playing time of the index-th utterance;
 * Infinity makes an utterance that never fires its end event. `log` records
 * when each utterance started and ended.
 */
function makeSpeech(clock, durationOf) {
  const log = [];
  const ss = {
    speaking: false,
    _list: [],
    _cur: null,
    _entry: null,
    _timer: null,
    speak(utt) {
      ss._list.push(utt);
      if (!ss._cur) ss._next();
    },
    _next() {
      const utt = ss._list.shift();
      if (!utt) { ss.speaking = false; return; }
      const entry = { text: utt.text, start: clock.now, end: null };
      log.push(entry);
      ss._cur = utt;
      ss._entry = entry;
      ss.speaking = true;
      const d = durationOf(utt.text, log.length - 1);
      if (d !== Infinity) {
        ss._timer = clock.setTimeout(() => {
          entry.end = clock.now;
          ss._cur = null;
          ss._timer = null;
          ss.speaking = false;
          utt.onend?.({});
          if (!ss._cur) ss._next();
        }, d);
      }
    },
    cancel() {
      if (ss._timer) clock.clearTimeout(ss._timer);
      ss._timer = null;
      ss._list = [];
      ss._cur = null;
      ss.speaking = false;
    },
    getVoices: () => [VOICE],
    addEventListener() {},
    removeEventListener() {},
  };
  function Utt(text) {
    this.text = text;
    this.voice = null;
    this.onend = null;
    this.onerror = null;
  }
  return { ss, Utt, log };
}

function initKit(speech) {
  return speakKit.init({
    speechSynthesis: speech.ss,
    getVoices: speech.ss.getVoices,
    SpeechSynthesisUtterance: speech.Utt,
  });
}

// ─── DOM fakes ──────────────────────────────────────────────────────────────

class FakeElement {
  constructor(id) {
    this.id = id;
    this.textContent = '';
    this.checked = true;
    this.children = [];
    this._attrs = new Map();
    this._listeners = new Map();
  }
  setAttribute(n, v) { this._attrs.set(n, String(v)); }
  getAttribute(n) { return this._attrs.has(n) ? this._attrs.get(n) : null; }
  removeAttribute(n) { this._attrs.delete(n); }
  hasAttribute(n) { return this._attrs.has(n); }
  appendChild(c) { this.children.push(c); return c; }
  removeChild(c) {
    const i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    return c;
  }
  get firstChild() { return this.children[0] ?? null; }
  addEventListener(t, cb) {
    if (!this._listeners.has(t)) this._listeners.set(t, []);
    this._listeners.get(t).push(cb);
  }
  focus() {}
  keyDown(key) {
    for (const cb of this._listeners.get('keydown') ?? []) cb({ type: 'keydown', key, preventDefault() {} });
  }
}

class FakeDocument {
  constructor() {
    this.els = new Map(
      [
        'find-btn', 'lights-out-btn', 'stop-btn', 'result-region', 'heard-line',
        'mode-badge', 'speak-toggle', 'guidance-toggle', 'object-list', 'lights-out-layer',
      ].map((id) => [id, new FakeElement(id)]),
    );
    this._listeners = new Map();
  }
  getElementById(id) { return this.els.get(id) ?? null; }
  createElement() { return new FakeElement(null); }
  addEventListener(t, cb) {
    if (!this._listeners.has(t)) this._listeners.set(t, []);
    this._listeners.get(t).push(cb);
  }
}

class FakeStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
}

// ─── The app on the real kit/speak ──────────────────────────────────────────

const AMBIGUOUS_CUP = { cls: 'cup', score: 0.6, alternatives: [], ambiguous: true };

/**
 * Playing time of a fake utterance: slow (6 s at most), but inside the
 * emergency limit that REQ-FV-64 computes from the text (the limit assumes a
 * voice of at least 8 characters per second plus 1.5 s). The prompt and the
 * retry take the full 6 s; a short message such as "Did you mean cup?" takes
 * its limit minus 1 s. A 6 s utterance for 17 characters would be a voice
 * below 3 characters per second, which the limit does not claim to cover.
 */
const slowVoice = (text) => Math.min(6000, emergencyLimitMs(text.length) - 1000);

/**
 * @param {object} [opts]
 * @param {(text: string, index: number) => number} [opts.durationOf] playing time of an utterance (ms)
 * @param {boolean} [opts.speakOn] the user's "Speak results" setting
 * @param {string[]} [opts.script] answers of the first listens; later listens
 *   wait for their maxDurationMs and hear nothing
 * @param {(text: string) => any} [opts.match] replaces the matcher
 */
async function makeApp({ durationOf = slowVoice, speakOn = true, script = [], match } = {}) {
  const clock = makeClock();
  const speech = makeSpeech(clock, durationOf);
  await initKit(speech);

  const doc = new FakeDocument();
  const store = new FakeStorage();
  if (!speakOn) store.setItem('speakEnabled', 'false');
  ui._setDocument(doc);
  ui._setSessionStorage(store);

  const eventTarget = new EventTarget();
  const listens = [];
  const searches = [];
  const warnings = [];
  const answers = [...script];

  const hear = {
    async listenOnce({ maxDurationMs }) {
      listens.push(clock.now);
      if (answers.length > 0) return { text: answers.shift(), startMs: 0, endMs: 1 };
      return new Promise((resolve) => {
        clock.setTimeout(() => resolve({ text: '', startMs: 0, endMs: 1 }), maxDurationMs);
      });
    },
  };

  const deps = {
    boot: async () => ({ capabilities: { gpuReady: false } }),
    camera: { async init() {}, start() {}, stop() {}, facingMode: () => 'environment' },
    mic: { async init() {}, stop() { return Promise.resolve(); } },
    hear,
    speak: speakKit,
    counterPanel: { start() {} },
    ui,
    search: (cfg) => {
      const handle = Promise.resolve({ outcome: 'pending' });
      handle.cancel = () => {};
      handle.cfg = cfg;
      searches.push(handle);
      return handle;
    },
    guidancePlayer: { update: () => false, stop() {} },
    document: doc,
    eventTarget,
    cameraConfig: { eventTarget },
    micConfig: { eventTarget },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    now: () => clock.now,
    warn: (...args) => warnings.push(args.join(' ')),
  };
  if (match) deps.matchClass = match;
  const app = await createApp(deps);

  return {
    app, clock, speech, listens, searches, warnings, store,
    find: doc.getElementById('find-btn'),
    lightsBtn: doc.getElementById('lights-out-btn'),
    region: doc.getElementById('result-region'),
    /** Run the clock to the absolute time `t`. */
    async runTo(t) { await clock.advance(t - clock.now); },
  };
}

/**
 * The rule of REQ-FV-64 as an invariant: no listen starts while an utterance
 * that began before it is still playing or within SPEECH_PAUSE_MS of its end.
 */
function assertNoListenOverOwnVoice(r) {
  for (const at of r.listens) {
    for (const u of r.speech.log) {
      if (u.start >= at) continue; // started with or after this listen (a different matter)
      assert.notEqual(u.end, null, `"${u.text}" never ended, yet a listen started at ${at}`);
      assert.ok(
        at >= u.end + SPEECH_PAUSE_MS,
        `listen at ${at} ms is inside "${u.text}" (ended ${u.end} ms)`,
      );
    }
  }
}

afterEach(() => {
  ui._reset();
  speakKit._reset();
});

// ─── AC-FV-84: first listen and retry ───────────────────────────────────────

describe('AC-FV-84: the microphone waits for the end of the prompt (6 s voice)', () => {
  it('first listen: not after 4 s, but 300 ms after the prompt has ended', async () => {
    const r = await makeApp();
    r.find.keyDown('Enter');
    await r.runTo(4000);
    assert.equal(r.listens.length, 0, 'the old 4 s limit is gone: the prompt is still playing');
    await r.runTo(6299);
    assert.equal(r.listens.length, 0, 'the prompt ended at 6000, plus the 300 ms pause');
    await r.runTo(6300);
    assert.deepEqual(r.listens, [6300]);
    assert.equal(r.speech.log[0].text, MESSAGES.prompt);
    assert.equal(r.speech.log[0].end, 6000);
    assertNoListenOverOwnVoice(r);
  });

  it('a voice twice as slow (12 s): still the end plus 300 ms', async () => {
    const r = await makeApp({ durationOf: () => 12000 });
    r.find.keyDown('Enter');
    await r.runTo(12299);
    assert.equal(r.listens.length, 0);
    await r.runTo(12300);
    assert.deepEqual(r.listens, [12300]);
  });

  it('the automatic retry waits for the end of the retry message too', async () => {
    const r = await makeApp({ script: [''] }); // the first listen hears nothing
    r.find.keyDown('Enter');
    await r.runTo(6300);
    assert.deepEqual(r.listens, [6300]);
    assert.equal(r.speech.log[1].text, MESSAGES.retry);
    await r.runTo(12599);
    assert.equal(r.listens.length, 1, 'the retry message plays until 12300; plus the pause');
    await r.runTo(12600);
    assert.deepEqual(r.listens, [6300, 12600]);
    assertNoListenOverOwnVoice(r);
  });

  it('Speak results off: nothing is spoken, so nothing is waited for', async () => {
    const r = await makeApp({ speakOn: false });
    r.find.keyDown('Enter');
    await r.runTo(0);
    assert.deepEqual(r.listens, [0]);
    assert.equal(r.speech.log.length, 0);
  });
});

describe('short question from the second Find on (team change, 4 Dec)', () => {
  it('the microphone opens 300 ms after the end of the short question, as after the long one', async () => {
    const r = await makeApp({ script: ['stop'] });
    r.find.keyDown('Enter');
    await r.runTo(20000); // long question, "stop", the last message has been spoken
    assert.equal(r.app.state.phase, 'ready');
    assert.deepEqual(r.listens, [6300]);
    r.find.keyDown('Enter');
    await r.runTo(40000);
    const short = r.speech.log.find((u) => u.text === MESSAGES.promptShort);
    assert.ok(short, 'the second Find asks the short question');
    assert.equal(r.speech.log.filter((u) => u.text === MESSAGES.prompt).length, 1);
    assert.equal(r.listens[1], short.end + SPEECH_PAUSE_MS);
    assertNoListenOverOwnVoice(r);
  });

  it('a question stopped before its end does not count: the long one comes again', async () => {
    const r = await makeApp();
    r.find.keyDown('Enter');
    await r.runTo(2000);
    r.app.cancelCycle();
    await r.runTo(20000);
    r.find.keyDown('Enter');
    await r.runTo(40000);
    assert.equal(r.speech.log.filter((u) => u.text === MESSAGES.prompt).length, 2);
    assert.equal(r.speech.log.filter((u) => u.text === MESSAGES.promptShort).length, 0);
  });
});

// ─── AC-FV-85: confirmation and voice cancel ────────────────────────────────

describe('AC-FV-85: confirmation and voice cancel wait too', () => {
  it('the yes/no listen after "Did you mean ...?" waits for its end plus 300 ms', async () => {
    const r = await makeApp({
      script: ['cap'],
      match: (t) => (t === 'cap' ? AMBIGUOUS_CUP : null),
    });
    r.find.keyDown('Enter');
    await r.runTo(6300);
    assert.deepEqual(r.listens, [6300]);
    assert.equal(r.speech.log[1].text, 'Did you mean cup?');
    const listenAt = 6300 + slowVoice('Did you mean cup?') + SPEECH_PAUSE_MS;
    await r.runTo(listenAt - 1);
    assert.equal(r.listens.length, 1, 'the question is still playing, or its pause has not passed');
    await r.runTo(listenAt);
    assert.deepEqual(r.listens, [6300, listenAt]);
    assertNoListenOverOwnVoice(r);
  });

  it('the cancel listen after "Looking for cup." and after a spoken direction', async () => {
    const r = await makeApp({ script: ['find my cup'] });
    r.find.keyDown('Enter');
    await r.runTo(6300);
    assert.deepEqual(r.listens, [6300]);
    assert.equal(r.app.state.phase, 'searching');
    assert.equal(r.speech.log[1].text, 'Looking for cup.');

    // "Looking for cup." starts at 6300; the first cancel listen follows its end by 300 ms.
    const firstCancel = 6300 + slowVoice('Looking for cup.') + SPEECH_PAUSE_MS;
    await r.runTo(firstCancel - 1);
    assert.equal(r.listens.length, 1);
    await r.runTo(firstCancel);
    assert.deepEqual(r.listens, [6300, firstCancel]);

    // That listen lasts 2500 ms; after it the loop pauses 250 ms. A direction is
    // spoken in that gap, so the next cancel listen has to wait for it.
    const gap = firstCancel + 2500 + 100;
    await r.runTo(gap);
    r.searches[0].cfg.onFound({ side: 'left', box: { x: 0.1, y: 0.2, w: 0.1, h: 0.1 }, first: true });
    const direction = r.speech.log.at(-1);
    assert.match(direction.text, /^Cup, to your left/);
    assert.equal(direction.start, gap);
    const nextCancel = gap + slowVoice(direction.text) + SPEECH_PAUSE_MS;
    await r.runTo(nextCancel - 1);
    assert.equal(r.listens.length, 2, 'no listen while the direction plays');
    await r.runTo(nextCancel);
    assert.deepEqual(r.listens, [6300, firstCancel, nextCancel]);
    assertNoListenOverOwnVoice(r);
  });
});

// ─── AC-FV-86: Lights Out ───────────────────────────────────────────────────

describe('AC-FV-86: Lights Out waits for three queued messages (about 15 s)', () => {
  it('note, sentence and prompt play one after the other; the first listen follows the prompt by 300 ms', async () => {
    const r = await makeApp({ speakOn: false, durationOf: () => 5000 });
    r.lightsBtn.keyDown('Enter');
    await r.runTo(10299);
    assert.deepEqual(
      r.speech.log.map((u) => u.text),
      [MESSAGES.lightsSettings, MESSAGES.lightsOut],
      'the prompt is queued only after the first two have been spoken (layer at 10300)',
    );
    assert.equal(r.listens.length, 0);

    await r.runTo(15599);
    assert.equal(r.listens.length, 0, 'the prompt plays 10300 – 15300');
    assert.deepEqual(r.speech.log.map((u) => u.text).at(-1), MESSAGES.prompt);
    await r.runTo(15600);
    assert.deepEqual(r.listens, [15600]);
    assertNoListenOverOwnVoice(r);
  });

  it('the screen layer is shown only after the sentence has really been spoken', async () => {
    const r = await makeApp({ durationOf: () => 5000 });
    r.lightsBtn.keyDown('Enter');
    await r.runTo(5299);
    assert.equal(ui.isLightsOutLayerShown(), false, 'the sentence plays until 5000, plus the pause');
    await r.runTo(5300);
    assert.equal(ui.isLightsOutLayerShown(), true);
  });
});

// ─── AC-FV-87: emergency limit ──────────────────────────────────────────────

describe('AC-FV-87: a browser that never fires the end event', () => {
  it('listens after the limit computed from the text, not before, and warns once', async () => {
    const r = await makeApp({ durationOf: () => Infinity, script: [''] });
    const limit = emergencyLimitMs(MESSAGES.prompt.length);
    assert.equal(limit, 1500 + 120 * MESSAGES.prompt.length);
    assert.ok(limit > 4000, 'not the fixed 4 s of run 62');

    r.find.keyDown('Enter');
    await r.runTo(4000);
    assert.equal(r.listens.length, 0, 'not at the old 4 s');
    await r.runTo(limit - 1);
    assert.equal(r.listens.length, 0);
    assert.equal(r.warnings.length, 0);

    await r.runTo(limit);
    assert.deepEqual(r.listens, [limit], 'listens at the limit, without an extra pause');
    assert.equal(r.warnings.length, 1, 'one warning');
    assert.match(r.warnings[0], /did not report its end/);
  });
});

// ─── The waiter itself ──────────────────────────────────────────────────────

describe('emergencyLimitMs (REQ-FV-64, point 2)', () => {
  it('is 1500 ms plus 120 ms per character', () => {
    assert.equal(LIMIT_BASE_MS, 1500);
    assert.equal(LIMIT_PER_CHAR_MS, 120);
    assert.equal(emergencyLimitMs(0), 1500);
    assert.equal(emergencyLimitMs(100), 13500);
  });

  it('property: grows with the text, never a fixed number', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 5000 }), (n) => {
      assert.equal(emergencyLimitMs(n), 1500 + 120 * n);
      assert.ok(emergencyLimitMs(n + 1) > emergencyLimitMs(n));
    }));
  });

  it('a slow voice at 8 characters per second is never cut off for texts up to 250 characters', () => {
    for (let chars = 1; chars <= 250; chars += 1) {
      assert.ok(emergencyLimitMs(chars) >= (chars / 8) * 1000, `${chars} characters`);
    }
  });

  it('bad input counts as no text', () => {
    for (const bad of [undefined, null, Number.NaN, -5, 'x']) {
      assert.equal(emergencyLimitMs(bad), 1500);
    }
  });
});

function manualTimers() {
  const list = [];
  return {
    list,
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false, fired: false }; list.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; },
    live: (ms) => list.filter((t) => t.ms === ms && !t.cleared && !t.fired),
    fire(ms) {
      const t = list.find((x) => x.ms === ms && !x.cleared && !x.fired);
      assert.ok(t, `a ${ms} ms timer is pending`);
      t.fired = true;
      t.fn();
    },
  };
}

function follow(promise) {
  const s = { done: false };
  promise.then(() => { s.done = true; });
  return s;
}

describe('createSpeechWaiter', () => {
  it('a kit without whenIdle (no speech): returns at once and sets no timer', async () => {
    const t = manualTimers();
    const w = createSpeechWaiter({ getSpeak: () => ({ speak() {} }), setTimer: t.setTimer, clearTimer: t.clearTimer });
    w.markSpoken();
    await w.waitForOwnVoice();
    assert.equal(t.list.length, 0);
  });

  it('nothing spoken since the last wait: returns at once without asking the kit', async () => {
    const t = manualTimers();
    const kit = { whenIdle() { throw new Error('must not be called'); } };
    const w = createSpeechWaiter({ getSpeak: () => kit, setTimer: t.setTimer, clearTimer: t.clearTimer });
    await w.waitForOwnVoice();
    assert.equal(t.list.length, 0);
  });

  it('waits for whenIdle(), then for the 300 ms pause, and clears the emergency timer', async () => {
    const t = manualTimers();
    let release;
    const kit = {
      whenIdle: () => new Promise((resolve) => { release = resolve; }),
      pendingChars: () => 50,
    };
    const w = createSpeechWaiter({ getSpeak: () => kit, setTimer: t.setTimer, clearTimer: t.clearTimer });
    w.markSpoken();
    const p = follow(w.waitForOwnVoice());
    await settle();
    assert.equal(p.done, false);
    assert.equal(t.live(emergencyLimitMs(50)).length, 1, 'emergency timer sized from pendingChars');

    release();
    await settle();
    assert.equal(p.done, false, 'the pause has not passed');
    assert.equal(t.live(emergencyLimitMs(50)).length, 0, 'emergency timer cleared');
    assert.equal(t.live(SPEECH_PAUSE_MS).length, 1);
    t.fire(SPEECH_PAUSE_MS);
    await settle();
    assert.equal(p.done, true);
  });

  it('emergency limit: one warning, no pause, the wait ends', async () => {
    const t = manualTimers();
    const warnings = [];
    const kit = { whenIdle: () => new Promise(() => {}), pendingChars: () => 10 };
    const w = createSpeechWaiter({
      getSpeak: () => kit,
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
      warn: (m) => warnings.push(m),
    });
    w.markSpoken();
    const p = follow(w.waitForOwnVoice());
    await settle();
    t.fire(1500 + 120 * 10);
    await settle();
    assert.equal(p.done, true);
    assert.equal(warnings.length, 1);
    assert.equal(t.live(SPEECH_PAUSE_MS).length, 0, 'no pause after the limit');
  });

  it('speech that starts during the wait is waited for too', async () => {
    const t = manualTimers();
    const gates = [];
    const kit = {
      whenIdle: () => {
        let release;
        const p = new Promise((resolve) => { release = resolve; });
        gates.push(release);
        return p;
      },
      pendingChars: () => 5,
    };
    const w = createSpeechWaiter({ getSpeak: () => kit, setTimer: t.setTimer, clearTimer: t.clearTimer });
    w.markSpoken();
    const p = follow(w.waitForOwnVoice());
    await settle();
    gates[0]();
    await settle();
    w.markSpoken(); // a new message is handed over during the 300 ms pause
    t.fire(SPEECH_PAUSE_MS);
    await settle();
    assert.equal(p.done, false, 'the new message has to end first');
    assert.equal(gates.length, 2);
    gates[1]();
    await settle();
    t.fire(SPEECH_PAUSE_MS);
    await settle();
    assert.equal(p.done, true);
  });
});

// ─── P-FV-11 ────────────────────────────────────────────────────────────────

describe('P-FV-11: the first listen starts at or after the end of the last utterance + 300 ms', () => {
  it('for any queued utterance texts and durations up to the emergency limit', async () => {
    const textArb = fc.string({ minLength: 1, maxLength: 80 }).filter((s) => s.trim() !== '');
    await fc.assert(
      fc.asyncProperty(
        fc.array(textArb, { minLength: 1, maxLength: 3 }), // the kit holds one playing and two queued
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 3, maxLength: 3 }),
        async (texts, weights) => {
          const chars = texts.reduce((n, s) => n + s.length, 0);
          const limit = emergencyLimitMs(chars);
          // Every duration within the limit, and the whole speech ends before
          // the limit minus the pause (otherwise the emergency case applies,
          // which AC-FV-87 covers).
          const budget = limit - SPEECH_PAUSE_MS;
          const durations = texts.map((_, i) => Math.max(1, Math.floor((weights[i] * budget) / texts.length)));

          const clock = makeClock();
          const speech = makeSpeech(clock, (_text, i) => durations[i]);
          await initKit(speech);
          const warnings = [];
          const waiter = createSpeechWaiter({
            getSpeak: () => speakKit,
            setTimer: clock.setTimeout,
            clearTimer: clock.clearTimeout,
            warn: (m) => warnings.push(m),
          });

          for (const text of texts) speakKit.speak(text);
          waiter.markSpoken();
          let listenAt = null;
          void waiter.waitForOwnVoice().then(() => { listenAt = clock.now; });
          await clock.advance(limit + 1000);

          assert.equal(speech.log.length, texts.length, 'every text was spoken');
          const lastEnd = speech.log.at(-1).end;
          assert.notEqual(lastEnd, null);
          assert.notEqual(listenAt, null, 'the wait ended');
          assert.ok(listenAt >= lastEnd + SPEECH_PAUSE_MS, `listen ${listenAt} < end ${lastEnd} + 300`);
          assert.equal(warnings.length, 0, 'no emergency');
          speakKit._reset();
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ─── AC-FV-88: kit/speak ────────────────────────────────────────────────────

describe('AC-FV-88: kit/speak keeps its API and gains whenIdle() and pendingChars()', () => {
  it('exports the new functions next to the old ones', () => {
    for (const name of [
      'init', 'speak', 'cancel', 'setEnabled', 'isSpeaking', 'queueLength', 'getVoiceName',
      'whenIdle', 'pendingChars', '_reset',
    ]) {
      assert.equal(typeof speakKit[name], 'function', name);
    }
  });

  it('the source keeps the utterance in flight in a variable until its end event', () => {
    const src = stripComments(read('kit', 'speak', 'index.js'));
    assert.match(src, /let _current\b/);
    assert.match(src, /_current = utt/);
    assert.match(src, /utt\.onend = /);
    assert.match(src, /utt\.onerror = /);
  });
});

// ─── AC-FV-89: the two shorter prompts ──────────────────────────────────────

describe('AC-FV-89: prompt and retry (REQ-FV-50, REQ-FV-52)', () => {
  const PROMPT = 'What are you looking for? Say it in a short sentence, like: find my, and then the thing. Start now.';
  const RETRY = 'I did not catch that. Say it again, like: find my, and then the thing. Start now.';

  it('are exactly the texts of the requirements', () => {
    assert.equal(MESSAGES.prompt, PROMPT);
    assert.equal(MESSAGES.retry, RETRY);
  });

  it('the too-long message may keep its example and still ends the cycle without listening', () => {
    assert.equal(MESSAGES.tooLong, 'Please say it in a short sentence, for example: find my cup.');
  });

  it('heard back as a transcript, neither text matches a class (real matcher)', () => {
    for (const text of [MESSAGES.prompt, MESSAGES.promptShort, MESSAGES.retry]) {
      const result = matchClass(text);
      assert.ok(result === null || result.tooLong === true, JSON.stringify(result));
      assert.equal(result !== null && 'cls' in result, false, `"${text}" matched a class`);
    }
  });

  it('a recording that starts late (the end of the text) matches no class either', () => {
    // The microphone that opened too early recorded the end of the prompt. Every
    // tail of both texts, starting at any word, is checked.
    for (const text of [MESSAGES.prompt, MESSAGES.promptShort, MESSAGES.retry]) {
      const words = text.split(/\s+/);
      for (let i = 0; i < words.length; i += 1) {
        const tail = words.slice(i).join(' ');
        const result = matchClass(tail);
        assert.equal(result !== null && 'cls' in result, false, `"${tail}" matched ${JSON.stringify(result)}`);
      }
    }
  });

  it('the old example text did give a class from its tail (why the example is gone)', () => {
    assert.equal(matchClass('for example: find my cup.')?.cls, 'cup');
  });

  it('neither text contains an object name the matcher would take as a command', () => {
    for (const text of [MESSAGES.prompt, MESSAGES.promptShort, MESSAGES.retry]) {
      assert.doesNotMatch(text, /\bcup\b/i);
    }
  });
});

// ─── AC-FV-90: source, shell, scope ─────────────────────────────────────────

describe('AC-FV-90: source, shell and scope', () => {
  const main = stripComments(read('apps', 'find-by-voice', 'main.js'));
  const waitSrc = read('apps', 'find-by-voice', 'speech-wait.js');

  it('main.js has no fixed silence limit and no polling of isSpeaking any more', () => {
    assert.doesNotMatch(main, /SILENCE_MAX_MS|SILENCE_POLL_MS|waitForSilence/);
    assert.doesNotMatch(main, /isSpeaking/);
  });

  it('every listen after speech goes through waitForOwnVoice()', () => {
    assert.equal(main.split('listenOnce(').length - 1, 3, 'three listen sites: Find, confirm, voice cancel');
    assert.equal(main.split('await waitForOwnVoice()').length - 1, 4, 'Lights Out start and the three listens');
  });

  it('speech-wait.js is in the shell; OFFLINE_VERSION and the manifest version are equal and raised from 10', () => {
    const manifest = JSON.parse(read('apps', 'find-by-voice', 'shell-manifest.json'));
    assert.ok(manifest.shellUrls.includes('./speech-wait.js'));
    assert.equal(OFFLINE_VERSION, manifest.version);
    assert.ok(Number(manifest.version) >= 11, 'raised from 10');
  });

  it('the new module has no URL, storage, network, DOM or import', () => {
    assert.deepEqual(waitSrc.match(/https?:\/\/[^\s"'<>)]+/g) ?? [], []);
    assert.doesNotMatch(
      stripComments(waitSrc),
      /localStorage|sessionStorage|indexedDB|\bcaches\b|fetch\s*\(|XMLHttpRequest|WebSocket|document\.|^\s*import\s/m,
    );
  });

  it('Haunted Mirror does not use the new code', () => {
    const hm = read('apps', 'haunted-mirror', 'main.js');
    assert.doesNotMatch(hm, /speech-wait|whenIdle|pendingChars/);
  });
});
