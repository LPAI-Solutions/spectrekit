/**
 * kit/detect/index.js
 *
 * Capability detection.  Safe to call from any environment; never throws
 * when browser globals (navigator.gpu, speechSynthesis, mediaDevices) are
 * absent.
 *
 * Returns a memoised Capabilities object so the probes only run once.
 *
 * REQ-1, REQ-2, REQ-3 / design §3.1
 */

/**
 * @typedef {Object} Capabilities
 * @property {boolean} gpuReady              - WebGPU + shader-f16 available
 * @property {boolean} localVoicesAvailable  - ≥1 speechSynthesis localService voice
 * @property {'user'|'environment'|null} facingMode - null before camera grant
 */

/** @type {Capabilities | null} */
let _memo = null;

/**
 * Run all capability checks.
 * Safe to call multiple times; result is memoised.
 *
 * @param {{ camera?: boolean }} [options] camera: false leaves the camera
 *   closed (facingMode is then null). Both apps use it: they open the camera
 *   when the user presses Describe or Find, not while the page loads.
 * @returns {Promise<Capabilities>}
 */
export async function detect({ camera = true } = {}) {
  if (_memo !== null) return _memo;

  const [gpuReady, localVoicesAvailable, facingMode] = await Promise.all([
    _probeGpu(),
    _probeVoices(),
    camera ? _probeCamera() : null,
  ]);

  _memo = { gpuReady, localVoicesAvailable, facingMode };
  return _memo;
}

/**
 * Reset the memoised result.
 * Intended for tests only; not part of the public API.
 */
export function _resetMemo() {
  _memo = null;
}

// ─── Internal probes ─────────────────────────────────────────────────────────

/**
 * REQ-1: Probe WebGPU availability.
 *
 * Returns true only when navigator.gpu exists AND the adapter reports the
 * shader-f16 feature (required for Florence-2 q4f16 on WebGPU).
 *
 * @returns {Promise<boolean>}
 */
async function _probeGpu() {
  try {
    const gpu = globalThis.navigator?.gpu;
    if (!gpu) return false;

    const adapter = await gpu.requestAdapter();
    if (!adapter) return false;

    return adapter.features.has('shader-f16');
  } catch {
    // Any error (e.g. requestAdapter rejects) → not ready.
    return false;
  }
}

/**
 * REQ-2: Probe local speech-synthesis voices.
 *
 * Returns true when speechSynthesis exposes at least one voice with
 * localService: true.  Waits for the voiceschanged event when the voice
 * list is not yet populated; resolves immediately when it already is.
 *
 * @returns {Promise<boolean>}
 */
function _probeVoices() {
  return new Promise((resolve) => {
    try {
      const synth = globalThis.speechSynthesis;
      if (!synth) {
        resolve(false);
        return;
      }

      const hasLocal = (voices) =>
        voices.some((v) => v.localService === true);

      const voices = synth.getVoices();
      if (voices.length > 0) {
        resolve(hasLocal(voices));
        return;
      }

      // Voice list not yet ready — wait for the event once.
      function onVoicesChanged() {
        synth.removeEventListener('voiceschanged', onVoicesChanged);
        resolve(hasLocal(synth.getVoices()));
      }

      synth.addEventListener('voiceschanged', onVoicesChanged);

      // Safety fallback: if the event never fires, resolve false.
      // (some browsers never fire voiceschanged when there are no voices)
      setTimeout(() => {
        synth.removeEventListener('voiceschanged', onVoicesChanged);
        resolve(hasLocal(synth.getVoices()));
      }, 2000);
    } catch {
      resolve(false);
    }
  });
}

/**
 * REQ-3: Derive facingMode from an actual getUserMedia call.
 *
 * Returns 'user', 'environment', or null.  Returns null (without throwing)
 * when mediaDevices is unavailable, the user denies permission, or the
 * track settings do not report a facing mode.
 *
 * The stream is stopped immediately after reading the track settings so no
 * camera resource is held open.
 *
 * @returns {Promise<'user'|'environment'|null>}
 */
async function _probeCamera() {
  try {
    const mediaDevices = globalThis.navigator?.mediaDevices;
    if (!mediaDevices) return null;

    // Try environment (rear) first; fall back to any camera.
    let stream;
    try {
      stream = await mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
      });
    } catch {
      try {
        stream = await mediaDevices.getUserMedia({ video: true });
      } catch {
        return null;
      }
    }

    const track = stream.getVideoTracks()[0];
    const settings = track?.getSettings?.() ?? {};

    // Release the camera immediately — we only needed the settings.
    for (const t of stream.getTracks()) t.stop();

    const mode = settings.facingMode;
    if (mode === 'user' || mode === 'environment') return mode;
    return null;
  } catch {
    return null;
  }
}
