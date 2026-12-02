/**
 * apps/find-by-voice/speech-wait.js — do not open the microphone while the
 * app is still speaking (REQ-FV-64).
 *
 * Why: the microphone used to open after at most 4 s of waiting, a limit from
 * the time the prompt was five words long. A longer prompt, a slow voice, or
 * the three queued messages of Lights Out were still playing when it opened,
 * so the app heard its own voice (team listening test, 2 Dec 2026).
 *
 * The rule: listen only after the kit reports that its output is idle (the
 * last utterance fired its end or error event and `speechSynthesis.speaking`
 * is false), plus a pause of SPEECH_PAUSE_MS for the room echo.
 *
 * Emergency limit, only for a browser that never fires the end event: it
 * grows with the text that is playing or queued (LIMIT_BASE_MS plus
 * LIMIT_PER_CHAR_MS per character, about 8 characters per second), so a slow
 * voice is never cut off by a fixed number. When it runs out the app listens
 * anyway and logs one console warning.
 *
 * Pure of the page: no DOM, no storage, no network. The speech kit, the
 * timers and the warning function are passed in, so the tests drive it with
 * a fake clock.
 */

/** Pause between "the speech has ended" and "the microphone opens". */
export const SPEECH_PAUSE_MS = 300;
/** Emergency limit: fixed part. */
export const LIMIT_BASE_MS = 1500;
/** Emergency limit: per character of the text that is playing or queued. */
export const LIMIT_PER_CHAR_MS = 120;

/**
 * How long to wait for the end of speech at most, for `chars` characters.
 * @param {number} chars
 * @returns {number} milliseconds
 */
export function emergencyLimitMs(chars) {
  const n = Number.isFinite(chars) && chars > 0 ? chars : 0;
  return LIMIT_BASE_MS + LIMIT_PER_CHAR_MS * n;
}

/**
 * @param {object} deps
 * @param {() => object} deps.getSpeak  the speech kit (read at every call, so a
 *   kit that gains whenIdle later is used)
 * @param {(fn: Function, ms: number) => any} deps.setTimer
 * @param {(handle: any) => void} deps.clearTimer
 * @param {(...args: any[]) => void} [deps.warn]
 */
export function createSpeechWaiter({ getSpeak, setTimer, clearTimer, warn }) {
  const warnFn = warn ?? ((...args) => console.warn(...args));
  const unref = (t) => { t?.unref?.(); return t; };
  let spokeSinceWait = false;

  /** The app handed text to the speech kit: the next listen has to wait for it. */
  function markSpoken() {
    spokeSinceWait = true;
  }

  /**
   * Resolve with 'idle' when the kit reports no speech left, or with 'limit'
   * when the emergency limit ran out first. A kit without whenIdle (a test
   * double, or a build without speech) is idle at once.
   * @returns {Promise<'idle'|'limit'>}
   */
  function untilSpeechEnds() {
    const kit = getSpeak();
    if (typeof kit?.whenIdle !== 'function') return Promise.resolve('idle');
    const chars = typeof kit.pendingChars === 'function' ? kit.pendingChars() : 0;
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      const finish = (how) => {
        if (done) return;
        done = true;
        if (timer !== null) clearTimer(timer);
        resolve(how);
      };
      timer = unref(setTimer(() => finish('limit'), emergencyLimitMs(chars)));
      Promise.resolve(kit.whenIdle()).then(() => finish('idle'), () => finish('idle'));
    });
  }

  /**
   * Wait until it is safe to open the microphone: nothing to wait for when
   * the app has said nothing since the last wait; otherwise until its speech
   * has ended, then SPEECH_PAUSE_MS. Speech that starts during the wait is
   * waited for too. If the emergency limit runs out, warn once and return.
   * @returns {Promise<void>}
   */
  async function waitForOwnVoice() {
    if (typeof getSpeak()?.whenIdle !== 'function') {
      spokeSinceWait = false;
      return;
    }
    while (spokeSinceWait) {
      spokeSinceWait = false;
      const how = await untilSpeechEnds();
      if (how === 'limit') {
        warnFn(
          'find-by-voice: the speech did not report its end in time; listening anyway.',
        );
        return;
      }
      await new Promise((resolve) => { unref(setTimer(resolve, SPEECH_PAUSE_MS)); });
    }
  }

  return { markSpoken, untilSpeechEnds, waitForOwnVoice };
}
