/**
 * kit/hear/asr-loader.js
 *
 * Bridges kit/hear/index.js to the transformers.js
 * automatic-speech-recognition pipeline without importing transformers.js.
 * The app injects the pipeline function; this module stays framework-free
 * and testable in Node with a stub — the same injectable-loader pattern
 * used by kit/see/transformers-loader.js.
 *
 * Usage:
 *   import { createAsrLoader } from 'kit/hear/asr-loader.js';
 *   import { pipeline } from '@huggingface/transformers';
 *
 *   const loadAsr = createAsrLoader(pipeline);
 *   const asr = await loadAsr('onnx-community/moonshine-tiny-ONNX', {
 *     dtype: 'q8',
 *     onProgress: ({ phase, loaded, total }) => { ... },
 *   });
 *   const { text } = await asr.transcribe(float32Array16kHz);
 *
 * Input contract: Float32Array of mono PCM at 16 kHz (measured team fact).
 *
 * References: REQ-16, REQ-17, design §3.3 (spectrekit-core), AC-21, AC-22
 */

/**
 * Create a loadAsr function bound to a transformers.js pipeline function.
 *
 * @param {Function} pipeline - transformers.js `pipeline` function, injected
 *   by the app. Signature:
 *   pipeline(task, modelId, options) → Promise<transcriber>
 *   where transcriber is called as transcriber(audio, options).
 * @returns {Function} loadAsr(modelId, { dtype, onProgress })
 *   → Promise<{ transcribe(Float32Array): Promise<{ text: string }> }>
 */
export function createAsrLoader(pipeline) {
  if (typeof pipeline !== 'function') {
    throw new TypeError('createAsrLoader: pipeline must be a function');
  }

  /**
   * Load an automatic-speech-recognition model.
   *
   * @param {string} modelId - Hugging Face model id
   * @param {object}   [options]
   * @param {string}   [options.dtype='q8']     - quantisation level
   * @param {Function} [options.onProgress]     - receives { phase, loaded, total }
   * @returns {Promise<{ transcribe(Float32Array): Promise<{ text: string }> }>}
   */
  return async function loadAsr(modelId, options = {}) {
    const { dtype = 'q8', onProgress } = options;

    if (typeof modelId !== 'string' || modelId === '') {
      throw new TypeError('createAsrLoader: modelId must be a non-empty string');
    }

    /**
     * Forward a transformers.js progress_callback payload to onProgress.
     *
     * @param {{ status?: string, loaded?: number, total?: number }} data
     */
    function progress_callback(data) {
      if (typeof onProgress !== 'function') return;
      const status = (data && data.status) ? String(data.status) : 'download';
      const phase =
        status === 'progress' ? 'download' :
        status === 'done'     ? 'model-init' :
        status === 'initiate' ? 'wasm-init' :
        'download';
      onProgress({
        phase,
        loaded: Number(data && data.loaded) || 0,
        total:  Number(data && data.total)  || 0,
      });
    }

    const transcriber = await pipeline(
      'automatic-speech-recognition',
      modelId,
      { device: 'wasm', dtype, progress_callback },
    );

    if (typeof transcriber !== 'function') {
      throw new TypeError(
        'createAsrLoader: pipeline() must return a callable transcriber',
      );
    }

    return {
      /**
       * Transcribe a chunk of audio.
       *
       * @param {Float32Array} audioFloat32 - mono PCM at 16 kHz
       * @returns {Promise<{ text: string }>}
       */
      async transcribe(audioFloat32) {
        const result = await transcriber(audioFloat32);
        const text = (result && typeof result.text === 'string')
          ? result.text.trim()
          : '';
        return { text };
      },
    };
  };
}
