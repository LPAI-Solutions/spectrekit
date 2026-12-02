/**
 * tests/speak-idle.test.js
 *
 * kit/speak whenIdle() and pendingChars() (find-by-voice REQ-FV-64, task 21).
 * Written before the code (red first): before the change both are missing.
 *
 * The speechSynthesis stub never ends an utterance by itself; the test fires
 * the end or error event, as a browser does. The existing kit/speak tests are
 * in tests/speak.test.js and are not changed.
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  init,
  speak,
  cancel,
  setEnabled,
  whenIdle,
  pendingChars,
  isSpeaking,
  _reset,
} from '../kit/speak/index.js';

const VOICE = { name: 'Test voice', lang: 'en-US', localService: true };

function makeRig() {
  const utts = [];
  const ss = {
    speaking: false,
    speak(utt) { ss.speaking = true; },
    cancel() { ss.speaking = false; },
    getVoices: () => [VOICE],
    addEventListener() {},
    removeEventListener() {},
  };
  function Utt(text) {
    this.text = text;
    this.voice = null;
    this.onend = null;
    this.onerror = null;
    utts.push(this);
  }
  return {
    ss,
    utts,
    start: () => init({ speechSynthesis: ss, getVoices: ss.getVoices, SpeechSynthesisUtterance: Utt }),
    /** The browser's end event: `speaking` goes false first, as it does in a browser. */
    end(utt) { ss.speaking = false; utt.onend(); },
    fail(utt) { ss.speaking = false; utt.onerror(); },
  };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Follow a promise: { done } turns true when it resolves. */
function track(promise) {
  const state = { done: false };
  promise.then(() => { state.done = true; });
  return state;
}

afterEach(() => _reset());

describe('whenIdle()', () => {
  it('resolves at once when nothing is playing', async () => {
    const r = makeRig();
    await r.start();
    const w = track(whenIdle());
    await tick();
    assert.equal(w.done, true);
  });

  it('resolves at once when nothing was ever initialised', async () => {
    const w = track(whenIdle());
    await tick();
    assert.equal(w.done, true);
  });

  it('does not resolve while an utterance plays; resolves after its end event', async () => {
    const r = makeRig();
    await r.start();
    speak('one');
    const w = track(whenIdle());
    await tick();
    assert.equal(w.done, false);
    r.end(r.utts[0]);
    await tick();
    assert.equal(w.done, true);
    assert.equal(isSpeaking(), false);
  });

  it('waits for the last queued utterance, not the first', async () => {
    const r = makeRig();
    await r.start();
    speak('one');
    speak('two');
    speak('three');
    const w = track(whenIdle());
    r.end(r.utts[0]);
    await tick();
    assert.equal(w.done, false, 'two is playing');
    r.end(r.utts[1]);
    await tick();
    assert.equal(w.done, false, 'three is playing');
    r.end(r.utts[2]);
    await tick();
    assert.equal(w.done, true);
  });

  it('an error event counts as the end', async () => {
    const r = makeRig();
    await r.start();
    speak('one');
    const w = track(whenIdle());
    r.fail(r.utts[0]);
    await tick();
    assert.equal(w.done, true);
  });

  it('after the end event, waits while speechSynthesis.speaking is still true', async () => {
    const r = makeRig();
    await r.start();
    speak('one');
    const w = track(whenIdle());
    r.utts[0].onend(); // the browser still says speaking
    await sleep(120);
    assert.equal(r.ss.speaking, true);
    assert.equal(w.done, false);
    r.ss.speaking = false;
    await sleep(150);
    assert.equal(w.done, true);
  });

  it('every waiting caller is released', async () => {
    const r = makeRig();
    await r.start();
    speak('one');
    const a = track(whenIdle());
    const b = track(whenIdle());
    r.end(r.utts[0]);
    await tick();
    assert.deepEqual([a.done, b.done], [true, true]);
  });

  it('cancel() and setEnabled(false) release it', async () => {
    const r = makeRig();
    await r.start();
    speak('one');
    const a = track(whenIdle());
    cancel();
    await tick();
    assert.equal(a.done, true);

    speak('two');
    const b = track(whenIdle());
    setEnabled(false);
    await tick();
    assert.equal(b.done, true);
  });

  it('a late event of a cancelled utterance does not make it idle while a new one plays', async () => {
    const r = makeRig();
    await r.start();
    speak('old');
    cancel();
    speak('new');
    const w = track(whenIdle());
    r.utts[0].onerror(); // Chrome reports the cancelled utterance after the new one started
    await tick();
    assert.equal(w.done, false, 'the new utterance is still playing');
    r.end(r.utts[1]);
    await tick();
    assert.equal(w.done, true);
  });
});

describe('pendingChars()', () => {
  it('counts the text that is playing and queued, and is 0 when idle', async () => {
    const r = makeRig();
    await r.start();
    assert.equal(pendingChars(), 0);
    speak('abcd');
    speak('ef');
    speak('ghi');
    assert.equal(pendingChars(), 4 + 2 + 3);
    r.end(r.utts[0]);
    assert.equal(pendingChars(), 2 + 3);
    r.end(r.utts[1]);
    assert.equal(pendingChars(), 3);
    r.end(r.utts[2]);
    assert.equal(pendingChars(), 0);
  });

  it('is 0 after cancel()', async () => {
    const r = makeRig();
    await r.start();
    speak('abcd');
    speak('ef');
    cancel();
    assert.equal(pendingChars(), 0);
  });
});
