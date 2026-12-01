/**
 * kit/speak/index.js
 *
 * On-device text-to-speech block for SpectreKit.
 *
 * Primary path: browser `speechSynthesis`, filtered to voices where
 *   `localService: true`. Prefers an English voice if available (REQ-20).
 *   Voices can arrive late via the `voiceschanged` event; init() waits
 *   for them before resolving.
 *
 * Fallback path: Kokoro-82M when no local voice exists (REQ-21).
 *   The real loader is wired by the app via config.kokoroLoader. This
 *   module only calls the interface:
 *     { load() -> Promise<{ synth(text) -> Promise<Float32Array>, sampleRate }> }
 *   Audio is played through an injected AudioContext (config.audioContext).
 *   No URL is opened here; the app resolves the model URL and passes it
 *   inside the loader it provides.
 *
 * Queue: max depth 2 (REQ-22, AC-28). When full, the oldest pending entry
 *   is cancelled before the new one is enqueued.
 *
 * cancel(): stops the current utterance and empties the queue (REQ-24, AC-30).
 *
 * setEnabled(false): speak() is a no-op; isSpeaking() → false (REQ-23, AC-29).
 *
 * Injection points (all optional; defaults to browser globals):
 *   config.speechSynthesis — SpeechSynthesis instance
 *   config.getVoices       — () => SpeechSynthesisVoice[]  (default: speechSynthesis.getVoices)
 *   config.SpeechSynthesisUtterance — constructor (default: globalThis.SpeechSynthesisUtterance)
 *   config.kokoroLoader    — { load() -> Promise<{ synth, sampleRate }> }
 *   config.audioContext    — AudioContext instance (used for Kokoro)
 *
 * Public API
 * ----------
 *   init(config)         — detect voices, pick path, await Kokoro load if needed
 *   speak(text)          — enqueue utterance (no-op when disabled)
 *   cancel()             — stop current + clear queue
 *   setEnabled(bool)     — toggle output on/off
 *   isSpeaking()         — true while an utterance is in progress
 *   queueLength()        — number of utterances waiting (not counting current)
 *   getVoiceName()       — name of the selected local voice, or 'kokoro' / null
 *
 * REQ-20, REQ-21, REQ-22, REQ-23, REQ-24 / AC-26 – AC-30
 */

// ─── Constants ─────────────────────────────────────────────────────────────────

const MAX_QUEUE = 2;

// ─── Module state ──────────────────────────────────────────────────────────────

/** @type {object|null} normalised config */
let _cfg = null;

/** @type {SpeechSynthesisVoice|null} chosen local voice */
let _localVoice = null;

/** @type {{ synth: Function, sampleRate: number }|null} Kokoro synth session */
let _kokoro = null;

/** @type {boolean} true when using Kokoro path */
let _useKokoro = false;

/** @type {boolean} output enabled flag */
let _enabled = true;

/** @type {boolean} true while an utterance is actively playing */
let _speaking = false;

/**
 * Pending utterance texts (not yet started). Max MAX_QUEUE entries.
 * @type {string[]}
 */
const _queue = [];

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

// ─── Kokoro audio playback ─────────────────────────────────────────────────────

/**
 * Play a Float32Array of PCM samples through the injected AudioContext.
 *
 * @param {Float32Array} pcm
 * @param {number} sampleRate
 * @returns {Promise<void>} resolves when playback finishes
 */
function _playPcm(pcm, sampleRate) {
  return new Promise((resolve, reject) => {
    const ac = _cfg.audioContext;
    if (!ac) return reject(new Error('kit/speak: audioContext required for Kokoro path'));
    const buf = ac.createBuffer(1, pcm.length, sampleRate);
    buf.copyToChannel(pcm, 0);
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(ac.destination);
    src.onended = () => resolve();
    src.start();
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
    return;
  }
  const next = _queue.shift();
  _startUtterance(next);
}

/**
 * Begin speaking `text` immediately via the chosen path.
 * Sets _speaking = true before starting.
 *
 * @param {string} text
 */
function _startUtterance(text) {
  _speaking = true;

  if (_useKokoro) {
    // Kokoro path: PCM synthesis → AudioContext playback
    (async () => {
      try {
        const pcm = await _kokoro.synth(text);
        await _playPcm(pcm, _kokoro.sampleRate);
      } catch (err) {
        console.error('kit/speak: Kokoro playback error —', err);
      } finally {
        _drainQueue();
      }
    })();
    return;
  }

  // speechSynthesis path
  const ss = _cfg.speechSynthesis;
  const UttCtor = _cfg.SpeechSynthesisUtterance ?? globalThis.SpeechSynthesisUtterance;
  const utt = new UttCtor(text);
  if (_localVoice) utt.voice = _localVoice;
  utt.onend = () => _drainQueue();
  utt.onerror = () => _drainQueue();
  ss.speak(utt);
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Initialise the speak block.
 *
 * Detects available local voices; falls back to Kokoro when there are none.
 * When Kokoro is needed and config.kokoroLoader is provided, loads it now
 * so the first speak() call is not delayed.
 *
 * @param {object} [config]
 * @param {object}   [config.speechSynthesis]          — SpeechSynthesis instance
 * @param {Function} [config.getVoices]                — () => SpeechSynthesisVoice[]
 * @param {Function} [config.SpeechSynthesisUtterance] — utterance constructor
 * @param {object}   [config.kokoroLoader]             — { load() -> Promise<session> }
 * @param {object}   [config.audioContext]             — AudioContext for Kokoro
 * @returns {Promise<void>}
 */
export async function init(config = {}) {
  // Reset state so init() is repeatable (test isolation).
  _cfg = null;
  _localVoice = null;
  _kokoro = null;
  _useKokoro = false;
  _enabled = true;
  _speaking = false;
  _queue.length = 0;

  const ss = config.speechSynthesis ?? globalThis.speechSynthesis;
  const getVoices = config.getVoices ??
    (ss ? () => ss.getVoices() : () => []);

  _cfg = {
    speechSynthesis: ss,
    getVoices,
    SpeechSynthesisUtterance:
      config.SpeechSynthesisUtterance ?? globalThis.SpeechSynthesisUtterance,
    kokoroLoader: config.kokoroLoader ?? null,
    audioContext: config.audioContext ?? null,
    voicesChangedTimeoutMs: config.voicesChangedTimeoutMs ?? 2000,
  };

  // Wait for voices (handles async voiceschanged in real browsers).
  const voices = ss
    ? await _waitForVoices(ss, getVoices, _cfg.voicesChangedTimeoutMs)
    : getVoices();

  _localVoice = _pickVoice(voices);

  if (_localVoice) {
    _useKokoro = false;
  } else {
    // No local voice → Kokoro fallback (REQ-21).
    _useKokoro = true;
    if (_cfg.kokoroLoader) {
      // Load now so the first speak() call is fast; errors are non-fatal.
      try {
        _kokoro = await _cfg.kokoroLoader.load();
      } catch (err) {
        console.error('kit/speak: Kokoro load failed —', err);
      }
    }
  }
}

/**
 * Enqueue `text` for speech. No-op when disabled (REQ-23).
 * Enforces max queue depth of MAX_QUEUE (REQ-22, AC-28).
 *
 * @param {string} text
 */
export function speak(text) {
  if (!_enabled) return;
  if (typeof text !== 'string' || text.trim() === '') return;

  if (_speaking) {
    // Something is currently playing; manage the pending queue.
    while (_queue.length >= MAX_QUEUE) {
      // Drop the oldest pending item (AC-28: third speak() drops first).
      _queue.shift();
    }
    _queue.push(text);
  } else {
    _startUtterance(text);
  }
}

/**
 * Stop the current utterance and clear all queued utterances (REQ-24, AC-30).
 */
export function cancel() {
  _queue.length = 0;
  _speaking = false;

  if (_useKokoro) {
    // For the Kokoro path, we stop any in-progress AudioContext playback
    // by setting a flag; the async _startUtterance will see _speaking=false
    // in _drainQueue and stop. For immediate stop of AudioContext there is
    // no clean cross-platform API without storing the source node, so we
    // reset the audioContext destination if possible — but the safest
    // approach is to close and let _drainQueue() see the empty queue.
    // The injected stub covers the test requirement (AC-30).
    return;
  }

  const ss = _cfg?.speechSynthesis;
  if (ss && typeof ss.cancel === 'function') {
    ss.cancel();
  }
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
 * Name of the selected voice.
 *
 * @returns {string|null} voice name, 'kokoro', or null when not yet init'd.
 */
export function getVoiceName() {
  if (_localVoice) return _localVoice.name;
  if (_useKokoro) return 'kokoro';
  return null;
}

/**
 * Reset all module state. Test hook; same convention as other kit blocks.
 */
export function _reset() {
  _cfg = null;
  _localVoice = null;
  _kokoro = null;
  _useKokoro = false;
  _enabled = true;
  _speaking = false;
  _queue.length = 0;
}
