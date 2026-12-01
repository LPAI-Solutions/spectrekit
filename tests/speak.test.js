/**
 * tests/speak.test.js
 *
 * Tests for kit/speak/index.js.
 *
 * AC-26: voice selection uses localService === true voice (English preferred).
 * AC-27: Kokoro path with stub loader; no network request after load.
 * AC-28: queue depth never exceeds 2; third speak() drops oldest pending.
 * AC-29: setEnabled(false) silences output — isSpeaking() false after speak().
 * AC-30: after cancel(), isSpeaking() false and queueLength() === 0.
 * P-9:  queue depth never above 2 over random speak() sequences (fast-check).
 * P-10: after cancel(), isSpeaking() false and queue 0 from any prior state (fast-check).
 */

import { describe, it, before, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import {
  init,
  speak,
  cancel,
  setEnabled,
  isSpeaking,
  queueLength,
  getVoiceName,
  _reset,
} from '../kit/speak/index.js';

import { reset as netReset, getTotals } from '../kit/net/index.js';

// ─── Stub helpers ─────────────────────────────────────────────────────────────

/**
 * Build a minimal SpeechSynthesisUtterance stub.
 * Stores utterances so tests can inspect them and manually fire onend.
 */
function makeUttCtor(store) {
  return function StubUtterance(text) {
    this.text = text;
    this.voice = null;
    this.onend = null;
    this.onerror = null;
    store.push(this);
  };
}

/**
 * Build a minimal SpeechSynthesis stub.
 * speak() records utterances; cancel() sets .cancelled = true.
 */
function makeSpeechSynthesis(uttStore) {
  const ss = {
    cancelled: false,
    _listeners: {},
    speak(utt) {
      // Synchronously mark that something is "speaking" — but we control
      // when it finishes by calling utt.onend() in tests.
    },
    cancel() {
      ss.cancelled = true;
      // Fire onerror on any in-flight utterance so the queue drains.
      for (const utt of uttStore) {
        if (utt.onerror) utt.onerror();
      }
      uttStore.length = 0;
    },
    getVoices() { return []; },
    addEventListener(event, cb) {
      ss._listeners[event] = ss._listeners[event] ?? [];
      ss._listeners[event].push(cb);
    },
    removeEventListener(event, cb) {
      if (!ss._listeners[event]) return;
      ss._listeners[event] = ss._listeners[event].filter(f => f !== cb);
    },
    dispatchEvent(event) {
      const cbs = ss._listeners[event.type] ?? [];
      for (const cb of cbs) cb(event);
    },
    fireVoicesChanged() {
      (ss._listeners['voiceschanged'] ?? []).forEach(cb => cb());
    },
  };
  return ss;
}

/** Build a fake voice object. */
function makeVoice(name, lang, localService) {
  return { name, lang, localService, default: false };
}

/**
 * Build a Kokoro loader stub.
 * synth(text) returns a small Float32Array immediately.
 * Records calls so tests can count them.
 */
function makeKokoroLoader() {
  const calls = [];
  const loader = {
    calls,
    async load() {
      return {
        synth(text) {
          calls.push(text);
          return Promise.resolve(new Float32Array(16).fill(0.1));
        },
        sampleRate: 24000,
      };
    },
  };
  return loader;
}

/**
 * Build a minimal AudioContext stub.
 * createBuffer / createBufferSource / connect / start fire onended async.
 */
function makeAudioContext() {
  return {
    sampleRate: 24000,
    destination: {},
    createBuffer(channels, length, sr) {
      return { copyToChannel() {} };
    },
    createBufferSource() {
      const src = {
        buffer: null,
        onended: null,
        connect() {},
        start() {
          // Fire onended on next tick so the promise resolves.
          Promise.resolve().then(() => {
            if (typeof src.onended === 'function') src.onended();
          });
        },
      };
      return src;
    },
  };
}

// ─── Test setup ───────────────────────────────────────────────────────────────

afterEach(() => {
  _reset();
});

// ─── AC-26: voice selection ────────────────────────────────────────────────────

describe('AC-26 voice selection', () => {
  it('selects a localService:true voice when available', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);

    const voices = [
      makeVoice('Remote Voice', 'en-US', false),
      makeVoice('Local English', 'en-US', true),
      makeVoice('Local French', 'fr-FR', true),
    ];

    await init({
      speechSynthesis: ss,
      getVoices: () => voices,
      SpeechSynthesisUtterance: makeUttCtor(uttStore),
    });

    const name = getVoiceName();
    // Must be a local voice.
    const chosen = voices.find(v => v.name === name);
    assert.ok(chosen, `getVoiceName() '${name}' not in voice list`);
    assert.equal(chosen.localService, true, 'selected voice must have localService:true');
  });

  it('prefers an English voice over a non-English local voice', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);

    const voices = [
      makeVoice('Local French', 'fr-FR', true),
      makeVoice('Local English', 'en-GB', true),
    ];

    await init({
      speechSynthesis: ss,
      getVoices: () => voices,
      SpeechSynthesisUtterance: makeUttCtor(uttStore),
    });

    assert.equal(getVoiceName(), 'Local English');
  });

  it('falls back to any local voice when no English is available', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);

    const voices = [
      makeVoice('Remote English', 'en-US', false),
      makeVoice('Local French', 'fr-FR', true),
    ];

    await init({
      speechSynthesis: ss,
      getVoices: () => voices,
      SpeechSynthesisUtterance: makeUttCtor(uttStore),
    });

    assert.equal(getVoiceName(), 'Local French');
  });

  it('does not select a remote-only voice', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);

    const voices = [
      makeVoice('Remote English', 'en-US', false),
    ];

    const kokoroLoader = makeKokoroLoader();
    const ac = makeAudioContext();

    await init({
      speechSynthesis: ss,
      getVoices: () => voices,
      SpeechSynthesisUtterance: makeUttCtor(uttStore),
      kokoroLoader,
      audioContext: ac,
    });

    assert.equal(getVoiceName(), 'kokoro', 'should fall back to Kokoro');
  });

  it('waits for voiceschanged when voices arrive late', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);

    const voices = [makeVoice('Late Local', 'en-US', true)];
    let callCount = 0;
    const getVoices = () => {
      callCount++;
      // First call returns empty; subsequent calls return voices.
      return callCount <= 1 ? [] : voices;
    };

    // Fire voiceschanged after a tick.
    setTimeout(() => ss.fireVoicesChanged(), 10);

    await init({
      speechSynthesis: ss,
      getVoices,
      SpeechSynthesisUtterance: makeUttCtor(uttStore),
      voicesChangedTimeoutMs: 200, // short safety timeout for fast tests
    });

    assert.equal(getVoiceName(), 'Late Local');
  });
});

// ─── AC-27: Kokoro path, no network request ────────────────────────────────────

describe('AC-27 Kokoro path', () => {
  it('uses Kokoro when no local voice is available', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);
    const kokoroLoader = makeKokoroLoader();
    const ac = makeAudioContext();

    await init({
      speechSynthesis: ss,
      getVoices: () => [],
      SpeechSynthesisUtterance: makeUttCtor(uttStore),
      kokoroLoader,
      audioContext: ac,
    });

    assert.equal(getVoiceName(), 'kokoro');
  });

  it('no network request after Kokoro load (net counter stays 0)', async () => {
    // Reset the net counter before the test.
    if (typeof netReset === 'function') netReset();

    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);
    const kokoroLoader = makeKokoroLoader();
    const ac = makeAudioContext();

    await init({
      speechSynthesis: ss,
      getVoices: () => [],
      SpeechSynthesisUtterance: makeUttCtor(uttStore),
      kokoroLoader,
      audioContext: ac,
    });

    speak('hello');
    // Wait for AudioContext playback to finish.
    await new Promise(r => setTimeout(r, 50));

    // The stub Kokoro loader never calls fetch; net counter must still be 0.
    if (typeof getTotals === 'function') {
      const totals = getTotals();
      assert.equal(totals.requestCount, 0,
        'net counter must stay at 0 after Kokoro path');
    }
    // Regardless of whether the net counter module is active, the stub
    // kokoroLoader.calls proves it was called in-process only.
    assert.ok(kokoroLoader.calls.length >= 1, 'Kokoro synth was called');
  });

  it('calls synth with the correct text', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);
    const kokoroLoader = makeKokoroLoader();
    const ac = makeAudioContext();

    await init({
      speechSynthesis: ss,
      getVoices: () => [],
      SpeechSynthesisUtterance: makeUttCtor(uttStore),
      kokoroLoader,
      audioContext: ac,
    });

    speak('a cup to your left');
    await new Promise(r => setTimeout(r, 50));

    assert.equal(kokoroLoader.calls[0], 'a cup to your left');
  });
});

// ─── AC-28: queue max depth ────────────────────────────────────────────────────

describe('AC-28 queue depth max 2', () => {
  it('three rapid speak() calls result in at most 2 queued items', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);
    const voices = [makeVoice('Local EN', 'en-US', true)];
    const UttCtor = makeUttCtor(uttStore);

    await init({
      speechSynthesis: ss,
      getVoices: () => voices,
      SpeechSynthesisUtterance: UttCtor,
    });

    speak('one');
    speak('two');
    speak('three');

    // 'one' should be speaking; queue holds at most MAX_QUEUE=2 items.
    assert.equal(isSpeaking(), true, 'should be speaking after first speak()');
    assert.ok(queueLength() <= 2,
      `queueLength must be ≤ 2, got ${queueLength()}`);
  });

  it('queue depth never exceeds 2 when queue is full', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);
    const voices = [makeVoice('Local EN', 'en-US', true)];
    const UttCtor = makeUttCtor(uttStore);

    await init({
      speechSynthesis: ss,
      getVoices: () => voices,
      SpeechSynthesisUtterance: UttCtor,
    });

    // Fill the queue past MAX_QUEUE.
    speak('one');   // starts immediately (isSpeaking = true)
    speak('two');   // queued [0]
    speak('three'); // queued [1], queue full
    speak('four');  // should drop 'two', queue becomes ['three','four'] — still 2

    assert.ok(queueLength() <= 2,
      `queueLength must be ≤ 2 after 4 speaks, got ${queueLength()}`);
  });
});

// ─── AC-29: setEnabled(false) ─────────────────────────────────────────────────

describe('AC-29 setEnabled(false)', () => {
  it('speak() is a no-op when disabled', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);
    const voices = [makeVoice('Local EN', 'en-US', true)];
    const UttCtor = makeUttCtor(uttStore);

    await init({
      speechSynthesis: ss,
      getVoices: () => voices,
      SpeechSynthesisUtterance: UttCtor,
    });

    setEnabled(false);
    speak('hello');

    assert.equal(isSpeaking(), false,
      'isSpeaking() must be false when disabled');
    assert.equal(queueLength(), 0,
      'queueLength must be 0 when disabled');
    assert.equal(uttStore.length, 0,
      'no utterance must be created when disabled');
  });

  it('re-enabling allows speak() to work again', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);
    const voices = [makeVoice('Local EN', 'en-US', true)];
    const UttCtor = makeUttCtor(uttStore);

    await init({
      speechSynthesis: ss,
      getVoices: () => voices,
      SpeechSynthesisUtterance: UttCtor,
    });

    setEnabled(false);
    speak('silent');
    assert.equal(isSpeaking(), false);

    setEnabled(true);
    speak('audible');
    assert.equal(isSpeaking(), true);
    assert.equal(uttStore.length, 1);
  });
});

// ─── AC-30 / REQ-24: cancel() ─────────────────────────────────────────────────

describe('AC-30 cancel()', () => {
  it('after cancel(), isSpeaking() is false', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);
    const voices = [makeVoice('Local EN', 'en-US', true)];
    const UttCtor = makeUttCtor(uttStore);

    await init({
      speechSynthesis: ss,
      getVoices: () => voices,
      SpeechSynthesisUtterance: UttCtor,
    });

    speak('hello');
    assert.equal(isSpeaking(), true);

    cancel();
    assert.equal(isSpeaking(), false, 'isSpeaking() must be false after cancel()');
  });

  it('after cancel(), queueLength() is 0', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);
    const voices = [makeVoice('Local EN', 'en-US', true)];
    const UttCtor = makeUttCtor(uttStore);

    await init({
      speechSynthesis: ss,
      getVoices: () => voices,
      SpeechSynthesisUtterance: UttCtor,
    });

    speak('one');
    speak('two');
    speak('three');
    cancel();

    assert.equal(queueLength(), 0, 'queueLength must be 0 after cancel()');
    assert.equal(isSpeaking(), false, 'isSpeaking must be false after cancel()');
  });

  it('cancel() calls speechSynthesis.cancel()', async () => {
    const uttStore = [];
    const ss = makeSpeechSynthesis(uttStore);
    const voices = [makeVoice('Local EN', 'en-US', true)];
    const UttCtor = makeUttCtor(uttStore);

    await init({
      speechSynthesis: ss,
      getVoices: () => voices,
      SpeechSynthesisUtterance: UttCtor,
    });

    speak('hello');
    cancel();

    assert.equal(ss.cancelled, true, 'speechSynthesis.cancel() must have been called');
  });
});

// ─── P-9: queue depth never above 2 (fast-check) ─────────────────────────────

describe('P-9 property: queue depth never above 2', () => {
  it('queueLength() ≤ 2 after any sequence of speak() calls', async () => {
    // We re-init per property iteration to get a clean state.
    // fast-check runs synchronously with its own state; we initialise once
    // with a voice so speak() is not a no-op.

    const texts = fc.array(fc.string({ minLength: 1, maxLength: 20 }), {
      minLength: 1,
      maxLength: 20,
    });

    await fc.assert(
      fc.asyncProperty(texts, async (speakCalls) => {
        // Fresh state.
        _reset();

        const uttStore = [];
        const ss = makeSpeechSynthesis(uttStore);
        const voices = [makeVoice('Local EN', 'en-US', true)];
        const UttCtor = makeUttCtor(uttStore);

        await init({
          speechSynthesis: ss,
          getVoices: () => voices,
          SpeechSynthesisUtterance: UttCtor,
        });

        for (const text of speakCalls) {
          speak(text);
          // Queue depth must never exceed MAX_QUEUE=2.
          if (queueLength() > 2) return false;
        }
        return true;
      }),
      { numRuns: 200 },
    );
  });
});

// ─── P-10: after cancel(), isSpeaking false and queue 0 (fast-check) ──────────

describe('P-10 property: cancel() always leaves a clean state', () => {
  it('after any speak sequence + cancel(), state is clean', async () => {
    const speakArb = fc.array(
      fc.string({ minLength: 1, maxLength: 20 }),
      { minLength: 0, maxLength: 15 },
    );

    await fc.assert(
      fc.asyncProperty(speakArb, async (speakCalls) => {
        _reset();

        const uttStore = [];
        const ss = makeSpeechSynthesis(uttStore);
        const voices = [makeVoice('Local EN', 'en-US', true)];
        const UttCtor = makeUttCtor(uttStore);

        await init({
          speechSynthesis: ss,
          getVoices: () => voices,
          SpeechSynthesisUtterance: UttCtor,
        });

        for (const text of speakCalls) {
          speak(text);
        }

        cancel();

        return isSpeaking() === false && queueLength() === 0;
      }),
      { numRuns: 200 },
    );
  });
});
