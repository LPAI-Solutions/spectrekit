/**
 * apps/find-by-voice/guidance-player.js — Web Audio player for the guiding
 * sound (task 8, design §7).
 *
 * A short tick repeats at params.beatIntervalMs through a StereoPannerNode
 * (pan from guidance.js paramsFor). When the object is centred and large, the
 * ticks stop and one final tone (880 Hz, 300 ms) plays, once per sighting.
 * The caller says "Right in front of you." when update() reports the final
 * tone. No sound while update(null) / stop() was the last call.
 *
 * No model, no download, no network. The AudioContext is created on first
 * use (after the Find key press). Vibration only where navigator.vibrate
 * exists; silently skipped otherwise.
 *
 * All browser objects are injectable (createContext, vibrate, setTimeout,
 * clearTimeout) so the class runs in Node tests with hand-written fakes.
 */

export const TICK_HZ = 660;
export const TICK_MS = 60;
export const FINAL_HZ = 880;
export const FINAL_MS = 300;

const PAN_SMOOTHING_S = 0.05;

export class GuidancePlayer {
  /**
   * @param {object} [opts]
   * @param {() => object|null} [opts.createContext]  returns an AudioContext-like
   * @param {(ms:number) => void} [opts.vibrate]
   * @param {Function} [opts.setTimeout]
   * @param {Function} [opts.clearTimeout]
   */
  constructor(opts = {}) {
    this._createContext = opts.createContext ?? defaultCreateContext;
    this._vibrate = opts.vibrate ?? defaultVibrate;
    this._setTimer = opts.setTimeout ?? globalThis.setTimeout.bind(globalThis);
    this._clearTimer = opts.clearTimeout ?? globalThis.clearTimeout.bind(globalThis);

    this._ctx = null;
    this._panner = null;
    this._params = null;
    this._timer = null;
    this._finalPlayed = false;
  }

  /** True while ticks are scheduled. */
  get playing() {
    return this._timer !== null;
  }

  /** Open the audio graph and apply the first parameters. */
  start(params) {
    return this.update(params);
  }

  /**
   * Apply new parameters. null means nothing is in view: silence.
   * @param {{pan:number, beatIntervalMs:number, centred:boolean}|null} params
   * @returns {boolean} true when the final tone was played by this call
   */
  update(params) {
    if (!params) {
      this.stop();
      return false;
    }
    if (!this._ensureGraph()) return false;

    this._params = params;
    const t = this._ctx.currentTime ?? 0;
    this._panner.pan.setTargetAtTime(params.pan, t, PAN_SMOOTHING_S);

    if (params.centred) {
      this._cancelTimer();
      if (this._finalPlayed) return false;
      this._finalPlayed = true;
      this._playTone(FINAL_HZ, FINAL_MS, 0.3);
      try { this._vibrate(200); } catch { /* not supported: skipped */ }
      return true;
    }

    if (this._timer === null) {
      this._beat();
      this._schedule();
    }
    return false;
  }

  /** Silence. The next sighting may play the final tone again. */
  stop() {
    this._cancelTimer();
    this._params = null;
    this._finalPlayed = false;
  }

  /** Stop and release the audio context. */
  close() {
    this.stop();
    const ctx = this._ctx;
    this._ctx = null;
    this._panner = null;
    try {
      const p = ctx?.close?.();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch { /* already closed */ }
  }

  // ── internals ─────────────────────────────────────────────────────────────

  _ensureGraph() {
    if (this._ctx) return true;
    let ctx = null;
    try { ctx = this._createContext(); } catch { ctx = null; }
    if (!ctx || typeof ctx.createStereoPanner !== 'function') return false;
    try { ctx.resume?.()?.catch?.(() => {}); } catch { /* resumed later */ }
    this._panner = ctx.createStereoPanner();
    this._panner.connect(ctx.destination);
    this._ctx = ctx;
    return true;
  }

  _cancelTimer() {
    if (this._timer !== null) {
      this._clearTimer(this._timer);
      this._timer = null;
    }
  }

  _schedule() {
    const t = this._setTimer(() => {
      this._timer = null;
      if (!this._params || this._params.centred) return;
      this._beat();
      this._schedule();
    }, this._params.beatIntervalMs);
    t?.unref?.();
    this._timer = t;
  }

  _beat() {
    this._playTone(TICK_HZ, TICK_MS, 0.2);
  }

  /** One oscillator with a short fade in and out, through the panner. */
  _playTone(hz, ms, level) {
    const ctx = this._ctx;
    if (!ctx) return;
    const now = ctx.currentTime ?? 0;
    const end = now + ms / 1000;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(level, now + 0.01);
    gain.gain.linearRampToValueAtTime(0, end);
    osc.connect(gain);
    gain.connect(this._panner);
    osc.start(now);
    osc.stop(end + 0.02);
  }
}

function defaultCreateContext() {
  const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  return typeof Ctor === 'function' ? new Ctor() : null;
}

function defaultVibrate(ms) {
  if (typeof globalThis.navigator?.vibrate === 'function') globalThis.navigator.vibrate(ms);
}
