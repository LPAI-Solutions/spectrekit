/**
 * kit/speak/index.js
 *
 * On-device text-to-speech block for SpectreKit.
 *
 * Browser `speechSynthesis`, filtered to voices where `localService: true`.
 *   Prefers an English voice if available (REQ-20). Voices can arrive late
 *   via the `voiceschanged` event; init() waits for them before resolving.
 *
 * No local voice: nothing is spoken (a default voice might be a network
 *   voice, which would send the text away). getVoiceName() returns null and
 *   the app shows the text and says so once (REQ-21).
 *
 * Queue: max depth 2 (REQ-22, AC-28). When full, the oldest pending entry
 *   is cancelled before the new one is enqueued.
 *
 * Topics (team change 4 Dec 2026, outside Kiro, with our AI assistant): a text may carry
 *   a topic, e.g. 'direction'. A newer text of the same topic replaces the
 *   ones that still wait, so nothing outdated is spoken later. The one that
 *   is already playing is not cut off.
 *
 * cancel(): stops the current utterance and empties the queue (REQ-24, AC-30).
 *
 * setEnabled(false): speak() is a no-op; isSpeaking() → false (REQ-23, AC-29).
 *
 * Injection points (all optional; defaults to browser globals):
 *   config.speechSynthesis — SpeechSynthesis instance
 *   config.getVoices       — () => SpeechSynthesisVoice[]  (default: speechSynthesis.getVoices)
 *   config.SpeechSynthesisUtterance — constructor (default: globalThis.SpeechSynthesisUtterance)
 *
 * Public API
 * ----------
 *   init(config)         — detect local voices
 *   speak(text, opts)    — enqueue utterance (no-op when disabled or no voice)
 *   isTopicActive(topic) — true while a text of the topic is playing or queued
 *   cancel()             — stop current + clear queue
 *   setEnabled(bool)     — toggle output on/off
 *   isSpeaking()         — true while an utterance is in progress
 *   queueLength()        — number of utterances waiting (not counting current)
 *   getVoiceName()       — name of the selected local voice, or null
 *   whenIdle()           — promise that resolves when nothing is playing or
 *                          queued: the current utterance has fired its end
 *                          (or error) event, the queue is empty and the
 *                          browser's own `speaking` flag is false
 *   pendingChars()       — characters of the text still playing or queued
 *                          (an app uses it to size a time limit around
 *                          whenIdle(), which has none of its own)
 *
 * The utterance in flight is kept in a module variable until its end or
 * error event. Chrome may garbage-collect an utterance that nothing refers
 * to and then never fires its `onend`.
 *
 * REQ-20, REQ-21, REQ-22, REQ-23, REQ-24 / AC-26 – AC-30; whenIdle and
 * pendingChars: find-by-voice REQ-FV-64
 */

// ─── Constants ─────────────────────────────────────────────────────────────────

const MAX_QUEUE = 2;

/** When the end event came but `speechSynthesis.speaking` is still true: look again after this. */
const IDLE_RECHECK_MS = 50;

// ─── Module state ──────────────────────────────────────────────────────────────

/** @type {object|null} normalised config */
let _cfg = null;

/** @type {SpeechSynthesisVoice|null} chosen local voice */
let _localVoice = null;

/** @type {boolean} output enabled flag */
let _enabled = true;

/** @type {boolean} true while an utterance is actively playing */
let _speaking = false;

/**
 * Pending utterances (not yet started). Max MAX_QUEUE entries.
 * @type {{ text: string, topic: string|null, onStart: Function|null }[]}
 */
const _queue = [];

/**
 * The utterance that was handed to speechSynthesis and has not fired its end
 * or error event yet. Holding it here keeps it from being garbage-collected.
 * @type {object|null}
 */
let _current = null;

/** Text of `_current`, for pendingChars(). */
let _currentText = '';

/** Topic of `_current`. @type {string|null} */
let _currentTopic = null;

/** Resolvers of whenIdle() promises that are waiting. */
const _idleWaiters = [];

/** @type {ReturnType<typeof setTimeout>|null} pending re-check of `speaking` */
let _idleCheck = null;

// ─── Idle notification ────────────────────────────────────────────────────────

/** Resolve every whenIdle() promise, whatever the state (reset, init). */
function _releaseIdleWaiters() {
  if (_idleCheck !== null) {
    clearTimeout(_idleCheck);
    _idleCheck = null;
  }
  for (const resolve of _idleWaiters.splice(0)) resolve();
}

/**
 * Resolve the whenIdle() promises when nothing is playing or queued. When the
 * browser still reports `speaking` (its end event can come first), look again
 * shortly instead of resolving early.
 */
function _notifyIdle() {
  if (_idleWaiters.length === 0) return;
  if (_speaking || _queue.length > 0 || _current !== null) return;
  if (_cfg?.speechSynthesis?.speaking === true) {
    if (_idleCheck === null) {
      _idleCheck = setTimeout(() => {
        _idleCheck = null;
        _notifyIdle();
      }, IDLE_RECHECK_MS);
      _idleCheck?.unref?.();
    }
    return;
  }
  _releaseIdleWaiters();
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Pick the best local voice from the provided list.
 * Preference order:
 *   1. English + localService === true
 *   2. Any localService === true
 *   3. null (no local voice)
 *
 * @param {SpeechSynthesisVoice[]} voices
 * @returns {SpeechSynthesisVoice|null}
 */
function _pickVoice(voices) {
  const local = voices.filter(v => v.localService === true);
  if (local.length === 0) return null;
  const english = local.find(v => /^en[-_]/i.test(v.lang) || v.lang.toLowerCase() === 'en');
  return english ?? local[0];
}

/**
 * Wait for voices to be available, handling the voiceschanged event
 * for browsers that populate them asynchronously.
 *
 * @param {SpeechSynthesis} ss
 * @param {() => SpeechSynthesisVoice[]} getVoices
 * @param {number} [timeoutMs=2000] safety timeout (injectable for tests)
 * @returns {Promise<SpeechSynthesisVoice[]>}
 */
function _waitForVoices(ss, getVoices, timeoutMs = 2000) {
  return new Promise(resolve => {
    const voices = getVoices();
    if (voices.length > 0) {
      resolve(voices);
      return;
    }
    // Voices load asynchronously in some browsers; wait for the event.
    let timer = null;
    const onChanged = () => {
      if (timer !== null) clearTimeout(timer);
      ss.removeEventListener('voiceschanged', onChanged);
      resolve(getVoices());
    };
    ss.addEventListener('voiceschanged', onChanged);
    // Safety timeout: resolve after timeoutMs even if the event never fires
    // (happens when speechSynthesis is unavailable / stubbed without events).
    timer = setTimeout(() => {
      ss.removeEventListener('voiceschanged', onChanged);
      resolve(getVoices());
    }, timeoutMs);
  });
}

// ─── Queue draining ───────────────────────────────────────────────────────────

/**
 * Drain the next item from the queue, if any. Called after each
 * utterance completes.
 */
function _drainQueue() {
  if (_queue.length === 0) {
    _speaking = false;
    _notifyIdle();
    return;
  }
  const next = _queue.shift();
  _startUtterance(next);
}

/**
 * Begin speaking an entry immediately with the local voice.
 * Sets _speaking = true before starting.
 *
 * @param {{ text: string, topic: string|null, onStart: Function|null }} entry
 */
function _startUtterance({ text, topic, onStart }) {
  _speaking = true;

  const ss = _cfg.speechSynthesis;
  const UttCtor = _cfg.SpeechSynthesisUtterance ?? globalThis.SpeechSynthesisUtterance;
  const utt = new UttCtor(text);
  utt.voice = _localVoice;
  // Keep a reference until the end event (see the header note on Chrome).
  _current = utt;
  _currentText = text;
  _currentTopic = topic;
  const finished = () => {
    // A late event of a cancelled utterance must not touch the one that plays
    // now: the kit would think it is silent and let texts pass the queue.
    if (_current !== utt) return;
    _current = null;
    _currentText = '';
    _currentTopic = null;
    _drainQueue();
  };
  utt.onend = finished;
  utt.onerror = finished;
  ss.speak(utt);
  onStart?.();
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Initialise the speak block.
 *
 * Detects available local voices. With none, getVoiceName() stays null and
 * speak() does nothing; the app shows the text instead.
 *
 * @param {object} [config]
 * @param {object}   [config.speechSynthesis]          — SpeechSynthesis instance
 * @param {Function} [config.getVoices]                — () => SpeechSynthesisVoice[]
 * @param {Function} [config.SpeechSynthesisUtterance] — utterance constructor
 * @returns {Promise<void>}
 */
export async function init(config = {}) {
  // Reset state so init() is repeatable (test isolation).
  _cfg = null;
  _localVoice = null;
  _enabled = true;
  _speaking = false;
  _queue.length = 0;
  _current = null;
  _currentText = '';
  _currentTopic = null;
  _releaseIdleWaiters();

  const ss = config.speechSynthesis ?? globalThis.speechSynthesis;
  const getVoices = config.getVoices ??
    (ss ? () => ss.getVoices() : () => []);

  _cfg = {
    speechSynthesis: ss,
    getVoices,
    SpeechSynthesisUtterance:
      config.SpeechSynthesisUtterance ?? globalThis.SpeechSynthesisUtterance,
    voicesChangedTimeoutMs: config.voicesChangedTimeoutMs ?? 2000,
  };

  // Wait for voices (handles async voiceschanged in real browsers).
  const voices = ss
    ? await _waitForVoices(ss, getVoices, _cfg.voicesChangedTimeoutMs)
    : getVoices();

  _localVoice = _pickVoice(voices);
}

/**
 * Enqueue `text` for speech. No-op when disabled (REQ-23) or when there is
 * no local voice (REQ-21). Enforces max queue depth of MAX_QUEUE (REQ-22,
 * AC-28).
 *
 * @param {string} text
 * @param {object} [opts]
 * @param {string}   [opts.topic]    waiting texts of the same topic are dropped
 * @param {boolean}  [opts.keep]     do not drop them (the new text adds to them)
 * @param {Function} [opts.onStart]  called when the text is handed to the voice
 */
export function speak(text, { topic = null, keep = false, onStart = null } = {}) {
  if (!_enabled || _localVoice === null) return;
  if (typeof text !== 'string' || text.trim() === '') return;

  const entry = { text, topic, onStart };
  if (_speaking) {
    // Something is currently playing; manage the pending queue.
    if (topic !== null && !keep) {
      for (let i = _queue.length - 1; i >= 0; i -= 1) {
        if (_queue[i].topic === topic) _queue.splice(i, 1);
      }
    }
    while (_queue.length >= MAX_QUEUE) {
      // Drop the oldest pending item (AC-28: third speak() drops first).
      _queue.shift();
    }
    _queue.push(entry);
  } else {
    _startUtterance(entry);
  }
}

/**
 * Stop the current utterance and clear all queued utterances (REQ-24, AC-30).
 */
export function cancel() {
  _queue.length = 0;
  _speaking = false;
  _current = null;
  _currentText = '';
  _currentTopic = null;

  const ss = _cfg?.speechSynthesis;
  if (ss && typeof ss.cancel === 'function') {
    ss.cancel();
  }
  _notifyIdle();
}

/**
 * Enable or disable audio output (REQ-23, AC-29).
 *
 * @param {boolean} enabled
 */
export function setEnabled(enabled) {
  _enabled = Boolean(enabled);
  if (!_enabled) {
    // Immediately silence any in-progress speech.
    cancel();
  }
}

/**
 * Returns `true` while an utterance is actively playing.
 *
 * @returns {boolean}
 */
export function isSpeaking() {
  return _speaking;
}

/**
 * Number of utterances waiting in the queue (not counting the current one).
 *
 * @returns {number}
 */
export function queueLength() {
  return _queue.length;
}

/**
 * Resolves when the speech output is idle: the current utterance has fired its
 * end (or error) event, nothing is queued, and `speechSynthesis.speaking` is
 * false. Resolves at once when nothing is playing. cancel() and setEnabled(false)
 * make it resolve too. It has no time limit; a caller that must not wait for a
 * browser that never fires the end event sets its own (see pendingChars()).
 *
 * @returns {Promise<void>}
 */
export function whenIdle() {
  return new Promise((resolve) => {
    _idleWaiters.push(resolve);
    _notifyIdle();
  });
}

/**
 * Characters of text that is still playing or queued (0 when idle).
 *
 * @returns {number}
 */
export function pendingChars() {
  let chars = _current !== null ? _currentText.length : 0;
  for (const { text } of _queue) chars += text.length;
  return chars;
}

/**
 * True while a text of the topic is playing or queued.
 *
 * @param {string} topic
 * @returns {boolean}
 */
export function isTopicActive(topic) {
  return (_current !== null && _currentTopic === topic)
    || _queue.some((entry) => entry.topic === topic);
}

/**
 * Name of the selected local voice.
 *
 * @returns {string|null} voice name, or null when there is no local voice
 *   (or init() has not run).
 */
export function getVoiceName() {
  return _localVoice ? _localVoice.name : null;
}

/**
 * Reset all module state. Test hook; same convention as other kit blocks.
 */
export function _reset() {
  _cfg = null;
  _localVoice = null;
  _enabled = true;
  _speaking = false;
  _queue.length = 0;
  _current = null;
  _currentText = '';
  _currentTopic = null;
  _releaseIdleWaiters();
}
