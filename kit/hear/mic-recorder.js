/**
 * kit/hear/mic-recorder.js
 *
 * Default recorder for the hear block: microphone → mono Float32Array
 * of PCM at 16 kHz. Sits behind the injectable `recorder` slot of
 * kit/hear/index.js so tests feed a fake Float32Array instead of a
 * real microphone.
 *
 * Interface expected by index.js:
 *   start()               → Promise<void>   (re)opens capture
 *   stop()                → Promise<Float32Array> captured audio since
 *                           the last start(), 16 kHz mono
 *
 * Implementation: AudioContext + ScriptProcessorNode. The stream is kept
 * open between start/stop cycles (opening the mic per chunk is slow and
 * re-prompts on some browsers); only the buffer is reset on start().
 *
 * Audio never leaves the device (REQ-19): samples live in memory only and
 * are handed to the caller, which discards them after transcription.
 */

/** Target sample rate required by the ASR models. */
const TARGET_RATE = 16000;

/**
 * Create a microphone recorder.
 *
 * @param {object} [opts] - injection points for tests / custom environments
 * @param {Function} [opts.getUserMedia] - defaults to
 *   navigator.mediaDevices.getUserMedia
 * @param {Function} [opts.AudioContext] - defaults to globalThis.AudioContext
 * @param {number}   [opts.targetSampleRate=16000]
 * @returns {{ start(): Promise<void>, stop(): Promise<Float32Array> }}
 */
export function createMicRecorder(opts = {}) {
  const gum =
    typeof opts.getUserMedia === 'function'
      ? opts.getUserMedia
      : () => globalThis.navigator?.mediaDevices?.getUserMedia?.(
          { audio: true },
        );

  const AudioContextCtor =
    typeof opts.AudioContext === 'function'
      ? opts.AudioContext
      : globalThis.AudioContext;

  const targetRate = opts.targetSampleRate ?? TARGET_RATE;

  /** @type {MediaStream|null} */
  let stream = null;
  /** @type {AudioContext|null} */
  let ctx = null;
  /** @type {ScriptProcessorNode|null} */
  let node = null;
  /** @type {MediaStreamAudioSourceNode|null} */
  let source = null;

  /** Captured 1-channel samples at ctx.sampleRate since last start(). */
  let buffer = [];

  /**
   * Linear-interpolation resample of concatenated samples.
   *
   * @param {Float32Array} input  - samples at ctx.sampleRate
   * @returns {Float32Array}      - samples at targetRate
   */
  function resample(input) {
    const inputRate = ctx ? ctx.sampleRate : 48000;
    if (input.length === 0) return new Float32Array(0);
    const ratio = inputRate / targetRate;
    const outLength = Math.floor(input.length / ratio);
    const out = new Float32Array(outLength);
    for (let i = 0; i < outLength; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const a = input[i0] ?? 0;
      const b = input[i0 + 1] ?? a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  return {
    /** Open (or reuse) the mic and start capturing. */
    async start() {
      if (typeof gum !== 'function' || !gum) {
        throw new Error(
          'mic-recorder: no getUserMedia available in this environment',
        );
      }
      if (!AudioContextCtor) {
        throw new Error(
          'mic-recorder: no AudioContext available in this environment',
        );
      }
      if (!stream) {
        stream = await gum();
      }
      if (!ctx) {
        ctx = new AudioContextCtor();
        source = ctx.createMediaStreamSource(stream);
        node = ctx.createScriptProcessor(4096, 1, 1);
        node.onaudioprocess = (event) => {
          const channel = event.inputBuffer.getChannelData(0);
          // Copy: the underlying buffer is reused by the browser.
          buffer.push(new Float32Array(channel));
        };
        // Connect through a zero-gain node so capture works without
        // feeding the mic back to the speakers.
        const sink = ctx.createGain();
        sink.gain.value = 0;
        source.connect(node);
        node.connect(sink);
        sink.connect(ctx.destination);
      }
      buffer = [];
    },

    /** Stop capturing and return mono 16 kHz Float32Array. */
    async stop() {
      const total = buffer.reduce((n, chunk) => n + chunk.length, 0);
      const merged = new Float32Array(total);
      let offset = 0;
      for (const chunk of buffer) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      buffer = [];
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return resample(merged);
    },
  };
}
