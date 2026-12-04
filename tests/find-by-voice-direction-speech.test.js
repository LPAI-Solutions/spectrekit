/**
 * tests/find-by-voice-direction-speech.test.js
 *
 * Spoken directions are never out of date (team change 4 Dec, outside Kiro,
 * with our AI assistant). What went wrong: a person moved an apple from the right hand
 * to the left hand to the middle, and each announcement named the position
 * before. The real main.js, search-loop.js, kit/speak and guidance.js run
 * here, with a voice that takes its time and a hand-driven clock.
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../apps/find-by-voice/main.js';
import * as ui from '../apps/find-by-voice/ui.js';
import { search as realSearch } from '../apps/find-by-voice/search-loop.js';
import { formatDiagLine } from '../apps/find-by-voice/diag-line.js';
import * as speakKit from '../kit/speak/index.js';
import { toSide } from '../kit/see/side.js';

const settle = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };

class El {
  constructor(id) { this.id = id; this.textContent = ''; this.checked = true; this.hidden = false; this._a = new Map(); }
  setAttribute(n, v) { this._a.set(n, String(v)); }
  getAttribute(n) { return this._a.get(n) ?? null; }
  removeAttribute(n) { this._a.delete(n); }
  hasAttribute(n) { return this._a.has(n); }
  addEventListener() {}
  remove() {}
  focus() {}
}

/** @param {{ speechMs?: number, faces?: boolean, diag?: boolean }} [opts] */
async function rig({ speechMs = 2500, faces = true, diag = false } = {}) {
  const els = new Map(['result-region', 'find-btn', 'diag-line', 'speak-toggle', 'guidance-toggle'].map((id) => [id, new El(id)]));
  els.get('diag-line').hidden = true;
  const doc = { getElementById: (id) => els.get(id) ?? null, addEventListener() {} };
  ui._setDocument(doc);
  ui._setSessionStorage({ getItem: () => null, setItem() {} });

  let t = 0;
  let playing = null;
  const started = []; // { text, at }: what the person hears, and from when
  const ss = {
    speaking: false,
    speak(utt) { ss.speaking = true; playing = { utt, ends: t + speechMs }; started.push({ text: utt.text, at: t }); },
    cancel() { ss.speaking = false; playing = null; },
  };
  await speakKit.init({
    speechSynthesis: ss,
    getVoices: () => [{ name: 'Test', lang: 'en-US', localService: true }],
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
  });

  const eventTarget = new EventTarget();
  let centred = false;
  const app = await createApp({
    boot: async () => ({ capabilities: {} }),
    camera: { async init() {}, start() {}, stop() {}, facesUser: () => faces, reportedFacing: () => null },
    mic: { async init() {}, async stop() {} },
    hear: { listenOnce: () => new Promise(() => {}) },
    speak: speakKit,
    counterPanel: { start() {} },
    ui,
    search: (cfg) => realSearch({ ...cfg, now: () => t }),
    guidancePlayer: {
      update(p) { const first = p.centred && !centred; centred = p.centred; return first; },
      stop() { centred = false; },
    },
    document: doc,
    eventTarget,
    cameraConfig: { eventTarget },
    now: () => t,
    locationSearch: diag ? '?diag=1' : '',
    setTimeout: () => ({}),
    clearTimeout() {},
  });
  await app.onChoose('apple');
  await settle();

  return {
    app, els, started,
    /** The apple rests at `user` (0 = the person's far left) for `ms`; a picture every 500 ms. */
    hold(user, ms) {
      const cx = faces ? 1 - user : user;
      for (const end = t + ms; t < end;) {
        eventTarget.dispatchEvent(new CustomEvent('see:result', { detail: { detections: [{
          label: 'apple', score: 0.9, side: toSide(cx, faces), box: { x: cx - 0.15, y: 0.2, w: 0.3, h: 0.5 },
        }] } }));
        t += 500;
        if (playing && playing.ends <= t) {
          const { utt } = playing;
          playing = null;
          ss.speaking = false;
          utt.onend();
        }
      }
    },
    directions: () => started.map((s) => s.text).filter((x) => /your|front of you/.test(x)),
  };
}

const sideOf = (text) => /to your (left|right)/.exec(text)?.[1] ?? 'center';

afterEach(() => { speakKit._reset(); ui._reset(); });

describe('apple in the right hand, the left hand, the middle', () => {
  for (const faces of [true, false]) {
    for (const speechMs of [1000, 2500, 4000]) {
      it(`every direction is right when it starts (camera faces me: ${faces}, ${speechMs} ms per sentence)`, async () => {
        const r = await rig({ faces, speechMs });
        const stays = [[0.85, 'right', 3000], [0.15, 'left', 3000], [0.5, 'center', 12000]];
        const until = [];
        let end = 0;
        for (const [at, side, ms] of stays) {
          r.hold(at, ms);
          end += ms;
          until.push({ end, side });
        }
        const heard = r.started.filter((s) => /your|front of you/.test(s.text));
        for (const { text, at } of heard) {
          // Two pictures are needed to notice a move, so 1000 ms are allowed.
          const now = until.find((u) => at < u.end).side;
          const before = until.find((u) => at - 1000 < u.end).side;
          assert.ok([now, before].includes(sideOf(text)), `"${text}" at ${at} ms, the apple is ${now}`);
        }
        assert.equal(sideOf(heard.at(-1).text), 'center', heard.map((h) => h.text).join(' | '));
      });
    }
  }

  it('moved while "Looking for apple." still plays: only the last side is said', async () => {
    const r = await rig({ speechMs: 6000 });
    r.hold(0.85, 1500);
    r.hold(0.15, 1500);
    r.hold(0.85, 1500);
    r.hold(0.15, 8000);
    assert.deepEqual(r.directions(), ['Apple, to your left.']);
  });

  it('"Right in front of you." waiting in the queue is dropped when the apple moves away', async () => {
    const r = await rig({ speechMs: 5000 });
    r.hold(0.5, 1500);
    r.hold(0.15, 10000);
    assert.deepEqual(r.directions(), ['Apple, to your left.']);
  });

  it('"Right in front of you." follows "in front of you", and never comes for a single picture in the middle', async () => {
    const r = await rig({ speechMs: 1000 });
    r.hold(0.85, 3000);
    r.hold(0.5, 500); // only passing
    r.hold(0.15, 3000);
    assert.equal(r.directions().some((d) => /front of you/.test(d)), false);
    r.hold(0.5, 6000);
    assert.equal(r.directions().at(-1), 'Right in front of you.');
  });
});

describe('diagnosis line', () => {
  it('only with ?diag=1; shows place, side, stable side, swap and what was said last', async () => {
    const off = await rig();
    off.hold(0.15, 2000);
    assert.equal(off.els.get('diag-line').textContent, '');
    assert.equal(off.els.get('diag-line').hidden, true);

    const r = await rig({ diag: true, speechMs: 1000 });
    r.hold(0.15, 4000);
    const line = r.els.get('diag-line');
    assert.equal(line.hidden, false);
    assert.equal(line.textContent, 'Test: object at 85 % of the picture (0 = left edge) · side now: left · '
      + 'stable side: left · swapped: yes (camera reports nothing) · last said: left · '
      + 'time between pictures: 500 ms, longest 500 ms');
    assert.equal(r.started.some((s) => /Test:/.test(s.text)), false, 'never spoken');
  });

  it('nothing known yet', () => {
    assert.match(formatDiagLine(), /object not in the picture · side now: none · stable side: none/);
  });
});

describe('kit/speak topics', () => {
  async function kit() {
    const utts = [];
    await speakKit.init({
      speechSynthesis: { speaking: false, speak(u) { utts.push(u); }, cancel() {} },
      getVoices: () => [{ name: 'Test', lang: 'en-US', localService: true }],
      SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    });
    return utts;
  }

  it('a newer text replaces the waiting ones of its topic, not other texts and not the playing one', async () => {
    const utts = await kit();
    speakKit.speak('one', { topic: 'd' });
    speakKit.speak('two', { topic: 'd' });
    speakKit.speak('other');
    speakKit.speak('three', { topic: 'd' });
    assert.equal(speakKit.queueLength(), 2);
    assert.equal(speakKit.isTopicActive('d'), true);
    for (let i = 0; i < 3; i += 1) utts[i].onend();
    assert.deepEqual(utts.map((u) => u.text), ['one', 'other', 'three']);
    assert.equal(speakKit.isTopicActive('d'), false);
  });

  it('a late event of a cancelled text does not let the next one pass the queue', async () => {
    const utts = await kit();
    speakKit.speak('old');
    speakKit.cancel();
    speakKit.speak('new');
    utts[0].onerror(); // Chrome reports the cancelled one afterwards
    assert.equal(speakKit.isSpeaking(), true);
    speakKit.speak('next');
    assert.deepEqual(utts.map((u) => u.text), ['old', 'new']);
    assert.equal(speakKit.queueLength(), 1);
  });
});
